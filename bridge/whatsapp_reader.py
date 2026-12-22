"""
Observador Solo Lectura de WhatsApp Web en Chrome Aislado para Asistente2 (CDP 9336).
Reglas estrictas de seguridad operativa:
1. NUNCA envía mensajes en WhatsApp Business (100% solo lectura).
2. NUNCA abre chats SIN LEER (conserva el indicador de no leído intacto para evitar conflictos;
   solo captura la vista previa visible en la lista lateral sin hacer clic).
3. NUNCA contesta ni interactúa con llamadas entrantes (si suena una llamada, espera sin tocar botones).
4. En chats YA LEÍDOS (priorizando los últimos chats arriba en la lista): entra, escanea la conversación
   completa (haciendo scroll moderado hacia arriba), extrae y transcribe notas de voz (para reproducirlas
   y leer su contenido en Asistente2), registra todo en SQLite y genera DE INMEDIATO el próximo paso corto.
5. Sincronización bidireccional con Google Cloud Run + Firestore (Asistente2) para abrir la app publicada
   desde otro dispositivo (celular/tablet) sin escanear WhatsApp allá y recibir en el PC cada 'Resuelto'.
"""

import base64
import json
import os
import random
import subprocess
import threading
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import audio_transcriber
import config
import database

try:
    from playwright.sync_api import sync_playwright
    PLAYWRIGHT_AVAILABLE = True
except Exception:
    sync_playwright = None
    PLAYWRIGHT_AVAILABLE = False


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _find_chrome_executable() -> Optional[str]:
    for cand in config.CHROME_CANDIDATES:
        if cand and Path(cand).exists():
            return cand
    return None


def _cdp_is_alive(port: int) -> bool:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/version", timeout=1.5) as resp:
            return resp.status == 200
    except Exception:
        return False


def launch_isolated_chrome(open_app_tab: bool = True) -> bool:
    """
    Lanza UNA sola ventana de Chrome con perfil dedicado (asistente2_chrome_profile, CDP 9336)
    conteniendo el App Asistente2 y WhatsApp Web juntos (independiente de Asistente 1 y Chrome personal).
    """
    if _cdp_is_alive(config.CHROME_CDP_PORT):
        return True
    exe = _find_chrome_executable()
    if not exe:
        return False
    config.CHROME_PROFILE_DIR.mkdir(parents=True, exist_ok=True)
    app_url = f"http://{config.BRIDGE_HOST}:{config.BRIDGE_PORT}"
    urls = [app_url, config.WHATSAPP_WEB_URL] if open_app_tab else [config.WHATSAPP_WEB_URL]
    cmd = [
        exe,
        f"--remote-debugging-port={config.CHROME_CDP_PORT}",
        f"--user-data-dir={config.CHROME_PROFILE_DIR}",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-timer-throttling",
        "--window-size=1220,860",
        *urls,
    ]
    creationflags = 0
    if os.name == "nt":
        creationflags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=creationflags)
    for _ in range(30):
        if _cdp_is_alive(config.CHROME_CDP_PORT):
            return True
        time.sleep(0.5)
    return False


_launch_isolated_chrome = launch_isolated_chrome


