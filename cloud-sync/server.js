/**
 * Servidor de Sincronizacion en Tiempo Real 24/7 · Asistente2 Maruz S.A.S.
 * - Corre en Google Cloud Run independiente (asistente-maruz-2-sync) y persiste cada cliente como documento propio
 *   en Firestore Enterprise independiente (asistente-maruz-2-db: rooms/{room}/clients/{clientId}).
 * - Cache en memoria write-through + SSE (/api/sync/events) para reflejar en ~1 segundo
 *   todo lo que el puente local (http://127.0.0.1:8766) escanea de WhatsApp en
 *   https://inversoramaruzsas.github.io/Asistente2/ y viceversa (etapa Resuelto, notas, citas).
 */

import http from "node:http";
import { Firestore } from "@google-cloud/firestore";

const PORT = Number(process.env.PORT || 8080);
const DATABASE_ID = (process.env.FIRESTORE_DATABASE_ID || "asistente-maruz-2-db").trim();
const DEFAULT_ROOM = "maruz-asistente2-principal";
const MAX_BODY_BYTES = 8 * 1024 * 1024; // 8 MiB max por payload

const db = new Firestore({ databaseId: DATABASE_ID });

// Cache en memoria por sala: room -> { loadedAt, state }
const roomCache = new Map();
// Suscriptores SSE activos por sala: room -> Set<http.ServerResponse>
const sseSubscribers = new Map();

function sanitizeRoom(raw) {
  const cleaned = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "");
  return cleaned.length >= 6 ? cleaned.slice(0, 64) : DEFAULT_ROOM;
}

function sanitizeDocId(raw) {
  const cleaned = String(raw || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .slice(0, 120);
  return cleaned || `c_${Date.now()}`;
}

function corsHeaders(extra = {}) {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Cache-Control": "no-store",
    ...extra,
  };
}

function sendJson(res, payload, status = 200) {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  res.writeHead(status, corsHeaders({
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": String(body.length),
  }));
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error("Payload excede el tamaño máximo permitido"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(new Error(`JSON inválido: ${err.message}`));
      }
    });
    req.on("error", reject);
  });
}

/* ==================== MERGE BIDIRECCIONAL SEGURO ==================== */

function trimHeavyAttachments(client) {
  const messages = Array.isArray(client.messages) ? client.messages : [];
  return {
    ...client,
    messages: messages.slice(-120).map((m) => {
      if (!m || typeof m !== "object") return m;
      const next = { ...m };
      if (typeof next.imageDataUrl === "string" && next.imageDataUrl.length > 140000) {
        next.imageDataUrl = null;
        next.hadImage = true;
      }
      if (typeof next.audioDataUrl === "string" && next.audioDataUrl.length > 220000) {
        next.audioDataUrl = null;
        next.hadAudioBlob = true;
      }
      return next;
    }),
  };
}

function mergeMessages(existingMsgs = [], incomingMsgs = []) {
  const byId = new Map();
  for (const m of [...existingMsgs, ...incomingMsgs]) {
    if (!m || typeof m !== "object" || !m.id) continue;
    const mid = String(m.id);
    const prev = byId.get(mid);
    if (!prev) {
      byId.set(mid, { ...m });
    } else {
      byId.set(mid, {
        ...prev,
        ...m,
        imageDataUrl: m.imageDataUrl || prev.imageDataUrl || null,
        audioUrl: m.audioUrl || prev.audioUrl || "",
        audioDataUrl: m.audioDataUrl || prev.audioDataUrl || null,
        audioMime: m.audioMime || prev.audioMime || "",
        audioEngine: m.audioEngine || prev.audioEngine || "",
        isAudio: Boolean(m.isAudio || prev.isAudio),
        resolved: Boolean(m.resolved || prev.resolved),
        resolvedAt: m.resolvedAt || prev.resolvedAt || null,
        outcome: m.outcome || prev.outcome || null,
        usedOption: m.usedOption || prev.usedOption || null,
        feedbackNote: m.feedbackNote || prev.feedbackNote || "",
      });
    }
  }
  return Array.from(byId.values()).sort(
    (a, b) => (Date.parse(a.createdAt || 0) || 0) - (Date.parse(b.createdAt || 0) || 0)
  );
}

