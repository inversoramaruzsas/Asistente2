# Asistente2 · CRM Comercial Maruz · Nathalia Ávila (Sesión Independiente + Mensajes Cortos)

Instancia 100% independiente de **Asistente Maruz** configurada para la asesora **Nathalia Ávila** (**Inversora Maruz S.A.S.**, Yopal, Casanare), diseñada para ejecutarse **en paralelo** con Asistente 1 sin conflictos de puertos, perfil de Chrome, base de datos ni nube, con **mensajes comerciales cortos (a la mitad de extensión: ~45–75 palabras)** y botón **🔄 Actualizar** en barra superior para recargar la página y traer chats nuevos desde la app nativa.

## Diferencias clave frente a Asistente 1 (Cero Conflictos)

| Componente | Asistente 1 (Jean Carlos) | **Asistente2 (Nathalia Ávila)** |
|---|---|---|
| **Asesora comercial** | Jean Carlos | **Nathalia Ávila** |
| **Repositorio GitHub** | `inversoramaruzsas/Asistente` | **`inversoramaruzsas/Asistente2`** |
| **App web 24/7 (GitHub Pages)** | `https://inversoramaruzsas.github.io/Asistente/` | **`https://inversoramaruzsas.github.io/Asistente2/`** |
| **Puente Local HTTP** | `http://127.0.0.1:8765` | **`http://127.0.0.1:8766`** |
| **Chrome CDP dedicado** | `9335` (`asistente_chrome_profile`) | **`9336` (`asistente2_chrome_profile`)** |
| **Candados TCP** | `59335` / `59336` | **`59337` / `59338`** |
| **Base SQLite + Audios** | `asistente_maruz.db` / `audio_cache` | **`asistente_maruz_2.db` / `audio_cache_2`** |
| **Atajo global Windows 11** | `Ctrl + Shift (izq) + Alt + S` | **`Ctrl + Alt + Shift (izquierdo) + D`** |
| **Nube 24/7 (Cloud Run + Firestore)** | `asistente-maruz-sync` / `asistente-maruz-db` | **`asistente-maruz-2-sync` / `asistente-maruz-2-db`** |
| **Sala de sincronización** | `maruz-jeancarlos-principal` | **`maruz-asistente2-principal`** |
| **Almacenamiento navegador** | `maruz_asistente_db_v2` | **`maruz_asistente2_db_v2`** |
| **Extensión de mensajes** | Estándar (~120–160 palabras) | **Cortos a la mitad (~45–75 palabras)** |

## Arranque en Windows 11 (Sesión paralela)

1. Clona o descarga `https://github.com/inversoramaruzsas/Asistente2` en una carpeta separada (ej. `C:\Asistente2`).
2. Para activar el atajo global **`Ctrl + Alt + Shift (izquierdo) + D`** (sin abrir nada al encender Windows), ejecuta:
   ```bat
   bridge\activar_atajo_ctrl_alt_shift_d.bat
   ```
3. También puedes iniciarlo manualmente con doble clic en:
   ```bat
   bridge\iniciar_puente_2.bat
   ```
4. Escanea el QR de tu **segunda sesión de WhatsApp Web** en la pestaña del Chrome dedicado (`CDP 9336`).