class WhatsAppBridgeWorker:
    def __init__(self, room_key: str = config.DEFAULT_SYNC_ROOM):
        self.room_key = room_key
        self._lock = threading.RLock()
        self._cloud_lock = threading.Lock()
        self._stop_event = threading.Event()
        self._scan_now_event = threading.Event()
        self._thread: Optional[threading.Thread] = None

        self.status: str = "stopped"  # stopped | starting | awaiting_qr | connected | error
        self.status_detail: str = (
            "Puente Chrome detenido. Toca 'Iniciar Chrome (QR)' para vincular WhatsApp Web en modo solo lectura."
        )
        self.qr_data_url: Optional[str] = None
        self.qr_updated_at: Optional[str] = None
        self.last_scan_at: Optional[str] = None
        self.last_cloud_sync_at: Optional[str] = None
        self.last_cloud_sync_error: str = ""
        self.messages_synced: int = 0
        self.audios_transcribed: int = 0
        self.auto_suggestions_generated: int = 0
        self.unread_protected_count: int = 0
        self.calls_ignored_count: int = 0
        self.app_reviews_done: int = 0
        self.in_pause_mode: bool = False
        self.cycle_count: int = 0
        self.cycles_since_rest: int = 0
        self.next_rest_threshold: int = random.randint(config.REST_EVERY_MIN_CYCLES, config.REST_EVERY_MAX_CYCLES)
        self.last_scan_summary: str = "Esperando primer escaneo..."
        self.last_error: str = ""
        # Memoria de última firma vista y último timestamp de apertura (cooldown por chat)
        self._last_seen_row_sig: Dict[str, str] = {}
        self._last_opened_at: Dict[str, float] = {}

    def _log(self, msg: str) -> None:
        ts = datetime.now().strftime("%H:%M:%S")
        print(f"[Puente WA2 {ts}] {msg}", flush=True)

    def get_status(self) -> Dict[str, Any]:
        with self._lock:
            return {
                "ok": True,
                "status": self.status,
                "detail": self.status_detail,
                "inPauseMode": self.in_pause_mode,
                "playwrightAvailable": PLAYWRIGHT_AVAILABLE,
                "chromeFound": bool(_find_chrome_executable()),
                "cdpPort": config.CHROME_CDP_PORT,
                "hasQr": bool(self.qr_data_url),
                "qrUpdatedAt": self.qr_updated_at,
                "lastScanAt": self.last_scan_at,
                "lastScanSummary": self.last_scan_summary,
                "lastError": self.last_error,
                "lastCloudSyncAt": self.last_cloud_sync_at,
                "lastCloudSyncError": self.last_cloud_sync_error,
                "messagesSynced": self.messages_synced,
                "audiosTranscribed": self.audios_transcribed,
                "autoSuggestionsGenerated": self.auto_suggestions_generated,
                "appReviewsDone": self.app_reviews_done,
                "unreadProtectedCount": self.unread_protected_count,
                "callsIgnoredCount": self.calls_ignored_count,
                "whisperAvailable": audio_transcriber.is_faster_whisper_available(),
                "geminiConfigured": bool(config.GEMINI_API_KEY),
                "cloudMirrorConfigured": bool(config.CLOUDFLARE_WORKER_URL),
                "cadence": {
                    "chatsPerCycle": [config.CHATS_PER_CYCLE_MIN, config.CHATS_PER_CYCLE_MAX],
                    "pollSec": [config.POLL_INTERVAL_MIN_SEC, config.POLL_INTERVAL_MAX_SEC],
                    "restEveryCycles": [config.REST_EVERY_MIN_CYCLES, config.REST_EVERY_MAX_CYCLES],
                    "restDurationSec": [config.REST_DURATION_MIN_SEC, config.REST_DURATION_MAX_SEC],
                    "chatCooldownSec": config.CHAT_COOLDOWN_SEC,
                },
                "guards": {
                    "neverOpenUnread": True,
                    "neverAnswerCalls": True,
                    "readOnlyMode": True,
                    "autoSuggest": config.AUTO_GENERATE_NEXT_STEP,
                    "passiveAudio": not config.AUTO_PLAY_AUDIO_ON_SCAN,
                },
                "roomKey": self.room_key,
                "recentEvents": database.get_recent_whatsapp_events(12),
            }

    def get_qr(self) -> Dict[str, Any]:
        with self._lock:
            return {
                "ok": True,
                "status": self.status,
                "detail": self.status_detail,
                "qrDataUrl": self.qr_data_url,
                "qrUpdatedAt": self.qr_updated_at,
            }

    def start(self, room_key: Optional[str] = None) -> Dict[str, Any]:
        with self._lock:
            if room_key:
                self.room_key = room_key
            if self._thread and self._thread.is_alive():
                return self.get_status()
            if not PLAYWRIGHT_AVAILABLE:
                self.status = "error"
                self.status_detail = "Falta instalar Playwright en Python. Ejecuta: pip install -r bridge/requirements.txt"
                return self.get_status()
            self._stop_event.clear()
            self.status = "starting"
            self.status_detail = f"Abriendo Chrome aislado (puerto CDP {config.CHROME_CDP_PORT}) en WhatsApp Web..."
            self._thread = threading.Thread(target=self._run_loop, name="Maruz2WABridge", daemon=True)
            self._thread.start()
            return self.get_status()

    def stop(self) -> Dict[str, Any]:
        with self._lock:
            self._stop_event.set()
            self._scan_now_event.set()
            self.status = "stopped"
            self.qr_data_url = None
            self.status_detail = "Observador detenido. Tus datos locales SQLite siguen sincronizados."
            return self.get_status()

    def trigger_scan_now(self) -> Dict[str, Any]:
        self._scan_now_event.set()
        return self.get_status()

    def _set_state(self, status: str, detail: str, qr_data_url: Optional[str] = None) -> None:
        with self._lock:
            self.status = status
            self.status_detail = detail
            if qr_data_url is not None:
                self.qr_data_url = qr_data_url
                self.qr_updated_at = _utc_now()
            elif status != "awaiting_qr":
                self.qr_data_url = None

    def push_cloud_async(self, push_after: bool = True) -> None:
        """Dispara sincronización inmediata hacia Cloud Run + Firestore en hilo separado sin bloquear HTTP."""
        if not config.CLOUDFLARE_WORKER_URL:
            return
        threading.Thread(
            target=self.sync_cloud_bidirectional,
            kwargs={"push_after": push_after},
            name="Maruz2CloudSync",
            daemon=True,
        ).start()

    def sync_cloud_bidirectional(self, push_after: bool = True) -> bool:
        """
        Sincronización en tiempo real PC <-> https://inversoramaruzsas.github.io/Asistente2/
        vía Google Cloud Run + Firestore Enterprise independiente:
        1. Descarga cambios remotos (ej. chats marcados como 'Resuelto' desde el celular) y los mezcla en SQLite.
        2. Sube el estado consolidado (nuevos chats escaneados, audios transcritos y sugerencias inmediatas)
           disparando notificación SSE en vivo a todos los dispositivos conectados.
        """
        if not config.CLOUDFLARE_WORKER_URL:
            return False
        url = f"{config.CLOUDFLARE_WORKER_URL}/api/sync?room={self.room_key}"
        with self._cloud_lock:
            try:
                # 1) Pull remoto (trae marcas de 'Resuelto' hechas en el celular u otro navegador)
                with urllib.request.urlopen(url, timeout=8) as resp:
                    remote_wrap = json.loads(resp.read().decode("utf-8"))
                    remote_data = remote_wrap.get("data") if isinstance(remote_wrap, dict) else None
                    if isinstance(remote_data, dict) and isinstance(remote_data.get("clients"), list):
                        database.save_room_state(self.room_key, remote_data, merge_existing=True)

                # 2) Push estado consolidado a la nube (activa SSE inmediato en GitHub Pages)
                pushed_count = 0
                if push_after:
                    state = database.get_room_state(self.room_key)
                    if state and isinstance(state.get("clients"), list):
                        pushed_count = len(state["clients"])
                        req = urllib.request.Request(
                            url,
                            data=json.dumps(state, ensure_ascii=False).encode("utf-8"),
                            headers={"Content-Type": "application/json"},
                            method="PUT",
                        )
                        with urllib.request.urlopen(req, timeout=12):
                            pass

                with self._lock:
                    self.last_cloud_sync_at = _utc_now()
                    self.last_cloud_sync_error = ""
                if push_after and pushed_count:
                    self._log(f"☁️ Sincronizado en vivo con la nube ({pushed_count} chats).")
                return True
            except Exception as err:
                with self._lock:
                    self.last_cloud_sync_error = str(err)[:160]
                self._log(f"⚠️ Aviso sync nube: {err}")
                return False

    def _has_incoming_call(self, page) -> bool:
        """
        Detecta si hay una llamada o videollamada entrante en WhatsApp Web.
        REGLA ESTRICTA: JAMÁS contestar ni hacer clic en botones de llamada.
        """
        script = """
        () => {
          const selectors = [
            '[data-testid*="incoming-call"]',
            '[data-testid*="call-accept"]',
            '[data-testid*="call-reject"]',
            '[aria-label*="Llamada entrante"]',
            '[aria-label*="llamada entrante"]',
            '[aria-label*="Videollamada entrante"]',
            '[aria-label*="Incoming voice call"]',
            '[aria-label*="Incoming video call"]',
            'button[aria-label*="Contestar llamada"]',
            'button[aria-label*="Aceptar llamada"]',
            'button[aria-label*="Accept call"]',
            'button[aria-label*="Accept voice"]',
            'button[aria-label*="Accept video"]'
          ];
          for (const sel of selectors) {
            const el = document.querySelector(sel);
            if (el && el.offsetParent !== null) return true;
          }
          return false;
        }
        """
        try:
            return bool(page.evaluate(script))
        except Exception:
            return False

    def _is_pane_side_ready(self, page) -> bool:
        """
        Verifica si la lista lateral de WhatsApp Web (#pane-side) está cargada,
        incluso cuando la pestaña de WhatsApp está en segundo plano.
        """
        script = """
        () => {
          const pane = document.querySelector('#pane-side');
          if (!pane) return false;
          const r = pane.getBoundingClientRect();
          return r.width > 120 && r.height > 120;
        }
        """
        try:
            return bool(page.evaluate(script))
        except Exception:
            return False

    def _capture_qr_screenshot(self, page) -> Optional[str]:
        selectors = [
            "canvas[aria-label*='Scan']",
            "canvas[aria-label*='Escanea']",
            "canvas[aria-label*='QR']",
            "div[data-ref] canvas",
            "div[data-testid='qrcode'] canvas",
            "canvas",
        ]
        for sel in selectors:
            try:
                loc = page.locator(sel).first
                if loc.is_visible(timeout=400):
                    box = loc.bounding_box()
                    if box and box["width"] >= 140 and box["height"] >= 140:
                        png_bytes = loc.screenshot(type="png")
                        return "data:image/png;base64," + base64.b64encode(png_bytes).decode("ascii")
            except Exception:
                continue
        return None

    def _read_visible_chat_rows(self, page) -> List[Dict[str, Any]]:
        """
        Lee los últimos chats visibles en #pane-side en orden visual (más recientes arriba),
        detectando con precisión si cada fila está SIN LEER para JAMÁS abrir chats sin leer.
        """
        script = r"""
        () => {
          const pane = document.querySelector('#pane-side');
          if (!pane) return [];
          const paneRect = pane.getBoundingClientRect();

          let rawRows = Array.from(pane.querySelectorAll('[role="listitem"], [role="row"]'));
          if (!rawRows.length) {
            rawRows = Array.from(pane.querySelectorAll('[data-testid="cell-frame-container"]'));
          }
          // Deduplicar elementos anidados conservando la fila contenedora más externa dentro de #pane-side
          const rowSet = new Set(rawRows);
          const uniqueRows = rawRows.filter((el) => {
            let p = el.parentElement;
            while (p && p !== pane) {
              if (rowSet.has(p)) return false;
              p = p.parentElement;
            }
            return true;
          });

          const sorted = uniqueRows
            .map((el) => ({ el, rect: el.getBoundingClientRect() }))
            .filter(({ rect }) => rect.height >= 24 && rect.width >= 100 && rect.bottom > paneRect.top - 15 && rect.top < paneRect.bottom + 40)
            .sort((a, b) => a.rect.top - b.rect.top)
            .slice(0, 20);

          const timeRe = /^(\d{1,2}:\d{2}(\s?[ap]\.?\s?m\.?)?|ayer|hoy|yesterday|today|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|\d{1,2}\/\d{1,2}\/\d{2,4})$/i;

          return sorted.map(({ el: row }, idx) => {
            const titleCandidates = Array.from(
              row.querySelectorAll('[data-testid="cell-frame-title"] span[title], [data-testid="cell-frame-title"] span[dir="auto"], span[dir="auto"][title], span[title]')
            );
            let title = '';
            for (const cand of titleCandidates) {
              const t = (cand.getAttribute('title') || cand.textContent || '').trim();
              if (t && !timeRe.test(t)) {
                title = t;
                break;
              }
            }

            // Detección estricta de estado SIN LEER (múltiples selectores en español e inglés)
            const unreadSelectors = [
              '[aria-label*="no leído"]',
              '[aria-label*="no leido"]',
              '[aria-label*="no leídos"]',
              '[aria-label*="no leidos"]',
              '[aria-label*="unread"]',
              '[data-testid="icon-unread-count"]',
              '[data-icon="unread-count"]'
            ];
            let hasUnread = unreadSelectors.some((s) => Boolean(row.querySelector(s)));

            if (!hasUnread) {
              const badges = Array.from(row.querySelectorAll('span[aria-label], div[aria-label]'));
              for (const b of badges) {
                const al = (b.getAttribute('aria-label') || '').toLowerCase();
                if (al.includes('no le') || al.includes('unread')) {
                  hasUnread = true;
                  break;
                }
              }
            }

            const spans = Array.from(row.querySelectorAll('span[dir="ltr"], span[dir="auto"]'))
              .map((s) => (s.textContent || '').trim())
              .filter((txt) => txt && txt !== title && !timeRe.test(txt));
            const preview = spans.length ? spans[spans.length - 1] : '';
            const hasAudioPreview = Boolean(
              row.querySelector('[data-icon*="audio"], [data-icon*="ptt"], [data-testid*="audio"]') ||
              /mensaje de voz|voice message|audio|0:\d\d|\d:\d\d/i.test(preview)
            );
            const isGroup = Boolean(row.querySelector('[data-icon="default-group"], [data-testid="default-group"], [data-icon="default-community"]'));
            return { idx, title, preview, hasUnread, hasAudioPreview, isGroup };
          }).filter((r) => r.title);
        }
        """
        try:
            return page.evaluate(script) or []
        except Exception as err:
            self._log(f"Error leyendo lista lateral #pane-side: {err}")
            return []

    def _read_main_header(self, page) -> Dict[str, Any]:
        script = """
        () => {
          const main = document.querySelector('#main');
          if (!main) return { hasMain: false, headerTitle: '', msgCount: 0 };
          const headerTitleEl = main.querySelector(
            'header [data-testid="conversation-info-header-chat-title"], header span[dir="auto"][title], header span[title], header span[dir="auto"]'
          );
          const headerTitle = headerTitleEl
            ? (headerTitleEl.getAttribute('title') || headerTitleEl.textContent || '').trim()
            : '';
          const msgCount = main.querySelectorAll(
            'div.message-in, div.message-out, div[data-id^="true_"], div[data-id^="false_"]'
          ).length;
          return { hasMain: true, headerTitle, msgCount };
        }
        """
        try:
            res = page.evaluate(script)
            return res if isinstance(res, dict) else {"hasMain": False, "headerTitle": "", "msgCount": 0}
        except Exception:
            return {"hasMain": False, "headerTitle": "", "msgCount": 0}

    def _header_matches_target(self, header_title: str, target_title: str) -> bool:
        h = (header_title or "").strip().lower()
        t = (target_title or "").strip().lower()
        if not h or not t:
            return False
        if h == t or h in t or t in h:
            return True
        hp = database.normalize_phone_id(header_title)
        tp = database.normalize_phone_id(target_title)
        return len(hp) >= 7 and hp == tp

    def _dispatch_cdp_click(self, page, x: float, y: float) -> bool:
        """
        Envía eventos reales de mouse vía CDP (isTrusted=true: pointerdown/mousedown/mouseup/click)
        directamente a la pestaña de WhatsApp Web SIN robar foco ni mover el mouse de Windows.
        """
        cdp = None
        try:
            cdp = page.context.new_cdp_session(page)
            cdp.send("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": x, "y": y, "button": "none"})
            time.sleep(0.05)
            cdp.send(
                "Input.dispatchMouseEvent",
                {"type": "mousePressed", "x": x, "y": y, "button": "left", "buttons": 1, "clickCount": 1},
            )
            time.sleep(0.06)
            cdp.send(
                "Input.dispatchMouseEvent",
                {"type": "mouseReleased", "x": x, "y": y, "button": "left", "buttons": 0, "clickCount": 1},
            )
            return True
        except Exception as err:
            self._log(f"Aviso CDP click ({x:.0f},{y:.0f}): {err}")
            return False
        finally:
            if cdp is not None:
                try:
                    cdp.detach()
                except Exception:
                    pass

    def _safe_open_read_chat(self, page, target_title: str) -> bool:
        """
        Abre un chat ÚNICAMENTE si vuelve a confirmar en vivo que NO tiene indicador de no leído
        y que NO hay llamada entrante sonando. Usa eventos mousedown/mouseup confiables (CDP) sobre
        la celda interna del chat (WhatsApp Web abre chats en onMouseDown) y verifica que #main cargó.
        """
        if self._has_incoming_call(page):
            with self._lock:
                self.calls_ignored_count += 1
            return False

        prev_main = self._read_main_header(page)
        if prev_main.get("hasMain") and self._header_matches_target(prev_main.get("headerTitle", ""), target_title):
            # Ya está abierto este mismo chat en #main
            return True

        locate_script = r"""
        (targetTitle) => {
          const pane = document.querySelector('#pane-side');
          if (!pane) return { found: false, reason: 'no_pane' };
          let rows = Array.from(pane.querySelectorAll('[role="listitem"], [role="row"]'));
          if (!rows.length) rows = Array.from(pane.querySelectorAll('[data-testid="cell-frame-container"]'));

          const timeRe = /^(\d{1,2}:\d{2}(\s?[ap]\.?\s?m\.?)?|ayer|hoy|yesterday|today)$/i;
          for (const row of rows) {
            const titleCandidates = Array.from(
              row.querySelectorAll('[data-testid="cell-frame-title"] span[title], [data-testid="cell-frame-title"] span[dir="auto"], span[dir="auto"][title], span[title]')
            );
            let titleEl = null;
            let title = '';
            for (const cand of titleCandidates) {
              const t = (cand.getAttribute('title') || cand.textContent || '').trim();
              if (t && !timeRe.test(t)) {
                titleEl = cand;
                title = t;
                break;
              }
            }
            if (title !== targetTitle) continue;

            // Doble verificación en vivo: si se acaba de volver NO LEÍDO, abortar sin hacer clic
            let isUnread = Boolean(
              row.querySelector(
                '[aria-label*="no leído"], [aria-label*="no leido"], [aria-label*="no leídos"], [aria-label*="no leidos"], [aria-label*="unread"], [data-testid="icon-unread-count"], [data-icon="unread-count"]'
              )
            );
            if (!isUnread) {
              const badges = Array.from(row.querySelectorAll('span[aria-label], div[aria-label]'));
              for (const b of badges) {
                const al = (b.getAttribute('aria-label') || '').toLowerCase();
                if (al.includes('no le') || al.includes('unread')) {
                  isUnread = true;
                  break;
                }
              }
            }
            if (isUnread) return { found: false, reason: 'unread_protected' };

            row.scrollIntoView({ block: 'nearest' });
            const clickTarget =
              row.querySelector('[data-testid="cell-frame-container"]') ||
              row.querySelector('[role="gridcell"]') ||
              titleEl ||
              row;
            const rect = clickTarget.getBoundingClientRect();
            const fallbackRect = row.getBoundingClientRect();
            const r = rect.width > 10 && rect.height > 10 ? rect : fallbackRect;
            if (r.width <= 0 || r.height <= 0) {
              return { found: false, reason: 'zero_box' };
            }
            return {
              found: true,
              reason: 'ok',
              cx: r.left + Math.min(r.width * 0.45, 160),
              cy: r.top + r.height * 0.5
            };
          }
          return { found: false, reason: 'not_found' };
        }
        """

        synthetic_mousedown_script = r"""
        ({ targetTitle, cx, cy }) => {
          const pane = document.querySelector('#pane-side');
          if (!pane) return false;
          let rows = Array.from(pane.querySelectorAll('[role="listitem"], [role="row"]'));
          if (!rows.length) rows = Array.from(pane.querySelectorAll('[data-testid="cell-frame-container"]'));
          for (const row of rows) {
            const titleEl = row.querySelector('[data-testid="cell-frame-title"] span[title], span[dir="auto"][title], span[title]');
            const title = titleEl ? (titleEl.getAttribute('title') || titleEl.textContent || '').trim() : '';
            if (title !== targetTitle) continue;
            const target =
              titleEl ||
              row.querySelector('[data-testid="cell-frame-container"]') ||
              row.querySelector('[role="gridcell"]') ||
              row;
            const opts = { bubbles: true, cancelable: true, view: window, button: 0, buttons: 1, clientX: cx, clientY: cy };
            try { target.dispatchEvent(new PointerEvent('pointerdown', { ...opts, pointerType: 'mouse', isPrimary: true })); } catch {}
            target.dispatchEvent(new MouseEvent('mousedown', opts));
            try { target.dispatchEvent(new PointerEvent('pointerup', { ...opts, buttons: 0, pointerType: 'mouse', isPrimary: true })); } catch {}
            target.dispatchEvent(new MouseEvent('mouseup', { ...opts, buttons: 0 }));
            target.dispatchEvent(new MouseEvent('click', { ...opts, buttons: 0 }));
            return true;
          }
          return false;
        }
        """

        def _wait_for_main_switch(max_wait_sec: float) -> bool:
            deadline = time.time() + max_wait_sec
            prev_title = prev_main.get("headerTitle", "")
            while time.time() < deadline:
                cur = self._read_main_header(page)
                if cur.get("hasMain"):
                    cur_title = cur.get("headerTitle", "")
                    if self._header_matches_target(cur_title, target_title):
                        if cur.get("msgCount", 0) > 0 or (time.time() + 0.35) >= deadline:
                            return True
                    elif cur_title and cur_title != prev_title and cur.get("msgCount", 0) > 0:
                        return True
                time.sleep(0.25)
            return False

        try:
            loc = page.evaluate(locate_script, target_title)
            if not isinstance(loc, dict) or not loc.get("found"):
                reason = loc.get("reason") if isinstance(loc, dict) else "unknown"
                if reason == "unread_protected":
                    with self._lock:
                        self.unread_protected_count += 1
                    self._log(f"Chat '{target_title}' protegido (marcado NO leído justo antes de abrir).")
                else:
                    self._log(f"No se pudo ubicar chat '{target_title}' ({reason}).")
                return False

            cx = float(loc["cx"])
            cy = float(loc["cy"])

            # Intento 1: click real confiable vía CDP (funciona incluso con la pestaña en segundo plano)
            self._dispatch_cdp_click(page, cx, cy)
            if _wait_for_main_switch(1.6):
                time.sleep(0.45)
                return True

            # Intento 2: secuencia completa pointerdown -> mousedown -> mouseup -> click sobre la celda interna
            page.evaluate(synthetic_mousedown_script, {"targetTitle": target_title, "cx": cx, "cy": cy})
            if _wait_for_main_switch(1.8):
                time.sleep(0.45)
                return True

            cur = self._read_main_header(page)
            self._log(
                f"Aviso: se hizo clic en '{target_title}' pero #main no cambió "
                f"(actual='{cur.get('headerTitle', '')}', hasMain={cur.get('hasMain')})."
            )
            return False
        except Exception as err:
            self._log(f"Error abriendo chat '{target_title}': {err}")
            return False

    def _scroll_open_conversation_up(self, page) -> None:
        """Hace scroll moderado hacia arriba en un chat YA LEÍDO para cargar el historial completo."""
        script = """
        () => {
          const main = document.querySelector('#main');
          if (!main) return false;
          const scrollers = Array.from(main.querySelectorAll('div[tabindex="0"], div[role="application"]'));
          for (const el of scrollers) {
            if (el.scrollHeight > el.clientHeight + 60) {
              el.scrollTop = Math.max(0, el.scrollTop - Math.max(600, el.clientHeight * 0.9));
              return true;
            }
          }
          return false;
        }
        """
        for _ in range(max(1, config.MAX_SCROLL_PASSES)):
            if self._stop_event.is_set() or self._has_incoming_call(page):
                break
            try:
                moved = page.evaluate(script)
                if not moved:
                    break
                time.sleep(0.55)
            except Exception:
                break

        # Volver suavemente al final para ver los mensajes más recientes
        try:
            page.evaluate(
                """() => {
                  const main = document.querySelector('#main');
                  if (!main) return;
                  const scrollers = Array.from(main.querySelectorAll('div[tabindex="0"], div[role="application"]'));
                  for (const el of scrollers) {
                    if (el.scrollHeight > el.clientHeight + 60) {
                      el.scrollTop = el.scrollHeight;
                    }
                  }
                }"""
            )
            time.sleep(0.35)
        except Exception:
            pass

    def _extract_audio_blob_from_bubble(self, page, bubble_index: int) -> Tuple[Optional[bytes], str, str]:
        """
        Lee cualquier transcripción nativa de WhatsApp Web o <audio src="blob:..."> ya cargado
        sin auto-reproducir audios en ráfaga (Opción B conservadora).
        """
        read_script = """
        async ({ idx, allowPlay }) => {
          const main = document.querySelector('#main');
          if (!main) return null;
          const nodes = Array.from(main.querySelectorAll('div.message-in, div.message-out'));
          const node = nodes[idx];
          if (!node) return null;

          // Transcripción nativa de WhatsApp Web si existe
          const trEl = node.querySelector('[data-testid="audio-transcription"], [data-testid*="transcript"]');
          const domTranscript = trEl ? (trEl.innerText || trEl.textContent || '').trim() : '';

          const fetchBlob = async (audioEl) => {
            if (!audioEl || !audioEl.src) return null;
            try {
              const resp = await fetch(audioEl.src);
              const blob = await resp.blob();
              const buf = await blob.arrayBuffer();
              const bytes = new Uint8Array(buf);
              let bin = '';
              const chunk = 0x8000;
              for (let i = 0; i < bytes.length; i += chunk) {
                bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
              }
              return { b64: btoa(bin), mime: blob.type || 'audio/ogg' };
            } catch {
              return null;
            }
          };

          let audioEl = node.querySelector('audio');
          if (audioEl && audioEl.src) {
            const got = await fetchBlob(audioEl);
            return { ...(got || {}), domTranscript };
          }

          // Solo pulsa Play si MARUZ_AUTO_PLAY_AUDIO=1 (desactivado por defecto en Opción B)
          if (allowPlay) {
            const playBtn = node.querySelector(
              'button[aria-label*="Reproducir"], button[aria-label*="Play"], [data-testid="audio-play"], [data-icon="audio-play"]'
            );
            if (playBtn) {
              playBtn.click();
              await new Promise((r) => setTimeout(r, 1100));
              const allAudios = Array.from(document.querySelectorAll('audio'));
              allAudios.forEach((a) => { try { a.muted = true; a.volume = 0; a.pause(); } catch {} });
              audioEl = node.querySelector('audio') || allAudios.find((a) => a.src && a.src.startsWith('blob:'));
              const got = await fetchBlob(audioEl);
              return { ...(got || {}), domTranscript };
            }
          }

          return { domTranscript };
        }
        """
        try:
            res = page.evaluate(read_script, {"idx": bubble_index, "allowPlay": config.AUTO_PLAY_AUDIO_ON_SCAN})
            if not isinstance(res, dict):
                return None, "audio/ogg", ""
            dom_tr = str(res.get("domTranscript") or "").strip()
            b64 = res.get("b64")
            mime = str(res.get("mime") or "audio/ogg")
            if b64:
                return base64.b64decode(b64), mime, dom_tr
            return None, mime, dom_tr
        except Exception:
            return None, "audio/ogg", ""

    def _read_full_open_conversation(self, page) -> Dict[str, Any]:
        """
        Escanea el hilo abierto completo (texto + adjuntos + notas de voz con transcripción).
        """
        self._scroll_open_conversation_up(page)

        script = r"""
        () => {
          const main = document.querySelector('#main');
          if (!main) return null;
          const headerTitleEl = main.querySelector(
            'header [data-testid="conversation-info-header-chat-title"], header span[dir="auto"][title], header span[title], header span[dir="auto"]'
          );
          const headerTitle = headerTitleEl ? (headerTitleEl.getAttribute('title') || headerTitleEl.textContent || '').trim() : '';

          // Intentar detectar número de teléfono si aparece en el subtítulo del header
          const headerSubEl = main.querySelector('header span[title*="+"], header [data-testid="conversation-info-header-chat-subtitle"]');
          const headerSub = headerSubEl ? (headerSubEl.textContent || '').trim() : '';

          let allNodes = Array.from(main.querySelectorAll('div.message-in, div.message-out'));
          if (!allNodes.length) {
            allNodes = Array.from(main.querySelectorAll('div[data-id^="true_"], div[data-id^="false_"]'));
          }
          if (!allNodes.length) {
            const preNodes = Array.from(main.querySelectorAll('[data-pre-plain-text]'));
            allNodes = preNodes.map((n) => n.closest('div[role="row"], div[data-id]') || n.parentElement).filter(Boolean);
          }

          const startOffset = Math.max(0, allNodes.length - 50);
          const slice = allNodes.slice(startOffset);

          const messages = slice.map((node, localIdx) => {
            const globalIdx = startOffset + localIdx;
            const dataId = node.getAttribute('data-id') || '';
            const isOut =
              node.classList.contains('message-out') ||
              dataId.startsWith('true_') ||
              Boolean(node.closest('.message-out'));

            const pre = node.querySelector('[data-pre-plain-text]');
            const meta = pre ? (pre.getAttribute('data-pre-plain-text') || '') : '';

            let textEls = Array.from(node.querySelectorAll('span.selectable-text, [data-testid="selectable-text"]'));
            if (!textEls.length) {
              textEls = Array.from(node.querySelectorAll('.copyable-text span[dir="ltr"], .copyable-text span[dir="auto"]'));
            }
            // Evitar texto duplicado cuando hay spans anidados
            const elSet = new Set(textEls);
            const leafTextEls = textEls.filter((el) => {
              let p = el.parentElement;
              while (p && p !== node) {
                if (elSet.has(p)) return false;
                p = p.parentElement;
              }
              return true;
            });
            let text = leafTextEls
              .map((el) => (el.innerText || el.textContent || '').trim())
              .filter(Boolean)
              .join('\n')
              .trim();

            const isAudio = Boolean(
              node.querySelector('audio, [data-testid="audio-play"], [data-icon="audio-play"], [data-icon="ptt-status"], button[aria-label*="mensaje de voz"], button[aria-label*="voice message"], button[aria-label*="Reproducir"]')
            );
            const trEl = node.querySelector('[data-testid="audio-transcription"], [data-testid*="transcript"]');
            const domTranscript = trEl ? (trEl.innerText || trEl.textContent || '').trim() : '';

            // Si es media sin texto (foto/video/documento/ubicación), dejar registro claro
            if (!text && !isAudio) {
              if (node.querySelector('img[src^="blob:"], [data-testid="image-thumb"]')) {
                text = '📷 Imagen enviada en WhatsApp';
              } else if (node.querySelector('video, [data-testid="video-thumb"], [data-icon="media-play"]')) {
                text = '🎥 Video enviado en WhatsApp';
              } else if (node.querySelector('[data-testid="document-thumb"], [data-icon*="document"]')) {
                text = '📄 Documento enviado en WhatsApp';
              } else if (node.querySelector('[data-testid="location-thumb"], a[href*="maps.google"], a[href*="maps.app"]')) {
                text = '📍 Ubicación compartida en WhatsApp';
              }
            }

            return {
              domIndex: globalIdx,
              direction: isOut ? 'outbound' : 'inbound',
              meta,
              text,
              isAudio,
              domTranscript
            };
          }).filter((m) => m.text || m.isAudio);

          return { headerTitle, headerSub, messages };
        }
        """
        try:
            conv = page.evaluate(script) or {}
        except Exception as err:
            self._log(f"Error leyendo conversación abierta en #main: {err}")
            return {}

        if not conv or not conv.get("messages"):
            return conv

        # Transcribir hasta las últimas 3 notas de voz encontradas en la conversación
        enriched_messages: List[Dict[str, Any]] = []
        audio_indices = [i for i, m in enumerate(conv["messages"]) if m.get("isAudio")][-3:]
        audio_index_set = set(audio_indices)

        for i, msg in enumerate(conv["messages"]):
            if msg.get("isAudio") and i in audio_index_set:
                audio_bytes, mime, dom_tr = self._extract_audio_blob_from_bubble(page, msg["domIndex"])
                combined_dom = dom_tr or msg.get("domTranscript") or ""
                tr_res = audio_transcriber.transcribe_and_store_audio(
                    audio_bytes=audio_bytes,
                    mime_type=mime,
                    dom_transcript=combined_dom,
                )
                transcript = (tr_res.get("transcript") or "").strip()
                if transcript:
                    with self._lock:
                        self.audios_transcribed += 1
                    msg["text"] = f"🎙️ [Audio transcrito]: {transcript}"
                elif not msg.get("text"):
                    msg["text"] = "🎙️ Nota de voz capturada (lista para reproducir y escuchar en el app)"
                msg["audioUrl"] = tr_res.get("audioUrl", "")
                msg["audioMime"] = tr_res.get("mimeType", mime)
                msg["audioEngine"] = tr_res.get("engine", "")
                msg["audioMeta"] = tr_res
            elif msg.get("isAudio") and not msg.get("text"):
                msg["text"] = (
                    f"🎙️ [Audio transcrito]: {msg['domTranscript']}"
                    if msg.get("domTranscript")
                    else "🎙️ Nota de voz en historial"
                )
            enriched_messages.append(msg)

        conv["messages"] = enriched_messages
        return conv

    def _mute_whatsapp_tab(self, page) -> None:
        try:
            page.evaluate(
                "() => { document.querySelectorAll('audio, video').forEach((el) => { try { el.muted = true; el.volume = 0; } catch {} }); }"
            )
        except Exception:
            pass

    def _run_loop(self) -> None:
        self._log(f"Iniciando Chrome dedicado (perfil {config.CHROME_PROFILE_DIR.name}, CDP {config.CHROME_CDP_PORT})...")
        if not launch_isolated_chrome(open_app_tab=True):
            self._set_state(
                "error",
                f"No se encontró Google Chrome instalado o no respondió en el puerto CDP {config.CHROME_CDP_PORT}. Verifica CHROME_PATH en bridge/.env.",
            )
            return

        try:
            with sync_playwright() as p:
                browser = p.chromium.connect_over_cdp(f"http://127.0.0.1:{config.CHROME_CDP_PORT}")
                context = browser.contexts[0] if browser.contexts else browser.new_context()

                app_url = f"http://{config.BRIDGE_HOST}:{config.BRIDGE_PORT}"
                app_page = None
                page = None
                for pg in context.pages:
                    u = pg.url or ""
                    if "web.whatsapp.com" in u:
                        page = pg
                    elif f":{config.BRIDGE_PORT}" in u:
                        app_page = pg

                if app_page is None:
                    app_page = context.new_page()
                    try:
                        app_page.goto(app_url, wait_until="domcontentloaded", timeout=25000)
                    except Exception:
                        pass

                if page is None:
                    page = context.new_page()
                    page.goto(config.WHATSAPP_WEB_URL, wait_until="domcontentloaded", timeout=45000)

                # Dejar al frente la pestaña de Asistente Maruz dentro del mismo Chrome dedicado
                try:
                    app_page.bring_to_front()
                except Exception:
                    pass

                self._log("Chrome conectado correctamente. Esperando sesión de WhatsApp Web...")

                while not self._stop_event.is_set():
                    self._mute_whatsapp_tab(page)
                    pane_visible = self._is_pane_side_ready(page)

                    if not pane_visible:
                        qr = self._capture_qr_screenshot(page)
                        if qr:
                            self._set_state(
                                "awaiting_qr",
                                "Escanea este QR oficial desde WhatsApp Business → Dispositivos vinculados → Vincular dispositivo (o directamente en la pestaña WhatsApp Web de este mismo Chrome).",
                                qr_data_url=qr,
                            )
                        else:
                            self._set_state("starting", "Cargando WhatsApp Web en este mismo Chrome dedicado...")
                        self._wait_interruptible(2.5)
                        continue

                    if self._has_incoming_call(page):
                        self._mute_whatsapp_tab(page)
                        with self._lock:
                            self.calls_ignored_count += 1
                        self._set_state(
                            "connected",
                            "📵 Llamada entrante detectada en WhatsApp Business (ignorada sin contestar). Esperando...",
                        )
                        self._wait_interruptible(4.0)
                        continue

                    with self._lock:
                        self.in_pause_mode = False
                    self._set_state(
                        "connected",
                        "Escaneando últimos chats en WhatsApp Web (Opción B: 1–5 chats/ciclo · Solo lectura · Sin abrir no leídos).",
                    )
                    scan_stats = self._scan_once(page)

                    # Si WhatsApp recién inició sesión y la lista lateral aún está hidratando (0 filas),
                    # reintentar en 4s en vez de entrar de una vez en la pausa larga de 17-97s.
                    if scan_stats.get("visibleRows", 0) == 0:
                        self._set_state(
                            "connected",
                            "⏳ WhatsApp conectado · esperando a que cargue la lista de chats (reintento en 4s)...",
                        )
                        self._wait_interruptible(4.0)
                        continue

                    self.cycle_count += 1
                    self.cycles_since_rest += 1
                    is_extended_rest = self.cycles_since_rest >= self.next_rest_threshold
                    if is_extended_rest:
                        wait_sec = random.uniform(config.REST_DURATION_MIN_SEC, config.REST_DURATION_MAX_SEC)
                        self.cycles_since_rest = 0
                        self.next_rest_threshold = random.randint(
                            config.REST_EVERY_MIN_CYCLES, config.REST_EVERY_MAX_CYCLES
                        )
                    else:
                        wait_sec = random.uniform(config.POLL_INTERVAL_MIN_SEC, config.POLL_INTERVAL_MAX_SEC)

                    self._pause_and_review_app(wait_sec, is_extended_rest=is_extended_rest)

                try:
                    browser.close()
                except Exception:
                    pass
        except Exception as err:
            with self._lock:
                self.last_error = str(err)
            self._log(f"ERROR fatal en puente Chrome: {err}")
            self._set_state("error", f"Error en puente Chrome: {err}")

    def _pause_and_review_app(self, wait_sec: float, is_extended_rest: bool = False) -> None:
        """
        Mientras WhatsApp Web está en pausa (sin tocar su DOM), opera únicamente
        sobre los propios chats del app en SQLite: revisa memoria, afina proyecto
        y genera recomendaciones pendientes.
        """
        with self._lock:
            self.in_pause_mode = True
        secs = int(round(wait_sec))
        rest_label = "Descanso largo" if is_extended_rest else "Pausa entre pasadas"
        self._set_state(
            "connected",
            f"⏸️ {rest_label} en WhatsApp ({secs}s) · Revisando y actualizando tus chats propios del app...",
        )

        # Ejecutar revisión local en SQLite (cero tráfico a WhatsApp Web)
        try:
            review = database.run_app_self_review(self.room_key, max_updates=3)
            with self._lock:
                self.app_reviews_done += 1
                self.auto_suggestions_generated += int(review.get("generatedSuggestions") or 0)
            if review.get("changed") and config.CLOUDFLARE_WORKER_URL:
                self.sync_cloud_bidirectional(push_after=True)
            extra = (
                f" ({review.get('generatedSuggestions', 0)} recomendaciones, {review.get('updatedProjects', 0)} proyectos ajustados)"
                if review.get("changed")
                else f" ({review.get('reviewed', 0)} chats del app al día)"
            )
            self._log(f"{rest_label} ({secs}s) · App revisado{extra}.")
            self._set_state(
                "connected",
                f"⏸️ {rest_label} en WhatsApp ({secs}s) · App revisado{extra}.",
            )
        except Exception as err:
            self._log(f"Aviso durante revisión en pausa: {err}")

        self._wait_interruptible(wait_sec)
        with self._lock:
            self.in_pause_mode = False

    def _classify_row_priority(
        self,
        row: Dict[str, Any],
        stage_map: Dict[str, Dict[str, str]],
        now_ts: Optional[float] = None,
    ) -> Tuple[int, str]:
        """
        Clasifica cada chat visible en #pane-side (Opción B conservadora con cooldown):
        0 = Chat NUEVO (aún no existe en el app)
        1 = Chat marcado como 'resuelto' en el app (inmediato si cambió la vista previa;
            si no cambió, espera el enfriamiento por chat para no re-abrirlo en bucle)
        2 = Chat existente con vista previa nueva
        3 = Chat existente ya visto sin cambios (omitido)
        """
        title = row.get("title", "")
        preview = row.get("preview", "")
        row_sig = f"{title}|{preview}|{'U' if row.get('hasUnread') else 'R'}"
        sig_changed = self._last_seen_row_sig.get(title) != row_sig

        phone_id = database.normalize_phone_id(title)
        by_id = stage_map.get("byId", {})
        by_name = stage_map.get("byName", {})

        stage = None
        if len(phone_id) >= 7 and phone_id in by_id:
            stage = by_id[phone_id]
        elif title.strip().lower() in by_name:
            stage = by_name[title.strip().lower()]

        now_val = now_ts if now_ts is not None else time.time()
        last_opened = self._last_opened_at.get(title, 0.0)
        cooldown_ready = (now_val - last_opened) >= config.CHAT_COOLDOWN_SEC

        if stage is None:
            if not sig_changed and (row.get("hasUnread") or not cooldown_ready):
                return 3, "cooldown"
            return 0, "new"

        if stage == "resuelto":
            if sig_changed or cooldown_ready:
                return 1, "resuelto"
            return 3, "cooldown"

        if sig_changed:
            return 2, "updated"
        return 3, "unchanged"

    def _scan_once(self, page) -> Dict[str, int]:
        stats = {"visibleRows": 0, "candidates": 0, "opened": 0, "inserted": 0, "unreadProtected": 0}

        # 0) Si hay nube configurada, primero jalar novedades (trae todos los 'Resuelto' marcados en otros dispositivos)
        if config.CLOUDFLARE_WORKER_URL:
            self.sync_cloud_bidirectional(push_after=False)

        if self._has_incoming_call(page):
            with self._lock:
                self.calls_ignored_count += 1
            return stats

        rows = self._read_visible_chat_rows(page)
        stats["visibleRows"] = len(rows)
        if not rows:
            with self._lock:
                self.last_scan_summary = "0 filas detectadas en #pane-side (esperando carga de chats)"
            self._log(self.last_scan_summary)
            return stats

        stage_map = database.get_client_stage_map(self.room_key)
        now_ts = time.time()

        # Ordenar priorizando: (0) chats NUEVOS, (1) chats en 'resuelto', (2) chats con novedad; conservando recencia
        candidates: List[Tuple[int, int, str, Dict[str, Any]]] = []
        for idx, row in enumerate(rows):
            if row.get("isGroup") or not row.get("title"):
                continue
            prio, reason = self._classify_row_priority(row, stage_map, now_ts=now_ts)
            if prio == 3:
                continue
            candidates.append((prio, idx, reason, row))
        candidates.sort(key=lambda item: (item[0], item[1]))
        stats["candidates"] = len(candidates)

        cycle_limit = random.randint(config.CHATS_PER_CYCLE_MIN, config.CHATS_PER_CYCLE_MAX)
        self._log(
            f"Pasada #{self.cycle_count + 1}: {len(rows)} chats visibles, "
            f"{len(candidates)} candidatos (límite ciclo={cycle_limit})."
        )

        for prio, _idx, reason, row in candidates[:cycle_limit]:
            if self._stop_event.is_set() or self._has_incoming_call(page):
                break

            title = row.get("title", "")
            preview = row.get("preview", "")
            row_sig = f"{title}|{preview}|{'U' if row.get('hasUnread') else 'R'}"

            # REGLA 1: CHAT SIN LEER -> JAMÁS ABRIRLO (solo registrar vista previa sin hacer clic)
            if row.get("hasUnread"):
                stats["unreadProtected"] += 1
                with self._lock:
                    self.unread_protected_count += 1
                self._last_seen_row_sig[title] = row_sig
                self._log(f"Chat '{title}' SIN LEER -> protegido (solo vista previa).")
                if preview:
                    is_out = preview.lower().startswith(("tú:", "tu:", "you:"))
                    clean_preview = preview.split(":", 1)[1].strip() if is_out and ":" in preview else preview
                    if row.get("hasAudioPreview") and "audio" not in clean_preview.lower() and "voz" not in clean_preview.lower():
                        clean_preview = f"🎙️ Nota de voz pendiente (chat conservado como NO leído) · {clean_preview}"
                    res = database.correlate_whatsapp_message(
                        room_key=self.room_key,
                        raw_phone_or_title=title,
                        contact_name=title,
                        message_text=clean_preview,
                        direction="outbound" if is_out else "inbound",
                        unread_protected=True,
                        auto_suggest=True,
                    )
                    if res.get("inserted"):
                        stats["inserted"] += 1
                        with self._lock:
                            self.messages_synced += 1
                            if res.get("autoSuggested"):
                                self.auto_suggestions_generated += 1
                        self._log(f"  -> Vista previa registrada para '{title}' (ID={res.get('phoneId')}).")
                        if config.CLOUDFLARE_WORKER_URL:
                            self.sync_cloud_bidirectional(push_after=True)
                continue

            # REGLA 2: CHAT YA LEÍDO (nuevo, resuelto o actualizado) -> abrir con evento CDP confiable, escanear completo y guardar
            self._set_state("connected", f"🔍 Abriendo chat leído '{title}' ({reason})...")
            self._log(f"Abriendo chat leído '{title}' (motivo={reason})...")
            if not self._safe_open_read_chat(page, title):
                continue

            stats["opened"] += 1
            self._last_opened_at[title] = time.time()
            conv = self._read_full_open_conversation(page)
            self._last_seen_row_sig[title] = row_sig

            msgs = conv.get("messages") if isinstance(conv, dict) else None
            if msgs:
                last = msgs[-1]
                identifier = conv.get("headerTitle") or title
                if len(database.normalize_phone_id(identifier)) < 7 and conv.get("headerSub"):
                    if len(database.normalize_phone_id(conv["headerSub"])) >= 7:
                        identifier = conv["headerSub"]

                self._log(f"  -> Leídos {len(msgs)} mensajes de '{identifier}' (último={last.get('direction')}).")

                # Si el chat estaba 'resuelto' y el último mensaje sigue siendo nuestro (outbound), no lo reabrimos
                if reason == "resuelto" and last.get("direction") == "outbound":
                    time.sleep(max(1.2, config.CHAT_INSPECT_PAUSE_SEC))
                    continue

                res = database.correlate_whatsapp_message(
                    room_key=self.room_key,
                    raw_phone_or_title=identifier,
                    contact_name=conv.get("headerTitle") or title,
                    message_text=last.get("text") or "",
                    direction=last.get("direction") or "inbound",
                    history_messages=msgs[:-1],
                    audio_meta=last.get("audioMeta"),
                    unread_protected=False,
                    auto_suggest=True,
                )
                if res.get("inserted"):
                    stats["inserted"] += 1
                    with self._lock:
                        self.messages_synced += 1
                        if res.get("autoSuggested"):
                            self.auto_suggestions_generated += 1
                    self._log(
                        f"  -> Guardado en App (ID={res.get('phoneId')}, sugerencia={'SI' if res.get('autoSuggested') else 'NO'})."
                    )
                    if config.CLOUDFLARE_WORKER_URL:
                        self.sync_cloud_bidirectional(push_after=True)
                else:
                    self._log(f"  -> Sin novedad nueva para '{identifier}' ({res.get('reason')}).")
            elif preview:
                # Respaldo si #main no devolvió burbujas de texto pero sí había vista previa
                is_out = preview.lower().startswith(("tú:", "tu:", "you:"))
                clean_preview = preview.split(":", 1)[1].strip() if is_out and ":" in preview else preview
                res = database.correlate_whatsapp_message(
                    room_key=self.room_key,
                    raw_phone_or_title=title,
                    contact_name=title,
                    message_text=clean_preview,
                    direction="outbound" if is_out else "inbound",
                    unread_protected=False,
                    auto_suggest=True,
                )
                if res.get("inserted"):
                    stats["inserted"] += 1
                    with self._lock:
                        self.messages_synced += 1
                        if res.get("autoSuggested"):
                            self.auto_suggestions_generated += 1
                    if config.CLOUDFLARE_WORKER_URL:
                        self.sync_cloud_bidirectional(push_after=True)
            else:
                self._log(f"  -> Chat '{title}' abierto pero sin mensajes extraíbles.")

            time.sleep(max(1.5, config.CHAT_INSPECT_PAUSE_SEC))

        summary = (
            f"{stats['visibleRows']} visibles · {stats['candidates']} candidatos · "
            f"{stats['opened']} abiertos · {stats['inserted']} guardados · "
            f"{stats['unreadProtected']} no leídos protegidos"
        )
        with self._lock:
            self.last_scan_at = _utc_now()
            self.last_scan_summary = summary
            self.last_error = ""
        self._log(f"Resumen pasada: {summary}")
        return stats

    def _wait_interruptible(self, seconds: float) -> None:
        self._scan_now_event.clear()
        deadline = time.time() + max(0.5, seconds)
        last_pull = time.time()
        pull_interval = max(6.0, float(config.CLOUD_SYNC_PULL_SEC))
        while time.time() < deadline and not self._stop_event.is_set():
            if self._scan_now_event.wait(timeout=0.5):
                self._scan_now_event.clear()
                break
            if config.CLOUDFLARE_WORKER_URL and (time.time() - last_pull) >= pull_interval:
                last_pull = time.time()
                self.push_cloud_async(push_after=False)
