"""
Generador Inmediato de Próximo Paso Comercial para el Puente Local Asistente2 · Maruz.
- Versión CONCISA: genera mensajes aproximadamente a la MITAD de extensión (~45 a 75 palabras),
  directos, listos para copiar y pegar en WhatsApp (Opción 1, Opción 2, Recordación,
  recomendaciones gráficas de capacitacion.grok.me y nota táctica).
- Respeta la etapa 'resuelto' (sabe qué sugerencia ya fue enviada al cliente para no repetir).
- Cascada de motores (cero dependencia obligatoria de pegar API Key en el navegador):
  1. Antigravity Local (sesión activa en Windows 11)
  2. Cloudflare Workers AI / Nube (si aplica)
  3. Gemini API opcional (solo si MARUZ2_USE_API_KEY=1)
  4. Motor Comercial Nativo Conciso Maruz en Python (100% local)
"""

import json
import re
import urllib.request
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

import config

BOGOTA_TZ = timezone(timedelta(hours=-5))

OFFICE_ADDRESS = "Cra 17 con Cll 19 esq., Barrio La Esperanza, Yopal"
GROKME_BASE = "https://capacitacion.grok.me"

PROJECTS_CATALOG = [
    {
        "id": "shalom",
        "name": "Shalom",
        "vereda": "La Pedrera · Casanare",
        "area": "90 m² (6×15 m)",
        "dist_km": 6.12,
        "keywords": ["shalom", "pedrera", "10 millones", "12 millones", "bono", "300.000", "300 mil", "500.000"],
        "graphic": "Enviar 2 fotos aéreas de Shalom (shalom-1.jpg y shalom-2.jpg de capacitacion.grok.me) + plano PDF.",
        "grokme": [
            f"Ficha #16 Shalom en {GROKME_BASE}: fotos aéreas shalom-1..4.jpg y plano PDF oficial.",
            "Complementar con foto real de salida a terreno o vehículo de la empresa.",
        ],
    },
    {
        "id": "pentecostes",
        "name": "Pentecostés",
        "vereda": "San Rafael de Morichal · Casanare",
        "area": "90 m² (6×15 m)",
        "dist_km": 8.24,
        "keywords": ["pentecostes", "pentecostés", "morichal", "839", "visor"],
        "graphic": "Enviar video real de avance de obra de Pentecostés (2023-2026) + vista 360° desde capacitacion.grok.me.",
        "grokme": [
            f"Ficha #01 Pentecostés en {GROKME_BASE}: 6 videos reales, vista 360° y plano PDF.",
        ],
    },
    {
        "id": "prados-del-llano",
        "name": "Prados del Llano",
        "vereda": "Yopal · Casanare",
        "area": "90 m²",
        "dist_km": 9.0,
        "keywords": ["prados", "prados del llano"],
        "graphic": "Enviar fotos aéreas y plano de ubicación de Prados del Llano desde capacitacion.grok.me.",
        "grokme": [f"Consultar ficha Prados del Llano en {GROKME_BASE} para plano y fotos aéreas."],
    },
    {
        "id": "villa-del-sol",
        "name": "Villa del Sol",
        "vereda": "Yopal · Casanare",
        "area": "90 m²",
        "dist_km": 8.0,
        "keywords": ["villa del sol"],
        "graphic": "Enviar plano PDF y fotos aéreas de Villa del Sol desde capacitacion.grok.me.",
        "grokme": [f"Consultar ficha Villa del Sol en {GROKME_BASE}."],
    },
    {
        "id": "campestre",
        "name": "Proyectos Campestres Maruz",
        "vereda": "Casanare",
        "area": "Lotes campestres",
        "dist_km": 12.0,
        "keywords": ["campestre", "finca", "parcela", "hectarea", "hectárea", "1000 m"],
        "graphic": "Enviar fotos aéreas campestres + video de salida a terreno con vehículo de la empresa.",
        "grokme": [f"Revisar portafolio campestre en {GROKME_BASE}."],
    },
]


def _normalize(text: str) -> str:
    s = str(text or "").lower()
    repl = {"á": "a", "é": "e", "í": "i", "ó": "o", "ú": "u", "ñ": "n"}
    for k, v in repl.items():
        s = s.replace(k, v)
    return s


