# Puente Local Windows 11 · Asistente2 (Sesión Independiente)

Todo opera en **su propio Chrome con perfil dedicado** (`bridge\asistente2_chrome_profile`, puerto CDP `9336`) — **100% independiente** de Asistente 1 (`8765` / CDP `9335`), tu Chrome personal y tu bot de Meta (`9333`):

- **Pestaña 1:** App Asistente2 (`http://127.0.0.1:8766`, con sonido activo para escuchar audios y **mensajes cortos a la mitad de extensión**).
- **App en línea 24/7 (cualquier dispositivo / 4G / 5G):** https://inversoramaruzsas.github.io/Asistente2/ se sincroniza **en tiempo real (~1 s)** con tu PC vía **Google Cloud Run + Firestore** independiente (`asistente-maruz-2-sync` / `asistente-maruz-2-db`).
- **Otros dispositivos (mismo Wi-Fi):** también puedes abrir `Celular Wi-Fi: http://<IP-DE-TU-PC>:8766`.
- **Auto-actualización en caliente:** revisa cambios nuevos en GitHub (`inversoramaruzsas/Asistente2`) cada 90 s y los aplica automáticamente **sin cerrar Chrome ni perder la sesión QR de WhatsApp**.
- **Pestaña 2:** WhatsApp Web oficial (silenciada automáticamente por JS, solo lectura — puedes iniciar una **nueva sesión / otro número de WhatsApp** en paralelo con Asistente 1).
- **Candados exclusivos:** `59337` (puente) y `59338` (atajo de teclado) — sin conflicto con Asistente 1 (`59335` / `59336`) ni `auto_responder_finca_raiz` (`59333` / `59334`).
- **Base de datos SQLite:** `bridge\asistente_maruz_2.db` + caché de audios en `bridge\audio_cache_2\`.
- **Sin API Key:** usa Antigravity Local + motor comercial nativo conciso Maruz.

## Reglas estrictas del puente
1. **Solo lectura en WhatsApp Web:** jamás escribe ni envía mensajes en WhatsApp Business.
2. **NO abre chats sin leer:** deja intactos los chats no leídos y solo captura su vista previa lateral.
3. **NO contesta llamadas:** ignora llamadas/videollamadas entrantes sin pulsar ningún botón.
4. **Prioridad de escaneo:** 1) chats **nuevos**, 2) chats marcados como **`Resuelto`** en el app (si el cliente respondió, retroalimenta el mismo ID y **quita la etiqueta `Resuelto`**), 3) resto de chats recientes, generando opciones de respuesta cortas al instante chat por chat.
5. **Ritmo conservador (Opción B):** procesa entre **1 y 5 chats por ciclo**, hace pausas entre pasadas de **17 a 97 s**, y cada **3 a 8 pasadas** realiza un descanso largo de **31 a 138 s**; aplica **enfriamiento de 20 min** por chat sin cambios y **captura pasiva de audios**.
6. **Trabajo productivo durante pausas:** mientras WhatsApp Web está en pausa, revisa internamente los chats propios guardados en SQLite (`asistente_maruz_2.db`).

## Arranque bajo demanda (NO se ejecuta al iniciar Windows)
- **Atajo global exclusivo de Asistente2:** **`Ctrl + Alt + Shift (izquierdo) + D`**
  - Ejecuta `bridge\activar_atajo_ctrl_alt_shift_d.bat` para activar el escuchador ligero (`pythonw.exe`, 0% CPU).
  - Asistente2 y su Chrome dedicado (`CDP 9336`) **NO arrancan solos al encender Windows**; solo se abren cuando presionas **`Ctrl + Alt + Shift (izquierdo) + D`** (y si ya están abiertos, trae la ventana de Asistente2 al frente sin interferir con Asistente 1).
- También puedes iniciarlo manualmente haciendo doble clic en `bridge\iniciar_puente_2.bat`.
