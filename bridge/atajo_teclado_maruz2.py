"""
Atajo Global de Windows 11 para Asistente2: Ctrl + Alt + Shift (izquierdo) + D
- Corre en segundo plano con pythonw.exe usando RegisterHotKey + GetMessageW (0% CPU).
- NO abre Asistente2 ni Chrome al iniciar Windows; SOLO lanza el programa cuando
  presionas exactamente Ctrl + Alt + Shift (izquierdo) + D.
- Si el puente ya está corriendo, trae al frente la ventana de Chrome dedicada de Asistente2
  (o su consola) sin crear duplicados ni interferir con Asistente 1.
- Candado de instancia única en puerto TCP 59338 (sin conflicto con Asistente 1 en 59335/59336 ni bot Meta en 59333/59334).
"""

import ctypes
import ctypes.wintypes as wintypes
import os
import socket
import subprocess
import sys
from pathlib import Path

_BRIDGE_DIR = str(Path(__file__).resolve().parent)
if _BRIDGE_DIR not in sys.path:
    sys.path.insert(0, _BRIDGE_DIR)

import config

HOTKEY_ID = 1092
MOD_ALT = 0x0001
MOD_CONTROL = 0x0002
MOD_SHIFT = 0x0004
MOD_NOREPEAT = 0x4000
VK_D = 0x44
VK_LSHIFT = 0xA0
WM_HOTKEY = 0x0312
SW_RESTORE = 9

_LOCK_SOCKET = None


def _acquire_hotkey_lock() -> bool:
    global _LOCK_SOCKET
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        s.bind(("127.0.0.1", config.HOTKEY_LOCK_PORT))
        s.listen(1)
        _LOCK_SOCKET = s
        return True
    except OSError:
        s.close()
        return False


def _bridge_is_running() -> bool:
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.settimeout(0.4)
    try:
        s.connect(("127.0.0.1", config.BRIDGE_PORT))
        s.close()
        return True
    except OSError:
        s.close()
        return False


def _bring_asistente2_window_to_front() -> bool:
    if os.name != "nt":
        return False
    user32 = ctypes.windll.user32
    found_hwnd = []

    EnumWindowsProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def _callback(hwnd, _lparam):
        if not user32.IsWindowVisible(hwnd):
            return True
        length = user32.GetWindowTextLengthW(hwnd)
        if length <= 0:
            return True
        buf = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buf, length + 1)
        title = buf.value or ""
        low = title.lower()
        # Priorizar únicamente la ventana de Chrome dedicada de Asistente2 o su consola (nunca Asistente 1)
        if "asistente2" in low or f"127.0.0.1:{config.BRIDGE_PORT}" in low:
            found_hwnd.append((0 if "chrome" in low else 1, hwnd))
        return True

    user32.EnumWindows(EnumWindowsProc(_callback), 0)
    if not found_hwnd:
        return False
    found_hwnd.sort(key=lambda x: x[0])
    target = found_hwnd[0][1]
    user32.ShowWindow(target, SW_RESTORE)
    user32.SetForegroundWindow(target)
    return True


def _launch_or_focus_asistente2() -> None:
    if _bridge_is_running():
        if _bring_asistente2_window_to_front():
            return
        # Si el puente sigue corriendo pero cerraron la ventana de Chrome, volver a abrir el Chrome dedicado de Asistente2
        import whatsapp_reader
        whatsapp_reader.launch_isolated_chrome(open_app_tab=True)
        return

    bat_path = Path(__file__).resolve().parent / "iniciar_puente_2.bat"
    if not bat_path.exists():
        return
    subprocess.Popen(
        ["cmd.exe", "/c", "start", "", str(bat_path)],
        cwd=str(bat_path.parent),
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )


def main() -> None:
    if os.name != "nt":
        print("Este escuchador de atajo global es exclusivo para Windows 11.")
        sys.exit(0)

    if not _acquire_hotkey_lock():
        # Ya hay un escuchador activo de Asistente2 en puerto 59338
        sys.exit(0)

    user32 = ctypes.windll.user32
    ok = user32.RegisterHotKey(None, HOTKEY_ID, MOD_CONTROL | MOD_ALT | MOD_SHIFT | MOD_NOREPEAT, VK_D)
    if not ok:
        sys.exit(1)

    msg = wintypes.MSG()
    try:
        while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) != 0:
            if msg.message == WM_HOTKEY and msg.wParam == HOTKEY_ID:
                # Verificar estrictamente que Shift IZQUIERDO esté presionado
                left_shift_down = bool(user32.GetAsyncKeyState(VK_LSHIFT) & 0x8000)
                if left_shift_down:
                    _launch_or_focus_asistente2()
            user32.TranslateMessage(ctypes.byref(msg))
            user32.DispatchMessageW(ctypes.byref(msg))
    finally:
        user32.UnregisterHotKey(None, HOTKEY_ID)


if __name__ == "__main__":
    main()