function mergeRoomStates(existing, incoming) {
  const nowIso = new Date().toISOString();
  const inUpdated = String(incoming?.updatedAt || nowIso);

  if (!existing) {
    const cleanClients = (Array.isArray(incoming?.clients) ? incoming.clients : [])
      .filter((c) => c && typeof c === "object" && c.id)
      .map(trimHeavyAttachments);
    return {
      state: {
        updatedAt: inUpdated,
        soundEnabled: incoming?.soundEnabled !== false,
        deletedClientIds: Array.isArray(incoming?.deletedClientIds)
          ? incoming.deletedClientIds.slice(-200)
          : [],
        clients: cleanClients,
        matrix: incoming?.matrix || null,
        encryptedAiConfig: incoming?.encryptedAiConfig || null,
      },
      changedClientIds: cleanClients.map((c) => String(c.id)),
      removedClientIds: [],
    };
  }

  const deletedSet = new Set([
    ...(Array.isArray(existing.deletedClientIds) ? existing.deletedClientIds : []),
    ...(Array.isArray(incoming?.deletedClientIds) ? incoming.deletedClientIds : []),
  ]);

  const exById = new Map((existing.clients || []).filter((c) => c && c.id).map((c) => [String(c.id), c]));
  const inById = new Map(
    (Array.isArray(incoming?.clients) ? incoming.clients : [])
      .filter((c) => c && c.id)
      .map((c) => [String(c.id), trimHeavyAttachments(c)])
  );

  // Si un cliente vuelve a llegar con actividad real nueva (no demo), sacarlo de tombstones si fue recreado
  for (const [cid, inC] of inById.entries()) {
    if (!inC.isDemo && deletedSet.has(cid) && !(incoming?.deletedClientIds || []).includes(cid)) {
      deletedSet.delete(cid);
    }
  }

  const exHasReal = Array.from(exById.values()).some((c) => !c.isDemo);
  const inHasReal = Array.from(inById.values()).some((c) => !c.isDemo);

  const allIds = new Set([...inById.keys(), ...exById.keys()]);
  const mergedClients = [];
  const changedClientIds = [];
  const removedClientIds = [];

  for (const cid of allIds) {
    const exC = exById.get(cid);
    const inC = inById.get(cid);

    if (deletedSet.has(cid)) {
      if (exC) removedClientIds.push(cid);
      continue;
    }

    if (inC && !exC) {
      if (inC.isDemo && exHasReal) continue;
      mergedClients.push(inC);
      changedClientIds.push(cid);
    } else if (exC && !inC) {
      if (exC.isDemo && inHasReal) {
        removedClientIds.push(cid);
        continue;
      }
      mergedClients.push(exC);
    } else if (exC && inC) {
      const exTs = Date.parse(exC.updatedAt || 0) || 0;
      const inTs = Date.parse(inC.updatedAt || 0) || 0;
      const winner = inTs >= exTs ? inC : exC;
      const other = inTs >= exTs ? exC : inC;
      const merged = trimHeavyAttachments({
        ...other,
        ...winner,
        pendingWaInbound:
          winner.pendingWaInbound !== undefined ? winner.pendingWaInbound : other.pendingWaInbound || null,
        lastResolvedAt: winner.lastResolvedAt || other.lastResolvedAt || null,
        messages: mergeMessages(exC.messages || [], inC.messages || []),
      });
      mergedClients.push(merged);
      if (JSON.stringify(merged) !== JSON.stringify(exC)) {
        changedClientIds.push(cid);
      }
    }
  }

  const exUpdatedMs = Date.parse(existing.updatedAt || 0) || 0;
  const inUpdatedMs = Date.parse(inUpdated || 0) || 0;
  const finalUpdatedAt = new Date(
    Math.max(exUpdatedMs, inUpdatedMs, changedClientIds.length || removedClientIds.length ? Date.now() : 0)
  ).toISOString();

  return {
    state: {
      updatedAt: finalUpdatedAt,
      soundEnabled: typeof incoming?.soundEnabled === "boolean" ? incoming.soundEnabled : existing.soundEnabled !== false,
      deletedClientIds: Array.from(deletedSet).slice(-200),
      clients: mergedClients,
      matrix: incoming?.matrix || existing.matrix || null,
      encryptedAiConfig: incoming?.encryptedAiConfig || existing.encryptedAiConfig || null,
    },
    changedClientIds,
    removedClientIds,
  };
}

