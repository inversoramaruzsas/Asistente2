"""
Módulo de Audio y Transcripción para el Puente Local Asistente Maruz.
- Guarda notas de voz capturadas de WhatsApp Web o adjuntadas desde la app en bridge/audio_cache/
  para poder reproducirlas y escucharlas directamente dentro de cada chat del app.
- Transcribe automáticamente en español usando la mejor opción disponible:
  1. Transcripción nativa de WhatsApp Web (si ya aparece en la burbuja)
  2. faster-whisper offline local (sin API Key)
  3. openai-whisper offline local (sin API Key)
  4. Gemini API multimodal (audio nativo, reutilizando GEMINI_API_KEY de .env)
  5. Groq Whisper / OpenAI Whisper (si hay clave en .env)
  6. Cloudflare Workers AI (@cf/openai/whisper vía CLOUDFLARE_WORKER_URL/api/transcribe)
"""

import base64
import hashlib
import json
import mimetypes
import tempfile
import threading
import urllib.request
from pathlib import Path
from typing import Any, Dict, Optional

import config

_WHISPER_LOCK = threading.Lock()
_FASTER_WHISPER_MODEL = None
_FASTER_WHISPER_CHECKED = False
_FASTER_WHISPER_AVAILABLE = False

MIME_TO_EXT = {
    "audio/ogg": ".ogg",
    "audio/opus": ".ogg",
    "audio/ogg; codecs=opus": ".ogg",
    "audio/webm": ".webm",
    "audio/mpeg": ".mp3",
    "audio/mp3": ".mp3",
    "audio/mp4": ".m4a",
    "audio/x-m4a": ".m4a",
    "audio/aac": ".aac",
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
}


def _clean_mime(mime_type: str) -> str:
    base = str(mime_type or "audio/ogg").split(";")[0].strip().lower()
    return base if base.startswith("audio/") else "audio/ogg"


def _ext_for_mime(mime_type: str) -> str:
    low = str(mime_type or "").strip().lower()
    if low in MIME_TO_EXT:
        return MIME_TO_EXT[low]
    base = _clean_mime(low)
    return MIME_TO_EXT.get(base, mimetypes.guess_extension(base) or ".ogg")


def is_faster_whisper_available() -> bool:
    global _FASTER_WHISPER_CHECKED, _FASTER_WHISPER_AVAILABLE
    if not _FASTER_WHISPER_CHECKED:
        try:
            import faster_whisper  # noqa: F401
            _FASTER_WHISPER_AVAILABLE = True
        except Exception:
            _FASTER_WHISPER_AVAILABLE = False
        _FASTER_WHISPER_CHECKED = True
    return _FASTER_WHISPER_AVAILABLE


def _get_faster_whisper_model():
    global _FASTER_WHISPER_MODEL
    if not is_faster_whisper_available():
        return None
    with _WHISPER_LOCK:
        if _FASTER_WHISPER_MODEL is None:
            from faster_whisper import WhisperModel
            _FASTER_WHISPER_MODEL = WhisperModel(config.WHISPER_MODEL, device="cpu", compute_type="int8")
        return _FASTER_WHISPER_MODEL


def save_audio_bytes(audio_bytes: bytes, mime_type: str = "audio/ogg") -> Dict[str, Any]:
    config.AUDIO_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256(audio_bytes).hexdigest()[:18]
    ext = _ext_for_mime(mime_type)
    filename = f"wa_audio_{digest}{ext}"
    out_path = config.AUDIO_CACHE_DIR / filename
    if not out_path.exists():
        out_path.write_bytes(audio_bytes)
    return {
        "filename": filename,
        "path": str(out_path),
        "audioUrl": f"/api/bridge/audio/{filename}",
        "mimeType": _clean_mime(mime_type),
        "sizeBytes": len(audio_bytes),
    }


def _transcribe_with_faster_whisper(file_path: Path) -> Optional[str]:
    model = _get_faster_whisper_model()
    if model is None:
        return None
    segments, _ = model.transcribe(str(file_path), language="es", vad_filter=True)
    parts = [seg.text.strip() for seg in segments if getattr(seg, "text", "").strip()]
    return " ".join(parts).strip() or None


def _transcribe_with_openai_whisper_local(file_path: Path) -> Optional[str]:
    try:
        import whisper  # type: ignore
    except Exception:
        return None
    model = whisper.load_model(config.WHISPER_MODEL)
    result = model.transcribe(str(file_path), language="es")
    return str(result.get("text") or "").strip() or None


def _transcribe_with_gemini(audio_bytes: bytes, mime_type: str) -> Optional[str]:
    api_key = config.GEMINI_API_KEY
    if not api_key:
        return None
    clean_mime = _clean_mime(mime_type)
    b64 = base64.b64encode(audio_bytes).decode("ascii")
    payload = {
        "contents": [
            {
                "role": "user",
                "parts": [
                    {
                        "text": (
                            "Transcribe fielmente en español esta nota de voz de WhatsApp de un cliente "
                            "interesado en lotes/terrenos inmobiliarios en Yopal, Casanare (Inversora Maruz). "
                            "Devuelve únicamente el texto transcrito sin encabezados ni comentarios."
                        )
                    },
                    {"inlineData": {"mimeType": clean_mime, "data": b64}},
                ],
            }
        ],
        "generationConfig": {"temperature": 0.1},
    }
    for model in ("gemini-2.5-flash", "gemini-2.0-flash", "gemini-flash-lite-latest"):
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=35) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                text = (
                    data.get("candidates", [{}])[0]
                    .get("content", {})
                    .get("parts", [{}])[0]
                    .get("text", "")
                    .strip()
                )
                if text:
                    return text
        except Exception:
            continue
    return None


