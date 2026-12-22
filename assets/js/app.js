/* Controlador Móvil Estilo WhatsApp · Asistente Maruz S.A.S.
 * - Carga de contexto en nuevo lead o chat (capturas, .txt, .zip, .rar) sin respuesta automática
 * - IA Real transparente (Gemini/OpenAI/Groq/OpenRouter/Cloudflare Workers AI + Visión) con prueba en vivo
 * - Lista de chats nombrada por número celular, urgentes (naranja->rojo) arriba y resto por último mensaje
 * - Botón (+) buscador + creador, long-press etapa/eliminar, CRM Gantt en tiempo real y notificaciones con sonido
 */

(() => {
  const DATA = window.MARUZ_DATA;
  const ALERTS = window.MARUZ_ALERTS;
  const STORAGE = window.MARUZ_STORAGE;
  const SYNC = window.MARUZ_SYNC;
  const IMPORTER = window.MARUZ_IMPORTER;
  const ENGINE = window.MARUZ_ENGINE;

  const TAB_ORDER = ["chats", "gantt", "notifs"];
  const MODEL_DEFAULTS = {
    gemini: "gemini-2.5-flash",
    openai: "gpt-4o-mini",
    groq: "llama-3.3-70b-versatile",
    openrouter: "google/gemini-2.5-flash",
    custom: "gpt-4o-mini",
    cloudflare: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    native: "plantilla-local"
  };

  let appState = null;
  let aiConfig = STORAGE.loadAiConfig();
  let cloudHealth = { ok: false, ai: false, kv: false };

  let activeTab = "chats";
  let openChatClientId = null;
  let longPressClientId = null;
  let chatFilter = "all";
  let chatSearch = "";
  let ganttFilter = "all";
  let chatSendMode = "reply"; // "reply" | "context"
  let stagedChatImages = []; // Array de { name, dataUrl }
  let stagedNewLeadFiles = []; // Array de File
  let isGenerating = false;
  let toastTimer = null;
  let autoPushTimer = null;
  let isSyncingNow = false;
  let lastCloudSyncAt = null;
  let localBridgeUrl = "http://127.0.0.1:8766";
  let bridgePollTimer = null;

  const bubbleTabState = {};
  const seenNotifIds = new Set();
  let initialNotifHydrated = false;

  const $ = (id) => document.getElementById(id);

  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2700);
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function renderWhatsAppHtml(rawText) {
    return String(rawText || "")
      .split("\n")
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return '<div style="height:5px"></div>';
        const isQuote = trimmed.startsWith("> ");
        const body = isQuote ? trimmed.slice(2) : trimmed;
        const formatted = escapeHtml(body).replace(/\*([^*]+)\*/g, "<strong>$1</strong>");
        if (isQuote) {
          return `<span class="wa-quote-block"><span class="wa-quote-sign">&gt;</span>${formatted}</span>`;
        }
        return `<p>${formatted}</p>`;
      })
      .join("");
  }

  function formatWaListTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const todayStr = ALERTS.getBogotaNowParts(new Date()).dateStr;
    const msgStr = ALERTS.getBogotaNowParts(d).dateStr;
    if (todayStr === msgStr) {
      return new Intl.DateTimeFormat("es-CO", {
        timeZone: "America/Bogota",
        hour: "numeric",
        minute: "2-digit",
        hour12: true
      }).format(d);
    }
    return new Intl.DateTimeFormat("es-CO", {
      timeZone: "America/Bogota",
      day: "numeric",
      month: "short"
    }).format(d);
  }

  function getClientById(id) {
    return (appState?.clients || []).find((c) => c.id === id) || null;
  }

  function getStageObj(stageId) {
    return DATA.STAGES.find((s) => s.id === stageId) || DATA.STAGES[0];
  }

  let realtimeSource = null;
  let lastRemoteUpdatedAt = "";
  let knownLocalUiVersion = "";

  function getSyncApiBase() {
    if (cloudHealth.ok && cloudHealth.baseUrl !== undefined) {
      return cloudHealth.baseUrl || "";
    }
    return ENGINE.getWorkerApiBase(aiConfig) || SYNC.DEFAULT_CLOUD_SYNC_URL;
  }

  function closeRealtimeStream() {
    if (realtimeSource) {
      try {
        realtimeSource.close();
      } catch {}
      realtimeSource = null;
    }
  }

  function connectRealtimeStream() {
    closeRealtimeStream();
    if (!cloudHealth.ok || !cloudHealth.realtimeSse || !cloudHealth.baseUrl) return;
    realtimeSource = SYNC.openRealtimeStream({
      workerBase: cloudHealth.baseUrl,
      aiConfig,
      onUpdate: () => {
        // Actualización inmediata (<1s) al recibir novedad desde el PC o celular
        autoPullCloud(true, true);
      }
    });
  }

  function updateSyncIndicator(stateOverride = null) {
    const btn = $("btnSyncIndicator");
    const txt = $("syncPillText");
    if (!btn || !txt) return;

    if (stateOverride === "saving") {
      txt.textContent = "☁️ Guardando...";
      btn.classList.add("is-live");
      btn.classList.remove("is-warn");
      return;
    }

    if (cloudHealth.kv) {
      if (cloudHealth.platform === "local-bridge") {
        txt.textContent = cloudHealth.cloudMirrorConfigured ? "☁️ PC + Nube" : "☁️ Sync PC";
      } else {
        txt.textContent = "☁️ Nube 24/7";
      }
      btn.classList.add("is-live");
      btn.classList.remove("is-warn");
    } else {
      txt.textContent = "💾 Local";
      btn.classList.remove("is-live");
      btn.classList.add("is-warn");
    }
  }

  function scheduleAutoCloudPush() {
    if (!cloudHealth.kv || !appState) return;
    clearTimeout(autoPushTimer);
    updateSyncIndicator("saving");
    autoPushTimer = setTimeout(async () => {
      if (isSyncingNow) return;
      isSyncingNow = true;
      try {
        const res = await SYNC.pushToCloud({
          workerBase: getSyncApiBase(),
          state: appState,
          aiConfig
        });
        if (res?.updatedAt) lastRemoteUpdatedAt = res.updatedAt;
        lastCloudSyncAt = new Date().toISOString();
      } catch {
        // Silencioso en segundo plano; sigue seguro en IndexedDB local
      } finally {
        isSyncingNow = false;
        updateSyncIndicator();
      }
    }, 650);
  }

  async function autoPullCloud(silent = true, forceFull = false, forceRefresh = false) {
    if (!cloudHealth.kv || !appState || isSyncingNow) return;
    isSyncingNow = true;
    try {
      const { mergedState, restoredAi, hadRemote, unchanged, remoteUpdatedAt } = await SYNC.pullFromCloud({
        workerBase: getSyncApiBase(),
        localState: appState,
        aiConfig,
        sinceUpdatedAt: forceFull || forceRefresh ? "" : lastRemoteUpdatedAt,
        forceRefresh
      });
      if (remoteUpdatedAt) lastRemoteUpdatedAt = remoteUpdatedAt;

      if (unchanged) {
        lastCloudSyncAt = new Date().toISOString();
      } else if (hadRemote) {
        appState = STORAGE.migrateState(mergedState);
        await STORAGE.saveState(appState);
        if (restoredAi) {
          aiConfig = restoredAi;
          STORAGE.saveAiConfig(aiConfig);
        }
        lastCloudSyncAt = new Date().toISOString();
        renderAllMainViews();
        if (openChatClientId) renderChatView();
        if (!silent) showToast("☁️ Datos y configuración sincronizados.");
      } else {
        const pushed = await SYNC.pushToCloud({
          workerBase: getSyncApiBase(),
          state: appState,
          aiConfig
        });
        if (pushed?.updatedAt) lastRemoteUpdatedAt = pushed.updatedAt;
        lastCloudSyncAt = new Date().toISOString();
      }
    } catch (err) {
      if (!silent) showToast(`Sync: ${err.message}`);
    } finally {
      isSyncingNow = false;
      updateSyncIndicator();
    }
  }

  async function tryFetchJsonWithTimeout(url, options = {}, timeoutMs = 1800) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetch(url, { cache: "no-store", ...options, signal: ctrl.signal });
      if (!resp.ok) return null;
      return await resp.json().catch(() => null);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  let isManualRefreshing = false;

  async function refreshPageAndNewChats() {
    if (isManualRefreshing) return;
    isManualRefreshing = true;
    const btn = $("btnRefreshApp");
    if (btn) {
      btn.classList.add("is-spinning");
      btn.disabled = true;
    }
    showToast("🔄 Actualizando y cargando chats nuevos de Asistente2...");

    try {
      const room = SYNC.getRoomKey(aiConfig);
      const nativeBase =
        cloudHealth.platform === "local-bridge"
          ? cloudHealth.baseUrl || ""
          : (localBridgeUrl || "http://127.0.0.1:8766").replace(/\/+$/, "");

      // 1) Si la app nativa local (puerto 8766) está disponible en este PC/red, disparar escaneo y leer sus chats nuevos
      const nativeHealth = await tryFetchJsonWithTimeout(`${nativeBase}/api/health`, {}, 1300);
      if (nativeHealth && nativeHealth.ok) {
        await tryFetchJsonWithTimeout(
          `${nativeBase}/api/bridge/scan-now`,
          { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
          1500
        );
        const nativeSync = await tryFetchJsonWithTimeout(
          `${nativeBase}/api/sync?room=${encodeURIComponent(room)}&refresh=1&_t=${Date.now()}`,
          {},
          3200
        );
        if (nativeSync?.ok && nativeSync.data && Array.isArray(nativeSync.data.clients)) {
          appState = STORAGE.migrateState(SYNC.mergeStates(appState, nativeSync.data));
        }
      }

      // 2) Jalar estado fresco directo desde Firestore / Nube 24/7 (refresh=1 evita caché en memoria)
      const cloudBase =
        cloudHealth.ok && cloudHealth.platform !== "local-bridge" && cloudHealth.baseUrl
          ? cloudHealth.baseUrl
          : ENGINE.getWorkerApiBase(aiConfig) || SYNC.DEFAULT_CLOUD_SYNC_URL;

      if (cloudBase) {
        try {
          const pulled = await SYNC.pullFromCloud({
            workerBase: cloudBase,
            localState: appState,
            aiConfig,
            forceRefresh: true
          });
          if (pulled?.hadRemote && pulled.mergedState) {
            appState = STORAGE.migrateState(pulled.mergedState);
          }
          if (pulled?.restoredAi) {
            aiConfig = pulled.restoredAi;
            STORAGE.saveAiConfig(aiConfig);
          }
        } catch {
          // Si no hay conexión externa, conservamos lo cargado desde la nativa
        }
      }

      await STORAGE.saveState(appState);
      renderAllMainViews();
      if (openChatClientId) renderChatView();
    } catch {
      // Continuar con recarga limpia de página
    }

    setTimeout(() => {
      window.location.reload();
    }, 250);
  }

  async function checkHotUiReload() {
    if (cloudHealth.platform !== "local-bridge") return;
    const base = cloudHealth.baseUrl || "";
    const h = await fetchHealthWithTimeout(`${base}/api/health`, 1800);
    if (!h || !h.uiVersion) return;
    if (!knownLocalUiVersion) {
      knownLocalUiVersion = h.uiVersion;
      return;
    }
    if (h.uiVersion !== knownLocalUiVersion) {
      knownLocalUiVersion = h.uiVersion;
      showToast("🔄 Nueva versión aplicada en vivo. Recargando...");
      setTimeout(() => window.location.reload(), 900);
    }
  }

  function persist() {
    STORAGE.saveState(appState);
    scheduleAutoCloudPush();
  }

  /* ==================== RELOJ Y CLOUD RUN / PUENTE LOCAL HEALTH ==================== */

  function updateTopbarClock() {
    const sched = ENGINE.getYopalSchedule();
    const adv = appState?.matrix?.advisorName || "Nathalia Ávila";
    $("topbarClockSub").textContent = `${adv} · ${sched.timeDisplay} · Urgente: ${sched.urgentSingle}`;
  }

  async function fetchHealthWithTimeout(url, timeoutMs = 2500) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetch(url, { cache: "no-store", signal: ctrl.signal });
      if (!resp.ok) return null;
      const json = await resp.json();
      return json && json.ok ? json : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function probeCloudflareHealth() {
    const customWorker = ENGINE.getWorkerApiBase(aiConfig);
    const defaultCloud = SYNC.DEFAULT_CLOUD_SYNC_URL || "";
    let found = null;
    let foundBase = "";

    // 1) Si se abrió desde el propio Puente Local PC o Wi-Fi (127.0.0.1:8766 / 192.168.x.x:8766), usar mismo origen primero
    if (!window.location.hostname.endsWith("github.io") && window.location.protocol !== "file:") {
      found = await fetchHealthWithTimeout(`/api/health`, 2200);
      foundBase = "";
    }

    // 2) En GitHub Pages o cualquier celular/navegador externo: conectar automáticamente a la Nube 24/7 (Cloud Run + Firestore o Worker propio)
    if (!found) {
      const cloudCandidate = customWorker || defaultCloud;
      if (cloudCandidate) {
        found = await fetchHealthWithTimeout(`${cloudCandidate}/api/health`, 4000);
        if (found) foundBase = cloudCandidate;
      }
    }

    // 3) Respaldo: probar Puente Local PC si la nube no respondió (ej. sin internet)
    if (!found && localBridgeUrl) {
      const candidate = localBridgeUrl.replace(/\/+$/, "");
      if (window.location.origin !== candidate) {
        found = await fetchHealthWithTimeout(`${candidate}/api/health`, 1400);
        if (found) foundBase = candidate;
      }
    }

    if (found) {
      if (found.platform === "local-bridge" && found.uiVersion) {
        knownLocalUiVersion = found.uiVersion;
      }
      cloudHealth = {
        ok: true,
        platform: found.platform || "google-cloud-run",
        ai: Boolean(found.ai),
        kv: Boolean(found.kv),
        bridge: Boolean(found.bridge),
        realtimeSse: Boolean(found.realtimeSse),
        antigravityLocal: Boolean(found.antigravityLocal),
        engineLabel: found.engineLabel || "",
        lanUrl: found.lanUrl || "",
        cloudMirrorConfigured: Boolean(found.cloudMirrorConfigured),
        baseUrl: foundBase
      };
    } else {
      cloudHealth = {
        ok: false,
        platform: "",
        ai: false,
        kv: false,
        bridge: false,
        realtimeSse: false,
        antigravityLocal: false,
        engineLabel: "",
        lanUrl: "",
        cloudMirrorConfigured: false,
        baseUrl: ""
      };
    }

    updateAiPill();
    updateSyncIndicator();
    if (cloudHealth.kv) {
      await autoPullCloud(true, true, true);
      connectRealtimeStream();
    } else {
      closeRealtimeStream();
    }
  }

  function getEffectiveEngineLabel() {
    if (cloudHealth.platform === "local-bridge") {
      return cloudHealth.antigravityLocal ? "Antigravity PC" : "Motor Local PC";
    }
    const eff = ENGINE.resolveProvider(aiConfig, cloudHealth.ai);
    if (!ENGINE.hasRealAiConfigured(aiConfig, cloudHealth.ai)) {
      return "Modo Copiar";
    }
    if (eff === "cloudflare") return "IA · Nube";
    if (eff === "gemini") return "IA · Gemini";
    if (eff === "openai") return "IA · OpenAI";
    if (eff === "groq") return "IA · Groq";
    if (eff === "openrouter") return "IA · OpenRouter";
    return "IA Activa";
  }

  function updateAiPill() {
    const isBridgeActive = cloudHealth.platform === "local-bridge";
    const isReal = isBridgeActive || ENGINE.hasRealAiConfigured(aiConfig, cloudHealth.ai);
    $("aiPillText").textContent = getEffectiveEngineLabel();
    const pill = $("btnOpenAiQuick");
    pill.classList.toggle("is-live", isReal);
    pill.classList.toggle("is-warn", false);

    // No molestar con avisos de API Key: en PC corre nativo sin API Key y en otros dispositivos opera en modo consulta/copia
    const banner = $("aiOfflineBanner");
    if (banner) {
      banner.style.display = "none";
    }
  }

  /* ==================== EVALUACIÓN GLOBAL DE URGENCIAS Y NOTIFICACIONES ==================== */

  function evaluateAllClients() {
    const now = new Date();
    const map = new Map();
    const notifications = [];

    for (const client of appState.clients) {
      const ev = ALERTS.evaluateClient(client, now);
      map.set(client.id, ev);
      if (ev.notification) notifications.push(ev.notification);
    }

    notifications.sort((a, b) => (b.severity === "critical" ? 1 : 0) - (a.severity === "critical" ? 1 : 0));

    let hasBrandNew = false;
    for (const n of notifications) {
      if (!seenNotifIds.has(n.id)) {
        seenNotifIds.add(n.id);
        if (initialNotifHydrated) hasBrandNew = true;
      }
    }
    initialNotifHydrated = true;

    if (hasBrandNew && appState.soundEnabled) {
      ALERTS.playChime();
    }

    return { map, notifications };
  }

  /* ==================== NAVEGACIÓN DE PESTAÑAS + HISTORY API ANDROID ==================== */

  function switchTab(tabName) {
    if (!TAB_ORDER.includes(tabName)) return;
    activeTab = tabName;

    document.querySelectorAll(".wa-tab-pane").forEach((pane) => {
      pane.classList.toggle("active", pane.dataset.tab === tabName);
    });
    document.querySelectorAll(".nav-tab").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.nav === tabName);
    });

    const titles = {
      chats: "Asistente2",
      gantt: "CRM Gantt · Embudo",
      notifs: "Notificaciones"
    };
    $("topbarTitle").textContent = titles[tabName] || "Asistente2";
    $("btnFabAdd").classList.toggle("hidden", tabName !== "chats" || Boolean(openChatClientId));

    if (tabName === "gantt") renderGanttView();
    if (tabName === "notifs") renderNotificationsView();
  }

  function openSheet(sheetId) {
    $(sheetId).classList.add("open");
    try {
      history.pushState({ view: "sheet", sheetId }, "");
    } catch {
      // ignore
    }
  }

  function closeSheet(sheetId) {
    const el = $(sheetId);
    if (el) el.classList.remove("open");
    if (sheetId === "sheetWaBridge") stopBridgePoll();
  }

  function closeAllSheets() {
    document.querySelectorAll(".sheet-backdrop.open").forEach((el) => el.classList.remove("open"));
    $("lightboxWrap").classList.remove("open");
    stopBridgePoll();
  }

  function openClientChat(clientId, pushHistory = true) {
    const client = getClientById(clientId);
    if (!client) return;
    openChatClientId = client.id;
    appState.activeClientId = client.id;
    closeAllSheets();
    renderChatView();
    updateAiPill();
    $("chatView").classList.add("open");
    $("chatView").setAttribute("aria-hidden", "false");
    $("btnFabAdd").classList.add("hidden");
    if (pushHistory) {
      try {
        history.pushState({ view: "chat", clientId: client.id }, "");
      } catch {
        // ignore
      }
    }
  }

  function closeClientChat() {
    if (!openChatClientId) return;
    openChatClientId = null;
    $("chatView").style.transform = "";
    $("chatView").classList.remove("open", "swiping");
    $("chatView").setAttribute("aria-hidden", "true");
    $("btnFabAdd").classList.toggle("hidden", activeTab !== "chats");
    renderAllMainViews();
  }

  /* ==================== TAB 1: LISTA DE CHATS (WHATSAPP) ==================== */

  function renderChatsList(evalData) {
    const { map } = evalData;
    const container = $("chatsListContainer");
    const q = chatSearch.trim().toLowerCase();

    const filtered = appState.clients.filter((c) => {
      const ev = map.get(c.id);
      if (chatFilter === "urgentes" && ev.level === "normal") return false;
      if (["resuelto", "cita_programada", "visita_terreno", "pronto_cierre"].includes(chatFilter) && c.stage !== chatFilter) {
        return false;
      }
      if (!q) return true;
      const proj = DATA.getProjectById(c.projectId);
      return (
        (c.phone || "").includes(q.replace(/\s+/g, "")) ||
        (c.name || "").toLowerCase().includes(q) ||
        (proj?.name || "").toLowerCase().includes(q)
      );
    });

    const urgentClients = filtered
      .filter((c) => map.get(c.id).level !== "normal")
      .sort((a, b) => {
        const ea = map.get(a.id);
        const eb = map.get(b.id);
        if (eb.score !== ea.score) return eb.score - ea.score;
        return new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0);
      });

    const regularClients = filtered
      .filter((c) => map.get(c.id).level === "normal")
      .sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));

    if (!filtered.length) {
      container.innerHTML = `<div class="empty-state">
        <strong>No hay chats en este filtro</strong>
        Toca el botón verde <b>+</b> para buscar un número de celular o iniciar un cliente nuevo.
      </div>`;
      return;
    }

    const renderRow = (c) => {
      const ev = map.get(c.id);
      const proj = DATA.getProjectById(c.projectId);
      const stage = getStageObj(c.stage);
      const lastMsg = (c.messages || [])[c.messages.length - 1];
      let preview = c.notes || `Chat listo · ${proj.name}`;
      if (lastMsg) {
        if (lastMsg.role === "assistant") {
          const chosen = lastMsg.usedOption === 2 ? lastMsg.option2 : lastMsg.option1;
          preview = `✓ Tú: ${String(chosen || "").replace(/^>\s*/gm, "").replace(/\*/g, "").slice(0, 72)}`;
        } else if (lastMsg.role === "feedback") {
          preview = `🧠 Nota: ${lastMsg.text}`;
        } else if (lastMsg.role === "system_notice") {
          preview = lastMsg.text;
        } else if (lastMsg.role === "context_image") {
          preview = `📷 ${lastMsg.text || "Captura en historial"}`;
        } else if (lastMsg.role === "history_advisor") {
          preview = `📤 Hist. Tú: ${lastMsg.text}`;
        } else if (lastMsg.role === "history_client") {
          preview = `📥 Hist.: ${lastMsg.text}`;
        } else {
          preview = lastMsg.text || "📷 Captura de pantalla";
        }
      }

      const initials = (c.phone || "00").slice(-2);
      const urgencyBadgeHtml = ev.badge
        ? `<span class="mini-tag ${ev.level === "critical" ? "is-red" : "is-orange"}">${ev.level === "critical" ? "🔴" : "🟠"} ${escapeHtml(ev.badge)}</span>`
        : "";
      const apptText = c.appointmentDate
        ? `<span class="mini-tag">📅 ${escapeHtml(ALERTS.formatShortDateEs(c.appointmentDate))}${c.appointmentSlot ? " · " + escapeHtml(c.appointmentSlot) : ""}</span>`
        : "";

      return `<div class="chat-row ${ev.colorClass}" data-client-id="${escapeHtml(c.id)}" role="listitem">
        <div class="chat-avatar">
          <span>${escapeHtml(initials)}</span>
          <span class="avatar-stage-dot" style="background:${stage.color}" title="${escapeHtml(stage.label)}"></span>
        </div>
        <div class="chat-row-body">
          <div class="chat-row-top">
            <span class="chat-phone-title">${escapeHtml(STORAGE.formatPhoneDisplay(c.phone))}</span>
            <span class="chat-time">${escapeHtml(formatWaListTime(c.updatedAt))}</span>
          </div>
          <div class="chat-preview-line">${c.name ? `<strong>${escapeHtml(c.name)}</strong> · ` : ""}${escapeHtml(preview)}</div>
          <div class="chat-tags-row">
            ${urgencyBadgeHtml}
            <span class="mini-tag is-proj">${escapeHtml(proj.name)}</span>
            <span class="mini-tag">${escapeHtml(stage.short)}</span>
            ${!ev.badge ? apptText : ""}
          </div>
        </div>
        <button class="chat-more-btn" data-open-lp="${escapeHtml(c.id)}" type="button" aria-label="Opciones del chat">⋮</button>
      </div>`;
    };

    let html = "";
    if (urgentClients.length) {
      html += `<div class="chats-section-label is-urgent">⚠️ Atención urgente / Seguimiento prioritario (${urgentClients.length})</div>`;
      html += urgentClients.map(renderRow).join("");
    }
    if (regularClients.length) {
      if (urgentClients.length) {
        html += `<div class="chats-section-label">💬 Recientes (${regularClients.length})</div>`;
      }
      html += regularClients.map(renderRow).join("");
    }

    container.innerHTML = html;
  }

  /* ==================== TAB 2: CRM GANTT EN TIEMPO REAL ==================== */

  function renderGanttView(evalData = null) {
    const { map } = evalData || evaluateAllClients();
    const now = new Date();
    const bogota = ALERTS.getBogotaNowParts(now);
    const todayStr = bogota.dateStr;

    const dayOffsets = [-2, -1, 0, 1, 2, 3, 4, 5];
    const days = dayOffsets.map((off) => {
      const ds = ALERTS.addDaysDateStr(todayStr, off);
      return {
        offset: off,
        dateStr: ds,
        label: off === 0 ? "HOY" : off === 1 ? "Mañana" : off === -1 ? "Ayer" : ALERTS.formatShortDateEs(ds),
        startMs: Date.parse(`${ds}T00:00:00-05:00`),
        endMs: Date.parse(`${ds}T23:59:59-05:00`)
      };
    });

    const windowStart = days[0].startMs;
    const windowEnd = days[days.length - 1].endMs;
    const windowSpan = windowEnd - windowStart;
    const nowPct = Math.max(0, Math.min(100, ((now.getTime() - windowStart) / windowSpan) * 100));

    const citasCount = appState.clients.filter((c) => c.stage === "cita_programada").length;
    const terrenoCount = appState.clients.filter((c) => c.stage === "visita_terreno").length;
    const prontoCount = appState.clients.filter((c) => c.stage === "pronto_cierre").length;

    const speedSamples = appState.clients
      .filter((c) => c.scheduledAt && c.visitedAt)
      .map((c) => Math.max(1, (Date.parse(c.visitedAt) - Date.parse(c.scheduledAt)) / 3600000));
    const avgSpeedTxt = speedSamples.length
      ? `${Math.round(speedSamples.reduce((a, b) => a + b, 0) / speedSamples.length)}h`
      : "<24h";

    $("ganttKpis").innerHTML = `
      <div class="gkpi is-orange"><strong>${citasCount}</strong><span>Citas prog.</span></div>
      <div class="gkpi"><strong>${terrenoCount}</strong><span>En terreno</span></div>
      <div class="gkpi is-green"><strong>${prontoCount}</strong><span>Pronto cierre</span></div>
      <div class="gkpi"><strong>${avgSpeedTxt}</strong><span>Vel. cita→visita</span></div>
    `;

    const list = appState.clients
      .filter((c) => (ganttFilter === "all" ? true : c.stage === ganttFilter))
      .sort((a, b) => {
        const ea = map.get(a.id);
        const eb = map.get(b.id);
        if (eb.score !== ea.score) return eb.score - ea.score;
        return getStageObj(a.stage).ganttOrder - getStageObj(b.stage).ganttOrder;
      });

    const headHtml = `<div class="gantt-days-head">
      <div class="gantt-head-cell sticky-col">Cliente (ID)</div>
      ${days
        .map((d) => `<div class="gantt-head-cell ${d.offset === 0 ? "is-today" : ""}">${escapeHtml(d.label)}</div>`)
        .join("")}
    </div>`;

    const rowsHtml = list.length
      ? list
          .map((c) => {
            const ev = map.get(c.id);
            const stage = getStageObj(c.stage);
            const proj = DATA.getProjectById(c.projectId);

            const startMs = Date.parse(c.createdAt || now.toISOString()) || now.getTime();
            const apptMs = ALERTS.getAppointmentTimestamp(c);
            let barStartMs = Math.max(windowStart, Math.min(windowEnd - 12 * 3600000, startMs));
            let barEndMs = apptMs
              ? Math.max(barStartMs + 16 * 3600000, apptMs + 6 * 3600000)
              : Math.max(barStartMs + 22 * 3600000, now.getTime() + 18 * 3600000);
            if (c.stage === "pronto_cierre" || c.stage === "visita_terreno") {
              barEndMs = Math.max(barEndMs, now.getTime() + 36 * 3600000);
            }
            barEndMs = Math.min(windowEnd, barEndMs);

            const leftPct = Math.max(1, ((barStartMs - windowStart) / windowSpan) * 100);
            const widthPct = Math.max(14, ((barEndMs - barStartMs) / windowSpan) * 100);
            const barColor = ev.level === "critical" ? "#dc2626" : ev.level === "urgent" ? "#ea580c" : stage.color;

            let apptMarkerHtml = "";
            if (apptMs && apptMs >= windowStart && apptMs <= windowEnd) {
              const apptPct = ((apptMs - windowStart) / windowSpan) * 100;
              apptMarkerHtml = `<span class="gantt-appt-marker" style="left:${apptPct.toFixed(1)}%;" title="Cita: ${escapeHtml(c.appointmentDate)} ${escapeHtml(c.appointmentSlot || "")}"></span>`;
            }

            const barLabel = ev.badge || `${stage.short}${c.appointmentSlot ? " · " + c.appointmentSlot : ""}`;

            return `<div class="gantt-row ${ev.colorClass}" data-gantt-client="${escapeHtml(c.id)}">
              <div class="gantt-client-cell">
                <span class="gantt-phone">${escapeHtml(STORAGE.formatPhoneDisplay(c.phone))}</span>
                <span class="gantt-sub">${escapeHtml(proj.name)} · ${escapeHtml(stage.short)}</span>
              </div>
              <div class="gantt-track">
                ${days.map((d) => `<div class="gantt-grid-col ${d.offset === 0 ? "is-today" : ""}"></div>`).join("")}
                <div class="gantt-now-line" style="left:${nowPct.toFixed(1)}%;"></div>
                <div class="gantt-bar" style="left:${leftPct.toFixed(1)}%;width:${Math.min(100 - leftPct, widthPct).toFixed(1)}%;background:${barColor};">
                  ${escapeHtml(barLabel)}
                </div>
                ${apptMarkerHtml}
              </div>
            </div>`;
          })
          .join("")
      : `<div class="empty-state"><strong>Sin clientes en esta etapa</strong></div>`;

    $("ganttTable").innerHTML = headHtml + rowsHtml;

    const hotClosers = appState.clients.filter((c) => c.stage === "pronto_cierre" || c.stage === "visita_terreno");
    $("hotClosersList").innerHTML = hotClosers.length
      ? hotClosers
          .map((c) => {
            const proj = DATA.getProjectById(c.projectId);
            const stage = getStageObj(c.stage);
            return `<div class="match-item" data-open-hot="${escapeHtml(c.id)}">
              <div>
                <strong style="font-family:var(--font-mono);">${escapeHtml(STORAGE.formatPhoneDisplay(c.phone))}</strong>
                <div class="hint">${c.name ? escapeHtml(c.name) + " · " : ""}${escapeHtml(proj.name)} · ${escapeHtml(stage.label)}</div>
              </div>
              <span class="mini-tag is-proj">Abrir chat ›</span>
            </div>`;
          })
          .join("")
      : `<div class="status-box">Cuando un cliente visite terreno, muévelo a <strong>Visita a terreno</strong> o <strong>Pronto de cierre</strong> para hacerle seguimiento estrecho aquí.</div>`;
  }

  /* ==================== TAB 3: NOTIFICACIONES INTERACTIVAS ==================== */

  function renderNotificationsView(evalData = null) {
    const { notifications } = evalData || evaluateAllClients();
    $("btnToggleSound").textContent = appState.soundEnabled ? "🔊 Sonido ON" : "🔇 Silencio";

    const listEl = $("notifList");
    if (!notifications.length) {
      listEl.innerHTML = `<div class="empty-state">
        <strong>🎉 Todo al día, ${escapeHtml(appState?.matrix?.advisorName || "Nathalia Ávila")}</strong>
        No hay citas sin confirmar ni clientes atrasados en este momento. Cuando se acerque una cita o haya un seguimiento urgente, sonará la campanita aquí.
      </div>`;
      return;
    }

    listEl.innerHTML = notifications
      .map((n) => {
        const actionsHtml = n.quickActions
          .map(
            (a) =>
              `<button class="notif-action-btn" type="button" data-notif-action="${escapeHtml(a.id)}" data-client-id="${escapeHtml(n.clientId)}" data-next-stage="${escapeHtml(a.nextStage || "")}" data-snooze="${a.snoozeHours || 0}" data-note="${escapeHtml(a.note || "")}" data-open-chat="${a.openChat ? "1" : ""}" data-open-rem="${a.openReminder ? "1" : ""}" data-open-sched="${a.openSchedule ? "1" : ""}" data-suggest-wa="${a.suggestWaReply ? "1" : ""}" data-clear-inbound="${a.clearInbound ? "1" : ""}" data-mark-resolved="${a.markResolved ? "1" : ""}">${escapeHtml(a.label)}</button>`
          )
          .join("");

        return `<article class="notif-card ${n.severity === "critical" ? "is-critical" : ""}">
          <div class="notif-card-head">
            <span class="notif-tag">${n.severity === "critical" ? "🔴" : "🟠"} ${escapeHtml(n.tag)}</span>
            <button class="btn" type="button" data-open-notif-chat="${escapeHtml(n.clientId)}" style="padding:4px 9px;font-size:0.72rem;">Abrir chat ›</button>
          </div>
          <div class="notif-question">${escapeHtml(n.question)}</div>
          <div class="notif-quick-btns">${actionsHtml}</div>
          <form class="notif-reply-form" data-notif-reply-form="${escapeHtml(n.clientId)}">
            <input type="text" placeholder="Responde rápido (ej: ya vino, confirmó 4pm, separó)..." />
            <button type="submit">Registrar</button>
          </form>
        </article>`;
      })
      .join("");
  }

  function updateBottomBadges(evalData) {
    const { map, notifications } = evalData;
    const urgentChats = appState.clients.filter((c) => map.get(c.id).level !== "normal").length;
    const citasYProntos = appState.clients.filter((c) =>
      ["cita_programada", "visita_terreno", "pronto_cierre"].includes(c.stage)
    ).length;

    const bChats = $("badgeChatsCount");
    bChats.style.display = urgentChats > 0 ? "inline-flex" : "none";
    bChats.textContent = String(urgentChats);
    bChats.classList.toggle("nav-badge-red", urgentChats > 0);

    const bGantt = $("badgeGanttCount");
    bGantt.style.display = citasYProntos > 0 ? "inline-flex" : "none";
    bGantt.textContent = String(citasYProntos);

    const bNotif = $("badgeNotifCount");
    bNotif.style.display = notifications.length > 0 ? "inline-flex" : "none";
    bNotif.textContent = String(notifications.length);
  }

  function renderAllMainViews() {
    const evalData = evaluateAllClients();
    updateBottomBadges(evalData);
    renderChatsList(evalData);
    if (activeTab === "gantt") renderGanttView(evalData);
    if (activeTab === "notifs") renderNotificationsView(evalData);
    updateAiPill();
  }

  /* ==================== AUDIO EN CHAT Y ETAPA RESUELTO ==================== */

  function resolveAudioSrc(rawUrl) {
    if (!rawUrl) return "";
    if (rawUrl.startsWith("data:") || /^https?:\/\//i.test(rawUrl)) return rawUrl;
    if (rawUrl.startsWith("/api/bridge/audio/")) {
      const base = cloudHealth.platform === "local-bridge" ? cloudHealth.baseUrl || "" : localBridgeUrl;
      return `${base}${rawUrl}`;
    }
    return rawUrl;
  }

  function renderAudioPlayerHtml(m) {
    if (!m.audioUrl && !m.audioDataUrl && !m.isAudio) return "";
    const src = resolveAudioSrc(m.audioUrl || m.audioDataUrl || "");
    const hasTranscript = String(m.text || "").includes("[Audio transcrito]");
    const canTranscribe = Boolean(m.audioDataUrl || m.audioUrl);
    return `<div class="audio-bubble-box">
      ${src ? `<audio controls preload="none" src="${escapeHtml(src)}"></audio>` : `<div class="hint">🎙️ Audio disponible en el PC del puente local.</div>`}
      <div class="audio-bubble-meta">
        <span class="hint">${m.audioEngine ? `🎙️ ${escapeHtml(m.audioEngine)}` : "🎙️ Nota de voz"}</span>
        ${canTranscribe ? `<button class="btn-transcribe-audio" type="button" data-transcribe-msg="${escapeHtml(m.id)}">${hasTranscript ? "🔄 Re-transcribir" : "📝 Transcribir audio"}</button>` : ""}
      </div>
    </div>`;
  }

  function markClientResolved(clientId, msgId = null) {
    const client = getClientById(clientId);
    if (!client) return;
    const nowIso = new Date().toISOString();
    const msgs = client.messages || [];

    // Marcar la sugerencia específica (o la última sugerencia del asistente) como enviada/resuelta
    const targetMsg = msgId
      ? msgs.find((m) => m.id === msgId && m.role === "assistant")
      : [...msgs].reverse().find((m) => m.role === "assistant");
    if (targetMsg) {
      targetMsg.resolved = true;
      targetMsg.resolvedAt = nowIso;
    }

    client.stage = "resuelto";
    client.lastResolvedAt = nowIso;
    client.pendingWaInbound = null;
    client.alertSnoozedUntil = null;
    client.updatedAt = nowIso;

    const alreadyLogged = msgs.length && msgs[msgs.length - 1].role === "feedback" && String(msgs[msgs.length - 1].text || "").includes("Resuelto:");
    if (!alreadyLogged) {
      msgs.push({
        id: `msg_${Date.now()}_res`,
        role: "feedback",
        text: "✅ Resuelto: sugerencia enviada al cliente en WhatsApp.",
        createdAt: nowIso
      });
    }

    persist();
    renderAllMainViews();
    if (openChatClientId === client.id) renderChatView();
    showToast(`✅ ${STORAGE.formatPhoneDisplay(client.phone)} marcado como Resuelto (sugerencia enviada).`);
  }

  async function transcribeMessageAudio(clientId, msgId, triggerBtn = null) {
    const client = getClientById(clientId);
    if (!client) return;
    const msg = (client.messages || []).find((m) => m.id === msgId);
    if (!msg) return;

    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.textContent = "⏳ Transcribiendo...";
    }
    try {
      let dataUrl = msg.audioDataUrl || "";
      if (!dataUrl && msg.audioUrl) {
        const resp = await fetch(resolveAudioSrc(msg.audioUrl));
        if (resp.ok) {
          const blob = await resp.blob();
          dataUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ""));
            reader.onerror = reject;
            reader.readAsDataURL(blob);
          });
        }
      }
      const bridgeBase = cloudHealth.platform === "local-bridge" ? cloudHealth.baseUrl || "" : null;
      const res = await ENGINE.transcribeAudio({
        audioDataUrl: dataUrl,
        mimeType: msg.audioMime || "audio/ogg",
        aiConfig,
        bridgeBase,
        cloudflareAvailable: cloudHealth.ai
      });
      if (res.ok && res.transcript) {
        msg.text = `🎙️ [Audio transcrito]: ${res.transcript}`;
        msg.audioEngine = res.engine || msg.audioEngine;
        if (res.audioUrl && !msg.audioUrl) msg.audioUrl = res.audioUrl;
        client.updatedAt = new Date().toISOString();
        persist();
        renderChatView();
        renderAllMainViews();
        showToast(`🎙️ Audio transcrito (${res.engine}).`);
      } else {
        showToast(res.error || "No se pudo transcribir el audio todavía.");
      }
    } catch (err) {
      showToast(`Error transcribiendo audio: ${err.message}`);
    } finally {
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.textContent = "📝 Transcribir audio";
      }
    }
  }

  /* ==================== VISTA CHAT PANTALLA COMPLETA ==================== */

  function renderChatView() {
    const client = getClientById(openChatClientId);
    if (!client) return;

    const proj = DATA.getProjectById(client.projectId);
    const stage = getStageObj(client.stage);
    const ev = ALERTS.evaluateClient(client, new Date());

    $("chatHeaderAvatar").textContent = (client.phone || "00").slice(-2);
    $("chatHeaderPhone").textContent = STORAGE.formatPhoneDisplay(client.phone);
    $("chatHeaderSub").textContent = `${client.name ? client.name + " · " : ""}${proj.name} · ${stage.short}`;
    $("btnChatOpenWa").href = STORAGE.buildWhatsAppUrl(client.phone);

    const apptLabel = client.appointmentDate
      ? `${ALERTS.formatShortDateEs(client.appointmentDate)}${client.appointmentSlot ? " " + client.appointmentSlot : ""}`
      : "Programar cita";
    const transportMap = {
      empresa: "🚗 Vehículo empresa",
      propio: "🚙 Vehículo propio",
      oficina: "🏢 Oficina",
      llamada: "📞 Llamada",
      por_definir: "🚗 Transporte"
    };

    $("chatContextStrip").innerHTML = `
      <button class="ctx-chip" data-open-cinfo="1" type="button">🏡 ${escapeHtml(proj.name)}</button>
      <button class="ctx-chip ${ev.level === "critical" ? "is-red" : ev.level === "urgent" ? "is-orange" : ""}" data-open-cinfo="1" type="button">● ${escapeHtml(stage.short)}</button>
      <button class="ctx-chip ${ev.level === "critical" ? "is-red" : ""}" data-open-cinfo="1" type="button">📅 ${escapeHtml(apptLabel)}</button>
      <button class="ctx-chip" data-open-cinfo="1" type="button">${transportMap[client.transport || "por_definir"]}</button>
    `;

    const msgContainer = $("chatMessages");
    const msgs = client.messages || [];

    if (!msgs.length && !isGenerating) {
      msgContainer.innerHTML = `<div class="chat-system-pill">
        🔒 Memoria iniciada para <strong>${escapeHtml(STORAGE.formatPhoneDisplay(client.phone))}</strong> (${escapeHtml(proj.name)}).<br/>
        Sube un archivo <code>.txt</code>, <code>.zip</code>, <code>.rar</code>, audios de voz o capturas con <b>📎</b> para cargar el historial sin responder aún, o escribe directamente para recibir tus opciones.
      </div>`;
      return;
    }

    let html = msgs
      .map((m) => {
        if (m.role === "system_notice") {
          return `<div class="chat-system-pill">${escapeHtml(m.text)}</div>`;
        }

        if (m.role === "history_client") {
          return `<article class="bubble-history-client">
            <div class="bubble-label" style="color:#334155;">
              <span>📥 Historial · ${escapeHtml(m.senderLabel || "Cliente")}</span>
              <span>${escapeHtml(formatWaListTime(m.createdAt))}</span>
            </div>
            <div class="bubble-text">${escapeHtml(m.text)}</div>
            ${renderAudioPlayerHtml(m)}
          </article>`;
        }

        if (m.role === "history_advisor") {
          return `<article class="bubble-history-advisor">
            <div class="bubble-label">
              <span>📤 Historial · ${escapeHtml(m.senderLabel || "Tú")}</span>
              <span>${escapeHtml(formatWaListTime(m.createdAt))}</span>
            </div>
            <div class="bubble-text">${escapeHtml(m.text)}</div>
            ${renderAudioPlayerHtml(m)}
          </article>`;
        }

        if (m.role === "context" || m.role === "context_image") {
          return `<article class="bubble-context-doc">
            <div class="bubble-label" style="color:#92400e;">
              <span>📚 Contexto cargado · ${escapeHtml(m.senderLabel || m.importedFrom || "Memoria")}</span>
              <span>${escapeHtml(formatWaListTime(m.createdAt))}</span>
            </div>
            ${m.text ? `<div class="bubble-text">${escapeHtml(m.text)}</div>` : ""}
            ${m.imageDataUrl ? `<img class="bubble-img" src="${m.imageDataUrl}" data-lightbox="${m.imageDataUrl}" alt="Captura de contexto" />` : m.hadImage ? `<div class="hint">[Captura previa en memoria]</div>` : ""}
            ${renderAudioPlayerHtml(m)}
          </article>`;
        }

        if (m.role === "client" || m.role === "feedback") {
          const isFb = m.role === "feedback";
          return `<article class="bubble-out ${isFb ? "is-feedback" : ""}">
            <div class="bubble-label">
              <span>${isFb ? "🧠 Registro de avance" : m.isAudio ? "🎙️ Audio del cliente" : "📩 Cliente / Encaje"}</span>
              <span>${escapeHtml(formatWaListTime(m.createdAt))}</span>
            </div>
            ${m.text ? `<div class="bubble-text">${escapeHtml(m.text)}</div>` : ""}
            ${m.imageDataUrl ? `<img class="bubble-img" src="${m.imageDataUrl}" data-lightbox="${m.imageDataUrl}" alt="Captura de chat" />` : m.hadImage ? `<div class="hint">[Captura previa]</div>` : ""}
            ${renderAudioPlayerHtml(m)}
          </article>`;
        }

        // Burbuja del Asistente
        const activeBTab = bubbleTabState[m.id] || (m.mode === "reminder" ? "rem" : "opt1");
        let bodyHtml = "";
        let copyText = m.option1 || "";
        let copyLabel = "📋 Copiar Opción 1";
        let copyOptNum = 1;

        const analysisHtml = m.aiAnalysis
          ? `<div class="ai-analysis-box ${m.isRealAI ? "" : "is-template"}">
              <strong>${m.isRealAI ? "🧠 Análisis IA:" : m.autoGenerated ? "⚡ Próximo paso automático:" : "⚡ Modo local:"}</strong> ${escapeHtml(m.aiAnalysis)}
              ${!m.isRealAI && !m.autoGenerated ? ` <button type="button" data-open-ai-from-bubble="1" style="border:none;background:#d97706;color:#fff;border-radius:999px;padding:2px 8px;font-size:0.68rem;font-weight:700;cursor:pointer;margin-left:4px;">Activar IA real</button>` : ""}
            </div>`
          : "";

        if (activeBTab === "opt1") {
          copyText = m.option1 || "";
          copyLabel = "📋 Copiar Opción 1";
          copyOptNum = 1;
          const q = ENGINE.analyzeQuoteRule(copyText);
          bodyHtml = `${analysisHtml}
            <div class="bubble-tech-meta">
              <span class="tech-pill">${escapeHtml(m.closingTechnique1 || "Cierre")}</span>
              <span class="hint">${escapeHtml(m.engineUsed || "Asistente")}${q.longLines ? ` · &gt; ${q.quotedLongLines}/${q.longLines}` : ""}</span>
            </div>
            <div class="wa-copy-render">${renderWhatsAppHtml(copyText)}</div>`;
        } else if (activeBTab === "opt2") {
          copyText = m.option2 || "";
          copyLabel = "📋 Copiar Opción 2";
          copyOptNum = 2;
          const q = ENGINE.analyzeQuoteRule(copyText);
          bodyHtml = `${analysisHtml}
            <div class="bubble-tech-meta">
              <span class="tech-pill">${escapeHtml(m.closingTechnique2 || "Cierre alternativo")}</span>
              <span class="hint">${escapeHtml(m.engineUsed || "Asistente")}${q.longLines ? ` · &gt; ${q.quotedLongLines}/${q.longLines}` : ""}</span>
            </div>
            <div class="wa-copy-render">${renderWhatsAppHtml(copyText)}</div>`;
        } else if (activeBTab === "rem") {
          copyText = m.reminder || "";
          copyLabel = "📋 Copiar Recordación";
          copyOptNum = 0;
          bodyHtml = `<div class="bubble-tech-meta">
              <span class="tech-pill">🔔 Recordación de cita + compromiso</span>
            </div>
            <div class="wa-copy-render">${renderWhatsAppHtml(copyText)}</div>`;
        } else {
          copyText = m.option1 || "";
          copyLabel = "📋 Copiar Opción 1";
          copyOptNum = 1;
          const recs = (m.graphicRecommendations || []).map((r) => `<li>${escapeHtml(r)}</li>`).join("");
          const links = [];
          if (proj.media?.planoPdf) links.push(`<a class="resource-chip" href="${escapeHtml(proj.media.planoPdf)}" target="_blank" rel="noopener">📐 Plano PDF</a>`);
          if (proj.media?.fotosAereas?.[0]) links.push(`<a class="resource-chip" href="${escapeHtml(proj.media.fotosAereas[0])}" target="_blank" rel="noopener">🚁 Foto aérea</a>`);
          if (proj.media?.vista360?.[0]?.startsWith("http")) links.push(`<a class="resource-chip" href="${escapeHtml(proj.media.vista360[0])}" target="_blank" rel="noopener">🌐 360°</a>`);
          if (proj.mapsUrl) links.push(`<a class="resource-chip" href="${escapeHtml(proj.mapsUrl)}" target="_blank" rel="noopener">📍 GPS</a>`);
          links.push(`<a class="resource-chip" href="${escapeHtml(DATA.GROKME_BASE)}" target="_blank" rel="noopener">🎓 grok.me</a>`);

          const grokTipText = Array.isArray(m.grokmeTips) ? m.grokmeTips.join(" · ") : m.grokmeTips || "";
          bodyHtml = `<ul style="margin:0 0 8px;padding-left:18px;font-size:0.8rem;color:var(--ink-soft);">${recs}</ul>
            <div class="status-box ok" style="margin-bottom:8px;font-size:0.76rem;"><strong>📌 capacitacion.grok.me:</strong> ${escapeHtml(grokTipText)}</div>
            ${m.tacticalNote ? `<div class="hint" style="margin-bottom:8px;"><strong>🎯 Nota:</strong> ${escapeHtml(m.tacticalNote)}</div>` : ""}
            <div class="resource-chips">${links.join("")}</div>`;
        }

        const waDirectHref = STORAGE.buildWhatsAppUrl(client.phone, copyText);
        const outcomes = [
          { id: "respondio", label: "Respondió" },
          { id: "agendo", label: "Agendó cita" },
          { id: "asistio", label: "Fue a terreno" },
          { id: "cerro", label: "Cerró 🏆" },
          { id: "objecion", label: "Objeción" }
        ];

        return `<article class="bubble-in" data-msg-id="${escapeHtml(m.id)}">
          ${m.resolved ? `<div class="resolved-banner"><span>✅ Resuelto · Sugerencia marcada como enviada al cliente</span><span>${escapeHtml(formatWaListTime(m.resolvedAt))}</span></div>` : ""}
          ${m.fallbackWarning ? `<div style="background:#fef3c7;color:#92400e;font-size:0.73rem;padding:6px 10px;">⚠️ ${escapeHtml(m.fallbackWarning)}</div>` : ""}
          <div class="bubble-in-tabs">
            <button class="btab ${activeBTab === "opt1" ? "active" : ""}" data-btab="opt1" data-msg-id="${escapeHtml(m.id)}" type="button">Opción 1${m.usedOption === 1 ? " ✓" : ""}</button>
            <button class="btab ${activeBTab === "opt2" ? "active" : ""}" data-btab="opt2" data-msg-id="${escapeHtml(m.id)}" type="button">Opción 2${m.usedOption === 2 ? " ✓" : ""}</button>
            <button class="btab ${activeBTab === "rem" ? "active" : ""}" data-btab="rem" data-msg-id="${escapeHtml(m.id)}" type="button">🔔 Recordación</button>
            <button class="btab ${activeBTab === "graf" ? "active" : ""}" data-btab="graf" data-msg-id="${escapeHtml(m.id)}" type="button">🎨 Gráficos</button>
          </div>
          <div class="bubble-in-body">${bodyHtml}</div>
          <div class="bubble-copy-bar">
            <button class="btn-copy-main" data-copy-msg="${escapeHtml(m.id)}" data-copy-opt="${copyOptNum}" type="button">${copyLabel}</button>
            <button class="btn-resolve-main ${m.resolved ? "is-resolved" : ""}" data-resolve-msg="${escapeHtml(m.id)}" type="button">${m.resolved ? "✅ Resuelto" : "✅ Marcar Resuelto"}</button>
            <a class="btn-wa-send" href="${escapeHtml(waDirectHref)}" target="_blank" rel="noopener">WA ↗</a>
          </div>
          <div class="bubble-outcomes">
            ${outcomes
              .map(
                (o) =>
                  `<button class="out-pill ${m.outcome === o.id ? "active" : ""}" data-set-outcome="${o.id}" data-msg-id="${escapeHtml(m.id)}" type="button">${o.label}</button>`
              )
              .join("")}
          </div>
        </article>`;
      })
      .join("");

    if (isGenerating) {
      const label = ENGINE.hasRealAiConfigured(aiConfig, cloudHealth.ai)
        ? `Analizando historial (${msgs.length} msgs) con ${getEffectiveEngineLabel()}`
        : "Preparando respuesta desde memoria";
      html += `<div class="ai-thinking-bubble">
        <span>🧠 ${escapeHtml(label)}</span>
        <span class="typing-dots"><i></i><i></i><i></i></span>
      </div>`;
    }

    msgContainer.innerHTML = html;
    msgContainer.scrollTop = msgContainer.scrollHeight;
  }

  /* ==================== IMPORTAR CONTEXTO EN CLIENTE (SIN RESPUESTA AUTOMÁTICA) ==================== */

  async function importContextIntoClient(client, files, rawPastedText) {
    const advisorName = appState.matrix.advisorName || "Nathalia Ávila";
    let addedTextMsgs = 0;
    let addedImgs = 0;
    const warnings = [];
    const sources = [];

    if (files && files.length) {
      const res = await IMPORTER.processFiles(files, advisorName);
      if (res.messages.length) {
        client.messages.push(...res.messages);
        addedTextMsgs += res.textMessageCount;
        addedImgs += res.imageCount;
      }
      if (res.processedNames.length) sources.push(...res.processedNames);
      if (res.warnings.length) warnings.push(...res.warnings);
      if (!client.name && res.detectedClientName) client.name = res.detectedClientName;
      if (res.detectedProjectId) client.projectId = res.detectedProjectId;
    }

    if (rawPastedText && rawPastedText.trim()) {
      const parsed = IMPORTER.parseWhatsAppText(rawPastedText, advisorName, "Texto pegado");
      if (parsed.messages.length) {
        client.messages.push(...parsed.messages);
        addedTextMsgs += parsed.messages.length;
        sources.push(parsed.format === "whatsapp" ? "Historial pegado" : "Notas de contexto");
      }
      if (!client.name && parsed.detectedClientName) client.name = parsed.detectedClientName;
      const proj = DATA.detectProjectFromText(parsed.fullCorpus, null);
      if (proj) client.projectId = proj.id;
    }

    if (addedTextMsgs > 0 || addedImgs > 0) {
      const summaryParts = [];
      if (addedTextMsgs > 0) summaryParts.push(`${addedTextMsgs} mensajes`);
      if (addedImgs > 0) summaryParts.push(`${addedImgs} capturas`);
      const nowIso = new Date().toISOString();
      client.messages.push({
        id: `sys_${Date.now()}`,
        role: "system_notice",
        text: `📚 Contexto guardado en memoria (${summaryParts.join(" y ")}${sources.length ? " · " + sources.join(", ") : ""}). Sin respuesta automática — escribe cuando quieras que analice y te responda.`,
        createdAt: nowIso
      });
      client.updatedAt = nowIso;
    }

    return { addedTextMsgs, addedImgs, warnings };
  }

  /* ==================== ENVIAR MENSAJE / SOLO CONTEXTO EN CHAT ==================== */

  function setComposerMode(mode) {
    chatSendMode = mode === "context" ? "context" : "reply";
    document.querySelectorAll("[data-cmode]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.cmode === chatSendMode);
    });
    const ta = $("inputChatComposer");
    const sendBtn = $("btnChatSend");
    if (chatSendMode === "context") {
      ta.placeholder = "Pega historial o contexto (se guarda sin responder)...";
      sendBtn.textContent = "📥";
      sendBtn.style.background = "#b45309";
    } else {
      ta.placeholder = "Escribe o pega captura...";
      sendBtn.textContent = "➤";
      sendBtn.style.background = "";
    }
  }

  async function sendInActiveChat(overrideText = null, forcedMode = null) {
    if (isGenerating) return;
    const client = getClientById(openChatClientId);
    if (!client) return;

    const inputEl = $("inputChatComposer");
    const rawText = overrideText !== null ? overrideText : inputEl.value.trim();

    // Modo SOLO CARGAR CONTEXTO (sin responder)
    if (forcedMode === "context" || (!forcedMode && chatSendMode === "context")) {
      if (!rawText && !stagedChatImages.length) {
        showToast("Escribe texto, pega historial o adjunta capturas/.txt/.zip/.rar.");
        return;
      }

      const imgsToSave = [...stagedChatImages];
      inputEl.value = "";
      inputEl.style.height = "auto";
      clearStagedImages();

      const nowIso = new Date().toISOString();
      let addedImgs = 0;
      for (const im of imgsToSave) {
        addedImgs++;
        client.messages.push({
          id: `ctx_img_${Date.now()}_${addedImgs}`,
          role: "context_image",
          senderLabel: im.name || "Captura",
          text: `Captura de contexto (${im.name || "imagen"})`,
          imageDataUrl: im.dataUrl,
          createdAt: nowIso
        });
      }

      let addedTxt = 0;
      if (rawText) {
        const parsed = IMPORTER.parseWhatsAppText(rawText, appState.matrix.advisorName || "Nathalia Ávila", "Contexto manual");
        if (parsed.messages.length) {
          client.messages.push(...parsed.messages);
          addedTxt += parsed.messages.length;
          if (!client.name && parsed.detectedClientName) client.name = parsed.detectedClientName;
          const proj = DATA.detectProjectFromText(parsed.fullCorpus, null);
          if (proj) client.projectId = proj.id;
        }
      }

      client.messages.push({
        id: `sys_${Date.now()}`,
        role: "system_notice",
        text: `📚 Contexto agregado a la memoria (${addedTxt} mensajes, ${addedImgs} capturas). Sin respuesta automática.`,
        createdAt: new Date().toISOString()
      });
      client.updatedAt = new Date().toISOString();
      persist();
      renderChatView();
      renderAllMainViews();
      // Cambia automáticamente a modo Responder para el siguiente mensaje
      setComposerMode("reply");
      showToast("📥 Contexto guardado sin responder. Ya puedes pedir respuesta.");
      return;
    }

    // Modo RESPONDER (IA)
    const isSuggestInbound = forcedMode === "suggest_inbound";
    const mode = isSuggestInbound ? "client" : forcedMode || "client";
    let effectiveInput = rawText;

    if (isSuggestInbound) {
      if (!effectiveInput) {
        const lastInbound = [...(client.messages || [])]
          .reverse()
          .find((m) => m.role === "client" || m.role === "context_client" || m.role === "history_client");
        effectiveInput =
          client.pendingWaInbound?.text ||
          lastInbound?.text ||
          "Analiza el último mensaje del cliente y genera la mejor respuesta y siguiente paso.";
      }
    } else if (!effectiveInput && !stagedChatImages.length && mode !== "reminder") {
      // Si el cliente YA tiene contexto cargado, permite pedir análisis del historial con 1 toque
      if (client.messages.length > 0) {
        return sendInActiveChat(null, "suggest_inbound");
      }
      showToast("Escribe lo que habló el cliente o adjunta una captura.");
      inputEl.focus();
      return;
    }

    if (effectiveInput) {
      const detected = DATA.detectProjectFromText(effectiveInput, null);
      if (detected) client.projectId = detected.id;
    }

    const firstImg = stagedChatImages[0]?.dataUrl || null;
    const extraImgs = stagedChatImages.slice(1);
    const nowIso = new Date().toISOString();

    for (const extra of extraImgs) {
      client.messages.push({
        id: `ctx_img_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        role: "context_image",
        senderLabel: extra.name || "Captura",
        text: `Captura adjunta (${extra.name || "imagen"})`,
        imageDataUrl: extra.dataUrl,
        createdAt: nowIso
      });
    }

    if (!isSuggestInbound && (mode !== "reminder" || effectiveInput || firstImg)) {
      client.messages.push({
        id: `msg_${Date.now()}_u`,
        role: mode === "feedback" ? "feedback" : "client",
        text: effectiveInput || (mode === "reminder" ? "Generar recordación de cita." : ""),
        imageDataUrl: firstImg,
        createdAt: nowIso
      });
    }

    client.pendingWaInbound = null;
    inputEl.value = "";
    inputEl.style.height = "auto";
    clearStagedImages();
    client.updatedAt = nowIso;
    persist();

    isGenerating = true;
    $("btnChatSend").disabled = true;
    $("btnChatSend").textContent = "…";
    renderChatView();

    try {
      const proj = DATA.getProjectById(client.projectId);
      const res = await ENGINE.generate({
        client,
        project: proj,
        matrix: appState.matrix,
        aiConfig,
        userInput: effectiveInput,
        mode,
        imageDataUrl: firstImg,
        allClients: appState.clients,
        cloudflareAvailable: cloudHealth.ai,
        serverApiBase: getSyncApiBase()
      });

      const msgId = `msg_${Date.now()}_a`;
      client.messages.push({
        id: msgId,
        role: "assistant",
        mode,
        isRealAI: res.isRealAI,
        aiAnalysis: res.aiAnalysis || "",
        engineUsed: res.engineUsed,
        fallbackWarning: res.fallbackWarning || "",
        option1: res.option1,
        closingTechnique1: res.closingTechnique1,
        option2: res.option2,
        closingTechnique2: res.closingTechnique2,
        reminder: res.reminder,
        graphicRecommendations: res.graphicRecommendations,
        grokmeTips: res.grokmeTips,
        tacticalNote: res.tacticalNote,
        usedOption: null,
        outcome: null,
        feedbackNote: "",
        createdAt: new Date().toISOString()
      });

      if (mode === "reminder") bubbleTabState[msgId] = "rem";
      if (res.suggestedStage === "cita_programada" && client.stage === "contacto") {
        client.stage = "cita_programada";
      }
      client.updatedAt = new Date().toISOString();
      persist();
    } catch (err) {
      showToast(`Error: ${err.message}`);
    } finally {
      isGenerating = false;
      $("btnChatSend").disabled = false;
      $("btnChatSend").textContent = chatSendMode === "context" ? "📥" : "➤";
      renderChatView();
      renderAllMainViews();
    }
  }

  /* ==================== ARCHIVOS Y CAPTURAS EN CHAT ==================== */

  function renderStagedImagesBar() {
    const strip = $("stagedImgStrip");
    if (!stagedChatImages.length) {
      strip.style.display = "none";
      $("stagedImgPreview").removeAttribute("src");
      return;
    }
    $("stagedImgPreview").src = stagedChatImages[0].dataUrl;
    $("stagedImgTitle").textContent =
      stagedChatImages.length === 1
        ? `1 captura lista (${stagedChatImages[0].name || "imagen"})`
        : `${stagedChatImages.length} capturas listas`;
    strip.style.display = "flex";
  }

  async function handleChatFilesSelected(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const client = getClientById(openChatClientId);
    if (!client) return;

    const docOrAudioFiles = files.filter(
      (f) =>
        /\.(txt|zip|rar|md|csv|log|json|ogg|opus|mp3|wav|m4a|aac|webm)$/i.test(f.name) ||
        f.type.startsWith("text/") ||
        f.type.startsWith("audio/")
    );
    const imgFiles = files.filter((f) => f.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name));

    // Documentos (.txt, .zip, .rar) y audios se importan al historial (y los audios intentan transcribirse)
    if (docOrAudioFiles.length > 0) {
      showToast("📂 Procesando archivo(s) / audios...");
      const prevLen = (client.messages || []).length;
      const result = await importContextIntoClient(client, files, "");
      persist();
      renderChatView();
      renderAllMainViews();

      // Auto-transcribir notas de voz recién adjuntadas si hay puente PC / Whisper / Gemini
      const newlyAddedAudios = (client.messages || []).slice(prevLen).filter((m) => m.isAudio && m.audioDataUrl);
      for (const audMsg of newlyAddedAudios) {
        await transcribeMessageAudio(client.id, audMsg.id);
      }

      if (result.warnings.length) {
        showToast(result.warnings[0]);
      } else {
        showToast(`📚 Historial cargado (${result.addedTextMsgs} msgs, ${result.addedImgs} cap., ${newlyAddedAudios.length} audios).`);
      }
      return;
    }

    // Imágenes / capturas: si está en modo contexto o sube varias (>1), las guarda o prepara
    for (const imgFile of imgFiles.slice(0, 6)) {
      try {
        const dataUrl = await STORAGE.compressImageFile(imgFile);
        stagedChatImages.push({ name: imgFile.name || "captura.jpg", dataUrl });
      } catch {
        // ignore
      }
    }
    renderStagedImagesBar();
    showToast(`${stagedChatImages.length} captura(s) lista(s).`);
  }

  function clearStagedImages() {
    stagedChatImages = [];
    renderStagedImagesBar();
    $("inputChatScreenshot").value = "";
  }

  /* ==================== BUSCADOR / CREADOR (+) CON CARGA DE DOCUMENTOS ==================== */

  function populateProjectSelect(el, selectedId = "shalom") {
    el.innerHTML = DATA.PROJECTS.map(
      (p) =>
        `<option value="${escapeHtml(p.id)}" ${p.id === selectedId ? "selected" : ""}>${p.featured ? "★ " : ""}${p.num} · ${escapeHtml(p.name)}</option>`
    ).join("");
  }

  function populateStageSelect(el, selectedId = "contacto") {
    el.innerHTML = DATA.STAGES.map(
      (s) => `<option value="${escapeHtml(s.id)}" ${s.id === selectedId ? "selected" : ""}>${escapeHtml(s.label)}</option>`
    ).join("");
  }

  function renderStagedLeadFiles() {
    const box = $("stagedLeadFilesList");
    if (!stagedNewLeadFiles.length) {
      box.innerHTML = "";
      return;
    }
    box.innerHTML = stagedNewLeadFiles
      .map(
        (f, i) =>
          `<span class="staged-file-chip">📄 ${escapeHtml(f.name)} <button type="button" data-rm-lead-file="${i}" style="border:none;background:none;cursor:pointer;font-weight:800;color:inherit;">✕</button></span>`
      )
      .join("");
  }

  function openAddOrFindSheet() {
    populateProjectSelect($("selectNewClientProject"), "shalom");
    $("inputPhoneFindOrCreate").value = "";
    $("inputNewClientName").value = "";
    $("inputNewClientMsg").value = "";
    stagedNewLeadFiles = [];
    $("inputNewLeadFiles").value = "";
    renderStagedLeadFiles();
    updatePhoneMatches("");
    openSheet("sheetAddOrFind");
    setTimeout(() => $("inputPhoneFindOrCreate").focus(), 80);
  }

  function updatePhoneMatches(rawVal) {
    const norm = STORAGE.normalizePhoneId(rawVal);
    const matchesBox = $("phoneLiveMatches");
    const extraFields = $("newClientExtraFields");
    const submitBtn = $("btnSubmitPhone");

    if (!norm) {
      matchesBox.innerHTML = "";
      extraFields.style.display = "flex";
      submitBtn.textContent = "＋ Crear y abrir chat";
      return;
    }

    const exact = appState.clients.find((c) => c.id === norm);
    const partials = appState.clients.filter((c) => c.phone.includes(norm)).slice(0, 4);

    if (exact) {
      extraFields.style.display = "none";
      submitBtn.textContent = `💬 Abrir chat existente (${STORAGE.formatPhoneDisplay(exact.phone)})`;
    } else {
      extraFields.style.display = "flex";
      submitBtn.textContent = `＋ Crear chat ${STORAGE.formatPhoneDisplay(norm)}`;
    }

    matchesBox.innerHTML = partials
      .map((c) => {
        const proj = DATA.getProjectById(c.projectId);
        const st = getStageObj(c.stage);
        return `<button class="match-item" type="button" data-jump-client="${escapeHtml(c.id)}">
          <div>
            <strong style="font-family:var(--font-mono);">📱 ${escapeHtml(STORAGE.formatPhoneDisplay(c.phone))}</strong>
            <div class="hint">${c.name ? escapeHtml(c.name) + " · " : ""}${escapeHtml(proj.name)} · ${escapeHtml(st.short)}</div>
          </div>
          <span class="mini-tag is-proj">Abrir ›</span>
        </button>`;
      })
      .join("");
  }

  /* ==================== SHEET LONG-PRESS / FICHA / HERRAMIENTAS ==================== */

  function openLongPressSheet(clientId) {
    const client = getClientById(clientId);
    if (!client) return;
    longPressClientId = client.id;
    if (navigator.vibrate) navigator.vibrate(25);

    $("titleLongPress").textContent = `📱 ${STORAGE.formatPhoneDisplay(client.phone)}`;
    $("lpApptDate").value = client.appointmentDate || ALERTS.getBogotaNowParts(new Date()).dateStr;
    $("lpApptSlot").value = client.appointmentSlot || "4:00 p.m.";
    $("btnLpWhatsApp").href = STORAGE.buildWhatsAppUrl(client.phone);

    $("lpStageGrid").innerHTML = DATA.STAGES.map(
      (s) => `<button class="stage-pick-btn ${client.stage === s.id ? "active" : ""}" data-lp-stage="${escapeHtml(s.id)}" type="button">
        <span style="width:10px;height:10px;border-radius:50%;background:${s.color};flex-shrink:0;"></span>
        <span>${escapeHtml(s.label)}</span>
      </button>`
    ).join("");

    openSheet("sheetLongPress");
  }

  function openClientInfoSheet() {
    const client = getClientById(openChatClientId);
    if (!client) return;
    const proj = DATA.getProjectById(client.projectId);

    $("titleClientInfo").textContent = `📱 ${STORAGE.formatPhoneDisplay(client.phone)}`;
    $("ciName").value = client.name || "";
    populateProjectSelect($("ciProject"), client.projectId || "shalom");
    populateStageSelect($("ciStage"), client.stage || "contacto");
    $("ciTransport").value = client.transport || "por_definir";
    $("ciApptDate").value = client.appointmentDate || "";
    $("ciApptSlot").value = client.appointmentSlot || "";
    $("ciNotes").value = client.notes || "";

    const offersHtml = (proj.ofertas || [])
      .map((o) => `<div>• <strong>${escapeHtml(o.label)}:</strong> ${escapeHtml(o.resumen)}</div>`)
      .join("");
    $("ciProjectCard").innerHTML = `<strong>🏡 ${escapeHtml(proj.name)} (${escapeHtml(proj.vereda)})</strong>${offersHtml}`;

    const links = [];
    if (proj.media?.planoPdf) links.push(`<a class="resource-chip" href="${escapeHtml(proj.media.planoPdf)}" target="_blank" rel="noopener">📐 Plano PDF</a>`);
    if (proj.media?.fotosAereas?.[0]) links.push(`<a class="resource-chip" href="${escapeHtml(proj.media.fotosAereas[0])}" target="_blank" rel="noopener">🚁 Foto aérea</a>`);
    if (proj.media?.vista360?.[0]?.startsWith("http")) links.push(`<a class="resource-chip" href="${escapeHtml(proj.media.vista360[0])}" target="_blank" rel="noopener">🌐 Vista 360°</a>`);
    if (proj.mapsUrl) links.push(`<a class="resource-chip" href="${escapeHtml(proj.mapsUrl)}" target="_blank" rel="noopener">📍 Google Maps</a>`);
    links.push(`<a class="resource-chip" href="${escapeHtml(DATA.GROKME_BASE)}" target="_blank" rel="noopener">🎓 capacitacion.grok.me</a>`);
    links.push(`<a class="resource-chip" href="${escapeHtml(DATA.ATLAS_URL)}#proyecto=${escapeHtml(proj.id)}" target="_blank" rel="noopener">🗺️ Atlas Maruz</a>`);
    $("ciMediaLinks").innerHTML = links.join("");

    openSheet("sheetClientInfo");
  }

  function readAiFormConfig() {
    const provider = $("aiProviderSelect").value;
    const apiKey = $("aiApiKeyInput").value.trim();
    let keyProvider = aiConfig.keyProvider || "gemini";
    if (["gemini", "openai", "groq", "openrouter", "custom"].includes(provider)) keyProvider = provider;
    else if (apiKey.startsWith("AIza")) keyProvider = "gemini";
    else if (apiKey.startsWith("gsk_")) keyProvider = "groq";
    else if (apiKey.startsWith("sk-or-")) keyProvider = "openrouter";
    else if (apiKey.startsWith("sk-")) keyProvider = "openai";

    return {
      provider,
      keyProvider,
      apiKey,
      model: $("aiModelInput").value.trim() || MODEL_DEFAULTS[keyProvider] || "gemini-2.5-flash",
      customEndpoint: $("aiCustomEndpoint").value.trim(),
      cloudflareWorkerUrl: $("aiCloudflareWorkerUrl").value.trim(),
      enforceQuoteRule: $("chkEnforceQuoteRule").checked,
      syncRoomKey: $("inputSyncRoomKey").value.trim()
    };
  }

  function openAiSheet() {
    $("aiProviderSelect").value = aiConfig.provider || "auto";
    $("aiApiKeyInput").value = aiConfig.apiKey || "";
    $("aiApiKeyInput").type = "password";
    $("btnToggleKeyVis").textContent = "Ver";
    $("aiModelInput").value = aiConfig.model || MODEL_DEFAULTS[aiConfig.provider] || "gemini-2.5-flash";
    $("aiCustomEndpoint").value = aiConfig.customEndpoint || "";
    $("aiCloudflareWorkerUrl").value = aiConfig.cloudflareWorkerUrl || "";
    $("chkEnforceQuoteRule").checked = aiConfig.enforceQuoteRule !== false;
    $("inputSyncRoomKey").value = aiConfig.syncRoomKey || SYNC.DEFAULT_ROOM_KEY;
    $("customEndpointWrap").style.display = $("aiProviderSelect").value === "custom" ? "flex" : "none";
    $("aiTestResultBox").style.display = "none";

    const box = $("cfHealthBox");
    if (cloudHealth.ok && cloudHealth.platform === "local-bridge") {
      box.className = "status-box ok";
      box.innerHTML = `<strong>✅ Modo Nativo PC activo (${cloudHealth.antigravityLocal ? "Antigravity Local" : "Motor Comercial Local"} · Sin API Key)</strong> · Escanea WhatsApp QR en este PC, genera respuestas al instante y sincroniza en vivo con la nube 24/7.`;
    } else if (cloudHealth.ok) {
      const cloudLabel = cloudHealth.platform === "google-cloud-run" ? "Google Cloud Run + Firestore" : "Nube 24/7";
      box.className = "status-box ok";
      box.innerHTML = `<strong>✅ App en línea sincronizada en vivo (${cloudLabel})</strong> · Recibe al instante lo que escanea tu PC (<code>127.0.0.1:8766</code>), te deja copiar respuestas cortas y marcar <strong>Resuelto</strong> desde cualquier dispositivo.`;
    } else if (aiConfig.apiKey) {
      box.className = "status-box ok";
      box.innerHTML = `<strong>✅ API Key opcional guardada (${getEffectiveEngineLabel()})</strong> · Se autoguarda al editar.`;
    } else {
      box.className = "status-box";
      box.innerHTML = `<strong>📋 Modo Consulta y Copiar (Sin API Key)</strong> · Puedes revisar tus chats, copiar respuestas y marcar <strong>Resuelto</strong> en cualquier momento. Al abrir el puente de Asistente2 en tu PC Windows 11, el escaneo y generación automática se reanudan solos.`;
    }

    const syncBox = $("cloudSyncStatusBox");
    if (syncBox) {
      if (cloudHealth.kv && cloudHealth.platform === "local-bridge") {
        syncBox.className = "status-box ok";
        const lanHtml = cloudHealth.lanUrl
          ? ` En tu celular (mismo Wi-Fi) abre: <code>${escapeHtml(cloudHealth.lanUrl)}</code>.`
          : "";
        const cloudHtml = cloudHealth.cloudMirrorConfigured
          ? " <strong>Nube 24/7 ACTIVA</strong> (sincroniza también por 4G/5G y con el PC apagado)."
          : " Para ver cambios fuera de tu Wi-Fi o con el PC apagado, conecta arriba la URL de Nube 24/7.";
        syncBox.innerHTML = `<strong>☁️ Sincronización automática ACTIVA (Puente SQLite PC + Wi-Fi)</strong> ·${lanHtml}${cloudHtml}${lastCloudSyncAt ? ` Última sync: ${escapeHtml(formatWaListTime(lastCloudSyncAt))}.` : ""}`;
      } else if (cloudHealth.kv) {
        syncBox.className = "status-box ok";
        syncBox.innerHTML = `<strong>☁️ Sincronización automática ACTIVA (Nube 24/7)</strong> · Tus clientes, chats, Gantt y etapa Resuelto se sincronizan automáticamente entre tu PC y tu celular en cualquier red.${lastCloudSyncAt ? ` Última sync: ${escapeHtml(formatWaListTime(lastCloudSyncAt))}.` : ""}`;
      } else {
        syncBox.className = "status-box";
        syncBox.innerHTML = `<strong>💾 Este dispositivo está en modo solo local (GitHub Pages es estático).</strong> Para ver los chats actualizados desde otro dispositivo: 1) en el mismo Wi-Fi abre la dirección <code>http://&lt;IP-DE-TU-PC&gt;:8766</code> que muestra el puente; o 2) pega arriba tu URL de Nube 24/7 (Cloudflare Worker / Google Cloud) para sincronizar también en 4G/5G.`;
      }
    }
    openSheet("sheetAiConfig");
  }

  /* ==================== SHEET: PUENTE WHATSAPP WEB (QR SOLO LECTURA) ==================== */

  function getBridgeBaseUrl() {
    const inp = $("inputBridgeUrl");
    const raw = (inp?.value || localBridgeUrl || "http://127.0.0.1:8766").trim().replace(/\/+$/, "");
    if (window.location.origin === raw) return "";
    return raw;
  }

  function stopBridgePoll() {
    clearInterval(bridgePollTimer);
    bridgePollTimer = null;
  }

  async function refreshBridgePanel() {
    const sheet = $("sheetWaBridge");
    if (!sheet || !sheet.classList.contains("open")) {
      stopBridgePoll();
      return;
    }

    const base = getBridgeBaseUrl();
    const statusBox = $("waBridgeStatusBox");
    const qrBox = $("waBridgeQrBox");
    const evList = $("waBridgeEventsList");

    try {
      const [stResp, qrResp] = await Promise.all([
        fetch(`${base}/api/bridge/status`, { cache: "no-store" }),
        fetch(`${base}/api/bridge/qr`, { cache: "no-store" })
      ]);
      if (!stResp.ok) throw new Error(`HTTP ${stResp.status}`);
      const st = await stResp.json();
      const qr = qrResp.ok ? await qrResp.json() : {};

      const statsLine = `Mensajes: <strong>${st.messagesSynced || 0}</strong> · Sugerencias auto: <strong>${st.autoSuggestionsGenerated || 0}</strong> · Revisiones app (pausa): <strong>${st.appReviewsDone || 0}</strong> · Audios transcritos: <strong>${st.audiosTranscribed || 0}</strong> · No leídos protegidos: <strong>${st.unreadProtectedCount || 0}</strong> · Nube PC↔Cel: <strong>${st.cloudMirrorConfigured ? "ON" : "Solo Wi-Fi/PC"}</strong>`;
      const scanDiagLine = st.lastScanSummary
        ? `<div class="hint" style="margin-top:4px;">📋 Último ciclo: ${escapeHtml(st.lastScanSummary)}</div>`
        : "";
      const errLine = st.lastError
        ? `<div class="hint" style="margin-top:4px;color:#b91c1c;">⚠️ Último error: ${escapeHtml(st.lastError)}</div>`
        : "";
      const lanBox = st.lanUrl
        ? `<div class="hint" style="margin-top:6px;padding:6px 8px;border-radius:8px;background:rgba(16,185,129,0.08);border:1px solid rgba(16,185,129,0.25);">📱 <strong>Abrir en tu celular (mismo Wi-Fi):</strong> <a href="${escapeHtml(st.lanUrl)}" target="_blank" rel="noopener"><code>${escapeHtml(st.lanUrl)}</code></a>${st.cloudMirrorConfigured ? " · ☁️ Nube 24/7 activa." : " · Para 4G/5G fuera de Wi-Fi conecta Nube 24/7 en ⚙️ IA y Nube."}</div>`
        : "";

      if (st.status === "connected") {
        statusBox.className = "status-box ok";
        statusBox.innerHTML = `<strong>${st.inPauseMode ? "⏸️ En pausa WhatsApp · Operando en App" : "🟢 WhatsApp Web conectado (Opción B · Solo lectura)"}</strong> · ${escapeHtml(st.detail || "")}<div style="margin-top:4px;">CDP <code>${st.cdpPort}</code> · ${statsLine}${st.lastScanAt ? ` · Último escaneo: ${escapeHtml(formatWaListTime(st.lastScanAt))}` : ""}</div>${scanDiagLine}${errLine}${lanBox}`;
        qrBox.innerHTML = `<strong style="color:var(--wa-green-dark);font-size:0.95rem;">✅ Sesión WhatsApp Business activa</strong>
          <div class="hint">Escanea 1–5 chats/ciclo (pausas 17–97 s y descanso 31–138 s cada 3–8 pasadas), respeta no leídos/llamadas y aprovecha cada pausa para revisar y actualizar tus chats del app.</div>`;
      } else if (st.status === "awaiting_qr" && qr.qrDataUrl) {
        statusBox.className = "status-box";
        statusBox.innerHTML = `<strong>🟡 Esperando escaneo de QR oficial</strong> · ${escapeHtml(st.detail || "")}${lanBox}`;
        qrBox.innerHTML = `<strong style="font-size:0.86rem;">Escanea este QR desde WhatsApp Business</strong>
          <img src="${qr.qrDataUrl}" alt="Código QR oficial de WhatsApp Web" />
          <div class="hint">WhatsApp Business → Menú (⋮) → Dispositivos vinculados → Vincular dispositivo</div>`;
      } else if (st.status === "starting") {
        statusBox.className = "status-box";
        statusBox.innerHTML = `<strong>⏳ Iniciando Chrome aislado...</strong> · ${escapeHtml(st.detail || "")}${lanBox}`;
        qrBox.innerHTML = `<strong>Cargando QR oficial de WhatsApp Web...</strong><div class="hint">Espera unos segundos mientras abre el perfil dedicado (CDP ${st.cdpPort}).</div>`;
      } else if (st.status === "error") {
        statusBox.className = "status-box";
        statusBox.style.borderColor = "#dc2626";
        statusBox.innerHTML = `<strong>⚠️ Aviso del puente:</strong> ${escapeHtml(st.detail || "Revisa la consola del puente.")}${errLine}${lanBox}`;
      } else {
        statusBox.className = "status-box ok";
        statusBox.innerHTML = `<strong>✅ Puente local SQLite conectado</strong> · ${statsLine}${scanDiagLine}${lanBox}`;
        qrBox.innerHTML = `<strong>Listo para vincular WhatsApp Web</strong><div class="hint">Pulsa <strong>▶️ Iniciar Chrome (QR)</strong> para cargar el QR oficial aquí mismo.</div>`;
      }

      const events = st.recentEvents || [];
      evList.innerHTML = events.length
        ? events
            .map(
              (ev) => `<div class="bridge-event-item">
                <strong>📱 ${escapeHtml(STORAGE.formatPhoneDisplay(ev.phone_id))}</strong> ${ev.contact_name ? `(${escapeHtml(ev.contact_name)})` : ""} · <span class="hint">${escapeHtml(formatWaListTime(ev.captured_at))}</span>
                <div style="margin-top:2px;">${escapeHtml(ev.message_text)}</div>
              </div>`
            )
            .join("")
        : `<div class="hint">Aún no hay mensajes correlacionados en esta sesión.</div>`;

      // Si hubo eventos nuevos, sincroniza el estado en pantalla
      if (cloudHealth.kv) autoPullCloud(true);
    } catch {
      statusBox.className = "status-box";
      statusBox.innerHTML = `<strong>⚪ Puente local apagado</strong> · Ejecuta <code>bridge\\iniciar_puente_2.bat</code> en tu PC Windows 11 (puerto <code>8766</code>) para activar el QR de WhatsApp Web y la sincronización SQLite de Asistente2.`;
      qrBox.innerHTML = `<strong>Puente local no detectado en ${escapeHtml(base || window.location.origin)}</strong>
        <div class="hint">Cuando ejecutes <code>bridge\\iniciar_puente_2.bat</code> en tu PC, este panel mostrará automáticamente el QR oficial para escanear.</div>`;
      evList.innerHTML = "";
    }
  }

  function openBridgeSheet() {
    if ($("inputBridgeUrl")) {
      $("inputBridgeUrl").value =
        cloudHealth.platform === "local-bridge"
          ? cloudHealth.baseUrl || window.location.origin
          : localBridgeUrl;
    }
    openSheet("sheetWaBridge");
    refreshBridgePanel();
    stopBridgePoll();
    bridgePollTimer = setInterval(refreshBridgePanel, 2500);
  }

  function renderPortfolioList(q = "") {
    const norm = q.trim().toLowerCase();
    const list = DATA.PROJECTS.filter(
      (p) =>
        !norm ||
        p.name.toLowerCase().includes(norm) ||
        p.vereda.toLowerCase().includes(norm) ||
        p.category.toLowerCase().includes(norm)
    );
    $("portfolioList").innerHTML = list
      .map((p) => {
        const resumen = p.ofertas?.[0]?.resumen || "Consultar en oficina";
        return `<div class="status-box" style="display:flex;flex-direction:column;gap:5px;">
          <div style="display:flex;justify-content:space-between;gap:8px;">
            <strong>#${p.num} · ${escapeHtml(p.name)}</strong>
            <span class="mini-tag is-proj">${escapeHtml(p.category)}</span>
          </div>
          <div class="hint">${escapeHtml(p.vereda)} · ${escapeHtml(p.area)}</div>
          <div style="font-size:0.78rem;">${escapeHtml(resumen)}</div>
          <div class="resource-chips">
            ${p.media?.planoPdf ? `<a class="resource-chip" href="${escapeHtml(p.media.planoPdf)}" target="_blank" rel="noopener">📐 Plano</a>` : ""}
            ${p.mapsUrl ? `<a class="resource-chip" href="${escapeHtml(p.mapsUrl)}" target="_blank" rel="noopener">📍 GPS</a>` : ""}
            ${openChatClientId ? `<button class="resource-chip" data-assign-proj="${escapeHtml(p.id)}" type="button" style="background:var(--wa-green);color:#fff;border-color:var(--wa-green);cursor:pointer;">Asignar a este chat</button>` : ""}
          </div>
        </div>`;
      })
      .join("");
  }

  function openCalibrationSheet() {
    const learning = ENGINE.buildLearningSummary(appState.clients);
    $("calibSummary").className = learning.ranked.length ? "status-box ok" : "status-box";
    $("calibSummary").innerHTML = learning.ranked.length
      ? `<strong>📈 Índice de respuesta: ${learning.responseIndex}% (${learning.totalPositive}/${learning.totalRated})</strong><br/>` +
        learning.ranked
          .slice(0, 4)
          .map((r) => `• ${escapeHtml(r.name)}: ${r.rate}% (${r.appointments} citas)`)
          .join("<br/>")
      : `Marca los botones de resultado debajo de cada respuesta en los chats para calibrar automáticamente tus cierres más efectivos.`;

    $("closings14List").innerHTML = DATA.CLOSINGS_14.map(
      (c) => `<div class="status-box">
        <strong>#${c.num} · ${escapeHtml(c.name)}</strong>
        <div style="font-size:0.78rem;margin:2px 0;">${escapeHtml(c.short)}</div>
        <div class="hint" style="color:var(--wa-green-dark);">"${escapeHtml(c.example)}"</div>
      </div>`
    ).join("");
    openSheet("sheetCalibration");
  }

  function openMatrixSheet() {
    $("mxAdvisorName").value = appState.matrix.advisorName || "";
    $("mxOfficeAddress").value = appState.matrix.officeAddress || "";
    $("mxShalomHighlight").value = appState.matrix.shalomHighlight || "";
    $("mxMasterRules").value = appState.matrix.masterRules || "";
    openSheet("sheetMatrix");
  }

  /* ==================== GESTOS ANDROID ==================== */

  function bindAndroidGestures() {
    window.addEventListener("popstate", () => {
      const openSheets = document.querySelectorAll(".sheet-backdrop.open");
      if (openSheets.length) {
        openSheets.forEach((s) => s.classList.remove("open"));
        stopBridgePoll();
        return;
      }
      if ($("lightboxWrap").classList.contains("open")) {
        $("lightboxWrap").classList.remove("open");
        return;
      }
      if (openChatClientId) closeClientChat();
    });

    const vp = $("tabsViewport");
    let tStartX = 0;
    let tStartY = 0;
    let tIgnore = false;

    vp.addEventListener(
      "touchstart",
      (e) => {
        if (openChatClientId || e.touches.length !== 1) return;
        tIgnore = Boolean(e.target.closest(".gantt-scroll-wrap, .wa-filter-chips, input, textarea"));
        tStartX = e.touches[0].clientX;
        tStartY = e.touches[0].clientY;
      },
      { passive: true }
    );

    vp.addEventListener(
      "touchend",
      (e) => {
        if (openChatClientId || tIgnore || !e.changedTouches.length) return;
        const dx = e.changedTouches[0].clientX - tStartX;
        const dy = e.changedTouches[0].clientY - tStartY;
        if (Math.abs(dx) > 68 && Math.abs(dx) > Math.abs(dy) * 1.5) {
          const idx = TAB_ORDER.indexOf(activeTab);
          if (dx < 0 && idx < TAB_ORDER.length - 1) switchTab(TAB_ORDER[idx + 1]);
          if (dx > 0 && idx > 0) switchTab(TAB_ORDER[idx - 1]);
        }
      },
      { passive: true }
    );

    const chatEl = $("chatView");
    let cStartX = 0;
    let cStartY = 0;
    let cDragging = false;

    chatEl.addEventListener(
      "touchstart",
      (e) => {
        if (!openChatClientId || e.touches.length !== 1) return;
        const x = e.touches[0].clientX;
        if (x < 44) {
          cStartX = x;
          cStartY = e.touches[0].clientY;
          cDragging = true;
          chatEl.classList.add("swiping");
        }
      },
      { passive: true }
    );

    chatEl.addEventListener(
      "touchmove",
      (e) => {
        if (!cDragging) return;
        const dx = e.touches[0].clientX - cStartX;
        const dy = Math.abs(e.touches[0].clientY - cStartY);
        if (dy > 60 && dx < 30) {
          cDragging = false;
          chatEl.classList.remove("swiping");
          chatEl.style.transform = "";
          return;
        }
        if (dx > 0) chatEl.style.transform = `translateX(${dx}px)`;
      },
      { passive: true }
    );

    chatEl.addEventListener(
      "touchend",
      (e) => {
        if (!cDragging) return;
        cDragging = false;
        chatEl.classList.remove("swiping");
        const dx = e.changedTouches[0].clientX - cStartX;
        if (dx > 85) closeClientChat();
        else chatEl.style.transform = "";
      },
      { passive: true }
    );

    const listEl = $("chatsListContainer");
    let lpTimer = null;
    let lpTriggered = false;
    let lpStartX = 0;
    let lpStartY = 0;

    const startLongPress = (row, clientX, clientY) => {
      lpTriggered = false;
      lpStartX = clientX;
      lpStartY = clientY;
      row.classList.add("pressing");
      clearTimeout(lpTimer);
      lpTimer = setTimeout(() => {
        lpTriggered = true;
        row.classList.remove("pressing");
        openLongPressSheet(row.dataset.clientId);
      }, 480);
    };

    const cancelLongPress = (row) => {
      clearTimeout(lpTimer);
      if (row) row.classList.remove("pressing");
    };

    listEl.addEventListener(
      "touchstart",
      (e) => {
        const row = e.target.closest(".chat-row");
        if (!row || e.target.closest("[data-open-lp]")) return;
        startLongPress(row, e.touches[0].clientX, e.touches[0].clientY);
      },
      { passive: true }
    );

    listEl.addEventListener(
      "touchmove",
      (e) => {
        if (!lpTimer) return;
        const dx = Math.abs(e.touches[0].clientX - lpStartX);
        const dy = Math.abs(e.touches[0].clientY - lpStartY);
        if (dx > 12 || dy > 12) cancelLongPress(e.target.closest(".chat-row"));
      },
      { passive: true }
    );

    listEl.addEventListener("touchend", (e) => cancelLongPress(e.target.closest(".chat-row")));
    listEl.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      const row = e.target.closest(".chat-row");
      if (!row || e.target.closest("[data-open-lp]")) return;
      startLongPress(row, e.clientX, e.clientY);
    });
    listEl.addEventListener("mouseup", (e) => cancelLongPress(e.target.closest(".chat-row")));
    listEl.addEventListener("mouseleave", () => clearTimeout(lpTimer));

    listEl.addEventListener("contextmenu", (e) => {
      const row = e.target.closest(".chat-row");
      if (!row) return;
      e.preventDefault();
      openLongPressSheet(row.dataset.clientId);
    });

    listEl.addEventListener("click", (e) => {
      const moreBtn = e.target.closest("[data-open-lp]");
      if (moreBtn) {
        e.stopPropagation();
        openLongPressSheet(moreBtn.dataset.openLp);
        return;
      }
      if (lpTriggered) {
        lpTriggered = false;
        return;
      }
      const row = e.target.closest(".chat-row");
      if (row) openClientChat(row.dataset.clientId);
    });
  }

  /* ==================== NOTIFICACIONES & CLOUD SYNC ==================== */

  function handleNotificationReplyText(clientId, text) {
    const client = getClientById(clientId);
    if (!client || !text.trim()) return;
    const norm = text
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");

    if (/(resuelto|ya envie|enviado|ya mande|listo enviado)/.test(norm)) {
      markClientResolved(client.id);
      return;
    }

    const nowIso = new Date().toISOString();
    client.messages.push({
      id: `msg_${Date.now()}_fb`,
      role: "feedback",
      text: `Respuesta de seguimiento: ${text.trim()}`,
      createdAt: nowIso
    });

    if (/(cerro|firmo|separo|pago|compro)/.test(norm)) {
      client.stage = "cerrado";
    } else if (/(pronto|cierre|trae|inicial|casi)/.test(norm)) {
      client.stage = "pronto_cierre";
      if (!client.visitedAt) client.visitedAt = nowIso;
    } else if (/(vino|fue a terreno|visito|estuvo|recorrio|oficina)/.test(norm)) {
      client.stage = "visita_terreno";
      client.visitedAt = nowIso;
    } else if (/(no pudo|cancelo|no contesto|pausa)/.test(norm)) {
      client.stage = "pausa";
    }

    client.alertSnoozedUntil = new Date(Date.now() + 12 * 3600000).toISOString();
    client.updatedAt = nowIso;
    persist();
    renderAllMainViews();
    showToast(`Actualizado en memoria de ${STORAGE.formatPhoneDisplay(client.phone)}.`);
  }

  async function syncCloud(dir) {
    const cfg = readAiFormConfig();
    const room = SYNC.getRoomKey(cfg);
    cfg.syncRoomKey = room;
    aiConfig = cfg;
    STORAGE.saveAiConfig(aiConfig);
    const workerBase = getSyncApiBase();

    try {
      if (dir === "push") {
        await SYNC.pushToCloud({ workerBase, state: appState, aiConfig });
        lastCloudSyncAt = new Date().toISOString();
        updateSyncIndicator();
        showToast(
          cloudHealth.platform === "local-bridge"
            ? "☁️ Clientes, chats y API Key cifrada guardados en SQLite local."
            : "☁️ Clientes, chats y API Key cifrada subidos a Cloudflare KV."
        );
      } else {
        const { mergedState, restoredAi, hadRemote } = await SYNC.pullFromCloud({
          workerBase,
          localState: appState,
          aiConfig
        });
        if (!hadRemote) {
          showToast("Aún no hay respaldo guardado en esa clave.");
          return;
        }
        appState = STORAGE.migrateState(mergedState);
        STORAGE.saveState(appState);
        if (restoredAi) {
          aiConfig = restoredAi;
          STORAGE.saveAiConfig(aiConfig);
        }
        lastCloudSyncAt = new Date().toISOString();
        renderAllMainViews();
        if (openChatClientId) renderChatView();
        openAiSheet();
        showToast("⬇️ Memoria y configuración sincronizadas.");
      }
    } catch (err) {
      showToast(err.message);
    }
  }

  /* ==================== EVENTOS ==================== */

  function bindEvents() {
    document.querySelectorAll(".nav-tab").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.nav));
    });

    $("btnFabAdd").addEventListener("click", openAddOrFindSheet);
    $("btnRefreshApp")?.addEventListener("click", refreshPageAndNewChats);
    $("btnSyncIndicator").addEventListener("click", openAiSheet);
    $("btnOpenAiQuick").addEventListener("click", openAiSheet);
    $("aiOfflineBanner").addEventListener("click", openAiSheet);
    $("btnOpenToolsMenu").addEventListener("click", () => openSheet("sheetToolsMenu"));

    $("menuGoBridge").addEventListener("click", () => {
      closeSheet("sheetToolsMenu");
      openBridgeSheet();
    });
    $("btnOpenBridgeFromNotifs").addEventListener("click", openBridgeSheet);

    $("btnBridgeStart").addEventListener("click", async () => {
      const base = getBridgeBaseUrl();
      try {
        const resp = await fetch(`${base}/api/bridge/start`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ room: SYNC.getRoomKey(aiConfig) })
        });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        showToast("▶️ Iniciando Chrome aislado para QR de WhatsApp Web...");
        refreshBridgePanel();
      } catch {
        showToast("Ejecuta bridge\\iniciar_puente_2.bat en tu PC Windows 11 primero.");
      }
    });

    $("btnBridgeScan").addEventListener("click", async () => {
      const base = getBridgeBaseUrl();
      try {
        const resp = await fetch(`${base}/api/bridge/scan-now`, { method: "POST" });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        showToast("🔄 Escaneo manual solicitado al puente.");
        setTimeout(refreshBridgePanel, 900);
      } catch {
        showToast("No se pudo contactar al puente local.");
      }
    });

    $("btnBridgeStop").addEventListener("click", async () => {
      const base = getBridgeBaseUrl();
      try {
        const resp = await fetch(`${base}/api/bridge/stop`, { method: "POST" });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        showToast("⏹️ Observador detenido (tus datos siguen en SQLite).");
        refreshBridgePanel();
      } catch {
        showToast("No se pudo contactar al puente local.");
      }
    });

    $("btnBridgeReconnect").addEventListener("click", async () => {
      const raw = ($("inputBridgeUrl").value || "").trim().replace(/\/+$/, "");
      if (raw) localBridgeUrl = raw;
      await probeCloudflareHealth();
      await refreshBridgePanel();
      showToast(
        cloudHealth.platform === "local-bridge"
          ? "✅ Puente local SQLite conectado."
          : "No se detectó el puente en esa dirección."
      );
    });

    $("menuGoAi").addEventListener("click", () => {
      closeSheet("sheetToolsMenu");
      openAiSheet();
    });
    $("menuGoPortfolio").addEventListener("click", () => {
      closeSheet("sheetToolsMenu");
      $("inputPortfolioSearch").value = "";
      renderPortfolioList("");
      openSheet("sheetPortfolio");
    });
    $("menuGoCalibration").addEventListener("click", () => {
      closeSheet("sheetToolsMenu");
      openCalibrationSheet();
    });
    $("menuGoMatrix").addEventListener("click", () => {
      closeSheet("sheetToolsMenu");
      openMatrixSheet();
    });

    document.querySelectorAll("[data-close-sheet]").forEach((btn) => {
      btn.addEventListener("click", () => closeSheet(btn.dataset.closeSheet));
    });
    document.querySelectorAll(".sheet-backdrop").forEach((bd) => {
      bd.addEventListener("click", (e) => {
        if (e.target === bd) {
          bd.classList.remove("open");
          if (bd.id === "sheetWaBridge") stopBridgePoll();
        }
      });
    });

    $("inputSearchChats").addEventListener("input", (e) => {
      chatSearch = e.target.value;
      renderAllMainViews();
    });

    $("chatsFilterChips").addEventListener("click", (e) => {
      const chip = e.target.closest(".wa-chip");
      if (!chip) return;
      chatFilter = chip.dataset.filter;
      $("chatsFilterChips").querySelectorAll(".wa-chip").forEach((c) => c.classList.toggle("active", c === chip));
      renderAllMainViews();
    });

    $("ganttFilterChips").addEventListener("click", (e) => {
      const chip = e.target.closest(".wa-chip");
      if (!chip) return;
      ganttFilter = chip.dataset.gfilter;
      $("ganttFilterChips").querySelectorAll(".wa-chip").forEach((c) => c.classList.toggle("active", c === chip));
      renderGanttView();
    });

    $("ganttTable").addEventListener("click", (e) => {
      const row = e.target.closest("[data-gantt-client]");
      if (row) openLongPressSheet(row.dataset.ganttClient);
    });

    $("hotClosersList").addEventListener("click", (e) => {
      const item = e.target.closest("[data-open-hot]");
      if (item) openClientChat(item.dataset.openHot);
    });

    // (+) Nuevo lead / buscar celular + archivos de contexto
    $("inputPhoneFindOrCreate").addEventListener("input", (e) => updatePhoneMatches(e.target.value));
    $("phoneLiveMatches").addEventListener("click", (e) => {
      const item = e.target.closest("[data-jump-client]");
      if (item) openClientChat(item.dataset.jumpClient);
    });

    $("inputNewLeadFiles").addEventListener("change", (e) => {
      const chosen = Array.from(e.target.files || []);
      stagedNewLeadFiles.push(...chosen);
      renderStagedLeadFiles();
      e.target.value = "";
    });

    $("stagedLeadFilesList").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-rm-lead-file]");
      if (!btn) return;
      stagedNewLeadFiles.splice(Number(btn.dataset.rmLeadFile), 1);
      renderStagedLeadFiles();
    });

    $("formAddOrFind").addEventListener("submit", async (e) => {
      e.preventDefault();
      const phoneId = STORAGE.normalizePhoneId($("inputPhoneFindOrCreate").value);
      if (phoneId.length < 7) {
        showToast("Escribe un número celular válido (mínimo 7 dígitos).");
        return;
      }

      const existing = getClientById(phoneId);
      if (existing) {
        openClientChat(existing.id);
        showToast(`Chat abierto: ${STORAGE.formatPhoneDisplay(phoneId)}`);
        return;
      }

      const submitBtn = $("btnSubmitPhone");
      submitBtn.disabled = true;
      submitBtn.textContent = "Procesando contexto...";

      try {
        const nowIso = new Date().toISOString();
        const pastedContext = $("inputNewClientMsg").value.trim();
        const newClient = {
          id: phoneId,
          phone: phoneId,
          name: $("inputNewClientName").value.trim(),
          projectId: $("selectNewClientProject").value || "shalom",
          stage: "contacto",
          transport: "por_definir",
          appointmentDate: "",
          appointmentSlot: "",
          budgetNote: "",
          notes: "",
          createdAt: nowIso,
          scheduledAt: null,
          visitedAt: null,
          updatedAt: nowIso,
          alertSnoozedUntil: null,
          messages: []
        };

        // Procesa capturas / .txt / .zip / .rar / texto pegado SIN generar respuesta automática
        let importStats = { addedTextMsgs: 0, addedImgs: 0, warnings: [] };
        if (stagedNewLeadFiles.length > 0 || pastedContext) {
          importStats = await importContextIntoClient(newClient, stagedNewLeadFiles, pastedContext);
        }

        stagedNewLeadFiles = [];
        appState.deletedClientIds = (appState.deletedClientIds || []).filter((id) => id !== newClient.id);
        appState.clients.unshift(newClient);
        persist();
        renderAllMainViews();
        openClientChat(newClient.id);

        if (importStats.warnings.length) {
          showToast(importStats.warnings[0]);
        } else if (importStats.addedTextMsgs > 0 || importStats.addedImgs > 0) {
          showToast(`📚 Historial cargado (${importStats.addedTextMsgs} msgs, ${importStats.addedImgs} cap.) sin responder aún.`);
        } else {
          showToast(`Cliente ${STORAGE.formatPhoneDisplay(phoneId)} creado.`);
        }
      } finally {
        submitBtn.disabled = false;
      }
    });

    // Long-press sheet
    $("lpStageGrid").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-lp-stage]");
      if (!btn) return;
      const client = getClientById(longPressClientId);
      if (!client) return;
      const nextStage = btn.dataset.lpStage;
      if (nextStage === "resuelto") {
        closeSheet("sheetLongPress");
        markClientResolved(client.id);
        return;
      }
      const nowIso = new Date().toISOString();
      client.stage = nextStage;
      if (nextStage === "cita_programada" && !client.scheduledAt) client.scheduledAt = nowIso;
      if ((nextStage === "visita_terreno" || nextStage === "pronto_cierre") && !client.visitedAt) client.visitedAt = nowIso;
      if (nextStage === "cerrado") client.alertSnoozedUntil = null;
      client.updatedAt = nowIso;
      persist();
      closeSheet("sheetLongPress");
      renderAllMainViews();
      if (openChatClientId === client.id) renderChatView();
      showToast(`Etapa actualizada: ${getStageObj(nextStage).label}`);
    });

    $("btnLpSaveSchedule").addEventListener("click", () => {
      const client = getClientById(longPressClientId);
      if (!client) return;
      const dateVal = $("lpApptDate").value;
      const slotVal = $("lpApptSlot").value;
      const nowIso = new Date().toISOString();
      client.appointmentDate = dateVal;
      client.appointmentSlot = slotVal;
      if (dateVal && client.stage === "contacto") client.stage = "cita_programada";
      if (!client.scheduledAt && dateVal) client.scheduledAt = nowIso;
      client.alertSnoozedUntil = null;
      client.updatedAt = nowIso;
      persist();
      closeSheet("sheetLongPress");
      renderAllMainViews();
      if (openChatClientId === client.id) renderChatView();
      showToast("📅 Fecha de cita guardada en Gantt y alertas.");
    });

    $("btnLpOpenChat").addEventListener("click", () => {
      const id = longPressClientId;
      closeSheet("sheetLongPress");
      openClientChat(id);
    });

    $("btnLpDelete").addEventListener("click", () => {
      const client = getClientById(longPressClientId);
      if (!client) return;
      if (!confirm(`¿Eliminar el chat ${STORAGE.formatPhoneDisplay(client.phone)} y toda su memoria?`)) return;
      appState.clients = appState.clients.filter((c) => c.id !== client.id);
      appState.deletedClientIds = Array.from(new Set([...(appState.deletedClientIds || []), client.id])).slice(-200);
      if (openChatClientId === client.id) closeClientChat();
      persist();
      closeSheet("sheetLongPress");
      renderAllMainViews();
      showToast("Chat eliminado.");
    });

    // Notificaciones
    $("btnToggleSound").addEventListener("click", () => {
      appState.soundEnabled = !appState.soundEnabled;
      persist();
      $("btnToggleSound").textContent = appState.soundEnabled ? "🔊 Sonido ON" : "🔇 Silencio";
      if (appState.soundEnabled) ALERTS.playChime();
    });

    $("btnTestChime").addEventListener("click", () => {
      ALERTS.playChime();
      showToast("🔔 Campanita de notificación probada.");
    });

    $("notifList").addEventListener("click", (e) => {
      const openBtn = e.target.closest("[data-open-notif-chat]");
      if (openBtn) {
        openClientChat(openBtn.dataset.openNotifChat);
        return;
      }

      const act = e.target.closest("[data-notif-action]");
      if (!act) return;
      const client = getClientById(act.dataset.clientId);
      if (!client) return;

      if (act.dataset.markResolved === "1") {
        markClientResolved(client.id);
        return;
      }
      if (act.dataset.suggestWa === "1") {
        const inboundText = client.pendingWaInbound?.text || null;
        client.pendingWaInbound = null;
        client.updatedAt = new Date().toISOString();
        persist();
        openClientChat(client.id);
        sendInActiveChat(inboundText, "suggest_inbound");
        return;
      }
      if (act.dataset.openChat === "1") {
        openClientChat(client.id);
        return;
      }
      if (act.dataset.openRem === "1") {
        openClientChat(client.id);
        sendInActiveChat("Generar mensaje de recordación de cita ahora.", "reminder");
        return;
      }
      if (act.dataset.openSched === "1") {
        openLongPressSheet(client.id);
        return;
      }

      const nowIso = new Date().toISOString();
      if (act.dataset.clearInbound === "1") {
        client.pendingWaInbound = null;
      }
      if (act.dataset.nextStage) {
        client.stage = act.dataset.nextStage;
        if (client.stage === "resuelto") {
          client.lastResolvedAt = nowIso;
          client.pendingWaInbound = null;
        }
        if (["visita_terreno", "pronto_cierre"].includes(client.stage) && !client.visitedAt) {
          client.visitedAt = nowIso;
        }
      }
      if (act.dataset.note) {
        client.messages.push({
          id: `msg_${Date.now()}_nf`,
          role: "feedback",
          text: act.dataset.note,
          createdAt: nowIso
        });
      }
      const snoozeH = Number(act.dataset.snooze || "0");
      if (snoozeH > 0) {
        client.alertSnoozedUntil = new Date(Date.now() + snoozeH * 3600000).toISOString();
      }
      client.updatedAt = nowIso;
      persist();
      renderAllMainViews();
      showToast("Estado actualizado en memoria y Gantt.");
    });

    $("notifList").addEventListener("submit", (e) => {
      const form = e.target.closest("[data-notif-reply-form]");
      if (!form) return;
      e.preventDefault();
      const input = form.querySelector("input");
      handleNotificationReplyText(form.dataset.notifReplyForm, input.value);
      input.value = "";
    });

    // Chat pantalla completa
    $("btnChatBack").addEventListener("click", closeClientChat);
    $("btnChatHeaderInfo").addEventListener("click", openClientInfoSheet);
    $("btnChatInfoMore").addEventListener("click", openClientInfoSheet);
    $("chatContextStrip").addEventListener("click", (e) => {
      if (e.target.closest("[data-open-cinfo]")) openClientInfoSheet();
    });
    $("btnChatQuickReminder").addEventListener("click", () => {
      sendInActiveChat("Generar mensaje de recordación de cita para este cliente.", "reminder");
    });

    $("btnSaveClientInfo").addEventListener("click", () => {
      const client = getClientById(openChatClientId);
      if (!client) return;
      const nowIso = new Date().toISOString();
      client.name = $("ciName").value.trim();
      client.projectId = $("ciProject").value;
      client.stage = $("ciStage").value;
      client.transport = $("ciTransport").value;
      client.appointmentDate = $("ciApptDate").value;
      client.appointmentSlot = $("ciApptSlot").value;
      client.notes = $("ciNotes").value.trim();
      if (client.stage === "resuelto") {
        client.lastResolvedAt = nowIso;
        client.pendingWaInbound = null;
      }
      if (client.appointmentDate && client.stage === "contacto") client.stage = "cita_programada";
      if (client.appointmentDate && !client.scheduledAt) client.scheduledAt = nowIso;
      if (["visita_terreno", "pronto_cierre"].includes(client.stage) && !client.visitedAt) client.visitedAt = nowIso;
      client.alertSnoozedUntil = null;
      client.updatedAt = nowIso;
      persist();
      closeSheet("sheetClientInfo");
      renderChatView();
      renderAllMainViews();
      showToast("Ficha del cliente actualizada.");
    });

    // Selector de modo dentro del chat (Responder vs Solo cargar contexto)
    document.querySelectorAll("[data-cmode]").forEach((btn) => {
      btn.addEventListener("click", () => setComposerMode(btn.dataset.cmode));
    });

    document.querySelectorAll(".q-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        if (chip.dataset.qmode === "reminder") {
          sendInActiveChat("Generar recordación de cita personalizada.", "reminder");
          return;
        }
        setComposerMode("reply");
        $("inputChatComposer").value = chip.dataset.qtext || "";
        $("inputChatComposer").focus();
      });
    });

    $("inputChatComposer").addEventListener("input", (e) => {
      e.target.style.height = "auto";
      e.target.style.height = `${Math.min(112, e.target.scrollHeight)}px`;
    });

    $("inputChatComposer").addEventListener("paste", (e) => {
      const items = e.clipboardData?.items || [];
      const imgs = [];
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          e.preventDefault();
          imgs.push(item.getAsFile());
        }
      }
      if (imgs.length) handleChatFilesSelected(imgs);
    });

    $("inputChatComposer").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        sendInActiveChat();
      }
    });

    $("inputChatScreenshot").addEventListener("change", async (e) => {
      if (e.target.files?.length) {
        await handleChatFilesSelected(e.target.files);
      }
      e.target.value = "";
    });

    $("btnSaveImgOnly").addEventListener("click", () => sendInActiveChat(null, "context"));
    $("btnRemoveImg").addEventListener("click", clearStagedImages);
    $("btnChatSend").addEventListener("click", () => sendInActiveChat());

    // Acciones dentro de burbujas
    $("chatMessages").addEventListener("click", async (e) => {
      if (e.target.closest("[data-open-ai-from-bubble]")) {
        openAiSheet();
        return;
      }

      const img = e.target.closest("[data-lightbox]");
      if (img) {
        $("lightboxImg").src = img.dataset.lightbox;
        $("lightboxWrap").classList.add("open");
        return;
      }

      const client = getClientById(openChatClientId);
      if (!client) return;

      const transcribeBtn = e.target.closest("[data-transcribe-msg]");
      if (transcribeBtn) {
        await transcribeMessageAudio(client.id, transcribeBtn.dataset.transcribeMsg, transcribeBtn);
        return;
      }

      const resolveBtn = e.target.closest("[data-resolve-msg]");
      if (resolveBtn) {
        markClientResolved(client.id, resolveBtn.dataset.resolveMsg);
        return;
      }

      const tabBtn = e.target.closest("[data-btab]");
      if (tabBtn) {
        bubbleTabState[tabBtn.dataset.msgId] = tabBtn.dataset.btab;
        renderChatView();
        return;
      }

      const copyBtn = e.target.closest("[data-copy-msg]");
      if (copyBtn) {
        const msg = (client.messages || []).find((m) => m.id === copyBtn.dataset.copyMsg);
        if (!msg) return;
        const opt = Number(copyBtn.dataset.copyOpt || "1");
        const text = opt === 0 ? msg.reminder : opt === 2 ? msg.option2 : msg.option1;
        try {
          await navigator.clipboard.writeText(text || "");
        } catch {
          const ta = document.createElement("textarea");
          ta.value = text || "";
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          ta.remove();
        }
        if (opt === 1 || opt === 2) {
          msg.usedOption = opt;
          persist();
          renderChatView();
        }
        showToast("📋 Copiado listo para pegar en WhatsApp.");
        return;
      }

      const outBtn = e.target.closest("[data-set-outcome]");
      if (outBtn) {
        const msg = (client.messages || []).find((m) => m.id === outBtn.dataset.msgId);
        if (!msg) return;
        const val = outBtn.dataset.setOutcome;
        msg.outcome = msg.outcome === val ? null : val;
        const nowIso = new Date().toISOString();
        if (val === "agendo" && (client.stage === "contacto" || client.stage === "resuelto")) {
          client.stage = "cita_programada";
          client.scheduledAt = client.scheduledAt || nowIso;
        }
        if (val === "asistio") {
          client.stage = "visita_terreno";
          client.visitedAt = client.visitedAt || nowIso;
        }
        if (val === "cerro") client.stage = "cerrado";
        client.updatedAt = nowIso;
        persist();
        renderChatView();
        renderAllMainViews();
        showToast("Resultado guardado en calibración.");
      }
    });

    $("btnCloseLightbox").addEventListener("click", () => $("lightboxWrap").classList.remove("open"));
    $("lightboxWrap").addEventListener("click", (e) => {
      if (e.target === $("lightboxWrap")) $("lightboxWrap").classList.remove("open");
    });

    // Configuración IA + Autoguardado instantáneo + Prueba en vivo + Enlace Mágico + Cloudflare KV
    const autoSaveAiFields = () => {
      aiConfig = readAiFormConfig();
      STORAGE.saveAiConfig(aiConfig);
      updateAiPill();
      scheduleAutoCloudPush();
    };

    $("aiProviderSelect").addEventListener("change", (e) => {
      const p = e.target.value;
      if (MODEL_DEFAULTS[p]) $("aiModelInput").value = MODEL_DEFAULTS[p];
      $("customEndpointWrap").style.display = p === "custom" ? "flex" : "none";
      autoSaveAiFields();
    });

    ["aiApiKeyInput", "aiModelInput", "aiCustomEndpoint", "aiCloudflareWorkerUrl", "inputSyncRoomKey"].forEach((id) => {
      $(id).addEventListener("change", autoSaveAiFields);
      $(id).addEventListener("input", autoSaveAiFields);
    });
    $("chkEnforceQuoteRule").addEventListener("change", autoSaveAiFields);

    $("btnToggleKeyVis").addEventListener("click", () => {
      const inp = $("aiApiKeyInput");
      const show = inp.type === "password";
      inp.type = show ? "text" : "password";
      $("btnToggleKeyVis").textContent = show ? "Ocultar" : "Ver";
    });

    $("btnTestAiConn").addEventListener("click", async () => {
      const box = $("aiTestResultBox");
      const btn = $("btnTestAiConn");
      const testCfg = readAiFormConfig();
      aiConfig = testCfg;
      STORAGE.saveAiConfig(aiConfig);
      updateAiPill();
      box.style.display = "block";
      box.className = "status-box";
      box.textContent = "⏳ Probando conexión real con el motor de IA...";
      btn.disabled = true;

      const res = await ENGINE.testConnection(testCfg, cloudHealth.ai, getSyncApiBase());
      btn.disabled = false;
      if (res.ok) {
        box.className = "status-box ok";
        box.innerHTML = `<strong>✅ IA Real verificada y guardada:</strong> ${escapeHtml(res.model)} respondió en <strong>${res.latencyMs} ms</strong>.`;
        scheduleAutoCloudPush();
      } else {
        box.className = "status-box";
        box.style.borderColor = "#dc2626";
        box.innerHTML = `<strong>❌ No se pudo conectar:</strong> ${escapeHtml(res.error)}`;
      }
    });

    $("btnSaveAiConfig").addEventListener("click", async () => {
      aiConfig = readAiFormConfig();
      STORAGE.saveAiConfig(aiConfig);
      if (cloudHealth.platform === "local-bridge") {
        try {
          const base = getBridgeBaseUrl();
          await fetch(`${base}/api/bridge/config`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              cloudWorkerUrl: aiConfig.cloudflareWorkerUrl || "",
              room: SYNC.getRoomKey(aiConfig)
            })
          });
        } catch {
          // Ignorar si puente no está disponible en este momento
        }
      }
      await probeCloudflareHealth();
      if (cloudHealth.kv) scheduleAutoCloudPush();
      updateAiPill();
      updateSyncIndicator();
      closeSheet("sheetAiConfig");
      showToast(
        aiConfig.cloudflareWorkerUrl
          ? "☁️ URL de Nube 24/7 guardada y sincronizada con el puente."
          : ENGINE.hasRealAiConfigured(aiConfig, cloudHealth.ai)
          ? `🧠 IA Real guardada (${getEffectiveEngineLabel()}).`
          : "Configuración guardada en este navegador."
      );
    });

    $("btnCopyMagicLink").addEventListener("click", async () => {
      aiConfig = readAiFormConfig();
      STORAGE.saveAiConfig(aiConfig);
      const magicUrl = SYNC.buildMagicSetupUrl(aiConfig, true);
      try {
        await navigator.clipboard.writeText(magicUrl);
      } catch {
        const ta = document.createElement("textarea");
        ta.value = magicUrl;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      showToast("🔗 Enlace privado copiado. Ábrelo en tu otro navegador/celular para cargar tu API Key.");
    });

    $("btnSyncPush").addEventListener("click", () => syncCloud("push"));
    $("btnSyncPull").addEventListener("click", () => syncCloud("pull"));

    $("btnExportBackup").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(appState, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `asistente2-maruz-respaldo-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast("Respaldo JSON descargado.");
    });

    $("inputImportBackup").addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(reader.result);
          if (!parsed || !Array.isArray(parsed.clients)) throw new Error("Archivo inválido.");
          appState = STORAGE.migrateState(parsed);
          persist();
          renderAllMainViews();
          showToast(`Importados ${appState.clients.length} clientes.`);
        } catch (err) {
          showToast(err.message);
        }
      };
      reader.readAsText(file);
      e.target.value = "";
    });

    $("inputPortfolioSearch").addEventListener("input", (e) => renderPortfolioList(e.target.value));
    $("portfolioList").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-assign-proj]");
      if (!btn || !openChatClientId) return;
      const client = getClientById(openChatClientId);
      if (!client) return;
      client.projectId = btn.dataset.assignProj;
      client.updatedAt = new Date().toISOString();
      persist();
      closeSheet("sheetPortfolio");
      renderChatView();
      renderAllMainViews();
      showToast(`Proyecto asignado: ${DATA.getProjectById(client.projectId).name}`);
    });

    $("btnSaveMatrix").addEventListener("click", () => {
      appState.matrix = {
        ...appState.matrix,
        advisorName: $("mxAdvisorName").value.trim() || "Nathalia Ávila",
        officeAddress: $("mxOfficeAddress").value.trim() || DATA.DEFAULT_MATRIX.officeAddress,
        shalomHighlight: $("mxShalomHighlight").value.trim() || DATA.DEFAULT_MATRIX.shalomHighlight,
        masterRules: $("mxMasterRules").value.trim() || DATA.DEFAULT_MATRIX.masterRules
      };
      persist();
      updateTopbarClock();
      closeSheet("sheetMatrix");
      showToast("Matriz Maestra guardada.");
    });

    $("btnResetMatrix").addEventListener("click", () => {
      appState.matrix = { ...DATA.DEFAULT_MATRIX };
      persist();
      updateTopbarClock();
      openMatrixSheet();
      showToast("Matriz oficial restaurada.");
    });
  }

  /* ==================== INIT ==================== */

  async function init() {
    // 1) Si se abrió mediante enlace privado (#setup=...), guarda API Key y configuración al instante
    const importedFromMagic = SYNC.consumeMagicSetupFromUrl(aiConfig);
    if (importedFromMagic) {
      aiConfig = importedFromMagic;
      STORAGE.saveAiConfig(aiConfig);
    }

    appState = await STORAGE.loadState();
    bindEvents();
    bindAndroidGestures();
    updateTopbarClock();
    renderAllMainViews();
    updateSyncIndicator();
    await probeCloudflareHealth();

    if (importedFromMagic) {
      showToast("✅ API Key y configuración cargadas automáticamente en este navegador.");
    }

    // Sincronización inmediata al volver a la pestaña/app + reconexión SSE en vivo
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        updateTopbarClock();
        if (cloudHealth.kv) {
          autoPullCloud(true, true);
          connectRealtimeStream();
        }
        checkHotUiReload();
      }
    });

    // Polling rápido (4s) para el Puente Local PC / Wi-Fi (novedades de WhatsApp en tiempo casi real)
    setInterval(() => {
      if (cloudHealth.kv && cloudHealth.platform === "local-bridge") {
        autoPullCloud(true, true);
      }
    }, 4000);

    // Respaldo rápido condicional (?since=) cada 6s para GitHub Pages / Celulares (junto al stream SSE <1s)
    setInterval(() => {
      if (cloudHealth.kv && cloudHealth.platform !== "local-bridge" && document.visibilityState === "visible") {
        autoPullCloud(true, false);
      }
    }, 6000);

    // Reloj Yopal + verificación de actualización en caliente de interfaz local cada 25s
    setInterval(() => {
      updateTopbarClock();
      renderAllMainViews();
      checkHotUiReload();
    }, 25000);
  }

  document.addEventListener("DOMContentLoaded", init);
})();