/* ==================== PERSISTENCIA EN FIRESTORE ==================== */

async function loadRoomState(room, forceRefresh = false) {
  if (!forceRefresh && roomCache.has(room)) {
    return roomCache.get(room).state;
  }

  const roomRef = db.collection("rooms").doc(room);
  const [metaSnap, clientsSnap] = await Promise.all([
    roomRef.get(),
    roomRef.collection("clients").get(),
  ]);

  if (!metaSnap.exists && clientsSnap.empty) {
    roomCache.set(room, { loadedAt: Date.now(), state: null });
    return null;
  }

  const meta = metaSnap.exists ? metaSnap.data() : {};
  const clients = [];
  clientsSnap.forEach((doc) => {
    const d = doc.data();
    if (d && d.id) clients.push(d);
  });

  const state = {
    updatedAt: meta.updatedAt || new Date().toISOString(),
    soundEnabled: meta.soundEnabled !== false,
    deletedClientIds: Array.isArray(meta.deletedClientIds) ? meta.deletedClientIds : [],
    clients,
    matrix: meta.matrix || null,
    encryptedAiConfig: meta.encryptedAiConfig || null,
  };

  roomCache.set(room, { loadedAt: Date.now(), state });
  return state;
}

async function saveMergedRoom(room, incomingPayload) {
  const existing = await loadRoomState(room, false);
  const { state, changedClientIds, removedClientIds } = mergeRoomStates(existing, incomingPayload);

  const roomRef = db.collection("rooms").doc(room);
  const clientsCol = roomRef.collection("clients");
  const clientMap = new Map(state.clients.map((c) => [String(c.id), c]));

  // Escribir en lotes de maximo 400 operaciones (limite Firestore = 500)
  let batch = db.batch();
  let ops = 0;

  const commitBatch = async () => {
    if (ops > 0) {
      await batch.commit();
      batch = db.batch();
      ops = 0;
    }
  };

  batch.set(roomRef, {
    updatedAt: state.updatedAt,
    soundEnabled: state.soundEnabled,
    deletedClientIds: state.deletedClientIds,
    matrix: state.matrix || null,
    encryptedAiConfig: state.encryptedAiConfig || null,
    clientCount: state.clients.length,
  });
  ops++;

  for (const cid of changedClientIds) {
    const c = clientMap.get(cid);
    if (!c) continue;
    batch.set(clientsCol.doc(sanitizeDocId(cid)), c);
    ops++;
    if (ops >= 400) await commitBatch();
  }

  for (const cid of removedClientIds) {
    batch.delete(clientsCol.doc(sanitizeDocId(cid)));
    ops++;
    if (ops >= 400) await commitBatch();
  }

  await commitBatch();
  roomCache.set(room, { loadedAt: Date.now(), state });

  // Notificar al instante a todos los navegadores / celulares conectados por SSE
  if (changedClientIds.length > 0 || removedClientIds.length > 0 || !existing) {
    broadcastRoomUpdate(room, {
      updatedAt: state.updatedAt,
      clientCount: state.clients.length,
      changedClientIds: changedClientIds.slice(0, 20),
    });
  }

  return state;
}