def detect_project(text: str, current_id: str = "shalom") -> Dict[str, Any]:
    norm = _normalize(text)
    for proj in PROJECTS_CATALOG:
        if any(_normalize(kw) in norm for kw in proj["keywords"]):
            return proj
    for proj in PROJECTS_CATALOG:
        if proj["id"] == current_id:
            return proj
    return PROJECTS_CATALOG[0]


def _count_words(text: str) -> int:
    return len(re.findall(r"[0-9A-Za-zÁÉÍÓÚÜÑáéíóúüñ$%]+", text or ""))


def apply_quote_rule(text: str) -> str:
    out_lines = []
    for line in str(text or "").split("\n"):
        trimmed = line.strip()
        if not trimmed or trimmed.startswith("> ") or trimmed.startswith("•") or trimmed.startswith("- "):
            out_lines.append(line)
            continue
        if _count_words(trimmed) > 20:
            out_lines.append(f"> {trimmed}")
        else:
            out_lines.append(line)
    return "\n".join(out_lines)


def _get_yopal_schedule() -> Dict[str, str]:
    now = datetime.now(BOGOTA_TZ)
    h = now.hour
    if h < 12:
        greeting = "Buenos días"
    elif h < 19:
        greeting = "Buenas tardes"
    else:
        greeting = "Buenas noches"

    if h < 9:
        primary = "hoy 10:00 a.m. o 2:00 p.m."
        secondary = "hoy 4:00 p.m. o mañana 8:00 a.m."
    elif h < 13:
        primary = "hoy 2:00 p.m. o 4:00 p.m."
        secondary = "mañana 8:00 a.m. o 10:00 a.m."
    elif h < 15:
        primary = "hoy 4:00 p.m. o mañana 8:00 a.m."
        secondary = "mañana 10:00 a.m. o 2:00 p.m."
    else:
        primary = "mañana 8:00 a.m. o 10:00 a.m."
        secondary = "mañana 2:00 p.m. o 4:00 p.m."

    return {"greeting": greeting, "primaryPair": primary, "secondaryPair": secondary}


def _extract_json_block(raw_text: str) -> Optional[Dict[str, Any]]:
    cleaned = str(raw_text or "").strip()
    m = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned, re.IGNORECASE)
    if m:
        cleaned = m.group(1).strip()
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end != -1:
        cleaned = cleaned[start : end + 1]
    try:
        return json.loads(cleaned)
    except Exception:
        return None


def _build_conversation_transcript(client: Dict[str, Any]) -> str:
    lines: List[str] = []
    for m in (client.get("messages") or [])[-24:]:
        role = m.get("role", "")
        if role == "assistant":
            sent_tag = " [RESUELTO / YA ENVIADO AL CLIENTE]" if m.get("resolved") else " [Sugerencia previa no marcada como enviada]"
            opt = (m.get("option1") or "")[:360]
            lines.append(f"ASISTENTE{sent_tag}: {opt}")
        elif role == "feedback":
            lines.append(f"ESTADO/NOTA ASESORA: {m.get('text', '')}")
        elif role in ("history_advisor",):
            lines.append(f"ASESORA NATHALIA ÁVILA (WhatsApp): {m.get('text', '')}")
        else:
            audio_tag = " [AUDIO TRANSCRITO]" if m.get("audioUrl") or m.get("isAudio") else ""
            lines.append(f"CLIENTE{audio_tag}: {m.get('text', '')}")
    return "\n".join(lines)


