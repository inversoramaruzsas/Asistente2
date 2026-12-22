"""
Servidor Puente Local · Asistente2 Maruz S.A.S. (http://127.0.0.1:8766)
- Independiente 100% de Asistente 1 (8765 / CDP 9335) y del bot Meta (CDP 9333).
1. Persistencia SQLite automática (/api/sync) en asistente_maruz_2.db.
2. Puente de Chrome aislado (CDP 9336) en modo SOLO LECTURA para WhatsApp Web:
   - NUNCA abre chats sin leer ni contesta llamadas.
   - Escanea conversaciones leídas completas + notas de voz (reproducción + transcripción).
   - Genera DE INMEDIATO el próximo paso sugerido en formato corto (mitad de extensión).
   - Sincroniza bidireccionalmente con la nube 24/7 independiente de Asistente2.
3. Sirve audios capturados en /api/bridge/audio/<archivo>, transcripción en /api/bridge/transcribe y sugerencias en /api/bridge/suggest.
"""

import base64
import json
import mimetypes
import os
import re
import socket
import subprocess
import sys
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, Optional

import audio_transcriber
import auto_suggester
import auto_updater
import config
import database
from whatsapp_reader import WhatsAppBridgeWorker

_LOCK_SOCKET = None
_SERVER: Optional[ThreadingHTTPServer] = None
_RESTART_REQUESTED = False
_WORKER = WhatsAppBridgeWorker(room_key=config.DEFAULT_SYNC_ROOM)
_UPDATER: Optional[auto_updater.AutoUpdater] = None


def acquire_single_instance_lock() -> bool:
    global _LOCK_SOCKET
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        s.bind(("127.0.0.1", config.LOCK_PORT))
        s.listen(1)
        _LOCK_SOCKET = s
        return True
    except OSError:
        s.close()
        return False


