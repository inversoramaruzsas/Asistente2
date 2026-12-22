@echo off
chcp 65001 >nul
cd /d "%~dp0"

set "PYW=C:\Users\proye\AppData\Local\Python\pythoncore-3.15-64\pythonw.exe"
if not exist "%PYW%" set "PYW=pythonw"

:: Inicia UNICAMENTE el escuchador de atajo de Asistente2 (0% CPU, NO abre Chrome ni el puente al iniciar)
start "" "%PYW%" "%~dp0atajo_teclado_maruz2.py"

echo ======================================================================
echo   ATAJO ASISTENTE2 ACTIVADO: Ctrl + Alt + Shift (izquierdo) + D
echo   - Independiente de Asistente 1 (8765/9335) y Bot Meta (9333).
echo   - Asistente2 y su Chrome dedicado (CDP 9336) NO arrancan solos.
echo   - Solo cuando presiones Ctrl + Alt + Shift (izq) + D se abrira
echo     el puente de Asistente2 (puerto 8766) y su perfil de Chrome.
echo ======================================================================
timeout /t 4 >nul
