"""
Conector Local con Antigravity (sin API Key) para Windows 11.
- Detecta automáticamente tu instalación local de Antigravity (agy CLI o language_server.exe agentapi,
  siguiendo la misma integración local de tu proyecto auto_responder_finca_raiz).
- Mientras el puente corra en este PC con tu sesión de Antigravity disponible, redacta las opciones
  de respuesta usando Antigravity local; si no está abierto o supera el tiempo límite, cede el paso
  al motor comercial nativo local sin exigir ninguna API Key.
"""

import json
import os
import re
import shutil
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import config

LOG_PATH = config.BASE_DIR / "antigravity_ai_2.log"


def _log(msg: str) -> None:
    try:
        ts = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        with LOG_PATH.open("a", encoding="utf-8") as fh:
            fh.write(f"[{ts}] {msg}\n")
    except Exception:
        pass


def discover_antigravity_cli() -> Tuple[Optional[str], Optional[str]]:
    """
    Busca el ejecutable local de Antigravity en Windows 11 o Linux.
    Devuelve (tipo, ruta): tipo en {'agentapi', 'agy'}.
    """
    explicit = os.getenv("ANTIGRAVITY_CLI_PATH", "").strip()
    if explicit and Path(explicit).exists():
        low = explicit.lower()
        return ("agentapi" if "language_server" in low else "agy"), explicit

    # 1) Buscar en PATH (agy o language_server.exe)
    for name in ("agy", "antigravity"):
        found = shutil.which(name)
        if found:
            return "agy", found

    ls_path = shutil.which("language_server.exe") or shutil.which("language_server")
    if ls_path:
        return "agentapi", ls_path

    # 2) Rutas típicas en Windows 11 (perfil del usuario y programas locales)
    win_candidates: List[Path] = []
    local_app = os.environ.get("LOCALAPPDATA", "")
    user_prof = os.environ.get("USERPROFILE", "")
    if local_app:
        la = Path(local_app)
        win_candidates.extend(
            [
                la / "Programs" / "Antigravity" / "bin" / "agy.cmd",
                la / "Programs" / "Antigravity" / "bin" / "agy.exe",
                la / "Programs" / "Antigravity" / "resources" / "app" / "extensions" / "antigravity" / "bin" / "language_server_windows_x64.exe",
                la / "Programs" / "Antigravity" / "resources" / "app" / "extensions" / "antigravity" / "bin" / "language_server.exe",
            ]
        )
    if user_prof:
        up = Path(user_prof)
        win_candidates.extend(
            [
                up / ".gemini" / "antigravity" / "bin" / "language_server.exe",
                up / ".antigravity" / "bin" / "agy.exe",
            ]
        )

    for cand in win_candidates:
        if cand.exists():
            kind = "agentapi" if "language_server" in cand.name.lower() else "agy"
            return kind, str(cand)

    return None, None


def is_antigravity_local_available() -> bool:
    kind, path = discover_antigravity_cli()
    return bool(kind and path)


def _extract_json(raw: str) -> Optional[Dict[str, Any]]:
    txt = str(raw or "").strip()
    if not txt:
        return None
    m = re.search(r"```(?:json)?\s*([\s\S]*?)```", txt, re.IGNORECASE)
    if m:
        txt = m.group(1).strip()
    start = txt.find("{")
    end = txt.rfind("}")
    if start != -1 and end != -1 and end > start:
        txt = txt[start : end + 1]
    try:
        parsed = json.loads(txt)
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        return None


_LAST_FAILURE_TS: float = 0.0
_FAILURE_COOLDOWN_SEC: float = 300.0


def generate_with_antigravity(prompt_text: str, timeout_sec: float = 12.0) -> Optional[Dict[str, Any]]:
    """
    Invoca Antigravity local en el PC (sin API Key externa) y espera respuesta JSON estructurada.
    Si no está disponible o falla, activa un enfriamiento temporal (5 min) y devuelve None
    limpiamente para que el motor local nativo responda en milisegundos sin frenar el escaneo.
    """
    global _LAST_FAILURE_TS
    if not config.USE_ANTIGRAVITY_LOCAL:
        return None

    import time
    if _LAST_FAILURE_TS and (time.time() - _LAST_FAILURE_TS) < _FAILURE_COOLDOWN_SEC:
        return None

    kind, exe_path = discover_antigravity_cli()
    if not kind or not exe_path:
        return None

    if kind == "agentapi":
        cmd = [exe_path, "agentapi", "new-conversation", "--prompt", prompt_text]
    else:
        cmd = [exe_path, "--print", prompt_text]

    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout_sec,
            creationflags=creationflags,
        )
        output = (proc.stdout or "").strip()
        parsed = _extract_json(output)
        if parsed and parsed.get("option1"):
            _LAST_FAILURE_TS = 0.0
            _log(f"OK via {kind} ({Path(exe_path).name})")
            parsed["_engineUsed"] = f"Antigravity Local ({kind})"
            parsed["_isRealAI"] = True
            return parsed
        _LAST_FAILURE_TS = time.time()
        _log(f"Sin JSON válido desde {kind} (rc={proc.returncode}): {(proc.stderr or output)[:180]}")
    except subprocess.TimeoutExpired:
        _LAST_FAILURE_TS = time.time()
        _log(f"Timeout ({timeout_sec}s) llamando a {kind} — activando respaldo local por 5 min")
    except Exception as err:
        _LAST_FAILURE_TS = time.time()
        _log(f"Error ejecutando {kind}: {err}")

    return None