def detect_lan_ip() -> str:
    """Detecta la IP local Wi-Fi/LAN del PC para abrir el app desde el celular en la misma red."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        if ip and not ip.startswith("127."):
            return ip
    except Exception:
        pass
    finally:
        try:
            s.close()
        except Exception:
            pass
    try:
        ip = socket.gethostbyname(socket.gethostname())
        if ip and not ip.startswith("127."):
            return ip
    except Exception:
        pass
    return "127.0.0.1"


def get_lan_url() -> str:
    ip = detect_lan_ip()
    return f"http://{ip}:{config.BRIDGE_PORT}" if ip and ip != "127.0.0.1" else ""


def persist_cloud_url_to_env(worker_url: str) -> None:
    """Guarda o actualiza MARUZ2_CLOUD_SYNC_URL en bridge/.env sin tocar otras claves existentes."""
    clean = str(worker_url or "").strip().rstrip("/")
    config.CLOUDFLARE_WORKER_URL = clean
    env_path = config.BASE_DIR / ".env"
    lines = []
    if env_path.exists():
        lines = env_path.read_text(encoding="utf-8").splitlines()
    replaced = False
    out_lines = []
    for line in lines:
        if line.strip().startswith(("MARUZ2_CLOUD_SYNC_URL=", "CLOUDFLARE_WORKER_URL=")):
            out_lines.append(f"MARUZ2_CLOUD_SYNC_URL={clean}")
            replaced = True
        else:
            out_lines.append(line)
    if not replaced:
        out_lines.append(f"MARUZ2_CLOUD_SYNC_URL={clean}")
    env_path.write_text("\n".join(out_lines).rstrip() + "\n", encoding="utf-8")


def sanitize_room(raw: str) -> str:
    cleaned = "".join(ch for ch in str(raw or "").strip().lower() if ch.isalnum() or ch in ("_", "-"))
    return cleaned[:64] if len(cleaned) >= 6 else config.DEFAULT_SYNC_ROOM


class Maruz2BridgeHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args: Any) -> None:
        sys.stdout.write(f"[Puente Asistente2] {self.command} {self.path}\n")
        sys.stdout.flush()

    def _send_cors_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Cache-Control", "no-store")

    def _send_json(self, payload: Dict[str, Any], status: int = 200) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self._send_cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self) -> Dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._send_cors_headers()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)

        if path == "/api/health":
            import antigravity_local
            st = _WORKER.get_status()
            ag_ready = antigravity_local.is_antigravity_local_available()
            upd = _UPDATER.get_status() if _UPDATER else {"commit": auto_updater.get_current_commit()}
            self._send_json(
                {
                    "ok": True,
                    "instance": "asistente2",
                    "platform": "local-bridge",
                    "ai": True,
                    "requiresApiKey": False,
                    "antigravityLocal": ag_ready,
                    "engineLabel": "Antigravity PC" if ag_ready else "Motor Local PC",
                    "bridgeAi": True,
                    "kv": True,
                    "bridge": True,
                    "audioTranscribe": True,
                    "whisperAvailable": st["whisperAvailable"],
                    "cloudMirrorConfigured": st["cloudMirrorConfigured"],
                    "cloudWorkerUrl": config.CLOUDFLARE_WORKER_URL,
                    "lanIp": detect_lan_ip(),
                    "lanUrl": get_lan_url(),
                    "whatsappStatus": st["status"],
                    "lastScanSummary": st.get("lastScanSummary", ""),
                    "uiVersion": upd.get("commit", "local"),
                    "updater": upd,
                    "cdpPort": config.CHROME_CDP_PORT,
                }
            )
            return

        if path == "/api/sync":
            room = sanitize_room((qs.get("room") or [config.DEFAULT_SYNC_ROOM])[0])
            if (qs.get("refresh") or [""])[0] == "1" and config.CLOUDFLARE_WORKER_URL:
                try:
                    _WORKER.sync_cloud_bidirectional(push_after=True)
                except Exception:
                    pass
            data = database.get_room_state(room)
            self._send_json({"ok": True, "kvConfigured": True, "storage": "sqlite-local", "data": data})
            return

        if path == "/api/bridge/status":
            import antigravity_local
            st = _WORKER.get_status()
            upd = _UPDATER.get_status() if _UPDATER else {"commit": auto_updater.get_current_commit()}
            st["antigravityLocal"] = antigravity_local.is_antigravity_local_available()
            st["requiresApiKey"] = False
            st["lanIp"] = detect_lan_ip()
            st["lanUrl"] = get_lan_url()
            st["cloudWorkerUrl"] = config.CLOUDFLARE_WORKER_URL
            st["uiVersion"] = upd.get("commit", "local")
            st["updater"] = upd
            self._send_json(st)
            return

        if path == "/api/bridge/qr":
            self._send_json(_WORKER.get_qr())
            return

        if path.startswith("/api/bridge/audio/"):
            fname = path.split("/api/bridge/audio/", 1)[1]
            self._serve_cached_audio(fname)
            return

        self._serve_static_file(path)

    def do_PUT(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)

        if path == "/api/sync":
            room = sanitize_room((qs.get("room") or [config.DEFAULT_SYNC_ROOM])[0])
            try:
                payload = self._read_json_body()
                saved = database.save_room_state(room, payload, merge_existing=True)
                if config.CLOUDFLARE_WORKER_URL:
                    _WORKER.push_cloud_async(push_after=True)
                self._send_json({"ok": True, "kvConfigured": True, "storage": "sqlite-local", "updatedAt": saved["updatedAt"]})
            except Exception as err:
                self._send_json({"ok": False, "error": str(err)}, 400)
            return

        self._send_json({"ok": False, "error": "Ruta PUT no encontrada"}, 404)

    def do_POST(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path == "/api/ai":
            try:
                import antigravity_local
                body = self._read_json_body()
                ag_ready = antigravity_local.is_antigravity_local_available()

                if body.get("ping"):
                    self._send_json(
                        {
                            "ok": True,
                            "model": "Antigravity Local PC (Asistente2)" if ag_ready else "Motor Local PC (Asistente2)",
                            "pong": "OK",
                        }
                    )
                    return

                system_prompt = str(body.get("systemPrompt") or "")[:24000]
                turns = body.get("turns") if isinstance(body.get("turns"), list) else []

                # 1) Prioridad 1: Antigravity Local en este PC (sin API Key)
                if ag_ready:
                    turns_txt = "\n".join(
                        f"{'ASESORA' if t.get('role') == 'assistant' else 'CLIENTE'}: {str(t.get('content') or '')[:1500]}"
                        for t in turns[-18:]
                    )
                    full_prompt = (
                        f"{system_prompt}\n\n"
                        "RECUERDA: Habla en primera persona como la asesora Nathalia Ávila con mensajes CORTOS (máximo 45 a 75 palabras en option1, option2 y reminder, la mitad de lo habitual).\n\n"
                        f"CONVERSACIÓN:\n{turns_txt}\n\nDevuelve SOLO el JSON válido solicitado."
                    )
                    ag_res = antigravity_local.generate_with_antigravity(full_prompt)
                    if ag_res and ag_res.get("option1"):
                        self._send_json(
                            {
                                "ok": True,
                                "model": ag_res.get("_engineUsed") or "Antigravity Local PC",
                                "visionUsed": False,
                                "parsed": ag_res,
                            }
                        )
                        return

                # 2) Respaldo inmediato 100% local (sin API Key) en formato conciso
                last_user = ""
                for t in reversed(turns):
                    if t.get("role") != "assistant":
                        last_user = str(t.get("content") or "")
                        break
                pseudo_client = {
                    "phone": "cliente",
                    "name": "",
                    "projectId": "shalom",
                    "stage": "contacto",
                    "messages": [{"role": "client", "text": last_user}],
                }
                proj = auto_suggester.detect_project(last_user, "shalom")
                sched = auto_suggester._get_yopal_schedule()
                native = auto_suggester._generate_native_suggestion(pseudo_client, proj, sched)
                self._send_json(
                    {
                        "ok": True,
                        "model": "Puente Local PC Asistente2 (Conciso)",
                        "visionUsed": False,
                        "parsed": native,
                    }
                )
            except Exception as err:
                self._send_json({"ok": False, "error": str(err)}, 500)
            return

        if path == "/api/bridge/start":
            body = self._read_json_body()
            room = sanitize_room(body.get("room") or config.DEFAULT_SYNC_ROOM)
            self._send_json(_WORKER.start(room_key=room))
            return

        if path == "/api/bridge/stop":
            self._send_json(_WORKER.stop())
            return

        if path == "/api/bridge/scan-now":
            if config.CLOUDFLARE_WORKER_URL:
                _WORKER.push_cloud_async(push_after=True)
            self._send_json(_WORKER.trigger_scan_now())
            return

        if path == "/api/bridge/config":
            try:
                body = self._read_json_body()
                worker_url = str(body.get("cloudWorkerUrl") or body.get("cloudflareWorkerUrl") or "").strip().rstrip("/")
                room = sanitize_room(body.get("room") or _WORKER.room_key)
                _WORKER.room_key = room
                persist_cloud_url_to_env(worker_url)
                synced = False
                if worker_url:
                    synced = _WORKER.sync_cloud_bidirectional(push_after=True)
                self._send_json(
                    {
                        "ok": True,
                        "cloudWorkerUrl": config.CLOUDFLARE_WORKER_URL,
                        "cloudMirrorConfigured": bool(config.CLOUDFLARE_WORKER_URL),
                        "synced": synced,
                        "roomKey": room,
                    }
                )
            except Exception as err:
                self._send_json({"ok": False, "error": str(err)}, 400)
            return

        if path == "/api/bridge/update":
            if _UPDATER is None:
                self._send_json({"ok": False, "error": "AutoUpdater no inicializado"}, 503)
                return
            self._send_json(_UPDATER.check_and_apply())
            return

        if path == "/api/bridge/transcribe":
            try:
                body = self._read_json_body()
                raw_b64 = str(body.get("audioBase64") or body.get("audioDataUrl") or "")
                mime = str(body.get("mimeType") or "audio/ogg")
                if raw_b64.startswith("data:"):
                    header, b64_part = raw_b64.split(",", 1)
                    m = re.match(r"data:([^;]+)", header)
                    if m:
                        mime = m.group(1)
                    raw_b64 = b64_part
                audio_bytes = base64.b64decode(raw_b64) if raw_b64 else b""
                if not audio_bytes:
                    self._send_json({"ok": False, "error": "Audio vacío"}, 400)
                    return
                res = audio_transcriber.transcribe_and_store_audio(
                    audio_bytes=audio_bytes,
                    mime_type=mime,
                    dom_transcript=str(body.get("domTranscript") or ""),
                )
                self._send_json(res)
            except Exception as err:
                self._send_json({"ok": False, "error": str(err)}, 400)
            return

        if path == "/api/bridge/suggest":
            try:
                body = self._read_json_body()
                client = body.get("client")
                if not isinstance(client, dict):
                    room = sanitize_room(body.get("room") or config.DEFAULT_SYNC_ROOM)
                    cid = str(body.get("clientId") or "")
                    state = database.get_room_state(room) or {}
                    client = next((c for c in (state.get("clients") or []) if c.get("id") == cid), None)
                if not client:
                    self._send_json({"ok": False, "error": "Cliente no encontrado"}, 404)
                    return
                suggestion = auto_suggester.generate_next_step(client)
                self._send_json({"ok": True, "suggestion": suggestion})
            except Exception as err:
                self._send_json({"ok": False, "error": str(err)}, 400)
            return

        if path == "/api/bridge/ingest":
            try:
                body = self._read_json_body()
                room = sanitize_room(body.get("room") or config.DEFAULT_SYNC_ROOM)
                audio_meta = None
                raw_audio = str(body.get("audioBase64") or body.get("audioDataUrl") or "")
                if raw_audio:
                    mime = str(body.get("audioMime") or "audio/ogg")
                    if raw_audio.startswith("data:"):
                        header, raw_audio = raw_audio.split(",", 1)
                        m = re.match(r"data:([^;]+)", header)
                        if m:
                            mime = m.group(1)
                    audio_meta = audio_transcriber.transcribe_and_store_audio(
                        audio_bytes=base64.b64decode(raw_audio),
                        mime_type=mime,
                        dom_transcript=str(body.get("domTranscript") or ""),
                    )

                msg_text = str(body.get("text") or "")
                if audio_meta and audio_meta.get("transcript") and not msg_text:
                    msg_text = f"🎙️ [Audio transcrito]: {audio_meta['transcript']}"

                res = database.correlate_whatsapp_message(
                    room_key=room,
                    raw_phone_or_title=body.get("phone") or body.get("contactName") or "",
                    contact_name=body.get("contactName") or "",
                    message_text=msg_text,
                    direction=body.get("direction") or "inbound",
                    history_messages=body.get("history") or None,
                    audio_meta=audio_meta,
                    unread_protected=bool(body.get("unreadProtected", False)),
                    auto_suggest=bool(body.get("autoSuggest", True)),
                )
                if res.get("inserted") and config.CLOUDFLARE_WORKER_URL:
                    _WORKER.sync_cloud_bidirectional(push_after=True)
                self._send_json({"ok": True, **res, "audio": audio_meta})
            except Exception as err:
                self._send_json({"ok": False, "error": str(err)}, 400)
            return

        self._send_json({"ok": False, "error": "Ruta POST no encontrada"}, 404)

    def _serve_cached_audio(self, filename: str) -> None:
        if not re.match(r"^[a-zA-Z0-9_.-]+$", filename) or ".." in filename:
            self.send_error(403, "Nombre de audio inválido")
            return
        file_path = (config.AUDIO_CACHE_DIR / filename).resolve()
        try:
            file_path.relative_to(config.AUDIO_CACHE_DIR.resolve())
        except ValueError:
            self.send_error(403, "Acceso denegado")
            return
        if not file_path.exists() or not file_path.is_file():
            self.send_error(404, "Audio no encontrado")
            return
        mime, _ = mimetypes.guess_type(str(file_path))
        if filename.endswith(".ogg") or filename.endswith(".opus"):
            mime = "audio/ogg"
        data = file_path.read_bytes()
        self.send_response(200)
        self._send_cors_headers()
        self.send_header("Content-Type", mime or "audio/ogg")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _serve_static_file(self, url_path: str) -> None:
        rel = "index.html" if url_path in ("", "/") else url_path.lstrip("/")
        if rel.startswith(("bridge/", ".git", "worker.js", "wrangler.jsonc")) or ".." in rel:
            self.send_error(403, "Acceso denegado")
            return
        file_path = (config.APP_ROOT / rel).resolve()
        try:
            file_path.relative_to(config.APP_ROOT.resolve())
        except ValueError:
            self.send_error(403, "Acceso denegado")
            return
        if not file_path.exists() or not file_path.is_file():
            self.send_error(404, "No encontrado")
            return

        mime, _ = mimetypes.guess_type(str(file_path))
        data = file_path.read_bytes()
        self.send_response(200)
        self._send_cors_headers()
        self.send_header("Content-Type", mime or "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def _auto_launch_chrome_profile() -> None:
    import time
    time.sleep(0.7)
    _WORKER.start(room_key=config.DEFAULT_SYNC_ROOM)


def _trigger_hot_restart(new_commit: str) -> None:
    """Reinicia solo el proceso Python del puente (SIN cerrar Chrome ni perder el QR de WhatsApp)."""
    global _RESTART_REQUESTED
    _RESTART_REQUESTED = True
    print(f"\n[Puente Asistente2] Aplicando actualización {new_commit} en caliente (Chrome y WhatsApp siguen abiertos)...", flush=True)
    try:
        _WORKER.stop()
    except Exception:
        pass
    if _SERVER is not None:
        try:
            _SERVER.shutdown()
        except Exception:
            pass


def _release_lock_socket() -> None:
    global _LOCK_SOCKET
    if _LOCK_SOCKET is not None:
        try:
            _LOCK_SOCKET.close()
        except Exception:
            pass
        _LOCK_SOCKET = None


def main() -> None:
    global _SERVER, _UPDATER, _RESTART_REQUESTED
    if not acquire_single_instance_lock():
        print(f"[Puente Asistente2] Ya existe una instancia activa en http://{config.BRIDGE_HOST}:{config.BRIDGE_PORT}")
        sys.exit(0)

    database.init_db()
    config.AUDIO_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    _SERVER = ThreadingHTTPServer((config.BRIDGE_BIND_HOST, config.BRIDGE_PORT), Maruz2BridgeHandler)
    _UPDATER = auto_updater.AutoUpdater(
        on_restart_required=_trigger_hot_restart,
        interval_sec=config.AUTO_UPDATE_INTERVAL_SEC,
    )
    if config.AUTO_UPDATE_ENABLED:
        _UPDATER.start()

    # Empujar al instante lo que ya exista en SQLite hacia Cloud Run + GitHub Pages de Asistente2
    if config.CLOUDFLARE_WORKER_URL:
        _WORKER.push_cloud_async(push_after=True)

    lan_url = get_lan_url()
    print("=" * 70)
    print("  ASISTENTE2 · CHROME DEDICADO INDEPENDIENTE (MENSAJES CORTOS 50%)")
    print(f"  App local PC:   http://{config.BRIDGE_HOST}:{config.BRIDGE_PORT}")
    if lan_url:
        print(f"  Celular Wi-Fi:  {lan_url}  (mismo Wi-Fi, sin escanear QR allá)")
    print("  App en línea:   https://inversoramaruzsas.github.io/Asistente2/ (sync 24/7 en vivo)")
    print(f"  Nube 24/7:      {config.CLOUDFLARE_WORKER_URL}")
    print(f"  Chrome perfil:  {config.CHROME_PROFILE_DIR} (CDP {config.CHROME_CDP_PORT})")
    print(f"  Base SQLite:    {config.DB_PATH}")
    print(f"  Audio/Whisper:  {'faster-whisper LOCAL OK' if audio_transcriber.is_faster_whisper_available() else 'Nativo WhatsApp / Whisper opcional'}")
    print(f"  Auto-Update:    {'ACTIVO cada ' + str(int(config.AUTO_UPDATE_INTERVAL_SEC)) + 's (sin cerrar Chrome)' if config.AUTO_UPDATE_ENABLED else 'Desactivado'} · commit {_UPDATER.current_commit}")
    print("  Protecciones:   SOLO LECTURA | NO abre chats sin leer | NO contesta llamadas")
    print("  Atajo Windows:  Ctrl + Alt + Shift (izquierdo) + D (NO inicia con Windows)")
    print("=" * 70)
    sys.stdout.flush()

    if config.AUTO_START_CHROME and "--no-browser" not in sys.argv:
        threading.Thread(target=_auto_launch_chrome_profile, name="Maruz2AutoChrome", daemon=True).start()

    try:
        _SERVER.serve_forever()
    except KeyboardInterrupt:
        print("\n[Puente Asistente2] Cerrando ordenadamente...")
    finally:
        if _UPDATER:
            _UPDATER.stop()
        _WORKER.stop()
        try:
            _SERVER.server_close()
        except Exception:
            pass
        _release_lock_socket()

    if _RESTART_REQUESTED:
        if os.getenv("MARUZ2_PARENT_SUPERVISOR") == "1":
            sys.exit(auto_updater.RESTART_EXIT_CODE)
        subprocess.Popen([sys.executable, str(Path(__file__).resolve()), *sys.argv[1:]], cwd=str(config.BASE_DIR))
        sys.exit(0)


if __name__ == "__main__":
    main()
