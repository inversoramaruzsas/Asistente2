/* Motor de Sincronización Automática Multi-Dispositivo + Bóveda Cifrada AES-GCM + Enlace Mágico
 * - Cifra tu API Key con Web Crypto (PBKDF2 + AES-GCM-256) antes de sincronizarla con Cloudflare KV
 * - Mezcla inteligente de clientes y mensajes por ID + tombstones de eliminados (nunca pisa cambios entre PC y celular)
 * - Enlace privado (#setup=...) que transfiere tu API Key y clave de sincronización a otro navegador/celular en 1 toque
 */

window.MARUZ_SYNC = (() => {
  const DEFAULT_ROOM_KEY = "maruz-asistente2-principal";
  const DEFAULT_CLOUD_SYNC_URL = "https://asistente-maruz-2-sync-930526887208.us-west1.run.app";

  function toBase64Url(bytes) {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function fromBase64Url(str) {
    const padded = String(str || "").replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function deriveKey(passphrase, saltBytes) {
    const enc = new TextEncoder();
    const baseKey = await crypto.subtle.importKey(
      "raw",
      enc.encode(String(passphrase || DEFAULT_ROOM_KEY)),
      "PBKDF2",
      false,
      ["deriveKey"]
    );
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: saltBytes, iterations: 60000, hash: "SHA-256" },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  }

  async function encryptSecretPayload(obj, passphrase) {
    if (!window.crypto?.subtle) return null;
    try {
      const salt = crypto.getRandomValues(new Uint8Array(12));
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const key = await deriveKey(passphrase, salt);
      const data = new TextEncoder().encode(JSON.stringify(obj));
      const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, data);
      return {
        v: 1,
        s: toBase64Url(salt),
        i: toBase64Url(iv),
        c: toBase64Url(new Uint8Array(cipher))
      };
    } catch {
      return null;
    }
  }

  async function decryptSecretPayload(blob, passphrase) {
    if (!blob || !blob.c || !window.crypto?.subtle) return null;
    try {
      const salt = fromBase64Url(blob.s);
      const iv = fromBase64Url(blob.i);
      const cipher = fromBase64Url(blob.c);
      const key = await deriveKey(passphrase, salt);
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, cipher);
      return JSON.parse(new TextDecoder().decode(plain));
    } catch {
      return null;
    }
  }

  /* ==================== MEZCLA INTELIGENTE LOCAL <-> NUBE ==================== */

  function mergeMessages(localMsgs = [], remoteMsgs = []) {
    const byId = new Map();
    for (const m of [...remoteMsgs, ...localMsgs]) {
      if (!m || !m.id) continue;
      const prev = byId.get(m.id);
      if (!prev) {
        byId.set(m.id, { ...m });
      } else {
        // Preserva imágenes, audios, resolved y calibración más completos
        byId.set(m.id, {
          ...prev,
          ...m,
          imageDataUrl: m.imageDataUrl || prev.imageDataUrl || null,
          audioUrl: m.audioUrl || prev.audioUrl || "",
          audioDataUrl: m.audioDataUrl || prev.audioDataUrl || null,
          audioMime: m.audioMime || prev.audioMime || "",
          audioEngine: m.audioEngine || prev.audioEngine || "",
          isAudio: Boolean(m.isAudio || prev.isAudio),
          resolved: Boolean(m.resolved || prev.resolved),
          resolvedAt: m.resolvedAt || prev.resolvedAt || null,
          outcome: m.outcome || prev.outcome || null,
          usedOption: m.usedOption || prev.usedOption || null,
          feedbackNote: m.feedbackNote || prev.feedbackNote || ""
        });
      }
    }
    return Array.from(byId.values()).sort(
      (a, b) => (Date.parse(a.createdAt || 0) || 0) - (Date.parse(b.createdAt || 0) || 0)
    );
  }

  function mergeStates(localState, remoteData) {
    if (!remoteData || !Array.isArray(remoteData.clients)) return localState;

    const deletedSet = new Set([
      ...(localState.deletedClientIds || []),
      ...(remoteData.deletedClientIds || [])
    ]);

    const localById = new Map((localState.clients || []).map((c) => [c.id, c]));
    const remoteById = new Map((remoteData.clients || []).map((c) => [c.id, c]));
    const allIds = new Set([...localById.keys(), ...remoteById.keys()]);

    const mergedClients = [];
    for (const id of allIds) {
      if (deletedSet.has(id)) continue;
      const loc = localById.get(id);
      const rem = remoteById.get(id);
      if (loc && !rem) {
        if (loc.isDemo && remoteData.clients.some((rc) => !rc.isDemo)) continue;
        mergedClients.push(loc);
      } else if (!loc && rem) {
        mergedClients.push(rem);
      } else {
        const locTs = Date.parse(loc.updatedAt || 0) || 0;
        const remTs = Date.parse(rem.updatedAt || 0) || 0;
        const winner = locTs >= remTs ? loc : rem;
        const other = locTs >= remTs ? rem : loc;
        mergedClients.push({
          ...other,
          ...winner,
          pendingWaInbound: winner.pendingWaInbound !== undefined ? winner.pendingWaInbound : other.pendingWaInbound || null,
          lastResolvedAt: winner.lastResolvedAt || other.lastResolvedAt || null,
          messages: mergeMessages(loc.messages, rem.messages)
        });
      }
    }

    const locUpdated = Date.parse(localState.updatedAt || 0) || 0;
    const remUpdated = Date.parse(remoteData.updatedAt || 0) || 0;

    return {
      ...localState,
      updatedAt: new Date(Math.max(locUpdated, remUpdated, Date.now())).toISOString(),
      soundEnabled: remUpdated > locUpdated && typeof remoteData.soundEnabled === "boolean"
        ? remoteData.soundEnabled
        : localState.soundEnabled,
      matrix: remUpdated > locUpdated && remoteData.matrix
        ? { ...window.MARUZ_DATA.DEFAULT_MATRIX, ...remoteData.matrix }
        : localState.matrix,
      deletedClientIds: Array.from(deletedSet).slice(-200),
      clients: mergedClients
    };
  }

  /* ==================== ENLACE MÁGICO DE CONFIGURACIÓN (#setup=...) ==================== */

  function buildMagicSetupUrl(aiConfig, includeApiKey = true) {
    const payload = {
      p: aiConfig.provider || "auto",
      kp: aiConfig.keyProvider || "gemini",
      m: aiConfig.model || "",
      ce: aiConfig.customEndpoint || "",
      cf: aiConfig.cloudflareWorkerUrl || "",
      rk: aiConfig.syncRoomKey || DEFAULT_ROOM_KEY,
      qr: aiConfig.enforceQuoteRule !== false
    };
    if (includeApiKey && aiConfig.apiKey) {
      payload.k = aiConfig.apiKey;
    }
    const encoded = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
    const base = `${window.location.origin}${window.location.pathname}`;
    return `${base}#setup=${encoded}`;
  }

  function consumeMagicSetupFromUrl(currentAiConfig) {
    const hash = String(window.location.hash || "");
    if (!hash.startsWith("#setup=")) return null;
    try {
      const encoded = hash.slice("#setup=".length);
      const decoded = JSON.parse(new TextDecoder().decode(fromBase64Url(encoded)));
      const merged = {
        ...currentAiConfig,
        provider: decoded.p || currentAiConfig.provider || "auto",
        keyProvider: decoded.kp || currentAiConfig.keyProvider || "gemini",
        apiKey: typeof decoded.k === "string" ? decoded.k : currentAiConfig.apiKey,
        model: decoded.m || currentAiConfig.model || "gemini-2.5-flash",
        customEndpoint: decoded.ce ?? currentAiConfig.customEndpoint ?? "",
        cloudflareWorkerUrl: decoded.cf ?? currentAiConfig.cloudflareWorkerUrl ?? "",
        syncRoomKey: decoded.rk || currentAiConfig.syncRoomKey || DEFAULT_ROOM_KEY,
        enforceQuoteRule: decoded.qr !== false
      };
      try {
        history.replaceState(null, "", window.location.pathname + window.location.search);
      } catch {
        window.location.hash = "";
      }
      return merged;
    } catch {
      return null;
    }
  }

  /* ==================== API DE SINCRONIZACIÓN CON CLOUDFLARE KV ==================== */

  function getRoomKey(aiConfig) {
    const raw = String(aiConfig?.syncRoomKey || "").trim();
    return raw.length >= 6 ? raw : DEFAULT_ROOM_KEY;
  }

  async function pushToCloud({ workerBase, state, aiConfig }) {
    const room = getRoomKey(aiConfig);
    // Reduce adjuntos pesados antes de subir a KV (conserva siempre texto, transcripciones y audioUrl)
    const syncClients = (state.clients || []).map((c) => ({
      ...c,
      messages: (c.messages || []).map((m) => {
        const next = { ...m };
        if (next.imageDataUrl && next.imageDataUrl.length > 140000) {
          next.imageDataUrl = null;
          next.hadImage = true;
        }
        if (next.audioDataUrl && next.audioDataUrl.length > 180000) {
          next.audioDataUrl = null;
          next.hadAudioBlob = true;
        }
        return next;
      })
    }));

    const encryptedAiConfig = aiConfig?.apiKey || aiConfig?.provider !== "auto"
      ? await encryptSecretPayload(
          {
            provider: aiConfig.provider,
            keyProvider: aiConfig.keyProvider,
            apiKey: aiConfig.apiKey || "",
            model: aiConfig.model || "",
            customEndpoint: aiConfig.customEndpoint || "",
            enforceQuoteRule: aiConfig.enforceQuoteRule !== false
          },
          room
        )
      : null;

    const resp = await fetch(`${workerBase || ""}/api/sync?room=${encodeURIComponent(room)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        updatedAt: state.updatedAt || new Date().toISOString(),
        soundEnabled: state.soundEnabled !== false,
        deletedClientIds: state.deletedClientIds || [],
        clients: syncClients,
        matrix: state.matrix || null,
        encryptedAiConfig
      })
    });

    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) {
      throw new Error(data.error || `HTTP ${resp.status}`);
    }
    return data;
  }

  async function pullFromCloud({ workerBase, localState, aiConfig, sinceUpdatedAt = "", forceRefresh = false }) {
    const room = getRoomKey(aiConfig);
    const qs = new URLSearchParams({ room });
    if (sinceUpdatedAt && !forceRefresh) qs.set("since", sinceUpdatedAt);
    if (forceRefresh) {
      qs.set("refresh", "1");
      qs.set("_t", String(Date.now()));
    }
    const resp = await fetch(`${workerBase || ""}/api/sync?${qs.toString()}`, {
      cache: "no-store"
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok || !json.ok) {
      throw new Error(json.error || `HTTP ${resp.status}`);
    }

    if (json.unchanged) {
      return {
        mergedState: localState,
        restoredAi: null,
        hadRemote: true,
        unchanged: true,
        remoteUpdatedAt: json.updatedAt || sinceUpdatedAt
      };
    }

    if (!json.data) {
      return { mergedState: localState, restoredAi: null, hadRemote: false, unchanged: false, remoteUpdatedAt: "" };
    }

    const mergedState = mergeStates(localState, json.data);
    let restoredAi = null;

    if (json.data.encryptedAiConfig) {
      const dec = await decryptSecretPayload(json.data.encryptedAiConfig, room);
      if (dec) {
        // Si este navegador no tenía API Key o el remoto sí tiene, restaurar automáticamente
        if (dec.apiKey && !aiConfig.apiKey) {
          restoredAi = { ...aiConfig, ...dec, syncRoomKey: room };
        } else if (!aiConfig.apiKey && dec.provider) {
          restoredAi = { ...aiConfig, ...dec, syncRoomKey: room };
        }
      }
    }

    return {
      mergedState,
      restoredAi,
      hadRemote: true,
      unchanged: false,
      remoteUpdatedAt: json.data.updatedAt || ""
    };
  }

  function openRealtimeStream({ workerBase, aiConfig, onUpdate }) {
    if (typeof EventSource === "undefined" || !workerBase) return null;
    const room = getRoomKey(aiConfig);
    const url = `${workerBase.replace(/\/+$/, "")}/api/sync/events?room=${encodeURIComponent(room)}`;
    try {
      const es = new EventSource(url);
      es.addEventListener("sync", (ev) => {
        try {
          const payload = JSON.parse(ev.data || "{}");
          if (typeof onUpdate === "function") onUpdate(payload);
        } catch {
          if (typeof onUpdate === "function") onUpdate({});
        }
      });
      return es;
    } catch {
      return null;
    }
  }

  return {
    DEFAULT_ROOM_KEY,
    DEFAULT_CLOUD_SYNC_URL,
    getRoomKey,
    encryptSecretPayload,
    decryptSecretPayload,
    mergeStates,
    buildMagicSetupUrl,
    consumeMagicSetupFromUrl,
    pushToCloud,
    pullFromCloud,
    openRealtimeStream
  };
})();
