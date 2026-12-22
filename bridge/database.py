"""
Base de datos SQLite persistente para Asistente Maruz (puente local PC).
- Comparte clientes, historiales, citas Gantt y API Key cifrada entre TODOS los navegadores del equipo.
- Correlaciona mensajes nuevos observados en WhatsApp Web por ID de teléfono sin duplicarlos.
"""

import json
import re
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

import config

_LOCK = threading.RLock()


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def normalize_phone_id(raw: str) -> str:
    digits = re.sub(r"\D", "", str(raw or ""))
    if not digits:
        return ""
    if len(digits) == 12 and digits.startswith("57"):
        return digits[2:]
    return digits


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(str(config.DB_PATH), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    with _LOCK:
        config.DB_PATH.parent.mkdir(parents=True, exist_ok=True)
        conn = _connect()
        try:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS sync_rooms (
                    room_key TEXT PRIMARY KEY,
                    updated_at TEXT NOT NULL,
                    payload_json TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS whatsapp_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    event_hash TEXT UNIQUE NOT NULL,
                    phone_id TEXT NOT NULL,
                    contact_name TEXT,
                    direction TEXT NOT NULL DEFAULT 'inbound',
                    message_text TEXT NOT NULL,
                    captured_at TEXT NOT NULL
                );
                """
            )
            conn.commit()
        finally:
            conn.close()


def get_room_state(room_key: str) -> Optional[Dict[str, Any]]:
    with _LOCK:
        conn = _connect()
        try:
            row = conn.execute(
                "SELECT payload_json FROM sync_rooms WHERE room_key = ?",
                (room_key,),
            ).fetchone()
            if not row:
                return None
            return json.loads(row["payload_json"])
        finally:
            conn.close()


def _merge_messages(existing_msgs: List[Dict[str, Any]], incoming_msgs: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    by_id: Dict[str, Dict[str, Any]] = {}
    for m in list(existing_msgs or []) + list(incoming_msgs or []):
        if not isinstance(m, dict) or not m.get("id"):
            continue
        mid = str(m["id"])
        prev = by_id.get(mid)
        if not prev:
            by_id[mid] = dict(m)
        else:
            merged = {**prev, **m}
            merged["imageDataUrl"] = m.get("imageDataUrl") or prev.get("imageDataUrl")
            merged["audioUrl"] = m.get("audioUrl") or prev.get("audioUrl")
            merged["audioDataUrl"] = m.get("audioDataUrl") or prev.get("audioDataUrl")
            merged["outcome"] = m.get("outcome") or prev.get("outcome")
            merged["usedOption"] = m.get("usedOption") or prev.get("usedOption")
            merged["feedbackNote"] = m.get("feedbackNote") or prev.get("feedbackNote") or ""
            merged["resolved"] = bool(m.get("resolved") or prev.get("resolved"))
            merged["resolvedAt"] = m.get("resolvedAt") or prev.get("resolvedAt")
            by_id[mid] = merged
    return sorted(by_id.values(), key=lambda x: str(x.get("createdAt") or ""))


def save_room_state(room_key: str, payload: Dict[str, Any], merge_existing: bool = True) -> Dict[str, Any]:
    with _LOCK:
        existing = get_room_state(room_key) if merge_existing else None
        updated_at = payload.get("updatedAt") or _utc_now_iso()

        if existing and isinstance(existing, dict):
            deleted_set = set(existing.get("deletedClientIds") or []) | set(payload.get("deletedClientIds") or [])
            ex_by_id = {c["id"]: c for c in (existing.get("clients") or []) if isinstance(c, dict) and c.get("id")}
            in_by_id = {c["id"]: c for c in (payload.get("clients") or []) if isinstance(c, dict) and c.get("id")}
            in_deleted = set(payload.get("deletedClientIds") or [])
            ex_has_real = any(not c.get("isDemo") for c in ex_by_id.values())
            in_has_real = any(not c.get("isDemo") for c in in_by_id.values())

            merged_clients: List[Dict[str, Any]] = []
            for cid in list(dict.fromkeys(list(in_by_id.keys()) + list(ex_by_id.keys()))):
                if cid in deleted_set:
                    continue
                ex_c = ex_by_id.get(cid)
                in_c = in_by_id.get(cid)
                if in_c and not ex_c:
                    if in_c.get("isDemo") and ex_has_real:
                        continue
                    merged_clients.append(in_c)
                elif ex_c and not in_c:
                    if ex_c.get("isDemo") and in_has_real:
                        continue
                    if cid not in in_deleted:
                        merged_clients.append(ex_c)
                elif ex_c and in_c:
                    ex_ts = str(ex_c.get("updatedAt") or "")
                    in_ts = str(in_c.get("updatedAt") or "")
                    winner = in_c if in_ts >= ex_ts else ex_c
                    other = ex_c if in_ts >= ex_ts else in_c
                    merged = {**other, **winner}
                    merged["pendingWaInbound"] = (
                        winner["pendingWaInbound"] if "pendingWaInbound" in winner else other.get("pendingWaInbound")
                    )
                    merged["lastResolvedAt"] = winner.get("lastResolvedAt") or other.get("lastResolvedAt")
                    merged["messages"] = _merge_messages(ex_c.get("messages") or [], in_c.get("messages") or [])
                    merged_clients.append(merged)

            record = {
                "updatedAt": max(str(existing.get("updatedAt") or ""), str(updated_at)),
                "soundEnabled": payload.get("soundEnabled", existing.get("soundEnabled", True)),
                "deletedClientIds": list(deleted_set)[-200:],
                "clients": merged_clients,
                "matrix": payload.get("matrix") or existing.get("matrix"),
                "encryptedAiConfig": payload.get("encryptedAiConfig") or existing.get("encryptedAiConfig"),
            }
        else:
            record = {
                "updatedAt": updated_at,
                "soundEnabled": payload.get("soundEnabled", True),
                "deletedClientIds": list(payload.get("deletedClientIds") or [])[-200:],
                "clients": list(payload.get("clients") or []),
                "matrix": payload.get("matrix"),
                "encryptedAiConfig": payload.get("encryptedAiConfig"),
            }

        conn = _connect()
        try:
            conn.execute(
                """
                INSERT INTO sync_rooms (room_key, updated_at, payload_json)
                VALUES (?, ?, ?)
                ON CONFLICT(room_key) DO UPDATE SET
                    updated_at = excluded.updated_at,
                    payload_json = excluded.payload_json
                """,
                (room_key, record["updatedAt"], json.dumps(record, ensure_ascii=False)),
            )
            conn.commit()
        finally:
            conn.close()
        return record


def get_recent_whatsapp_events(limit: int = 20) -> List[Dict[str, Any]]:
    with _LOCK:
        conn = _connect()
        try:
            rows = conn.execute(
                """
                SELECT phone_id, contact_name, direction, message_text, captured_at
                FROM whatsapp_events
                ORDER BY id DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
            return [dict(r) for r in rows]
        finally:
            conn.close()


def get_client_stage_map(room_key: str) -> Dict[str, Dict[str, str]]:
    """
    Devuelve índices rápidos {byId, byName} con la etapa actual de cada cliente en SQLite,
    para que el observador de Chrome priorice chats NUEVOS y chats marcados como 'resuelto'.
    """
    state = get_room_state(room_key) or {}
    by_id: Dict[str, str] = {}
    by_name: Dict[str, str] = {}
    for c in state.get("clients") or []:
        if not isinstance(c, dict) or c.get("isDemo"):
            continue
        cid = str(c.get("id") or "").strip()
        stage = str(c.get("stage") or "contacto")
        if cid:
            by_id[cid] = stage
        cname = str(c.get("name") or "").strip().lower()
        if cname:
            by_name[cname] = stage
    return {"byId": by_id, "byName": by_name}


def correlate_whatsapp_message(
    room_key: str,
    raw_phone_or_title: str,
    message_text: str,
    contact_name: str = "",
    direction: str = "inbound",
    history_messages: Optional[List[Dict[str, Any]]] = None,
    audio_meta: Optional[Dict[str, Any]] = None,
    unread_protected: bool = False,
    auto_suggest: bool = True,
) -> Dict[str, Any]:
    """
    Registra un mensaje o conversación completa observada desde WhatsApp Web en SQLite:
    - Si el ID ya existe, solo retroalimenta su memoria (nunca duplica el cliente ni mensajes).
    - Si estaba en 'resuelto' y llega una respuesta nueva del cliente, quita la etiqueta 'resuelto'
      para que el usuario vea la novedad y genera DE INMEDIATO nuevas opciones de respuesta.
    """
    clean_text = (message_text or "").strip()
    if not clean_text and audio_meta:
        clean_text = (audio_meta.get("transcript") or "").strip() or "🎙️ Nota de voz recibida (lista para escuchar)"
    if not clean_text:
        return {"inserted": False, "reason": "empty"}

    phone_id = normalize_phone_id(raw_phone_or_title)
    if len(phone_id) < 7:
        slug = re.sub(r"[^a-z0-9]+", "", (contact_name or raw_phone_or_title).lower())[:14]
        if not slug:
            return {"inserted": False, "reason": "no_identifier"}
        phone_id = f"wa_{slug}"

    audio_sig = (audio_meta or {}).get("filename", "")
    event_hash = f"{phone_id}|{direction}|{clean_text[:180].lower()}|{audio_sig}"
    now_iso = _utc_now_iso()

    with _LOCK:
        conn = _connect()
        try:
            exists = conn.execute(
                "SELECT 1 FROM whatsapp_events WHERE event_hash = ?",
                (event_hash,),
            ).fetchone()
            if exists:
                return {"inserted": False, "reason": "duplicate", "phoneId": phone_id}

            conn.execute(
                """
                INSERT INTO whatsapp_events (event_hash, phone_id, contact_name, direction, message_text, captured_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (event_hash, phone_id, contact_name, direction, clean_text, now_iso),
            )
            conn.commit()
        finally:
            conn.close()

        state = get_room_state(room_key) or {
            "updatedAt": now_iso,
            "soundEnabled": True,
            "deletedClientIds": [],
            "clients": [],
            "matrix": None,
            "encryptedAiConfig": None,
        }

        clients = [c for c in state.get("clients", []) if not (isinstance(c, dict) and c.get("isDemo"))]
        client = next((c for c in clients if c.get("id") == phone_id), None)
        is_new_client = False

        if not client:
            is_new_client = True
            client = {
                "id": phone_id,
                "phone": phone_id,
                "name": contact_name if contact_name and contact_name != raw_phone_or_title else "",
                "projectId": "shalom",
                "stage": "contacto",
                "transport": "por_definir",
                "appointmentDate": "",
                "appointmentSlot": "",
                "budgetNote": "",
                "notes": "Capturado en modo solo lectura desde Puente WhatsApp Web.",
                "createdAt": now_iso,
                "scheduledAt": None,
                "visitedAt": None,
                "lastResolvedAt": None,
                "updatedAt": now_iso,
                "alertSnoozedUntil": None,
                "pendingWaInbound": None,
                "messages": [],
            }
            clients.insert(0, client)
            state["deletedClientIds"] = [d for d in state.get("deletedClientIds", []) if d != phone_id]
        else:
            if contact_name and not client.get("name") and not re.match(r"^\+?\d[\d\s-]+$", contact_name):
                client["name"] = contact_name

        existing_msgs = client.setdefault("messages", [])
        existing_sigs = {
            f"{m.get('role')}|{str(m.get('text') or '').strip()[:140].lower()}|{m.get('audioUrl') or ''}"
            for m in existing_msgs[-80:]
        }

        # Añadir historial completo visible (texto + notas de voz) en orden cronológico sin duplicar
        if history_messages:
            base_ms = int(datetime.now().timestamp() * 1000) - len(history_messages) * 10
            for idx, hm in enumerate(history_messages[-55:]):
                h_text = (hm.get("text") or "").strip()
                h_audio_url = hm.get("audioUrl") or ""
                if not h_text and h_audio_url:
                    h_text = "🎙️ Nota de voz (lista para escuchar)"
                if not h_text:
                    continue
                h_role = "history_advisor" if hm.get("direction") == "outbound" else "history_client"
                sig = f"{h_role}|{h_text[:140].lower()}|{h_audio_url}"
                if sig in existing_sigs:
                    continue
                existing_sigs.add(sig)
                entry: Dict[str, Any] = {
                    "id": f"wabr_h_{base_ms + idx}_{idx}",
                    "role": h_role,
                    "senderLabel": "Tú (WhatsApp)" if h_role == "history_advisor" else (contact_name or phone_id),
                    "text": h_text,
                    "importedFrom": "WhatsApp Web",
                    "createdAt": hm.get("createdAt") or now_iso,
                }
                if h_audio_url or hm.get("isAudio"):
                    entry["isAudio"] = True
                    entry["audioUrl"] = h_audio_url
                    entry["audioMime"] = hm.get("audioMime") or "audio/ogg"
                    entry["audioEngine"] = hm.get("audioEngine") or ""
                existing_msgs.append(entry)

        # Añadir el mensaje nuevo principal
        msg_role = "history_advisor" if direction == "outbound" else "client"
        main_audio_url = (audio_meta or {}).get("audioUrl", "")
        main_sig = f"{msg_role}|{clean_text[:140].lower()}|{main_audio_url}"
        if main_sig not in existing_sigs:
            main_entry: Dict[str, Any] = {
                "id": f"wabr_{int(datetime.now().timestamp() * 1000)}",
                "role": msg_role,
                "senderLabel": "Tú (WhatsApp)" if msg_role == "history_advisor" else (contact_name or phone_id),
                "text": clean_text,
                "importedFrom": "WhatsApp Web (No leído protegido)" if unread_protected else "WhatsApp Web",
                "createdAt": now_iso,
            }
            if audio_meta:
                main_entry["isAudio"] = True
                main_entry["audioUrl"] = main_audio_url
                main_entry["audioMime"] = audio_meta.get("mimeType") or "audio/ogg"
                main_entry["audioEngine"] = audio_meta.get("engine") or ""
            existing_msgs.append(main_entry)

        reopened_from_resolved = False
        needs_suggestion = False
        client_snapshot: Optional[Dict[str, Any]] = None

        if direction == "inbound":
            # Si estaba marcado como 'resuelto' y el cliente volvió a responder -> QUITAR etiqueta 'resuelto' para avisar novedad
            if client.get("stage") == "resuelto":
                client["stage"] = "contacto"
                reopened_from_resolved = True
                existing_msgs.append(
                    {
                        "id": f"sys_reopen_{int(datetime.now().timestamp() * 1000)}",
                        "role": "system_notice",
                        "text": "🔔 Novedad detectada tras Resuelto: el cliente respondió — etiqueta Resuelto retirada para tu revisión.",
                        "createdAt": now_iso,
                    }
                )

            client["pendingWaInbound"] = {
                "text": clean_text,
                "receivedAt": now_iso,
                "contactName": contact_name or client.get("name") or phone_id,
                "unreadProtected": bool(unread_protected),
                "suggestionReady": False,
                "reopenedFromResolved": reopened_from_resolved,
                "hasAudio": bool(audio_meta),
            }
            client["alertSnoozedUntil"] = None
            if auto_suggest and config.AUTO_GENERATE_NEXT_STEP:
                needs_suggestion = True
                client_snapshot = json.loads(json.dumps(client, ensure_ascii=False))

        # Guardar DE INMEDIATO el cliente y sus mensajes antes de liberar _LOCK (cero bloqueo a /api/sync)
        client["updatedAt"] = now_iso
        state["clients"] = clients
        state["updatedAt"] = now_iso
        save_room_state(room_key, state, merge_existing=False)

    # Generar sugerencia FUERA del candado _LOCK para no bloquear la UI ni /api/sync
    auto_suggested = False
    if needs_suggestion and client_snapshot is not None:
        try:
            import auto_suggester
            suggestion_msg = auto_suggester.generate_next_step(client_snapshot)
            suggestion_msg["sourceEventHash"] = event_hash
            detected_proj_id = client_snapshot.get("projectId")

            with _LOCK:
                st2 = get_room_state(room_key)
                if st2 and isinstance(st2.get("clients"), list):
                    c2 = next((c for c in st2["clients"] if c.get("id") == phone_id), None)
                    if c2 is not None:
                        if detected_proj_id:
                            c2["projectId"] = detected_proj_id
                        c2.setdefault("messages", []).append(suggestion_msg)
                        if isinstance(c2.get("pendingWaInbound"), dict):
                            c2["pendingWaInbound"]["suggestionReady"] = True
                        sug_iso = _utc_now_iso()
                        c2["updatedAt"] = sug_iso
                        st2["updatedAt"] = sug_iso
                        save_room_state(room_key, st2, merge_existing=False)
                        auto_suggested = True
        except Exception as err:
            print(f"[Puente DB] Aviso generando sugerencia para {phone_id}: {err}", flush=True)
            auto_suggested = False

    return {
        "inserted": True,
        "isNewClient": is_new_client,
        "reopenedFromResolved": reopened_from_resolved,
        "phoneId": phone_id,
        "updatedAt": now_iso,
        "autoSuggested": auto_suggested,
        "unreadProtected": bool(unread_protected),
    }


def run_app_self_review(room_key: str, max_updates: int = 3) -> Dict[str, Any]:
    """
    Revisión interna 100% local en SQLite (mientras WhatsApp Web está en pausa):
    - Revisa los propios chats del app sin tocar WhatsApp Web.
    - Afina el proyecto detectado a partir del historial de conversación.
    - Genera recomendaciones de próximo paso para clientes activos cuyo último mensaje
      del cliente aún no tenga una sugerencia generada posterior (sin bloquear _LOCK).
    """
    import auto_suggester

    with _LOCK:
        state = get_room_state(room_key)
        if not state or not isinstance(state.get("clients"), list):
            return {"reviewed": 0, "updatedProjects": 0, "generatedSuggestions": 0, "changed": False}
        clients_copy = json.loads(json.dumps(state["clients"], ensure_ascii=False))

    reviewed = 0
    project_updates: Dict[str, str] = {}
    new_suggestions: Dict[str, Dict[str, Any]] = {}

    for client in clients_copy:
        if not isinstance(client, dict) or client.get("isDemo"):
            continue
        cid = str(client.get("id") or "")
        if not cid:
            continue
        reviewed += 1
        msgs = client.get("messages") or []
        if not msgs:
            continue

        # 1) Afinar proyecto detectado con base en los mensajes recientes del chat
        combined = " ".join(str(m.get("text") or "") for m in msgs[-10:])
        detected = auto_suggester.detect_project(combined, client.get("projectId") or "shalom")
        if detected and detected.get("id") and detected["id"] != client.get("projectId"):
            client["projectId"] = detected["id"]
            project_updates[cid] = detected["id"]

        # 2) Completar sugerencias faltantes para clientes activos (no cerrados, no resueltos, no en pausa)
        if len(new_suggestions) >= max_updates:
            continue
        if client.get("stage") in ("cerrado", "resuelto", "pausa"):
            continue

        meaningful = [
            m for m in msgs if m.get("role") in ("client", "history_client", "context", "assistant", "history_advisor")
        ]
        if not meaningful:
            continue
        last_meaningful = meaningful[-1]
        if last_meaningful.get("role") in ("client", "history_client", "context"):
            try:
                suggestion_msg = auto_suggester.generate_next_step(client)
                suggestion_msg["generatedDuringPause"] = True
                new_suggestions[cid] = suggestion_msg
            except Exception as err:
                print(f"[Puente DB] Aviso revisión en pausa para {cid}: {err}", flush=True)

    changed = bool(project_updates or new_suggestions)
    if changed:
        now_iso = _utc_now_iso()
        with _LOCK:
            st = get_room_state(room_key)
            if st and isinstance(st.get("clients"), list):
                for c in st["clients"]:
                    cid = str(c.get("id") or "")
                    if cid in project_updates:
                        c["projectId"] = project_updates[cid]
                        c["updatedAt"] = now_iso
                    if cid in new_suggestions:
                        c.setdefault("messages", []).append(new_suggestions[cid])
                        if isinstance(c.get("pendingWaInbound"), dict):
                            c["pendingWaInbound"]["suggestionReady"] = True
                        c["updatedAt"] = now_iso
                st["updatedAt"] = now_iso
                save_room_state(room_key, st, merge_existing=False)

    return {
        "reviewed": reviewed,
        "updatedProjects": len(project_updates),
        "generatedSuggestions": len(new_suggestions),
        "changed": changed,
    }

