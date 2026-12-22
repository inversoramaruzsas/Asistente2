/**
 * Cloudflare Worker · Asistente Maruz S.A.S.
 * - Sirve los archivos estáticos de la app (env.ASSETS)
 * - /api/health: estado de IA (Gemini Secret o Workers AI) y sincronización KV
 * - /api/ai: inferencia real con Gemini Secret (si existe) o Cloudflare Workers AI (Llama 3.3 70B + Llama 3.2 Vision)
 * - /api/sync: sincronización automática multi-navegador / multi-dispositivo (clientes, mensajes, eliminados, matriz y API Key cifrada AES-GCM)
 * - /api/whatsapp-webhook: receptor OFICIAL de Meta WhatsApp Business Cloud API (solo lectura, cero riesgo de bloqueo, opcional si configuras WA_VERIFY_TOKEN)
 */

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization"
};

const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  ...CORS_HEADERS
};

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: JSON_HEADERS });
}

function sanitizeRoomKey(raw) {
  const cleaned = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "");
  return cleaned.length >= 6 ? cleaned.slice(0, 64) : null;
}

function extractJsonBlock(rawText) {
  if (!rawText) return null;
  let cleaned = String(rawText).trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) cleaned = fenced[1].trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start !== -1 && end !== -1) {
    cleaned = cleaned.slice(start, end + 1);
  }
  try {
    return JSON.parse(cleaned);
  } catch {
    return null;
  }
}

function dataUrlToByteArray(dataUrl) {
  const match = String(dataUrl || "").match(/^data:image\/[a-zA-Z0-9.+-]+;base64,(.+)$/);
  if (!match) return null;
  const bin = atob(match[1]);
  const arr = new Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}

async function callServerGemini(apiKey, systemPrompt, turns, images) {
  const model = "gemini-2.5-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const contents = turns.map((t, idx) => {
    const parts = [{ text: String(t.content || "").slice(0, 6000) }];
    if (idx === turns.length - 1 && images?.length) {
      for (const imgUrl of images.slice(-4)) {
        const match = String(imgUrl).match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
        if (match) parts.push({ inlineData: { mimeType: match[1], data: match[2] } });
      }
    }
    return { role: t.role === "assistant" ? "model" : "user", parts };
  });

  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: { temperature: 0.7, responseMimeType: "application/json" }
    })
  });
  if (!resp.ok) throw new Error(`Gemini Server (${resp.status}): ${(await resp.text()).slice(0, 180)}`);
  const data = await resp.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
  const parsed = extractJsonBlock(rawText);
  if (!parsed) throw new Error("Gemini no devolvió JSON válido.");
  return { parsed, model: `Gemini Server (${model})`, visionUsed: Boolean(images?.length) };
}

async function transcribeScreenshotsWithVision(env, images) {
  const notes = [];
  const slice = (images || []).slice(-3);
  for (let i = 0; i < slice.length; i++) {
    try {
      const bytes = dataUrlToByteArray(slice[i]);
      if (!bytes) continue;
      const visionOut = await env.AI.run("@cf/meta/llama-3.2-11b-vision-instruct", {
        image: bytes,
        prompt:
          "Transcribe con exactitud esta captura de chat de WhatsApp de un cliente inmobiliario en español. Indica qué dijo el cliente (izquierda) y qué dijo el asesor (derecha), precios, fechas, objeciones y proyecto mencionado.",
        max_tokens: 450
      });
      const text =
        typeof visionOut === "string"
          ? visionOut
          : visionOut?.description || visionOut?.response || "";
      if (text.trim()) notes.push(`[Lectura visual captura #${i + 1}]: ${text.trim()}`);
    } catch {
      // Sigue sin bloquear
    }
  }
  return notes.join("\n\n");
}

