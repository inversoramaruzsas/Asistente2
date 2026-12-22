/* Motor de Urgencia, Priorización (Naranja -> Rojo), Notificaciones Interactivas y Sonido
 * Calcula alertas en tiempo real basadas en la fecha/hora de cita en Colombia (America/Bogota),
 * la velocidad entre cita programada y visita cumplida, y los clientes prontos de cierre.
 */

window.MARUZ_ALERTS = (() => {
  let audioCtx = null;

  function getBogotaNowParts(now = new Date()) {
    const fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Bogota",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    });
    const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
    return {
      dateStr: `${parts.year}-${parts.month}-${parts.day}`,
      hour: parseInt(parts.hour || "12", 10),
      minute: parseInt(parts.minute || "0", 10)
    };
  }

  function parseSlotToHour(slotStr) {
    const s = String(slotStr || "").toLowerCase();
    if (s.includes("8")) return 8;
    if (s.includes("10")) return 10;
    if (s.includes("2")) return 14;
    if (s.includes("4")) return 16;
    return 10;
  }

  /**
   * Convierte appointmentDate (YYYY-MM-DD) + appointmentSlot ("8:00 a.m."|"10:00 a.m."|"2:00 p.m."|"4:00 p.m.")
   * a objeto Date en hora de Colombia (UTC-5).
   */
  function getAppointmentTimestamp(client) {
    if (!client || !client.appointmentDate) return null;
    const hour = parseSlotToHour(client.appointmentSlot);
    const hh = String(hour).padStart(2, "0");
    const ts = Date.parse(`${client.appointmentDate}T${hh}:00:00-05:00`);
    return Number.isNaN(ts) ? null : ts;
  }

  function addDaysDateStr(baseDateStr, offsetDays) {
    const baseMs = Date.parse(`${baseDateStr}T12:00:00-05:00`);
    const target = new Date(baseMs + offsetDays * 86400000);
    return getBogotaNowParts(target).dateStr;
  }

  function formatShortDateEs(dateStr) {
    if (!dateStr) return "Sin fecha";
    const ts = Date.parse(`${dateStr}T12:00:00-05:00`);
    if (Number.isNaN(ts)) return dateStr;
    return new Intl.DateTimeFormat("es-CO", {
      timeZone: "America/Bogota",
      weekday: "short",
      day: "numeric",
      month: "short"
    }).format(new Date(ts));
  }

  /**
   * Evalúa el nivel de urgencia de un cliente:
   * - level: "critical" (rojo, 3) | "urgent" (naranja, 2) | "normal" (0)
   * - notification: objeto de pregunta interactiva si aplica (y no está pospuesta/resuelta hoy)
   */
  function evaluateClient(client, now = new Date()) {
    const nowMs = now.getTime();
    const todayStr = getBogotaNowParts(now).dateStr;
    const tomorrowStr = addDaysDateStr(todayStr, 1);
    const updatedMs = Date.parse(client.updatedAt || client.createdAt || now.toISOString()) || nowMs;
    const hoursSinceUpdate = Math.max(0, (nowMs - updatedMs) / 3600000);
    const apptTs = getAppointmentTimestamp(client);
    const hoursToAppt = apptTs !== null ? (apptTs - nowMs) / 3600000 : null;
    const snoozedUntil = client.alertSnoozedUntil ? Date.parse(client.alertSnoozedUntil) : 0;
    const isSnoozed = snoozedUntil > nowMs;

    const phoneDisplay = window.MARUZ_STORAGE.formatPhoneDisplay(client.phone);
    const projName = window.MARUZ_DATA.getProjectById(client.projectId)?.name || "Shalom";
    const slotTxt = client.appointmentSlot || "hora por definir";

    // 0. NUEVO MENSAJE ENTRANTE DESDE WHATSAPP WEB (PUENTE SOLO LECTURA) -> MÁXIMA PRIORIDAD
    if (client.pendingWaInbound && client.pendingWaInbound.text) {
      const inbound = client.pendingWaInbound;
      const snippet = String(inbound.text).trim().slice(0, 140);
      const isReady = Boolean(inbound.suggestionReady);
      const isUnreadSafe = Boolean(inbound.unreadProtected);
      const isReopened = Boolean(inbound.reopenedFromResolved);
      const badge = isReopened
        ? "Respondió tras Resuelto"
        : isUnreadSafe
        ? "WA No leído · Listo"
        : isReady
        ? "Próximo paso listo"
        : "Nuevo msg WhatsApp";
      const tag = isReopened
        ? "🔔 Novedad tras Resuelto · Etiqueta retirada"
        : isUnreadSafe
        ? "📲 WhatsApp (No leído protegido) · Próximo paso"
        : isReady
        ? "⚡ Nuevo WhatsApp · Próximo paso listo"
        : "📲 Nuevo WhatsApp · Sugerir respuesta";
      const question = isReopened
        ? `${phoneDisplay} (${projName}) respondió después de haberlo marcado como Resuelto: "${snippet}". Quité la etiqueta Resuelto y ya dejé listas nuevas opciones de respuesta.`
        : isReady
        ? `Nuevo mensaje de ${phoneDisplay} (${projName}): "${snippet}". Ya generé la recomendación de próximo paso lista para copiar y pegar.`
        : `Llegó mensaje de ${phoneDisplay} (${projName}): "${snippet}". ¿Genero la recomendación de respuesta y siguiente paso para copiar?`;

      const actions = isReady
        ? [
            { id: "open_ready_chat", label: "⚡ Abrir sugerencia lista", openChat: true },
            { id: "mark_resuelto", label: "✅ Marcar Resuelto (Ya envié)", markResolved: true },
            { id: "regen_wa", label: "🔄 Regenerar IA", suggestWaReply: true }
          ]
        : [
            { id: "suggest_wa", label: "🤖 Generar sugerencia ahora", suggestWaReply: true },
            { id: "open_wa_chat", label: "💬 Ver chat", openChat: true },
            { id: "mark_resuelto", label: "✅ Marcar Resuelto", markResolved: true }
          ];

      return {
        level: "critical",
        score: 120,
        badge,
        colorClass: "urgency-red",
        hoursToAppt,
        hoursSinceUpdate,
        notification: {
          id: `notif_wa_${client.id}_${inbound.receivedAt || "new"}`,
          clientId: client.id,
          phoneDisplay,
          projName,
          severity: "critical",
          tag,
          question,
          quickActions: actions
        }
      };
    }

    if (client.stage === "cerrado") {
      return {
        level: "normal",
        score: 0,
        badge: "",
        colorClass: "",
        hoursToAppt,
        hoursSinceUpdate,
        notification: null
      };
    }

    // 0.5 RESUELTO (sugerencia ya enviada al cliente): tranquilo durante 24h; si pasa >24h sin respuesta, preguntar avance
    if (client.stage === "resuelto") {
      const resolvedMs = Date.parse(client.lastResolvedAt || client.updatedAt || now.toISOString()) || nowMs;
      const hoursSinceResolved = Math.max(0, (nowMs - resolvedMs) / 3600000);
      if (hoursSinceResolved < 24) {
        return {
          level: "normal",
          score: 0,
          badge: "",
          colorClass: "",
          hoursToAppt,
          hoursSinceUpdate,
          notification: null
        };
      }
      return {
        level: "urgent",
        score: 52,
        badge: "Resuelto · Verificar respuesta",
        colorClass: "urgency-orange",
        hoursToAppt,
        hoursSinceUpdate,
        notification: isSnoozed
          ? null
          : {
              id: `notif_${client.id}_resuelto_followup`,
              clientId: client.id,
              phoneDisplay,
              projName,
              severity: "urgent",
              tag: "✅ Resuelto · Seguimiento 24h",
              question: `Hace ${Math.round(hoursSinceResolved)}h enviaste la sugerencia a ${phoneDisplay} (${projName}). ¿Ya te respondió o le enviamos seguimiento?`,
              quickActions: [
                { id: "agendo_resuelto", label: "Sí, agendó cita 📅", openSchedule: true },
                { id: "abrir_resuelto", label: "Generar seguimiento 💬", openChat: true },
                { id: "posponer_resuelto", label: "Esperar hoy", snoozeHours: 18, note: "En espera de respuesta del cliente tras mensaje enviado." }
              ]
            }
      };
    }

    // 1. CITA PROGRAMADA: seguimiento ultrarrápido para no perderla
    if (client.stage === "cita_programada") {
      // Cita ya pasó o es en las próximas 4 horas (o es hoy)
      if (hoursToAppt !== null && hoursToAppt <= 4) {
        const passed = hoursToAppt < -0.5;
        const badge = passed
          ? `Cita vencida (${slotTxt})`
          : hoursToAppt <= 0
          ? `Cita en curso (${slotTxt})`
          : `Cita hoy ${slotTxt}`;
        return {
          level: "critical",
          score: 100,
          badge,
          colorClass: "urgency-red",
          hoursToAppt,
          hoursSinceUpdate,
          notification: isSnoozed
            ? null
            : {
                id: `notif_${client.id}_cita_hoy_${client.appointmentDate}`,
                clientId: client.id,
                phoneDisplay,
                projName,
                severity: "critical",
                tag: passed ? "Cita vencida · Verificar" : "Cita hoy · Urgente",
                question: passed
                  ? `¿Ya vino a oficina o asistió a terreno ${phoneDisplay} (${projName})? Tenía cita hoy a las ${slotTxt}.`
                  : `Falta poco para la cita de ${phoneDisplay} (${projName}) hoy a las ${slotTxt}. ¿Ya confirmó asistencia o viene en camino?`,
                quickActions: [
                  { id: "vino_terreno", label: "Sí, fue a terreno ✅", nextStage: "visita_terreno", note: "Confirmado: asistió a cita y salió a terreno." },
                  { id: "en_camino", label: "Viene en camino 🚗", nextStage: "cita_programada", snoozeHours: 2, note: "Cliente confirmó que viene en camino." },
                  { id: "pronto_cierre", label: "Visitó · Pronto cierre 🔥", nextStage: "pronto_cierre", note: "Ya conoció el terreno y está pronto a cierre." },
                  { id: "no_asistio", label: "No asistió / Reprogramar", nextStage: "cita_programada", snoozeHours: 6, openSchedule: true, note: "No pudo asistir; requiere reprogramar cita urgente." }
                ]
              }
        };
      }

      // Cita hoy más tarde (>4h) o mañana -> recordación obligatoria (NARANJA / ROJO)
      if (
        (client.appointmentDate && (client.appointmentDate === todayStr || client.appointmentDate === tomorrowStr)) ||
        (hoursToAppt !== null && hoursToAppt <= 28)
      ) {
        const isToday = client.appointmentDate === todayStr;
        return {
          level: isToday ? "critical" : "urgent",
          score: isToday ? 90 : 75,
          badge: isToday ? `Hoy ${slotTxt} · Confirmar` : `Mañana ${slotTxt} · Recordar`,
          colorClass: isToday ? "urgency-red" : "urgency-orange",
          hoursToAppt,
          hoursSinceUpdate,
          notification: isSnoozed
            ? null
            : {
                id: `notif_${client.id}_recordar_${client.appointmentDate}`,
                clientId: client.id,
                phoneDisplay,
                projName,
                severity: isToday ? "critical" : "urgent",
                tag: isToday ? "Confirmar cita de hoy" : "Recordación de mañana",
                question: isToday
                  ? `¿Ya le escribió a ${phoneDisplay} (${projName}) para confirmar la cita de HOY a las ${slotTxt}?`
                  : `¿Ya le escribió a ${phoneDisplay} (${projName}) para recordarle la cita de MAÑANA a las ${slotTxt}?`,
                quickActions: [
                  { id: "ya_recorde", label: "Sí, ya le escribí ✅", nextStage: "cita_programada", snoozeHours: isToday ? 3 : 12, note: "Recordación de cita enviada al cliente." },
                  { id: "enviar_recordacion", label: "Generar recordación ahora 💬", openReminder: true },
                  { id: "confirmo_cliente", label: "Cliente confirmó asistencia 🙌", nextStage: "cita_programada", snoozeHours: isToday ? 4 : 14, note: "Cliente confirmó puntualidad para su cita." },
                  { id: "reprogramo", label: "Pidió cambiar fecha 📅", openSchedule: true }
                ]
              }
        };
      }

      // Cita programada sin fecha o muy lejana -> acelerar agenda
      if (!client.appointmentDate || (hoursToAppt !== null && hoursToAppt > 72)) {
        return {
          level: "urgent",
          score: 62,
          badge: !client.appointmentDate ? "Cita sin fecha" : `Acelerar cita (${formatShortDateEs(client.appointmentDate)})`,
          colorClass: "urgency-orange",
          hoursToAppt,
          hoursSinceUpdate,
          notification: isSnoozed
            ? null
            : {
                id: `notif_${client.id}_acelerar`,
                clientId: client.id,
                phoneDisplay,
                projName,
                severity: "urgent",
                tag: "Acelerar agenda",
                question: !client.appointmentDate
                  ? `${phoneDisplay} (${projName}) está en Cita programada pero falta registrar la fecha exacta. ¿Para cuándo quedó?`
                  : `La cita de ${phoneDisplay} (${projName}) está para ${formatShortDateEs(client.appointmentDate)}. ¿Podemos adelantarla para hoy o mañana?`,
                quickActions: [
                  { id: "fijar_fecha", label: "Registrar / adelantar fecha 📅", openSchedule: true },
                  { id: "abrir_chat", label: "Escribirle para acelerar 💬", openChat: true },
                  { id: "mantener", label: "Mantener fecha acordada", snoozeHours: 18, note: "Se mantiene fecha acordada con el cliente." }
                ]
              }
        };
      }
    }

    // 2. VISITA A TERRENO: transición rápida hacia cierre
    if (client.stage === "visita_terreno") {
      const isCrit = hoursSinceUpdate >= 12 || client.needsFollowup;
      return {
        level: isCrit ? "critical" : "urgent",
        score: isCrit ? 88 : 70,
        badge: isCrit ? "Post-visita · Cerrar ya" : "En visita a terreno",
        colorClass: isCrit ? "urgency-red" : "urgency-orange",
        hoursToAppt,
        hoursSinceUpdate,
        notification: isSnoozed
          ? null
          : {
              id: `notif_${client.id}_terreno`,
              clientId: client.id,
              phoneDisplay,
              projName,
              severity: isCrit ? "critical" : "urgent",
              tag: "Visita a terreno · Seguimiento",
              question: `¿Cómo le fue en terreno a ${phoneDisplay} (${projName})? ¿Ya está pronto para cierre o separación?`,
              quickActions: [
                { id: "pasar_pronto", label: "Sí, está pronto de cierre 🔥", nextStage: "pronto_cierre", snoozeHours: 12, note: "Visitó terreno con alto interés; pasa a Pronto de cierre." },
                { id: "cerro_ya", label: "Ya separó / cerró venta 🏆", nextStage: "cerrado", note: "¡Venta cerrada / lote separado después de la visita!" },
                { id: "seguimiento_hoy", label: "Escribirle seguimiento 💬", openChat: true },
                { id: "en_espera", label: "Consulta con familia", snoozeHours: 16, note: "Visitó terreno y consulta decisión con su familia." }
              ]
            }
      };
    }

    // 3. PRONTO DE CIERRE (ya fueron a terreno): prioridad comercial alta
    if (client.stage === "pronto_cierre") {
      const isCrit = hoursSinceUpdate >= 18;
      return {
        level: isCrit ? "critical" : "urgent",
        score: isCrit ? 92 : 78,
        badge: isCrit ? "Pronto de cierre · Llamar hoy" : "Pronto de cierre 🔥",
        colorClass: isCrit ? "urgency-red" : "urgency-orange",
        hoursToAppt,
        hoursSinceUpdate,
        notification: isSnoozed
          ? null
          : {
              id: `notif_${client.id}_pronto_cierre`,
              clientId: client.id,
              phoneDisplay,
              projName,
              severity: isCrit ? "critical" : "urgent",
              tag: "Pronto de cierre 🔥",
              question: `${phoneDisplay} (${projName}) ya fue a terreno y está pronto de cierre. ¿Cómo va la separación o firma de contrato?`,
              quickActions: [
                { id: "cerro_ganado", label: "¡Ya firmó / separó! 🏆", nextStage: "cerrado", note: "Cierre exitoso: cliente firmó / realizó separación." },
                { id: "pago_esta_semana", label: "Trae cuota / inicial pronto 💵", nextStage: "pronto_cierre", snoozeHours: 16, note: "Cliente confirmó fecha próxima de pago/separación." },
                { id: "activar_cierre", label: "Generar mensaje de cierre 💬", openChat: true },
                { id: "necesita_oficina", label: "Agendar firma en oficina 📅", openSchedule: true }
              ]
            }
      };
    }

    // 4. CONTACTO / PAUSA con demora > 18h sin concertar cita
    if (hoursSinceUpdate >= 18) {
      const isCrit = hoursSinceUpdate >= 48;
      return {
        level: isCrit ? "critical" : "urgent",
        score: isCrit ? 68 : 55,
        badge: isCrit ? `Sin seguimiento (${Math.floor(hoursSinceUpdate / 24)}d)` : "Concretar cita rápida",
        colorClass: isCrit ? "urgency-red" : "urgency-orange",
        hoursToAppt,
        hoursSinceUpdate,
        notification: isSnoozed
          ? null
          : {
              id: `notif_${client.id}_seguimiento`,
              clientId: client.id,
              phoneDisplay,
              projName,
              severity: isCrit ? "critical" : "urgent",
              tag: "Seguimiento pendiente",
              question: `Hace ${Math.round(hoursSinceUpdate)}h no hay avance con ${phoneDisplay} (${projName}). ¿Ya logró concretarle cita en oficina o salida?`,
              quickActions: [
                { id: "agendar_ahora", label: "Sí, registrar fecha de cita 📅", openSchedule: true },
                { id: "reactivar_chat", label: "Reactivar en chat 💬", openChat: true },
                { id: "posponer", label: "Recordarme mañana", snoozeHours: 20, note: "Seguimiento pospuesto para mañana." }
              ]
            }
      };
    }

    return {
      level: "normal",
      score: 0,
      badge: "",
      colorClass: "",
      hoursToAppt,
      hoursSinceUpdate,
      notification: null
    };
  }

  /**
   * Reproduce un timbre limpio de dos tonos (estilo campanita WhatsApp) con Web Audio API.
   */
  function playChime() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return false;
      if (!audioCtx) audioCtx = new AudioCtx();
      if (audioCtx.state === "suspended") {
        audioCtx.resume().catch(() => {});
      }

      const now = audioCtx.currentTime;
      const notes = [
        { freq: 880, start: 0, dur: 0.14 },
        { freq: 1174.66, start: 0.13, dur: 0.22 }
      ];

      notes.forEach((n) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(n.freq, now + n.start);
        gain.gain.setValueAtTime(0.001, now + n.start);
        gain.gain.exponentialRampToValueAtTime(0.18, now + n.start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0008, now + n.start + n.dur);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now + n.start);
        osc.stop(now + n.start + n.dur + 0.02);
      });

      if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) {
        navigator.vibrate([40, 40, 60]);
      }
      return true;
    } catch {
      return false;
    }
  }

  return {
    getBogotaNowParts,
    addDaysDateStr,
    formatShortDateEs,
    getAppointmentTimestamp,
    evaluateClient,
    playChime
  };
})();