def _call_gemini_suggester(client: Dict[str, Any], proj: Dict[str, Any], schedule: Dict[str, str]) -> Optional[Dict[str, Any]]:
    if not config.GEMINI_API_KEY:
        return None
    transcript = _build_conversation_transcript(client)
    sys_prompt = (
        "Eres el asistente comercial de Inversora Maruz S.A.S. en Yopal, Casanare (Cra 17 con Cll 19 esq., Barrio La Esperanza). "
        "Hablas en primera persona como la asesora Nathalia Ávila, SIEMPRE de 'usted' (nunca tutear), formal, cercana y resolutoria. "
        "NUNCA digas que eres una guía. Entrega mensajes listos para copiar y pegar en WhatsApp (RESPONDE -> MOTIVA -> CIERRA con 14 cierres efectivos, doble alternativa, urgencia y miopía de valor). "
        "REGLA ESTRICTA DE BREVEDAD (MITAD DE EXTENSIÓN): Redacta mensajes CORTOS y directos para WhatsApp — aproximadamente la MITAD de un mensaje largo: MÁXIMO 45 a 75 palabras en option1, option2 y reminder (2 a 3 bloques cortos, sin relleno ni repeticiones). "
        "Precios Shalom (90 m², La Pedrera, 6 km Yopal): Contado $10.000.000 (bono $2M sobre $12M); "
        "Entrega inmediata: $2M inicial + 36 cuotas de $500.000; "
        "Básica: $30M en 100 cuotas de $300.000 (firma con 1.ª cuota, entrega al acumular $3.5M). "
        "Horarios citas: 8:00 a.m., 10:00 a.m., 2:00 p.m., 4:00 p.m. Menciona brevemente vehículo de la empresa sin costo (o vehículo propio) y pedir aviso previo para ceder el cupo a otra familia. "
        "Si un párrafo supera 20 palabras, inicia esa línea con '> '. "
        "Respeta lo ya enviado ([RESUELTO / YA ENVIADO AL CLIENTE] o ASESORA NATHALIA ÁVILA) para no repetir saludos ni tablas ya enviadas.\n"
        "Responde EXCLUSIVAMENTE en JSON con estas claves: "
        '{"aiAnalysis":"...","option1":"...","closingTechnique1":"...","option2":"...","closingTechnique2":"...","reminder":"...","graphicRecommendations":["..."],"grokmeTips":["..."],"tacticalNote":"...","suggestedStage":"contacto|cita_programada|visita_terreno|pronto_cierre"}'
    )
    user_prompt = (
        f"Cliente ID: {client.get('phone')} · Nombre: {client.get('name') or 'Sin nombre'} · "
        f"Proyecto: {proj['name']} · Etapa actual: {client.get('stage', 'contacto')}\n"
        f"Saludo/horarios prioritarios actuales en Yopal: {schedule['greeting']} | {schedule['primaryPair']} (alternativa: {schedule['secondaryPair']}).\n\n"
        f"HISTORIAL COMPLETO DE LA CONVERSACIÓN:\n{transcript}\n\n"
        "Genera el PRÓXIMO PASO inmediato en JSON con mensajes CORTOS (45–75 palabras máximo por mensaje)."
    )
    payload = {
        "systemInstruction": {"parts": [{"text": sys_prompt}]},
        "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
        "generationConfig": {"temperature": 0.65, "responseMimeType": "application/json"},
    }
    for model in ("gemini-2.5-flash", "gemini-2.0-flash", "gemini-flash-lite-latest"):
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={config.GEMINI_API_KEY}"
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=28) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                raw = (
                    data.get("candidates", [{}])[0]
                    .get("content", {})
                    .get("parts", [{}])[0]
                    .get("text", "")
                )
                parsed = _extract_json_block(raw)
                if parsed and parsed.get("option1"):
                    parsed["_engineUsed"] = f"Gemini Puente Asistente2 ({model})"
                    parsed["_isRealAI"] = True
                    return parsed
        except Exception:
            continue
    return None