function normalizePhoneCo(raw) {
  const d = String(raw || "").replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("57")) return d.slice(2);
  return d;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS" && url.pathname.startsWith("/api/")) {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    // 1) Estado de capacidades del Worker
    if (url.pathname === "/api/health" && request.method === "GET") {
      const hasAi = Boolean(env.GEMINI_API_KEY || env.AI);
      return jsonResponse({
        ok: true,
        platform: "cloudflare-workers",
        ai: hasAi,
        vision: hasAi,
        kv: Boolean(env.MARUZ_KV),
        whatsappWebhook: Boolean(env.WA_VERIFY_TOKEN && env.MARUZ_KV),
        model: env.GEMINI_API_KEY ? "gemini-2.5-flash (Cloudflare Secret)" : "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
        timestamp: new Date().toISOString()
      });
    }

    // 2) Inferencia real (Gemini Secret en servidor o Cloudflare Workers AI + Visión)
    if (url.pathname === "/api/ai" && request.method === "POST") {
      if (!env.GEMINI_API_KEY && !env.AI) {
        return jsonResponse(
          { error: "Ni env.AI ni env.GEMINI_API_KEY están configurados en este Worker." },
          503
        );
      }

      try {
        const body = await request.json();

        if (body.ping) {
          if (env.GEMINI_API_KEY) {
            return jsonResponse({ ok: true, model: "Gemini 2.5 Flash (Servidor Cloudflare)", pong: "OK" });
          }
          const pingOut = await env.AI.run("@cf/meta/llama-3.1-8b-instruct", {
            messages: [{ role: "user", content: "Responde solo: OK" }],
            max_tokens: 10
          });
          return jsonResponse({
            ok: true,
            model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
            pong: typeof pingOut === "string" ? pingOut : pingOut?.response || "OK"
          });
        }

        const systemPrompt = String(body.systemPrompt || "").slice(0, 28000);
        const turns = Array.isArray(body.turns) ? body.turns.slice(-36) : [];
        const images = Array.isArray(body.images) ? body.images : [];

        if (env.GEMINI_API_KEY) {
          const out = await callServerGemini(env.GEMINI_API_KEY, systemPrompt, turns, images);
          return jsonResponse({ ok: true, ...out });
        }

        let visionTranscript = "";
        if (images.length > 0) {
          visionTranscript = await transcribeScreenshotsWithVision(env, images);
        }

        const messages = [
          { role: "system", content: systemPrompt },
          ...turns.map((t) => ({
            role: t.role === "assistant" ? "assistant" : "user",
            content: String(t.content || "").slice(0, 6000)
          }))
        ];

        if (visionTranscript && messages.length > 1) {
          const last = messages[messages.length - 1];
          last.content += `\n\n[CONTENIDO EXTRAÍDO DE CAPTURAS DE PANTALLA POR IA DE VISIÓN]:\n${visionTranscript}`;
        }

        const models = ["@cf/meta/llama-3.3-70b-instruct-fp8-fast", "@cf/meta/llama-3.1-8b-instruct"];
        let aiOutput = null;
        let usedModel = models[0];
        let lastError = null;

        for (const model of models) {
          try {
            usedModel = model;
            aiOutput = await env.AI.run(model, { messages, temperature: 0.65, max_tokens: 2100 });
            if (aiOutput) break;
          } catch (err) {
            lastError = err;
          }
        }

        if (!aiOutput) {
          return jsonResponse(
            { error: `No se pudo ejecutar Workers AI: ${lastError?.message || "error desconocido"}` },
            502
          );
        }

        const rawText =
          typeof aiOutput === "string"
            ? aiOutput
            : aiOutput.response || aiOutput?.choices?.[0]?.message?.content || "";
        const parsed = extractJsonBlock(rawText);
        if (!parsed) {
          return jsonResponse({ error: "Workers AI no devolvió JSON estructurado.", rawText }, 502);
        }

        return jsonResponse({ ok: true, model: usedModel, visionUsed: Boolean(visionTranscript), parsed });
      } catch (err) {
        return jsonResponse({ error: err.message || "Error procesando /api/ai" }, 500);
      }
    }

    // 2.5) Transcripción de notas de voz (Cloudflare Workers AI Whisper o Gemini Secret)
    if (url.pathname === "/api/transcribe" && request.method === "POST") {
      if (!env.GEMINI_API_KEY && !env.AI) {
        return jsonResponse({ ok: false, error: "Motor de transcripción en nube no configurado." }, 503);
      }
      try {
        const body = await request.json();
        const rawB64 = String(body.audioBase64 || "").trim();
        const mimeType = String(body.mimeType || "audio/ogg").split(";")[0].trim();
        if (!rawB64) return jsonResponse({ ok: false, error: "audioBase64 requerido" }, 400);

        if (env.GEMINI_API_KEY) {
          const gemUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
          const gemResp = await fetch(gemUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [
                {
                  role: "user",
                  parts: [
                    { text: "Transcribe fielmente en español esta nota de voz de WhatsApp de un cliente inmobiliario. Devuelve únicamente el texto transcrito." },
                    { inlineData: { mimeType, data: rawB64 } }
                  ]
                }
              ],
              generationConfig: { temperature: 0.1 }
            })
          });
          if (gemResp.ok) {
            const gemData = await gemResp.json();
            const transcript = gemData?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || "";
            if (transcript) {
              return jsonResponse({ ok: true, transcript, engine: "gemini-server-audio" });
            }
          }
        }

        if (env.AI) {
          const bin = atob(rawB64);
          const bytes = new Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          const wOut = await env.AI.run("@cf/openai/whisper", { audio: bytes });
          const transcript = String(wOut?.text || "").trim();
          if (transcript) {
            return jsonResponse({ ok: true, transcript, engine: "@cf/openai/whisper" });
          }
        }

        return jsonResponse({ ok: false, error: "No se obtuvo texto del audio." }, 502);
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message || "Error transcribiendo audio" }, 500);
      }
    }

    // 3) Sincronización automática segura (mezcla PC <-> celular sin pisar cambios ni marcas 'Resuelto')
    if (url.pathname === "/api/sync") {
      if (!env.MARUZ_KV) {
        return jsonResponse(
          {
            ok: false,
            kvConfigured: false,
            error: "Cloudflare KV (MARUZ_KV) aún no está vinculado en wrangler.jsonc."
          },
          501
        );
      }

      const roomKey = sanitizeRoomKey(url.searchParams.get("room"));
      if (!roomKey) {
        return jsonResponse(
          { ok: false, error: "Clave de sincronización inválida (mínimo 6 caracteres alfanuméricos)." },
          400
        );
      }

      const kvKey = `maruz_sync_2:${roomKey}`;

      if (request.method === "GET") {
        const stored = await env.MARUZ_KV.get(kvKey, "json");
        return jsonResponse({ ok: true, kvConfigured: true, data: stored || null });
      }

      if (request.method === "PUT") {
        try {
          const payload = await request.json();
          const existing = await env.MARUZ_KV.get(kvKey, "json");
          const incomingUpdatedAt = payload.updatedAt || new Date().toISOString();

          const mergeMsgs = (a = [], b = []) => {
            const byId = new Map();
            for (const m of [...a, ...b]) {
              if (!m || !m.id) continue;
              const prev = byId.get(m.id);
              if (!prev) {
                byId.set(m.id, { ...m });
              } else {
                byId.set(m.id, {
                  ...prev,
                  ...m,
                  imageDataUrl: m.imageDataUrl || prev.imageDataUrl || null,
                  audioUrl: m.audioUrl || prev.audioUrl || "",
                  resolved: Boolean(m.resolved || prev.resolved),
                  resolvedAt: m.resolvedAt || prev.resolvedAt || null,
                  outcome: m.outcome || prev.outcome || null,
                  usedOption: m.usedOption || prev.usedOption || null
                });
              }
            }
            return Array.from(byId.values()).sort(
              (x, y) => (Date.parse(x.createdAt || 0) || 0) - (Date.parse(y.createdAt || 0) || 0)
            );
          };

          let record;
          if (existing && Array.isArray(existing.clients)) {
            const deletedSet = new Set([
              ...(existing.deletedClientIds || []),
              ...(Array.isArray(payload.deletedClientIds) ? payload.deletedClientIds : [])
            ]);
            const exById = new Map(existing.clients.filter((c) => c?.id).map((c) => [c.id, c]));
            const inById = new Map((Array.isArray(payload.clients) ? payload.clients : []).filter((c) => c?.id).map((c) => [c.id, c]));
            const exHasReal = Array.from(exById.values()).some((c) => !c.isDemo);
            const inHasReal = Array.from(inById.values()).some((c) => !c.isDemo);

            const mergedClients = [];
            for (const cid of new Set([...inById.keys(), ...exById.keys()])) {
              if (deletedSet.has(cid)) continue;
              const exC = exById.get(cid);
              const inC = inById.get(cid);
              if (inC && !exC) {
                if (inC.isDemo && exHasReal) continue;
                mergedClients.push(inC);
              } else if (exC && !inC) {
                if (exC.isDemo && inHasReal) continue;
                mergedClients.push(exC);
              } else if (exC && inC) {
                const inTs = Date.parse(inC.updatedAt || 0) || 0;
                const exTs = Date.parse(exC.updatedAt || 0) || 0;
                const winner = inTs >= exTs ? inC : exC;
                const other = inTs >= exTs ? exC : inC;
                mergedClients.push({
                  ...other,
                  ...winner,
                  pendingWaInbound: winner.pendingWaInbound !== undefined ? winner.pendingWaInbound : other.pendingWaInbound || null,
                  lastResolvedAt: winner.lastResolvedAt || other.lastResolvedAt || null,
                  messages: mergeMsgs(exC.messages, inC.messages)
                });
              }
            }

            record = {
              updatedAt:
                (Date.parse(incomingUpdatedAt) || 0) >= (Date.parse(existing.updatedAt || 0) || 0)
                  ? incomingUpdatedAt
                  : existing.updatedAt,
              soundEnabled: payload.soundEnabled ?? existing.soundEnabled ?? true,
              deletedClientIds: Array.from(deletedSet).slice(-200),
              clients: mergedClients,
              matrix: payload.matrix || existing.matrix || null,
              encryptedAiConfig: payload.encryptedAiConfig || existing.encryptedAiConfig || null
            };
          } else {
            record = {
              updatedAt: incomingUpdatedAt,
              soundEnabled: payload.soundEnabled !== false,
              deletedClientIds: Array.isArray(payload.deletedClientIds) ? payload.deletedClientIds.slice(-200) : [],
              clients: Array.isArray(payload.clients) ? payload.clients : [],
              matrix: payload.matrix || null,
              encryptedAiConfig: payload.encryptedAiConfig || null
            };
          }

          await env.MARUZ_KV.put(kvKey, JSON.stringify(record));
          return jsonResponse({ ok: true, kvConfigured: true, updatedAt: record.updatedAt });
        } catch (err) {
          return jsonResponse({ ok: false, error: err.message || "Error guardando en KV" }, 400);
        }
      }

      return jsonResponse({ error: "Método no permitido" }, 405);
    }

    // 4) Webhook OFICIAL opcional de Meta WhatsApp Business Cloud API (solo lectura, cero envío automático)
    if (url.pathname === "/api/whatsapp-webhook") {
      if (request.method === "GET") {
        const mode = url.searchParams.get("hub.mode");
        const token = url.searchParams.get("hub.verify_token");
        const challenge = url.searchParams.get("hub.challenge");
        if (mode === "subscribe" && env.WA_VERIFY_TOKEN && token === env.WA_VERIFY_TOKEN) {
          return new Response(challenge || "", { status: 200 });
        }
        return new Response("Forbidden", { status: 403 });
      }

      if (request.method === "POST") {
        if (!env.MARUZ_KV || !env.WA_VERIFY_TOKEN) {
          return jsonResponse({ ok: false, info: "Webhook oficial no configurado." }, 501);
        }
        try {
          const body = await request.json();
          const room = sanitizeRoomKey(env.WA_SYNC_ROOM || "maruz-asistente2-principal");
          const kvKey = `maruz_sync_2:${room}`;
          const existing = (await env.MARUZ_KV.get(kvKey, "json")) || {
            updatedAt: new Date().toISOString(),
            soundEnabled: true,
            deletedClientIds: [],
            clients: [],
            matrix: null
          };

          const entries = body?.entry || [];
          let added = 0;
          for (const entry of entries) {
            for (const change of entry?.changes || []) {
              const val = change?.value || {};
              const contacts = val.contacts || [];
              const contactName = contacts[0]?.profile?.name || "";
              for (const msg of val.messages || []) {
                const phoneId = normalizePhoneCo(msg.from);
                const text = msg?.text?.body || `[Mensaje ${msg.type || "multimedia"} recibido en WhatsApp]`;
                if (!phoneId) continue;

                const nowIso = new Date().toISOString();
                let client = existing.clients.find((c) => c.id === phoneId);
                if (!client) {
                  client = {
                    id: phoneId,
                    phone: phoneId,
                    name: contactName,
                    projectId: "shalom",
                    stage: "contacto",
                    transport: "por_definir",
                    appointmentDate: "",
                    appointmentSlot: "",
                    budgetNote: "",
                    notes: "Ingresado en tiempo real vía Webhook Oficial WhatsApp Business.",
                    createdAt: nowIso,
                    scheduledAt: null,
                    visitedAt: null,
                    updatedAt: nowIso,
                    alertSnoozedUntil: null,
                    messages: []
                  };
                  existing.clients.unshift(client);
                }

                const msgId = `wa_${msg.id || Date.now()}`;
                if (!client.messages.some((m) => m.id === msgId)) {
                  client.messages.push({
                    id: msgId,
                    role: "client",
                    text,
                    createdAt: nowIso
                  });
                  client.updatedAt = nowIso;
                  client.alertSnoozedUntil = null;
                  added++;
                }
              }
            }
          }

          if (added > 0) {
            existing.updatedAt = new Date().toISOString();
            await env.MARUZ_KV.put(kvKey, JSON.stringify(existing));
          }
          return jsonResponse({ ok: true, mirrored: added });
        } catch (err) {
          return jsonResponse({ ok: false, error: err.message }, 400);
        }
      }
    }

    // 5) Archivos estáticos del frontend
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response("Asistente2 Maruz Worker activo", { status: 200, headers: CORS_HEADERS });
  }
};