def _transcribe_with_cloudflare_whisper(audio_bytes: bytes, mime_type: str) -> Optional[str]:
    if not config.CLOUDFLARE_WORKER_URL:
        return None
    url = f"{config.CLOUDFLARE_WORKER_URL}/api/transcribe"
    payload = {
        "audioBase64": base64.b64encode(audio_bytes).decode("ascii"),
        "mimeType": _clean_mime(mime_type),
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=35) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            txt = str(data.get("transcript") or "").strip()
            return txt or None
    except Exception:
        return None


def _transcribe_multipart_whisper(endpoint: str, api_key: str, model: str, audio_bytes: bytes, mime_type: str) -> Optional[str]:
    boundary = "----MaruzAudioBoundary7d9e4f"
    ext = _ext_for_mime(mime_type)
    clean_mime = _clean_mime(mime_type)
    parts = [
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\n{model}\r\n".encode("utf-8"),
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"language\"\r\n\r\nes\r\n".encode("utf-8"),
        (
            f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"nota{ext}\"\r\n"
            f"Content-Type: {clean_mime}\r\n\r\n"
        ).encode("utf-8")
        + audio_bytes
        + b"\r\n",
        f"--{boundary}--\r\n".encode("utf-8"),
    ]
    body = b"".join(parts)
    req = urllib.request.Request(
        endpoint,
        data=body,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": f"multipart/form-data; boundary={boundary}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=35) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            txt = str(data.get("text") or "").strip()
            return txt or None
    except Exception:
        return None


def transcribe_and_store_audio(
    audio_bytes: Optional[bytes],
    mime_type: str = "audio/ogg",
    dom_transcript: str = "",
) -> Dict[str, Any]:
    """
    Almacena el audio en bridge/audio_cache para reproducirlo en el app y lo transcribe en español.
    """
    saved: Dict[str, Any] = {}
    file_path: Optional[Path] = None

    if audio_bytes:
        saved = save_audio_bytes(audio_bytes, mime_type)
        file_path = Path(saved["path"])

    clean_dom = (dom_transcript or "").strip()
    if clean_dom:
        return {
            "ok": True,
            "audioUrl": saved.get("audioUrl", ""),
            "filename": saved.get("filename", ""),
            "mimeType": saved.get("mimeType", _clean_mime(mime_type)),
            "transcript": clean_dom,
            "engine": "whatsapp-native",
        }

    if audio_bytes and file_path:
        # 1) faster-whisper offline local
        try:
            txt = _transcribe_with_faster_whisper(file_path)
            if txt:
                return {**saved, "ok": True, "transcript": txt, "engine": f"faster-whisper ({config.WHISPER_MODEL})"}
        except Exception:
            pass

        # 2) openai-whisper offline local
        try:
            txt = _transcribe_with_openai_whisper_local(file_path)
            if txt:
                return {**saved, "ok": True, "transcript": txt, "engine": f"whisper-local ({config.WHISPER_MODEL})"}
        except Exception:
            pass

        # 3) Gemini multimodal audio (.env local o compartido)
        try:
            txt = _transcribe_with_gemini(audio_bytes, mime_type)
            if txt:
                return {**saved, "ok": True, "transcript": txt, "engine": "gemini-audio"}
        except Exception:
            pass

        # 4) Groq Whisper
        if config.GROQ_API_KEY:
            txt = _transcribe_multipart_whisper(
                "https://api.groq.com/openai/v1/audio/transcriptions",
                config.GROQ_API_KEY,
                "whisper-large-v3-turbo",
                audio_bytes,
                mime_type,
            )
            if txt:
                return {**saved, "ok": True, "transcript": txt, "engine": "groq-whisper"}

        # 5) OpenAI Whisper
        if config.OPENAI_API_KEY:
            txt = _transcribe_multipart_whisper(
                "https://api.openai.com/v1/audio/transcriptions",
                config.OPENAI_API_KEY,
                "whisper-1",
                audio_bytes,
                mime_type,
            )
            if txt:
                return {**saved, "ok": True, "transcript": txt, "engine": "openai-whisper"}

        # 6) Cloudflare Workers AI Whisper
        txt = _transcribe_with_cloudflare_whisper(audio_bytes, mime_type)
        if txt:
            return {**saved, "ok": True, "transcript": txt, "engine": "cloudflare-whisper"}

    return {
        "ok": True,
        "audioUrl": saved.get("audioUrl", ""),
        "filename": saved.get("filename", ""),
        "mimeType": saved.get("mimeType", _clean_mime(mime_type)),
        "transcript": "",
        "engine": "audio-only",
    }