def _generate_native_suggestion(client: Dict[str, Any], proj: Dict[str, Any], schedule: Dict[str, str]) -> Dict[str, Any]:
    msgs = client.get("messages") or []
    last_client = next((m for m in reversed(msgs) if m.get("role") in ("client", "history_client", "context_client")), None)
    last_text = (last_client or {}).get("text", "")
    norm = _normalize(last_text)
    already_talked = any(m.get("role") in ("history_advisor", "assistant") and (m.get("role") == "history_advisor" or m.get("resolved")) for m in msgs)

    name = (client.get("name") or "").strip()
    greet = f"{schedule['greeting']}, {name}" if name and not re.match(r"^\+?\d[\d\s-]+$", name) else schedule["greeting"]
    intro = (
        f"{greet}"
        if already_talked
        else f"{greet}, le saluda Nathalia Ávila de Inversora Maruz"
    )

    vehicle_short = (
        "Tenemos asesoría y vehículo de la empresa sin costo (o vehículo propio); solo le pido confirmar puntualidad o avisar con tiempo para ceder el cupo a otra familia."
    )

    is_shalom = proj["id"] == "shalom"
    shalom_plans = (
        "🏡 *Shalom* (La Pedrera · 90 m² · 6 km de Yopal):\n"
        "• *Contado:* $10.000.000 (con bono $2M) 🔥\n"
        "• *Entrega inmediata:* $2M inicial + 36 cuotas de $500.000 🔑\n"
        "• *Básica:* 100 cuotas de $300.000 (entrega al acumular $3.5M) ✅"
    )

    asks_price = any(k in norm for k in ("precio", "cuota", "valor", "vale", "contado", "inicial", "financia", "plan", "bono", "shalom"))
    asks_location = any(k in norm for k in ("ubicacion", "donde", "queda", "mapa", "plano", "via", "direccion", "oficina"))
    asks_visit = any(k in norm for k in ("cita", "visita", "ir", "conocer", "terreno", "manana", "hoy", "tarde", "agenda", "sabado", "domingo"))
    has_audio = bool(last_client and (last_client.get("audioUrl") or last_client.get("isAudio")))

    if asks_price or (not asks_location and not asks_visit):
        c1 = "Doble Alternativa + Urgencia de Agenda"
        c2 = "Miopía de Valor + Compromiso de Vehículo"
        plan_text = (
            shalom_plans
            if is_shalom
            else f"🏡 *{proj['name']}* ({proj['vereda']} · {proj['area']}): planes directos y disponibilidad vigente."
        )
        opt2_highlight = (
            "En *Shalom* puede llevarlo en *$10M de contado*, *entrega inmediata* con $2M + cuotas de $500.000, o iniciar firmando con *$300.000/mes*."
            if is_shalom
            else f"En *{proj['name']}* ({proj['vereda']}) tenemos excelentes lotes y financiación directa."
        )
        opt1 = (
            f"{intro}. Le comparto los planes vigentes de *{proj['name']}*:\n\n"
            f"{plan_text}\n\n"
            f"{vehicle_short}\n\n"
            f"📍 {OFFICE_ADDRESS}. ¿Agendamos *{schedule['primaryPair']}*?"
        )
        opt2 = (
            f"{intro}. ¡Gran momento para asegurar su terreno! 🌟\n\n"
            f"{opt2_highlight}\n\n"
            f"{vehicle_short}\n\n"
            f"¿Qué plan prefiere y nos vemos *{schedule['primaryPair']}* o *{schedule['secondaryPair']}*? ¿Viene en carro propio o de la empresa?"
        )
        stage = "contacto"
    elif asks_visit:
        c1 = "Cierre por Compromiso de Vehículo + Doble Alternativa"
        c2 = "Cierre Asumido + Urgencia de Cupo"
        opt1 = (
            f"{intro}. ¡Excelente! Separemos su salida a *{proj['name']}* ({proj['vereda']}) 🚗\n\n"
            f"{vehicle_short}\n\n"
            f"📍 Salida: {OFFICE_ADDRESS}. ¿Confirmamos *{schedule['primaryPair']}* o *{schedule['secondaryPair']}*, y viene en vehículo propio o de la empresa?"
        )
        opt2 = (
            f"{intro}. Con gusto agendo su visita guiada a *{proj['name']}* sin costo ✅\n\n"
            f"{vehicle_short}\n\n"
            f"¿Reservamos *{schedule['primaryPair']}* o el fin de semana? Confírmeme su nombre y si requiere vehículo de la empresa."
        )
        stage = "cita_programada"
    else:
        c1 = "Cierre Condicional + Doble Alternativa"
        c2 = "Prueba Social + Miopía de Valor"
        opt1 = (
            f"{intro}. *{proj['name']}* está en *{proj['vereda']}* (~{proj['dist_km']} km de Yopal), zona de alta valorización 📍\n\n"
            f"📍 Oficina: {OFFICE_ADDRESS}. {vehicle_short}\n\n"
            f"¿Revisamos el plano y lo conocemos *{schedule['primaryPair']}* o *{schedule['secondaryPair']}*?"
        )
        opt2 = (
            f"{intro}. Le comparto ubicación y plano de *{proj['name']}* ({proj['vereda']}) 🗺️\n\n"
            f"Nada reemplaza recorrer el terreno con nuestro equipo técnico sin costo. ¿Apartamos *{schedule['primaryPair']}* en carro propio o de la empresa?"
        )
        stage = "contacto"

    reminder = (
        f"{greet}, le saluda Nathalia Ávila de Inversora Maruz 🤝\n\n"
        f"Le recuerdo nuestra cita para conocer *{proj['name']}* desde {OFFICE_ADDRESS}. "
        f"El vehículo y equipo técnico son 100% sin costo; ante cualquier eventualidad, avísenos con tiempo para ceder el cupo a otra familia 🙌\n\n"
        f"¿Me confirma con *\"Sí, confirmado\"*?"
    )

    audio_note = " (incluyó nota de voz transcrita)" if has_audio else ""
    return {
        "aiAnalysis": f"Escaneo automático Asistente2{audio_note}: cliente interesado en {proj['name']}. Próximo paso corto (50%) listo para copiar.",
        "option1": apply_quote_rule(opt1),
        "closingTechnique1": c1,
        "option2": apply_quote_rule(opt2),
        "closingTechnique2": c2,
        "reminder": apply_quote_rule(reminder),
        "graphicRecommendations": [proj["graphic"]],
        "grokmeTips": proj["grokme"],
        "tacticalNote": "Copia Opción 1 o Opción 2 (versión corta), envíala en WhatsApp y marca '✅ Resuelto'.",
        "suggestedStage": stage,
        "_engineUsed": "Motor Comercial Conciso Asistente2",
        "_isRealAI": False,
    }