function broadcastRoomUpdate(room, payload) {
  const subs = sseSubscribers.get(room);
  if (!subs || !subs.size) return;
  const frame = `event: sync\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of Array.from(subs)) {
    try {
      res.write(frame);
    } catch {
      subs.delete(res);
    }
  }
}

/* ==================== SERVIDOR HTTP ==================== */

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const path = reqUrl.pathname;

  if (req.method === "OPTIONS") {
    res.writeHead(204, corsHeaders({ "Content-Length": "0" }));
    res.end();
    return;
  }

  if (path === "/api/health" && req.method === "GET") {
    sendJson(res, {
      ok: true,
      platform: "google-cloud-run",
      storage: "firestore",
      databaseId: DATABASE_ID,
      ai: false,
      kv: true,
      realtimeSse: true,
      timestamp: new Date().toISOString(),
    });
    return;
  }

  // Stream SSE en tiempo real (avisa al instante a GitHub Pages / celulares cuando entra algo nuevo)
  if (path === "/api/sync/events" && req.method === "GET") {
    const room = sanitizeRoom(reqUrl.searchParams.get("room"));
    res.writeHead(200, corsHeaders({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Connection": "keep-alive",
      "X-Accel-Buffering": "no",
    }));

    if (!sseSubscribers.has(room)) sseSubscribers.set(room, new Set());
    sseSubscribers.get(room).add(res);

    const cached = roomCache.get(room)?.state;
    res.write(`event: ready\ndata: ${JSON.stringify({ room, updatedAt: cached?.updatedAt || null })}\n\n`);

    const keepalive = setInterval(() => {
      try {
        res.write(": ping\n\n");
      } catch {
        clearInterval(keepalive);
      }
    }, 20000);

    // Cerrar limpio a los 55s para que Cloud Run pueda escalar a cero si nadie usa la app (EventSource reconecta solo)
    const maxLife = setTimeout(() => {
      clearInterval(keepalive);
      sseSubscribers.get(room)?.delete(res);
      try {
        res.end();
      } catch {}
    }, 55000);

    req.on("close", () => {
      clearInterval(keepalive);
      clearTimeout(maxLife);
      sseSubscribers.get(room)?.delete(res);
    });
    return;
  }

  if (path === "/api/sync" && req.method === "GET") {
    try {
      const room = sanitizeRoom(reqUrl.searchParams.get("room"));
      const since = reqUrl.searchParams.get("since") || "";
      const force = reqUrl.searchParams.get("refresh") === "1";
      const data = await loadRoomState(room, force);

      if (data && since && data.updatedAt === since) {
        sendJson(res, {
          ok: true,
          kvConfigured: true,
          storage: "firestore",
          unchanged: true,
          updatedAt: data.updatedAt,
        });
        return;
      }

      sendJson(res, {
        ok: true,
        kvConfigured: true,
        storage: "firestore",
        room,
        data,
      });
    } catch (err) {
      console.error("[sync GET]", err);
      sendJson(res, { ok: false, error: err.message || "Error leyendo Firestore" }, 500);
    }
    return;
  }

  if (path === "/api/sync" && req.method === "PUT") {
    try {
      const room = sanitizeRoom(reqUrl.searchParams.get("room"));
      const payload = await readJsonBody(req);
      const saved = await saveMergedRoom(room, payload);
      sendJson(res, {
        ok: true,
        kvConfigured: true,
        storage: "firestore",
        room,
        updatedAt: saved.updatedAt,
        clientCount: saved.clients.length,
      });
    } catch (err) {
      console.error("[sync PUT]", err);
      sendJson(res, { ok: false, error: err.message || "Error guardando en Firestore" }, 500);
    }
    return;
  }

  if (path === "/" && req.method === "GET") {
    const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=https://inversoramaruzsas.github.io/Asistente2/"><title>Asistente2 · Sync 24/7</title></head><body style="font-family:sans-serif;padding:24px;"><h2>☁️ Sincronización 24/7 Asistente2 activa</h2><p>Redirigiendo a <a href="https://inversoramaruzsas.github.io/Asistente2/">https://inversoramaruzsas.github.io/Asistente2/</a>...</p></body></html>`;
    res.writeHead(200, corsHeaders({ "Content-Type": "text/html; charset=utf-8" }));
    res.end(html);
    return;
  }

  sendJson(res, { ok: false, error: "Ruta no encontrada" }, 404);
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[Asistente2 Sync] Cloud Run activo en puerto ${PORT} (Firestore DB: ${DATABASE_ID})`);
});
