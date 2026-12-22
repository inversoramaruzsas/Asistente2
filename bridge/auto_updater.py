"""
Auto-actualizador en caliente (Hot Reload) para el Puente Local Asistente2 · Maruz.
- Revisa periódicamente origin/main vía `git fetch` + `git pull --ff-only` sin abrir ventanas ni interrumpir Chrome.
- Si solo cambiaron archivos de interfaz (index.html / assets/*): actualiza `ui_version` para que la app recargue sola.
- Si cambiaron archivos Python (bridge/*.py): solicita reinicio limpio del proceso Python (código 42)
  SIN cerrar Google Chrome ni perder la sesión QR de WhatsApp Web (CDP 9336 permanece vivo).
"""

import os
import subprocess
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

import config

RESTART_EXIT_CODE = 42


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _run_git(args: List[str], timeout: float = 12.0) -> Optional[str]:
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
    try:
        proc = subprocess.run(
            ["git", "-C", str(config.APP_ROOT), *args],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            creationflags=creationflags,
        )
        if proc.returncode == 0:
            return (proc.stdout or "").strip()
    except Exception:
        pass
    return None


def get_current_commit() -> str:
    return _run_git(["rev-parse", "--short", "HEAD"], timeout=4.0) or "local"


class AutoUpdater:
    def __init__(self, on_restart_required: Callable[[str], None], interval_sec: float = 90.0):
        self._on_restart_required = on_restart_required
        self._interval_sec = max(30.0, float(interval_sec))
        self._stop_event = threading.Event()
        self._lock = threading.RLock()
        self._thread: Optional[threading.Thread] = None

        self.current_commit: str = get_current_commit()
        self.last_check_at: Optional[str] = None
        self.last_update_at: Optional[str] = None
        self.last_result: str = "Al día"
        self.restart_pending: bool = False

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop_event.clear()
        self._thread = threading.Thread(target=self._loop, name="Maruz2AutoUpdater", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()

    def get_status(self) -> Dict[str, Any]:
        with self._lock:
            return {
                "commit": self.current_commit,
                "lastCheckAt": self.last_check_at,
                "lastUpdateAt": self.last_update_at,
                "lastResult": self.last_result,
                "restartPending": self.restart_pending,
            }

    def check_and_apply(self) -> Dict[str, Any]:
        with self._lock:
            self.last_check_at = _utc_now()

        # Verificar que estamos en un repo git limpio con origin/main
        if not (Path(config.APP_ROOT) / ".git").exists():
            return {"ok": True, "updated": False, "reason": "no_git_repo"}

        fetched = _run_git(["fetch", "origin", "main", "--quiet"], timeout=14.0)
        if fetched is None:
            with self._lock:
                self.last_result = "Sin conexión a GitHub (reintentará)"
            return {"ok": False, "updated": False, "reason": "fetch_failed"}

        local_sha = _run_git(["rev-parse", "HEAD"], timeout=4.0)
        remote_sha = _run_git(["rev-parse", "origin/main"], timeout=4.0)
        if not local_sha or not remote_sha or local_sha == remote_sha:
            with self._lock:
                self.last_result = f"Al día ({self.current_commit})"
            return {"ok": True, "updated": False, "commit": self.current_commit}

        changed_raw = _run_git(["diff", "--name-only", f"{local_sha}..{remote_sha}"], timeout=6.0) or ""
        changed_files = [line.strip() for line in changed_raw.splitlines() if line.strip()]

        pulled = _run_git(["pull", "--ff-only", "origin", "main", "--quiet"], timeout=18.0)
        if pulled is None:
            with self._lock:
                self.last_result = "Cambios locales impiden actualización automática (haz git pull)"
            return {"ok": False, "updated": False, "reason": "ff_only_failed"}

        new_commit = get_current_commit()
        bridge_py_changed = any(f.startswith("bridge/") and f.endswith(".py") for f in changed_files)

        with self._lock:
            self.current_commit = new_commit
            self.last_update_at = _utc_now()
            self.last_result = (
                f"Actualizado a {new_commit} (reiniciando puente en caliente sin cerrar Chrome...)"
                if bridge_py_changed
                else f"Interfaz actualizada en caliente a {new_commit}"
            )
            self.restart_pending = bridge_py_changed

        print(f"[AutoUpdater2] Actualizado {local_sha[:7]} -> {new_commit} ({len(changed_files)} archivos)", flush=True)

        if bridge_py_changed:
            # Dar 1 segundo para responder cualquier HTTP en vuelo antes del reinicio limpio
            threading.Timer(1.0, lambda: self._on_restart_required(new_commit)).start()

        return {
            "ok": True,
            "updated": True,
            "commit": new_commit,
            "bridgeRestart": bridge_py_changed,
            "changedFiles": changed_files,
        }

    def _loop(self) -> None:
        # Esperar 35s tras arranque antes de la primera comprobación periódica
        if self._stop_event.wait(35.0):
            return
        while not self._stop_event.is_set():
            try:
                self.check_and_apply()
            except Exception:
                pass
            if self._stop_event.wait(self._interval_sec):
                break