def _build_antigravity_prompt(client: Dict[str, Any], proj: Dict[str, Any], schedule: Dict[str, str]) -> str:
    transcript = _build_conversation_transcript(client)
    return (
        "Actúa como el asistente comercial de Inversora Maruz S.A.S. en Yopal, Casanare (Cra 17 con Cll 19 esq., Barrio La Esperanza). "
        "Hablas en primera persona como la asesora Nathalia Ávila, SIEMPRE de 'usted' (nunca tutear), formal, cercana y resolutoria. "
        "NUNCA digas que eres una guía. Entrega mensajes listos para copiar y pegar en WhatsApp (RESPONDE -> MOTIVA -> CIERRA con los 14 cierres efectivos, doble alternativa, urgencia y miopía de valor). "
        "REGLA ESTRICTA DE BREVEDAD (MITAD DE EXTENSIÓN): Redacta mensajes CORTOS y directos para WhatsApp — aproximadamente la MITAD de lo habitual: MÁXIMO 45 a 75 palabras en option1, option2 y reminder (2 a 3 bloques breves, cero relleno ni repeticiones). "
        "Precios Shalom (90 m², La Pedrera, 6 km Yopal): Contado $10.000.000 (bono $2M sobre $12M); "
        "Entrega inmediata: $2M inicial + 36 cuotas de $500.000; "
        "Básica: $30M en 100 cuotas de $300.000 (firma con 1.ª cuota, entrega al acumular $3.5M). "
        "Horarios citas: 8:00 a.m., 10:00 a.m., 2:00 p.m., 4:00 p.m. Menciona brevemente vehículo de la empresa sin costo (o vehículo propio) y pedir aviso previo para ceder el cupo a otra familia. "
        "Si un párrafo supera 20 palabras, inicia esa línea con '> '. "
        "Respeta lo ya enviado ([RESUELTO / YA ENVIADO AL CLIENTE] o ASESORA NATHALIA ÁVILA) para continuar coherentemente sin repetir saludos ni información ya dada.\n\n"
        f"Cliente ID: {client.get('phone')} · Nombre: {client.get('name') or 'Sin nombre'} · "
        f"Proyecto: {proj['name']} · Etapa actual: {client.get('stage', 'contacto')}\n"
        f"Saludo/horarios prioritarios actuales en Yopal: {schedule['greeting']} | {schedule['primaryPair']} (alternativa: {schedule['secondaryPair']}).\n\n"
        f"HISTORIAL COMPLETO DE LA CONVERSACIÓN:\n{transcript}\n\n"
        "Responde EXCLUSIVAMENTE en JSON válido (sin texto adicional) con mensajes CORTOS (45–75 palabras máximo por mensaje):\n"
        '{"aiAnalysis":"...","option1":"...","closingTechnique1":"...","option2":"...","closingTechnique2":"...","reminder":"...","graphicRecommendations":["..."],"grokmeTips":["..."],"tacticalNote":"...","suggestedStage":"contacto|cita_programada|visita_terreno|pronto_cierre"}'
    )


