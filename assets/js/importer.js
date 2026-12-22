/* Procesador de Documentos e Historiales de Chat · Asistente Maruz S.A.S.
 * Soporta:
 *  - Exportaciones de WhatsApp en .txt (Android/iOS español e inglés) y texto libre
 *  - Archivos .zip (extración nativa en navegador con DecompressionStream deflate-raw + stored)
 *  - Archivos .rar (extracción directa RAR4/RAR5 sin compresión + carga WASM bajo demanda para RAR comprimido)
 *  - Múltiples capturas de pantalla (.png, .jpg, .jpeg, .webp)
 * Reconstruye el historial cronológico real del cliente sin disparar respuesta automática.
 */

window.MARUZ_IMPORTER = (() => {
  const MAX_IMAGES_PER_IMPORT = 8;
  const MAX_AUDIOS_PER_IMPORT = 6;
  const MAX_MESSAGES_PER_IMPORT = 150;

  const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp)$/i;
  const AUDIO_EXT_RE = /\.(ogg|opus|mp3|wav|m4a|aac|webm)$/i;
  const TEXT_EXT_RE = /\.(txt|md|csv|log|json)$/i;

  function decodeBytesToText(bytes) {
    try {
      const utf8 = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      return utf8.replace(/^\uFEFF/, "");
    } catch {
      return new TextDecoder("iso-8859-1").decode(bytes).replace(/^\uFEFF/, "");
    }
  }

  function mimeFromName(name) {
    const lower = String(name || "").toLowerCase();
    if (lower.endsWith(".png")) return "image/png";
    if (lower.endsWith(".webp")) return "image/webp";
    if (lower.endsWith(".gif")) return "image/gif";
    return "image/jpeg";
  }

  function audioMimeFromName(name) {
    const lower = String(name || "").toLowerCase();
    if (lower.endsWith(".mp3")) return "audio/mpeg";
    if (lower.endsWith(".wav")) return "audio/wav";
    if (lower.endsWith(".m4a")) return "audio/mp4";
    if (lower.endsWith(".aac")) return "audio/aac";
    if (lower.endsWith(".webm")) return "audio/webm";
    return "audio/ogg";
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("No se pudo leer el archivo de audio."));
      reader.readAsDataURL(blob);
    });
  }

  /* ==================== PARSER DE EXPORTACIÓN DE WHATSAPP ==================== */

  function parseDateLoose(datePart, timePart) {
    try {
      const nums = String(datePart).split(/[\/\-.]/).map((n) => parseInt(n, 10));
      if (nums.length !== 3 || nums.some(Number.isNaN)) return null;
      let [a, b, c] = nums;
      if (c < 100) c += 2000;
      // En Colombia/LATAM predomina DD/MM/YYYY; si b > 12 asumimos MM/DD/YYYY
      let day = a;
      let month = b;
      if (b > 12 && a <= 12) {
        month = a;
        day = b;
      }
      const cleanTime = String(timePart || "")
        .replace(/\u202f|\u00a0/g, " ")
        .trim()
        .toLowerCase();
      const tm = cleanTime.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(a\.?\s*m\.?|p\.?\s*m\.?)?/i);
      let hh = tm ? parseInt(tm[1], 10) : 12;
      const mm = tm ? parseInt(tm[2], 10) : 0;
      const ss = tm && tm[3] ? parseInt(tm[3], 10) : 0;
      const ampm = tm && tm[4] ? tm[4].replace(/[\s.]/g, "") : "";
      if (ampm === "pm" && hh < 12) hh += 12;
      if (ampm === "am" && hh === 12) hh = 0;

      const d = new Date(c, Math.max(0, month - 1), day, hh, mm, ss);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    } catch {
      return null;
    }
  }

  function isAdvisorSender(sender, advisorName) {
    const s = String(sender || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim();
    const adv = String(advisorName || "nathalia avila")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim();

    if (!s) return false;
    if (["tu", "yo", "you", "asesor", "asesora", "nathalia", "natalia", "maruz", "inversora maruz", "inversora maruz sas"].includes(s)) return true;
    if (adv && s.includes(adv)) return true;
    const firstWord = adv.split(/\s+/)[0];
    if (firstWord && firstWord.length >= 4 && s.includes(firstWord)) return true;
    if (s.includes("maruz")) return true;
    return false;
  }

  function isWhatsAppSystemNoise(text) {
    const t = String(text || "").toLowerCase();
    return (
      t.includes("cifrados de extremo a extremo") ||
      t.includes("end-to-end encrypted") ||
      t.includes("creó el grupo") ||
      t.includes("cambió tu código de seguridad") ||
      t.includes("security code changed")
    );
  }

  /**
   * Parsea un archivo de texto exportado de WhatsApp (o texto libre) en mensajes estructurados.
   */
  function parseWhatsAppText(rawText, advisorName = "Nathalia Ávila", sourceName = "documento.txt") {
    const normalized = String(rawText || "")
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .replace(/[\u200e\u200f\u202a-\u202e]/g, "");

    const lines = normalized.split("\n");

    // Soporta Android ("19/12/2026, 2:15 p. m. - Nombre: texto") e iOS ("[19/12/26, 14:15:02] Nombre: texto")
    const waLineRe =
      /^\[?(\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?(?:[\s\u202f\u00a0]*(?:a\.?\s*m\.?|p\.?\s*m\.?))?)\]?\s*(?:-\s*)?([^:\n]{1,60}):\s?(.*)$/i;

    const parsedEntries = [];
    let current = null;

    for (const line of lines) {
      const m = line.match(waLineRe);
      if (m) {
        if (current) parsedEntries.push(current);
        const [, dPart, tPart, sender, body] = m;
        current = {
          dateRaw: `${dPart} ${tPart}`.replace(/\u202f|\u00a0/g, " ").trim(),
          iso: parseDateLoose(dPart, tPart),
          sender: sender.trim(),
          text: body.trim()
        };
      } else if (current) {
        if (line.trim()) {
          current.text += (current.text ? "\n" : "") + line.trim();
        }
      }
    }
    if (current) parsedEntries.push(current);

    const cleanEntries = parsedEntries.filter((e) => e.text && !isWhatsAppSystemNoise(e.text));

    // Si es un chat exportado de WhatsApp (al menos 2 mensajes o 1 con formato válido)
    if (cleanEntries.length >= 1) {
      const trimmed = cleanEntries.slice(-MAX_MESSAGES_PER_IMPORT);
      let detectedClientName = "";
      const messages = trimmed.map((e, idx) => {
        const advisor = isAdvisorSender(e.sender, advisorName);
        if (!advisor && !detectedClientName && !/^\+?\d[\d\s-]{6,}$/.test(e.sender)) {
          detectedClientName = e.sender;
        }
        return {
          id: `imp_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
          role: advisor ? "history_advisor" : "history_client",
          senderLabel: e.sender,
          text: e.text,
          importedFrom: sourceName,
          createdAt: e.iso || new Date().toISOString()
        };
      });

      const fullCorpus = trimmed.map((e) => e.text).join("\n");
      return {
        format: "whatsapp",
        messages,
        detectedClientName,
        totalFound: cleanEntries.length,
        fullCorpus
      };
    }

    // Texto libre / notas / transcripción pegada
    const cleanText = normalized.trim();
    if (!cleanText) {
      return { format: "empty", messages: [], detectedClientName: "", totalFound: 0, fullCorpus: "" };
    }

    // Divide si es muy largo en bloques manejables de hasta 3500 caracteres
    const chunks = [];
    let remaining = cleanText;
    while (remaining.length > 0 && chunks.length < 8) {
      if (remaining.length <= 3500) {
        chunks.push(remaining);
        break;
      }
      let cut = remaining.lastIndexOf("\n", 3500);
      if (cut < 1200) cut = 3500;
      chunks.push(remaining.slice(0, cut).trim());
      remaining = remaining.slice(cut).trim();
    }

    const messages = chunks.map((chunk, idx) => ({
      id: `imp_txt_${Date.now()}_${idx}`,
      role: "context",
      senderLabel: sourceName,
      text: chunk,
      importedFrom: sourceName,
      createdAt: new Date().toISOString()
    }));

    return {
      format: "plain",
      messages,
      detectedClientName: "",
      totalFound: messages.length,
      fullCorpus: cleanText
    };
  }

  /* ==================== EXTRACTOR NATIVO DE .ZIP (SIN DEPENDENCIAS) ==================== */

  async function inflateRawBytes(compressedBytes) {
    if (typeof DecompressionStream === "undefined") {
      throw new Error("Tu navegador no soporta DecompressionStream para descomprimir .zip.");
    }
    const ds = new DecompressionStream("deflate-raw");
    const writer = ds.writable.getWriter();
    writer.write(compressedBytes);
    writer.close();
    const out = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(out);
  }

  async function extractZip(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const view = new DataView(arrayBuffer);

    // Buscar End of Central Directory (0x06054b50)
    const minOff = Math.max(0, bytes.length - 65557);
    let eocdPos = -1;
    for (let i = bytes.length - 22; i >= minOff; i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocdPos = i;
        break;
      }
    }
    if (eocdPos === -1) {
      throw new Error("Archivo .zip inválido o dañado.");
    }

    const entryCount = view.getUint16(eocdPos + 10, true);
    let cdOffset = view.getUint32(eocdPos + 16, true);
    const extracted = [];

    for (let i = 0; i < entryCount; i++) {
      if (cdOffset + 46 > bytes.length || view.getUint32(cdOffset, true) !== 0x02014b50) break;

      const method = view.getUint16(cdOffset + 10, true);
      const compSize = view.getUint32(cdOffset + 20, true);
      const nameLen = view.getUint16(cdOffset + 28, true);
      const extraLen = view.getUint16(cdOffset + 30, true);
      const commentLen = view.getUint16(cdOffset + 32, true);
      const localHeaderOff = view.getUint32(cdOffset + 42, true);

      const nameBytes = bytes.slice(cdOffset + 46, cdOffset + 46 + nameLen);
      const fileName = new TextDecoder("utf-8").decode(nameBytes);
      cdOffset += 46 + nameLen + extraLen + commentLen;

      if (fileName.endsWith("/") || fileName.includes("__MACOSX/")) continue;
      if (!TEXT_EXT_RE.test(fileName) && !IMAGE_EXT_RE.test(fileName)) continue;

      if (localHeaderOff + 30 > bytes.length || view.getUint32(localHeaderOff, true) !== 0x04034b50) continue;
      const lNameLen = view.getUint16(localHeaderOff + 26, true);
      const lExtraLen = view.getUint16(localHeaderOff + 28, true);
      const dataStart = localHeaderOff + 30 + lNameLen + lExtraLen;
      const compSlice = bytes.slice(dataStart, dataStart + compSize);

      try {
        let contentBytes = null;
        if (method === 0) {
          contentBytes = compSlice;
        } else if (method === 8) {
          contentBytes = await inflateRawBytes(compSlice);
        }
        if (contentBytes) {
          extracted.push({ name: fileName.split("/").pop() || fileName, bytes: contentBytes });
        }
      } catch {
        // Ignora entrada individual corrupta y continúa con el resto
      }
    }
    return extracted;
  }

  /* ==================== EXTRACTOR DE .RAR (NATIVO STORED + WASM COMPRIMIDO) ==================== */

  function extractUncompressedRar4(bytes) {
    // Firma RAR4: 52 61 72 21 1A 07 00
    if (
      bytes.length < 14 ||
      bytes[0] !== 0x52 ||
      bytes[1] !== 0x61 ||
      bytes[2] !== 0x72 ||
      bytes[3] !== 0x21 ||
      bytes[6] !== 0x00
    ) {
      return null;
    }

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const files = [];
    let hasCompressed = false;
    let offset = 7;

    while (offset + 7 <= bytes.length) {
      const headType = bytes[offset + 2];
      const headFlags = view.getUint16(offset + 3, true);
      const headSize = view.getUint16(offset + 5, true);
      if (headSize < 7 || offset + headSize > bytes.length) break;

      let addSize = 0;
      if (headType === 0x74 || (headFlags & 0x8000)) {
        if (offset + 11 > bytes.length) break;
        addSize = view.getUint32(offset + 7, true);
      }

      if (headType === 0x74 && offset + 32 <= bytes.length) {
        const method = bytes[offset + 25];
        const nameSize = view.getUint16(offset + 26, true);
        const nameStart = offset + 32;
        const rawName = new TextDecoder("utf-8").decode(bytes.slice(nameStart, nameStart + nameSize));
        const cleanName = rawName.split(/[\\/]/).pop() || rawName;
        const dataStart = offset + headSize;
        const dataEnd = dataStart + addSize;

        if (TEXT_EXT_RE.test(cleanName) || IMAGE_EXT_RE.test(cleanName)) {
          if (method === 0x30 && dataEnd <= bytes.length) {
            files.push({ name: cleanName, bytes: bytes.slice(dataStart, dataEnd) });
          } else {
            hasCompressed = true;
          }
        }
      }

      offset += headSize + addSize;
      if (headType === 0x7b) break;
    }

    return { files, hasCompressed };
  }

  let unrarWasmCache = null;

  async function extractRarWithWasm(arrayBuffer) {
    if (!unrarWasmCache) {
      const modUrl = "https://cdn.jsdelivr.net/npm/node-unrar-js@2.0.2/dist/esm/index.browser.js";
      const wasmUrl = "https://cdn.jsdelivr.net/npm/node-unrar-js@2.0.2/dist/esm/unrar.wasm";
      const [mod, wasmResp] = await Promise.all([import(modUrl), fetch(wasmUrl)]);
      if (!wasmResp.ok) throw new Error("No se pudo descargar el módulo WASM de .rar.");
      const wasmBinary = await wasmResp.arrayBuffer();
      unrarWasmCache = { createExtractorFromData: mod.createExtractorFromData, wasmBinary };
    }

    const extractor = await unrarWasmCache.createExtractorFromData({
      wasmBinary: unrarWasmCache.wasmBinary,
      data: arrayBuffer
    });
    const extracted = extractor.extract();
    const out = [];
    for (const file of extracted.files) {
      if (file.fileHeader.flags.directory) continue;
      const cleanName = String(file.fileHeader.name || "").split(/[\\/]/).pop() || "archivo";
      if (!TEXT_EXT_RE.test(cleanName) && !IMAGE_EXT_RE.test(cleanName)) continue;
      if (file.extraction) {
        out.push({ name: cleanName, bytes: new Uint8Array(file.extraction) });
      }
    }
    return out;
  }

  async function extractRar(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    // 1) Intento nativo inmediato para RAR4 sin compresión
    const rar4 = extractUncompressedRar4(bytes);
    if (rar4 && rar4.files.length > 0 && !rar4.hasCompressed) {
      return rar4.files;
    }
    // 2) Descompresión completa RAR4/RAR5 con WASM bajo demanda
    try {
      return await extractRarWithWasm(arrayBuffer);
    } catch (err) {
      if (rar4 && rar4.files.length > 0) return rar4.files;
      throw new Error(
        `No se pudo descomprimir este .rar en el navegador (${err.message}). Si está comprimido, exporta el chat como .zip o sube el .txt y las capturas.`
      );
    }
  }

  /* ==================== PROCESADOR PRINCIPAL DE ARCHIVOS ==================== */

  async function processFiles(fileList, advisorName = "Nathalia Ávila") {
    const files = Array.from(fileList || []);
    const allMessages = [];
    const warnings = [];
    const processedNames = [];
    let detectedClientName = "";
    let fullTextCorpus = "";
    let imageCount = 0;
    let audioCount = 0;

    async function handleTextPayload(text, sourceName) {
      const parsed = parseWhatsAppText(text, advisorName, sourceName);
      if (parsed.messages.length) {
        allMessages.push(...parsed.messages);
        fullTextCorpus += "\n" + parsed.fullCorpus;
      }
      if (!detectedClientName && parsed.detectedClientName) {
        detectedClientName = parsed.detectedClientName;
      }
    }

    async function handleImageBlob(blob, sourceName) {
      if (imageCount >= MAX_IMAGES_PER_IMPORT) {
        warnings.push(`Se importaron las primeras ${MAX_IMAGES_PER_IMPORT} capturas para mantener la app rápida.`);
        return;
      }
      const dataUrl = await window.MARUZ_STORAGE.compressImageFile(blob, 1280, 0.8);
      imageCount++;
      allMessages.push({
        id: `imp_img_${Date.now()}_${imageCount}_${Math.random().toString(36).slice(2, 5)}`,
        role: "context_image",
        senderLabel: sourceName,
        text: `Captura de contexto (${sourceName})`,
        imageDataUrl: dataUrl,
        importedFrom: sourceName,
        createdAt: new Date().toISOString()
      });
    }

    async function handleAudioBlob(blob, sourceName) {
      if (audioCount >= MAX_AUDIOS_PER_IMPORT) {
        warnings.push(`Se importaron los primeros ${MAX_AUDIOS_PER_IMPORT} audios para mantener la app rápida.`);
        return;
      }
      const mime = blob.type && blob.type.startsWith("audio/") ? blob.type : audioMimeFromName(sourceName);
      const dataUrl = await blobToDataUrl(blob);
      audioCount++;
      allMessages.push({
        id: `imp_aud_${Date.now()}_${audioCount}_${Math.random().toString(36).slice(2, 5)}`,
        role: "history_client",
        senderLabel: sourceName,
        text: `🎙️ Nota de voz adjunta (${sourceName}) — toca 'Transcribir' o escúchala aquí.`,
        isAudio: true,
        audioDataUrl: dataUrl,
        audioMime: mime,
        importedFrom: sourceName,
        createdAt: new Date().toISOString()
      });
    }

    for (const file of files) {
      const name = file.name || "archivo";
      const lower = name.toLowerCase();

      try {
        if (file.type.startsWith("image/") || IMAGE_EXT_RE.test(lower)) {
          await handleImageBlob(file, name);
          processedNames.push(name);
        } else if (file.type.startsWith("audio/") || AUDIO_EXT_RE.test(lower)) {
          await handleAudioBlob(file, name);
          processedNames.push(name);
        } else if (lower.endsWith(".zip")) {
          const buf = await file.arrayBuffer();
          const entries = await extractZip(buf);
          if (!entries.length) {
            warnings.push(`El archivo ${name} no contenía .txt, imágenes ni audios compatibles.`);
          } else {
            const txtEntries = entries.filter((e) => TEXT_EXT_RE.test(e.name));
            const imgEntries = entries.filter((e) => IMAGE_EXT_RE.test(e.name));
            const audEntries = entries.filter((e) => AUDIO_EXT_RE.test(e.name));
            for (const entry of txtEntries) {
              await handleTextPayload(decodeBytesToText(entry.bytes), `${name}/${entry.name}`);
            }
            for (const entry of imgEntries.slice(-MAX_IMAGES_PER_IMPORT)) {
              const blob = new Blob([entry.bytes], { type: mimeFromName(entry.name) });
              await handleImageBlob(blob, entry.name);
            }
            for (const entry of audEntries.slice(-MAX_AUDIOS_PER_IMPORT)) {
              const blob = new Blob([entry.bytes], { type: audioMimeFromName(entry.name) });
              await handleAudioBlob(blob, entry.name);
            }
            processedNames.push(
              `${name} (${txtEntries.length} txt, ${Math.min(imgEntries.length, MAX_IMAGES_PER_IMPORT)} img, ${Math.min(audEntries.length, MAX_AUDIOS_PER_IMPORT)} audio)`
            );
          }
        } else if (lower.endsWith(".rar")) {
          const buf = await file.arrayBuffer();
          const entries = await extractRar(buf);
          if (!entries.length) {
            warnings.push(`El archivo ${name} no contenía .txt, imágenes ni audios compatibles.`);
          } else {
            const txtEntries = entries.filter((e) => TEXT_EXT_RE.test(e.name));
            const imgEntries = entries.filter((e) => IMAGE_EXT_RE.test(e.name));
            const audEntries = entries.filter((e) => AUDIO_EXT_RE.test(e.name));
            for (const entry of txtEntries) {
              await handleTextPayload(decodeBytesToText(entry.bytes), `${name}/${entry.name}`);
            }
            for (const entry of imgEntries.slice(-MAX_IMAGES_PER_IMPORT)) {
              const blob = new Blob([entry.bytes], { type: mimeFromName(entry.name) });
              await handleImageBlob(blob, entry.name);
            }
            for (const entry of audEntries.slice(-MAX_AUDIOS_PER_IMPORT)) {
              const blob = new Blob([entry.bytes], { type: audioMimeFromName(entry.name) });
              await handleAudioBlob(blob, entry.name);
            }
            processedNames.push(
              `${name} (${txtEntries.length} txt, ${Math.min(imgEntries.length, MAX_IMAGES_PER_IMPORT)} img, ${Math.min(audEntries.length, MAX_AUDIOS_PER_IMPORT)} audio)`
            );
          }
        } else if (file.type.startsWith("text/") || TEXT_EXT_RE.test(lower)) {
          const buf = await file.arrayBuffer();
          await handleTextPayload(decodeBytesToText(new Uint8Array(buf)), name);
          processedNames.push(name);
        } else {
          warnings.push(`Formato no soportado (${name}). Usa capturas, audios, .txt, .zip o .rar.`);
        }
      } catch (err) {
        warnings.push(`${name}: ${err.message}`);
      }
    }

    const detectedProject = fullTextCorpus
      ? window.MARUZ_DATA.detectProjectFromText(fullTextCorpus, null)
      : null;

    return {
      messages: allMessages,
      processedNames,
      warnings,
      detectedClientName,
      detectedProjectId: detectedProject ? detectedProject.id : null,
      imageCount,
      audioCount,
      textMessageCount: allMessages.filter((m) => m.role !== "context_image").length
    };
  }

  return {
    parseWhatsAppText,
    extractZip,
    extractRar,
    processFiles
  };
})();
