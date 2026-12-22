@echo off
chcp 65001 >nul
title Asistente2 - Puente Nativo Chrome Dedicado (CDP 9336)
cd /d "%~dp0"

set "PY=C:\Users\proye\AppData\Local\Python\pythoncore-3.15-64\python.exe"
if not exist "%PY%" set "PY=python"

echo ======================================================================
echo   ASISTENTE2 · CHROME DEDICADO INDEPENDIENTE (CDP 9336 / HTTP 8766)
echo   - Cero conflicto con Asistente 1 (8765/9335) ni tu bot Meta (9333)
echo   - Pestana 1: App Asistente2 (http://127.0.0.1:8766)
echo   - Pestana 2: WhatsApp Web QR sesion 2 (Solo lectura · Sin no leidos)
echo   - Atajo global: Ctrl + Alt + Shift (izquierdo) + D
echo ======================================================================
echo.

"%PY%" -c "import playwright" >nul 2>&1
if errorlevel 1 (
    echo [Aviso] Instalando playwright para conectar el Chrome dedicado...
    "%PY%" -m pip install -r requirements.txt
)

set "MARUZ2_PARENT_SUPERVISOR=1"

:RUN_BRIDGE
"%PY%" puente_maruz2.py
if %errorlevel% equ 42 (
    echo.
    echo [Puente Asistente2] Actualizacion aplicada en caliente. Reiniciando motor sin cerrar Chrome ni WhatsApp...
    timeout /t 1 /nobreak >nul
    goto RUN_BRIDGE
)
pause