def _call_cloudflare_worker_ai(client: Dict[str, Any], proj: Dict[str, Any], schedule: Dict[str, str]) -> Optional[Dict[str, Any]]:
    if not config.CLOUDFLARE_WORKER_URL:
        return None
    prompt = _build_antigravity_prompt(client, proj, schedule)
    payload = {
        "systemPrompt": "Eres el asistente comercial de Inversora Maruz S.A.S. Redacta mensajes cortos (45-75 palabras máximo) y devuelve solo JSON válido.",
        "turns": [{"role": "user", "content": prompt}],
        "images": [],
    }
    try:
        req = urllib.request.Request(
            f"{config.CLOUDFLARE_WORKER_URL}/api/ai",
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=26) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            parsed = data.get("parsed") if isinstance(data, dict) else None
            if isinstance(parsed, dict) and parsed.get("option1"):
                parsed["_engineUsed"] = f"Cloudflare Workers AI ({data.get('model') or 'Llama 3.3'})"
                parsed["_isRealAI"] = True
                return parsed
    except Exception:
        pass
    return None


def generate_next_step(client: Dict[str, Any]) -> Dict[str, Any]:
    """
    Genera de inmediato el próximo paso comercial en formato corto (50% extensión) SIN requerir API Key:
    1. Antigravity Local (sesión activa en este PC Windows 11)
    2. Cloudflare Workers AI nativa (si hay URL configurada)
    3. Gemini API opcional (solo si MARUZ2_USE_API_KEY=1)
    4. Motor Comercial Nativo Conciso Maruz en Python (100% local)
    """
    import antigravity_local

    msgs = client.get("messages") or []
    combined_text = " ".join(str(m.get("text") or "") for m in msgs[-10:])
    proj = detect_project(combined_text, client.get("projectId") or "shalom")
    client["projectId"] = proj["id"]
    schedule = _get_yopal_schedule()

    res = antigravity_local.generate_with_antigravity(_build_antigravity_prompt(client, proj, schedule))
    if not res:
        res = _call_cloudflare_worker_ai(client, proj, schedule)
    if not res and config.USE_EXTERNAL_API_KEY:
        res = _call_gemini_suggester(client, proj, schedule)
    if not res:
        res = _generate_native_suggestion(client, proj, schedule)

    now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    return {
        "id": f"msg_auto_{int(datetime.now().timestamp() * 1000)}",
        "role": "assistant",
        "mode": "auto_bridge",
        "autoGenerated": True,
        "resolved": False,
        "resolvedAt": None,
        "isRealAI": bool(res.get("_isRealAI")),
        "aiAnalysis": str(res.get("aiAnalysis") or ""),
        "engineUsed": str(res.get("_engineUsed") or "Motor Comercial Conciso Asistente2"),
        "fallbackWarning": "",
        "option1": apply_quote_rule(res.get("option1") or ""),
        "closingTechnique1": str(res.get("closingTechnique1") or "Doble Alternativa"),
        "option2": apply_quote_rule(res.get("option2") or ""),
        "closingTechnique2": str(res.get("closingTechnique2") or "Miopía de Valor"),
        "reminder": apply_quote_rule(res.get("reminder") or ""),
        "graphicRecommendations": list(res.get("graphicRecommendations") or [proj["graphic"]]),
        "grokmeTips": list(res.get("grokmeTips") or proj["grokme"]),
        "tacticalNote": str(res.get("tacticalNote") or ""),
        "usedOption": None,
        "outcome": None,
        "feedbackNote": "",
        "createdAt": now_iso,
    }
