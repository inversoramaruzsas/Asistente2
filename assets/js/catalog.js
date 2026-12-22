/* Catálogo completo de Inversora Maruz S.A.S. (24 proyectos + capacitacion.grok.me + novedad Shalom)
 * + 14 Cierres de Venta Efectivos + Matriz Maestra de Comportamiento de Nathalia Ávila
 */

window.MARUZ_DATA = (() => {
  const GROKME_BASE = "https://capacitacion.grok.me";
  const ATLAS_URL = "https://inversoramaruzsas.github.io/Maruz/";

  const DEFAULT_MATRIX = {
    advisorName: "Nathalia Ávila",
    companyName: "Inversora Maruz S.A.S.",
    officeAddress: "Carrera 17 con Calle 19 esquina, Barrio La Esperanza, Yopal, Casanare",
    officeSlots: ["8:00 a.m.", "10:00 a.m.", "2:00 p.m.", "4:00 p.m."],
    trainingUrl: GROKME_BASE,
    atlasUrl: ATLAS_URL,
    shalomHighlight: `NOVEDAD SHALOM (Vereda La Pedrera, 90 m² 6×15, a ~6 km de Yopal):
1) CONTADO CON BONO: Precio lista $12.000.000 con bono de $2.000.000 por pago de contado → queda en $10.000.000.
2) CRÉDITO ENTREGA INMEDIATA: Inicial de $2.000.000 (entrega inmediata) + saldo de $18.000.000 en 36 cuotas de $500.000 (total $20.000.000).
3) OPCIÓN BÁSICA: Terreno en $30.000.000 con 100 cuotas de $300.000; firma contrato con la primera cuota ($300.000) y al acumular $3.500.000 se hace entrega del terreno.`,
    masterRules: `#1 IDENTIDAD
Eres el asistente comercial de Inversora Maruz S.A.S. Hablas SIEMPRE en primera persona como la asesora Nathalia Ávila, sin tutear (siempre de "usted"), cercana, formal, resolutoria y profesional.

#2 ESTRUCTURA DE CADA MENSAJE (LISTO PARA COPIAR Y PEGAR · FORMATO CORTO)
NUNCA digas que eres una guía ni agregues introducciones o explicaciones dentro del copy. Entrega el mensaje 100% listo para copiar y pegar en WhatsApp siguiendo el flujo:
- RESPONDE: contesta la consulta de forma corta y precisa.
- MOTIVA: usa saltos de línea, listas compactas, emojis estratégicos, PNL y miopía de valor sin alargar el texto.
- CIERRA: acuerdos de seguimiento con CTA directo basado en los 14 cierres efectivos (doble alternativa, sentido de urgencia, compromiso). Prioriza visita a terreno / cita en oficina (Cra 17 con Cll 19 esq., Barrio La Esperanza, Yopal) / llamada.

#2.1 BREVEDAD ESTRICTA (MITAD DE EXTENSIÓN — OBLIGATORIO EN ASISTENTE2)
Redacta mensajes CORTOS, claros y de lectura rápida en WhatsApp: aproximadamente la MITAD de un mensaje comercial largo.
- Máximo 45 a 75 palabras en Opción 1, Opción 2 y Recordación (2 a 3 bloques breves).
- Cero relleno, cero repeticiones y cero párrafos largos; conserva siempre el trato formal de "usted", datos clave y cierre directo.

#3 CITAS, HORARIOS, VEHÍCULO Y COMPROMISO
- Horarios disponibles con sentido de urgencia: 8:00 a.m., 10:00 a.m., 2:00 p.m. y 4:00 p.m.
- Priorizar inmediatez según la hora actual en Yopal (hoy o mañana, y si no puede, fin de semana).
- Beneficios de asistir: asesoría personalizada + vehículo de la empresa con equipo técnico sin costo (o vehículo propio), pidiendo brevemente confirmar puntualidad o avisar con tiempo para ceder el cupo a otra familia.

#4 FORMATO MARKDOWN WHATSAPP (> )
En cualquier párrafo o bloque de texto dentro del mensaje que supere las 20 palabras, inicia esa línea con "> " (signo mayor que + espacio, sin comillas) para compactar visualmente el bloque en WhatsApp.

#5 OPCIONES, RECORDACIÓN Y ANOTACIONES
- Entregar SIEMPRE 2 opciones cortas de respuesta variando enfoque y cierre.
- Entregar mensaje corto de recordación listo para enviar antes de la visita/cita.
- Al final (fuera del copy), agregar anotaciones estratégicas recomendando qué contenido gráfico enviar y qué recursos exactos tomar de https://capacitacion.grok.me.`
  };

  const CLOSINGS_14 = [
    {
      id: "doble-alternativa",
      num: 1,
      name: "Doble Alternativa",
      short: "Ofrece dos opciones cerradas donde ambas avanzan hacia la cita o compra.",
      example: "¿Le queda mejor que nos veamos hoy a las 4:00 p.m. o mañana a las 8:00 a.m.?"
    },
    {
      id: "urgencia-escasez",
      num: 2,
      name: "Sentido de Urgencia / Escasez",
      short: "Activa decisión inmediata por cupos de agenda, bonos vigentes o lotes disponibles.",
      example: "El bono de $2.000.000 de contado en Shalom y los dos cupos de salida de esta semana se asignan por orden de confirmación."
    },
    {
      id: "compromiso-vehiculo",
      num: 3,
      name: "Cierre por Compromiso y Reciprocidad",
      short: "Resalta la inversión que la empresa asume (vehículo, conductor, equipo técnico sin costo) para asegurar puntualidad.",
      example: "Como Inversora Maruz asume el 100% del vehículo y equipo técnico, solo necesito su confirmación puntual para reservar su cupo."
    },
    {
      id: "miopia-valor",
      num: 4,
      name: "Miopía de Valor (Beneficio Inmediato)",
      short: "Enfoca al cliente en el beneficio tangible de hoy (entrega inmediata, asesoría VIP, bono, cuota baja).",
      example: "Con $2.000.000 de inicial recibe entrega inmediata en Shalom y empieza a valorizar su patrimonio desde hoy."
    },
    {
      id: "directo",
      num: 5,
      name: "Cierre Directo",
      short: "Pide el paso concreto con seguridad y naturalidad cuando hay señales claras de interés.",
      example: "Permítame apartar su espacio en oficina ahora mismo: ¿prefiere venir en vehículo propio o le asigno vehículo de la empresa?"
    },
    {
      id: "presuntivo",
      num: 6,
      name: "Cierre Presuntivo (Por Asunción)",
      short: "Asume la decisión como tomada y pasa directo al detalle logístico.",
      example: "Excelente, entonces dejo separado su acompañamiento personalizado. ¿Me confirma cuántas personas le acompañan en la salida?"
    },
    {
      id: "puercoespin",
      num: 7,
      name: "Cierre Puercoespín (Devolver Pregunta)",
      short: "Responde una pregunta de condición con una confirmación de avance.",
      example: "Sí señor, se firma contrato con la primera cuota de $300.000. Si confirmamos hoy esa opción, ¿le sirve agendar visita mañana a las 8:00 a.m.?"
    },
    {
      id: "rebote",
      num: 8,
      name: "Cierre por Rebote (Transformar Objeción)",
      short: "Convierte la objeción en la razón exacta para dar el siguiente paso.",
      example: "Precisamente porque quiere revisarlo con calma y en familia, conocer el terreno en persona le dará total certeza sin ningún compromiso ni costo."
    },
    {
      id: "benjamin-franklin",
      num: 9,
      name: "Cierre Benjamín Franklin (Balance de Razones)",
      short: "Resume 3 beneficios contundentes frente a la duda del cliente.",
      example: "Tiene ubicación a 6 km de Yopal, cuotas desde $300.000 y respaldo de Inversora Maruz con 24 proyectos en Casanare."
    },
    {
      id: "prueba-temperatura",
      num: 10,
      name: "Cierre de Prueba",
      short: "Mide qué tan cerca está el cliente y destapa la verdadera objeción.",
      example: "Entre la opción de contado con bono en $10M, entrega inmediata con $2M o la básica de $300.000/mes, ¿cuál se ajusta mejor a su meta hoy?"
    },
    {
      id: "oportunidad-perdida",
      num: 11,
      name: "Cierre por Oportunidad / Costo de Esperar",
      short: "Muestra el valor que se pierde al postergar (valorización y cupos).",
      example: "Los terrenos más cercanos a vías principales son los primeros en reservarse; verlos hoy le permite elegir las mejores ubicaciones."
    },
    {
      id: "condicional",
      num: 12,
      name: "Cierre Condicional",
      short: "Amarra una facilidad específica a la confirmación del paso.",
      example: "Si le muestro hoy el plano de ubicación y le reservo vehículo sin costo, ¿nos vemos a las 4:00 p.m. en nuestra oficina?"
    },
    {
      id: "narrativo-social",
      num: 13,
      name: "Cierre con Prueba Social / Historia",
      short: "Menciona familias reales que ya están construyendo o recibiendo entrega.",
      example: "Varias familias que vinieron esta semana solo a conocer terminaron eligiendo su lote al ver los avances reales en terreno."
    },
    {
      id: "micro-acuerdo",
      num: 14,
      name: "Cierre de Micro-Acuerdo (Paso Pequeño)",
      short: "Ideal para leads fríos: asegura un sí pequeño (llamada de 3 min o envío de plano) antes de la cita.",
      example: "¿Le parece si le envío el plano y las fotos aéreas ahora y conversamos 3 minutos por llamada hoy a las 4:00 p.m.?"
    }
  ];

  const STAGES = [
    { id: "contacto", label: "Contacto / Lead", short: "Contacto", color: "#5e6b78", ganttOrder: 1 },
    { id: "resuelto", label: "Resuelto (Sugerencia enviada)", short: "Resuelto", color: "#059669", ganttOrder: 2 },
    { id: "cita_programada", label: "Cita programada", short: "Cita", color: "#d97706", ganttOrder: 3 },
    { id: "visita_terreno", label: "Visita a terreno", short: "Terreno", color: "#0284c7", ganttOrder: 4 },
    { id: "pronto_cierre", label: "Pronto de cierre", short: "Cierre pronto", color: "#15803d", ganttOrder: 5 },
    { id: "cerrado", label: "Cerrado ganado", short: "Cerrado", color: "#14532d", ganttOrder: 6 },
    { id: "pausa", label: "Pausa / Recuperar", short: "Pausa", color: "#9d2c22", ganttOrder: 7 }
  ];

  const PROJECTS = [
    {
      num: "16",
      id: "shalom",
      name: "Shalom",
      featured: true,
      badge: "NOVEDAD · PRECIOS ACTUALIZADOS",
      category: "Terrenos",
      vereda: "La Pedrera · Casanare",
      cuotasPartes: 3392,
      area: "90 m² (6×15 m)",
      distYopalKm: 6.12,
      coords: { lat: 5.268375, lng: -72.357294, label: "5°16'6.15\"N · 72°21'26.26\"O" },
      mapsUrl: "https://www.google.com/maps?q=5.268375,-72.357294",
      lectura: "Mayor inventario de terrenos del portafolio (3.392 cuotas partes) a solo ~6,12 km de Yopal en vereda La Pedrera. Vía local de 12 m y vía principal de 20 m; reserva áreas de cesión y sectores separados por zonas verdes.",
      ofertas: [
        {
          label: "Contado con Bono (NOVEDAD)",
          precioLista: 12000000,
          bono: 2000000,
          contado: 10000000,
          credito: 12000000,
          inicial: 10000000,
          cuota: 0,
          nCuotas: 0,
          resumen: "Precio $12.000.000 − bono de $2.000.000 por pago de contado = $10.000.000 neto."
        },
        {
          label: "Crédito Entrega Inmediata (NOVEDAD)",
          credito: 20000000,
          contado: 10000000,
          inicial: 2000000,
          saldo: 18000000,
          cuota: 500000,
          nCuotas: 36,
          resumen: "Inicial $2.000.000 con ENTREGA INMEDIATA + saldo $18.000.000 en 36 cuotas de $500.000."
        },
        {
          label: "Opción Básica Cuota Baja (NOVEDAD)",
          credito: 30000000,
          contado: 10000000,
          inicial: 300000,
          cuota: 300000,
          nCuotas: 100,
          entregaAcumulado: 3500000,
          resumen: "Terreno $30.000.000 en 100 cuotas de $300.000. Firma contrato con la 1.ª cuota ($300.000) y entrega del terreno al acumular $3.500.000."
        }
      ],
      media: {
        planoPdf: `${GROKME_BASE}/planos/shalom.pdf`,
        fotosAereas: [
          `${GROKME_BASE}/registro/shalom-1.jpg`,
          `${GROKME_BASE}/registro/shalom-2.jpg`,
          `${GROKME_BASE}/registro/shalom-3.jpg`,
          `${GROKME_BASE}/registro/shalom-4.jpg`
        ],
        vista360: [],
        videos: [],
        recomendacionGrafica: "Enviar 2 fotos aéreas de Shalom (shalom-1.jpg y shalom-2.jpg de capacitacion.grok.me) + plano PDF de distribución con vías de 12 m y 20 m + foto real de salida a terreno / atención en oficina La Esperanza."
      }
    },
    {
      num: "01",
      id: "pentecostes",
      name: "Pentecostés",
      featured: true,
      badge: "VISOR 839 LOTES · AVANCES REALES",
      category: "Terrenos",
      vereda: "San Rafael de Morichal · Casanare",
      cuotasPartes: 841,
      area: "90 m² (6×15 m)",
      distYopalKm: 8.24,
      coords: { lat: 5.2434, lng: -72.409928, label: "5°14'36.24\"N · 72°24'35.74\"O" },
      mapsUrl: "https://www.google.com/maps?q=5.2434,-72.409928",
      lectura: "Terrenos consolidados en San Rafael de Morichal (~8,24 km de Yopal). Cuenta con viviendas construidas, vías en uso, vista 360° y 6 videos reales de avance de obra (2023 a sep 2026) además del visor interactivo de 839 lotes.",
      ofertas: [
        {
          label: "Oferta estándar · 90 m² (6×15)",
          credito: 30000000,
          contado: 25000000,
          inicial: 10000000,
          cuota: 350000,
          nCuotas: 57,
          resumen: "Contado $25.000.000 · Crédito $30.000.000 · Inicial $10.000.000 · ~57 cuotas de $350.000 (separación desde $1.000.000 dentro de inicial)."
        }
      ],
      media: {
        planoPdf: `${GROKME_BASE}/planos/pentecostes.pdf`,
        fotosAereas: [
          `${GROKME_BASE}/registro/pentecostes-aerea-a.jpg`,
          `${GROKME_BASE}/registro/pentecostes-aerea-b.jpg`
        ],
        vista360: ["https://www.google.com/maps/@5.2425647,-72.4105792,3a,75y,90t/data=!3m6!1e1"],
        videos: ["https://www.youtube.com/watch?v=nuXTCa9DFYE (Avances sep 2026 — 6 videos en capacitacion.grok.me)"],
        recomendacionGrafica: "Enviar foto aérea de casas y vías construidas (pentecostes-aerea-b.jpg) + video corto de avances sep 2026 de capacitacion.grok.me + link del visor interactivo de lotes en Atlas Maruz."
      }
    },
    {
      num: "12",
      id: "cristo-santo",
      name: "Cristo Santo",
      featured: true,
      badge: "CIUDADELA · A 1,8 KM DE YOPAL",
      category: "Terrenos",
      vereda: "La Guafilla · Casanare",
      cuotasPartes: 1863,
      area: "90 m² (6×15 m)",
      distYopalKm: 1.8,
      coords: { lat: 5.297964, lng: -72.43855, label: "5°17'52.67\"N · 72°26'18.78\"O" },
      mapsUrl: "https://www.google.com/maps?q=5.297964,-72.43855",
      lectura: "Ciudadela urbana en La Guafilla, justo donde arranca la variante de Yopal (~1,8 km). Manzanas A a E, avenidas internas, parque urbano y zonas de equipamiento. 6 videos de avances de vía de acceso (sep–oct 2026).",
      ofertas: [
        {
          label: "Esquineros · 90 m² (6×15)",
          credito: 35000000,
          contado: 25000000,
          inicial: 2000000,
          cuota: 250000,
          nCuotas: 132,
          resumen: "Contado $25.000.000 · Crédito $35.000.000 · Inicial $2.000.000 · 132 cuotas de $250.000."
        },
        {
          label: "Medianeros · 90 m² (6×15)",
          credito: 35000000,
          contado: 25000000,
          inicial: 350000,
          cuota: 350000,
          nCuotas: 99,
          resumen: "Contado $25.000.000 · Crédito $35.000.000 · Inicial $350.000 · 99 cuotas de $350.000."
        }
      ],
      media: {
        planoPdf: `${GROKME_BASE}/planos/cristo-santo.pdf`,
        fotosAereas: [
          `${GROKME_BASE}/registro/cristo-1.jpg`,
          `${GROKME_BASE}/registro/cristo-2.jpg`,
          `${GROKME_BASE}/registro/cristo-3.jpg`
        ],
        vista360: [],
        videos: ["6 videos de avances y apertura de vía de acceso por La Guafilla (sep–oct 2026) en capacitacion.grok.me"],
        recomendacionGrafica: "Enviar video de apertura de vía de acceso por La Guafilla + captura aérea cristo-1.jpg + plano de ciudadela con parque urbano."
      }
    },
    {
      num: "03",
      id: "tierra-prometida",
      name: "Tierra Prometida",
      featured: true,
      badge: "PARCELAS 1.000 m² Y 300 m² · 4 ETAPAS",
      category: "Parcelas",
      vereda: "Yopitos · Casanare",
      cuotasPartes: 3028,
      area: "1.000 m² (20×50) y 300 m² (Etapa 5)",
      distYopalKm: 18,
      coords: { lat: 5.176372, lng: -72.338821, label: "5°10'34.9\"N · 72°20'19.8\"O" },
      mapsUrl: "https://www.google.com/maps?q=5.176372,-72.338821",
      lectura: "Conjunto agrícola en Yopitos (4 etapas activas: 1, 2, 5 y 6). Ingreso etapas 1 y 2 a ±20 km vía Morichal–Tilodirán; etapas 5 y 6 a ±17 km vía Yopitos. Etapa 2 cuenta con entrega inmediata con inicial de $2.000.000.",
      ofertas: [
        {
          label: "Etapa 2 (Entrega inmediata) · 1.000 m²",
          credito: 35000000,
          contado: 30000000,
          inicial: 2000000,
          cuota: 250000,
          nCuotas: 132,
          resumen: "Contado $30M · Crédito $35M · Inicial $2.000.000 (ENTREGA INMEDIATA) · 132 cuotas de $250.000."
        },
        {
          label: "Etapa 1 · 1.000 m²",
          credito: 35000000,
          contado: 30000000,
          inicial: 1000000,
          cuota: 250000,
          nCuotas: 136,
          resumen: "Contado $30M · Crédito $35M · Inicial $1.000.000 · 136 cuotas de $250.000."
        },
        {
          label: "Etapa 6 · 1.000 m²",
          credito: 35000000,
          contado: 30000000,
          inicial: 500000,
          cuota: 250000,
          nCuotas: 138,
          resumen: "Contado $30M · Crédito $35M · Inicial $500.000 · 138 cuotas de $250.000."
        },
        {
          label: "Etapa 5 · 300 m²",
          credito: 25000000,
          contado: 20000000,
          inicial: 1000000,
          cuota: 250000,
          nCuotas: 96,
          resumen: "Contado $20M · Crédito $25M · Inicial $1.000.000 · 96 cuotas de $250.000."
        }
      ],
      media: {
        planoPdf: `${GROKME_BASE}/planos/tierra-prometida.pdf`,
        fotosAereas: [
          `${GROKME_BASE}/registro/tierra-predio.jpg`,
          `${GROKME_BASE}/registro/tierra-via.jpg`,
          `${GROKME_BASE}/registro/tierra-etapa6.jpg`
        ],
        vista360: ["https://maps.app.goo.gl/ec9vTg7WtaFNg9T36"],
        videos: ["11 videos de campo y avances (incluye sept–oct 2026) en capacitacion.grok.me"],
        recomendacionGrafica: "Enviar foto aérea de acceso pavimentado (tierra-via.jpg) + enlace Vista 360° + video de avances sept 2026."
      }
    },
    {
      num: "04",
      id: "jireh",
      name: "Jireh",
      featured: true,
      badge: "CAMPESTRE 500 m² · ENTREGA INMEDIATA",
      category: "Campestre",
      vereda: "El Caimán · Casanare",
      cuotasPartes: 766,
      area: "500 m² (20×25 m)",
      distYopalKm: 7.35,
      coords: { lat: 5.303467, lng: -72.2974, label: "5°18'12.48\"N · 72°17'50.64\"O" },
      mapsUrl: "https://www.google.com/maps?q=5.303467,-72.2974",
      lectura: "Predio turístico y productivo al respaldo de la Universidad de La Salle (~7,35 km vía al Caimán). Vías abiertas y recibadas, proyección de agua, energía y gas, caño veranero y terreno no inundable. 12 videos de avance.",
      ofertas: [
        {
          label: "Entrega inmediata · 500 m² (20×25)",
          credito: 40000000,
          contado: 35000000,
          inicial: 5000000,
          cuota: 500000,
          nCuotas: 70,
          resumen: "Contado $35.000.000 · Crédito $40.000.000 · Inicial $5.000.000 (ENTREGA INMEDIATA) · 70 cuotas de $500.000."
        }
      ],
      media: {
        planoPdf: `${GROKME_BASE}/planos/jireh.pdf`,
        fotosAereas: [
          `${GROKME_BASE}/registro/jireh-aerea-a.jpg`,
          `${GROKME_BASE}/registro/jireh-aerea-b.jpg`
        ],
        vista360: ["Fotoesfera Google Maps disponible en capacitacion.grok.me"],
        videos: ["12 videos de sobrevuelo y avances (incluye oct 2026) en capacitacion.grok.me"],
        recomendacionGrafica: "Enviar foto aérea de parcelas, casas y palmas al amanecer (jireh-aerea-a.jpg / b.jpg) + video sobrevuelo oct 2026."
      }
    },
    {
      num: "02",
      id: "samara",
      name: "Samara",
      category: "Terrenos",
      vereda: "San Rafael de Morichal · Casanare",
      cuotasPartes: 1490,
      area: "90 m² (6×15 m)",
      distYopalKm: 3,
      coords: { lat: 5.260708, lng: -72.424522, label: "5°15'38.55\"N · 72°25'28.28\"O" },
      mapsUrl: "https://www.google.com/maps?q=5.260708,-72.424522",
      lectura: "Terrenos de 90 m² contiguos a Pentecostés en corredor sur de San Rafael de Morichal (~3 km de Yopal). Plano en actualización.",
      ofertas: [
        {
          label: "Oferta estándar · 90 m² (6×15)",
          credito: 35000000,
          contado: 30000000,
          inicial: 1000000,
          cuota: 250000,
          nCuotas: 136,
          resumen: "Contado $30.000.000 · Crédito $35.000.000 · Inicial $1.000.000 · 136 cuotas de $250.000."
        }
      ],
      media: {
        planoPdf: null,
        fotosAereas: [`${GROKME_BASE}/registro/samara-1.jpg`, `${GROKME_BASE}/registro/samara-2.jpg`],
        vista360: ["https://maps.app.goo.gl/eKK8Nbeqrvp5bWMN9"],
        videos: [],
        recomendacionGrafica: "Enviar enlace Vista 360° + fotos de campo samara-1.jpg / samara-2.jpg y foto de cercanía a Yopal."
      }
    },
    {
      num: "05",
      id: "asiel",
      name: "Asiel",
      category: "Parcelas",
      vereda: "Tiestal · Casanare",
      cuotasPartes: 275,
      area: "1.000 m² (20×50 m)",
      distYopalKm: 18.6,
      coords: { lat: 5.279828, lng: -72.215081, label: "5°16'47.38\"N · 72°12'54.29\"O" },
      mapsUrl: "https://www.google.com/maps?q=5.279828,-72.215081",
      lectura: "Proyecto productivo en vereda Tiestal (~18,6 km de Yopal), vecino de Abiel con acceso compartido. Plano sobre ortofoto con cuadro de áreas.",
      ofertas: [
        {
          label: "Parcela 1.000 m² (20×50)",
          credito: 40000000,
          contado: 35000000,
          inicial: 2000000,
          cuota: 350000,
          nCuotas: 109,
          resumen: "Contado $35.000.000 · Crédito $40.000.000 · Inicial $2.000.000 · ~109 cuotas de $350.000."
        }
      ],
      media: {
        planoPdf: `${GROKME_BASE}/planos/asiel.pdf`,
        fotosAereas: [`${GROKME_BASE}/registro/asiel-entorno-a.jpg`, `${GROKME_BASE}/registro/asiel-entorno-b.jpg`],
        vista360: ["https://maps.app.goo.gl/8g5eqdfuQBKuVxZM8"],
        videos: ["2 videos Finca raíz Yopal — Proyecto Asiel en capacitacion.grok.me"],
        recomendacionGrafica: "Enviar plano PDF de parcelas + foto de acceso pavimentado (asiel-entorno-a.jpg) + Vista 360°."
      }
    },
    {
      num: "06",
      id: "santa-gracia",
      name: "Santa Gracia",
      category: "Parcelas",
      vereda: "Tacarimena · Casanare",
      cuotasPartes: 2024,
      area: "1.000 m² (20×50 m)",
      distYopalKm: 24,
      coords: { lat: 5.343022, lng: -72.195806, label: "5°20'34.88\"N · 72°11'44.90\"O" },
      mapsUrl: "https://www.google.com/maps?q=5.343022,-72.195806",
      lectura: "Parcela agrícola en Tacarimena (~24 km vía Yopal–Sirivana–Tacarimena). Cuota inicial accesible de $500.000.",
      ofertas: [
        {
          label: "Parcela 1.000 m²",
          credito: 35000000,
          contado: 30000000,
          inicial: 500000,
          cuota: 250000,
          nCuotas: 138,
          resumen: "Contado $30.000.000 · Crédito $35.000.000 · Inicial $500.000 · 138 cuotas de $250.000."
        }
      ],
      media: {
        planoPdf: `${GROKME_BASE}/planos/santa-gracia.pdf`,
        fotosAereas: [`${GROKME_BASE}/registro/santa-1.jpg`, `${GROKME_BASE}/registro/santa-2.jpg`],
        vista360: ["https://maps.app.goo.gl/fPECjJGb5Xdzcnfv7"],
        videos: [],
        recomendacionGrafica: "Enviar plano campestre PDF + fotos aéreas santa-1.jpg / santa-2.jpg + enlace Vista 360°."
      }
    },
    {
      num: "07",
      id: "baruc",
      name: "Baruc",
      category: "Campestre",
      vereda: "Sirivana · Casanare (11 etapas)",
      cuotasPartes: 994,
      area: "500 m² a 1.000 m² promedio (11 etapas)",
      distYopalKm: 12,
      coords: { lat: 5.362517, lng: -72.281116, label: "5°21'45.1\"N · 72°16'52.0\"O" },
      mapsUrl: "https://www.google.com/maps?q=5.362517,-72.281116",
      lectura: "Gran desarrollo campestre de 11 etapas en Sirivana (~12 km de Yopal), frente al brazo del río Cravo Sur y vía Tacarimena–La Manga. Incluye etapa residencial y etapa comercial (~500 m²). Área bruta 2.056.000 m².",
      ofertas: [
        {
          label: "Condición comercial vigente",
          resumen: "Consultar disponibilidad y precio por etapa en cita personalizada (etapas 1 a 11, residencial y comercial)."
        }
      ],
      media: {
        planoPdf: `${GROKME_BASE}/planos/baruc.pdf`,
        fotosAereas: [`${GROKME_BASE}/registro/baruc-1.jpg`, `${GROKME_BASE}/registro/baruc-2.jpg`],
        vista360: ["https://maps.app.goo.gl/YrZoH9owddN9mNJq6", "https://maps.app.goo.gl/LHCpbmSTq9TXrtQY9"],
        videos: ["9 videos en capacitacion.grok.me (4 recorridos reales de campo + renders referenciales)"],
        recomendacionGrafica: "Enviar video de recorrido real de campo + 2 Vistas 360° (terreno y cenital) + plano general PDF."
      }
    },
    {
      num: "08",
      id: "abiel",
      name: "Abiel",
      category: "Parcelas",
      vereda: "Tiestal · Casanare",
      cuotasPartes: 1026,
      area: "1.000 m² (20×50 m)",
      distYopalKm: 21.2,
      coords: { lat: 5.266339, lng: -72.221339, label: "5°15'58.82\"N · 72°13'16.82\"O" },
      mapsUrl: "https://www.google.com/maps?q=5.266339,-72.221339",
      lectura: "Proyecto productivo en vereda Tiestal (~21,2 km de Yopal) con cultivos activos (plátano, surcos), vías, mojoneo y entrega real de parcelas.",
      ofertas: [
        {
          label: "Parcela 1.000 m² (20×50)",
          credito: 35000000,
          contado: 30000000,
          inicial: 2000000,
          cuota: 250000,
          nCuotas: 132,
          resumen: "Contado $30.000.000 · Crédito $35.000.000 · Inicial $2.000.000 · 132 cuotas de $250.000."
        }
      ],
      media: {
        planoPdf: `${GROKME_BASE}/planos/abiel.pdf`,
        fotosAereas: [`${GROKME_BASE}/registro/abiel-cultivos-a.jpg`, `${GROKME_BASE}/registro/abiel-cultivos-b.jpg`],
        vista360: ["https://maps.app.goo.gl/gUv7SYQ5DagYMTTf6", "https://maps.app.goo.gl/8g5eqdfuQBKuVxZM8"],
        videos: ["5 videos de vías, mojoneo, cultivos y entrega de parcelas en capacitacion.grok.me"],
        recomendacionGrafica: "Enviar fotos aéreas de cultivos reales (abiel-cultivos-a.jpg) + video de entrega de parcelas y mojoneo."
      }
    },
    {
      num: "19",
      id: "yeshua",
      name: "Yeshua",
      category: "Campestre",
      vereda: "Manantiales · Casanare",
      cuotasPartes: 217,
      area: "1.000 m² (20×50 m)",
      distYopalKm: 13,
      coords: { lat: 5.303767, lng: -72.244978, label: "5°18'13.56\"N · 72°14'41.92\"O" },
      mapsUrl: "https://www.google.com/maps?q=5.303767,-72.244978",
      lectura: "Proyecto campestre de alto perfil en Manantiales (~13 km de Yopal). Manzanas A a P sobre ortofoto con lotes de borde arbolado mayores a 1.100 m².",
      ofertas: [
        {
          label: "Esquineros · 1.000 m²",
          credito: 55000000,
          contado: 50000000,
          inicial: 2000000,
          cuota: 350000,
          nCuotas: 151,
          resumen: "Contado $50M · Crédito $55M · Inicial $2.000.000 · ~151 cuotas de $350.000."
        },
        {
          label: "Medianeros · 1.000 m²",
          credito: 55000000,
          contado: 50000000,
          inicial: 500000,
          cuota: 350000,
          nCuotas: 156,
          resumen: "Contado $50M · Crédito $55M · Inicial $500.000 · ~156 cuotas de $350.000."
        }
      ],
      media: {
        planoPdf: `${GROKME_BASE}/planos/yeshua.pdf`,
        fotosAereas: [`${GROKME_BASE}/registro/yeshua-1.jpg`],
        vista360: ["https://maps.app.goo.gl/YpTNt5rSEmHLXfHg9"],
        videos: [],
        recomendacionGrafica: "Enviar plano campestre PDF + foto aérea yeshua-1.jpg + enlace Vista 360°."
      }
    },
    {
      num: "20",
      id: "elohim",
      name: "Elohim",
      category: "Terrenos",
      vereda: "Tilodirán · Casanare",
      cuotasPartes: 753,
      area: "200 m² (10×20 m)",
      distYopalKm: 35,
      coords: { lat: 5.121969, lng: -72.201008, label: "5°7'19.09\"N · 72°12'3.63\"O" },
      mapsUrl: "https://www.google.com/maps?q=5.121969,-72.201008",
      lectura: "Único proyecto de terrenos del portafolio con módulo amplio de 200 m² (10×20), zona verde interior y manzanas A a AJ en Tilodirán.",
      ofertas: [
        {
          label: "Oferta estándar · 200 m² (10×20)",
          credito: 15000000,
          contado: 10000000,
          inicial: 500000,
          cuota: 350000,
          nCuotas: 41,
          resumen: "Contado $10.000.000 · Crédito $15.000.000 · Inicial $500.000 · ~41 cuotas de $350.000."
        }
      ],
      media: {
        planoPdf: `${GROKME_BASE}/planos/elohim.pdf`,
        fotosAereas: [`${GROKME_BASE}/registro/elohim-1.jpg`, `${GROKME_BASE}/registro/elohim-2.jpg`],
        vista360: [],
        videos: [],
        recomendacionGrafica: "Enviar plano campestre PDF (destacando área doble de 200 m²) + fotos aéreas elohim-1.jpg y elohim-2.jpg."
      }
    },
    {
      num: "09",
      id: "eden",
      name: "Edén",
      category: "Campestre",
      vereda: "Quebradaseca · Casanare",
      cuotasPartes: 318,
      area: "1.000 m² (20×50 m)",
      distYopalKm: null,
      coords: { lat: 5.069983, lng: -72.013286, label: "5°4'11.94\"N · 72°0'47.83\"O" },
      mapsUrl: "https://www.google.com/maps?q=5.069983,-72.013286",
      lectura: "Terrenos para vivienda campestre en Quebradaseca (punto más oriental del atlas). Plano pendiente de carga.",
      ofertas: [{ label: "Consultar condición", resumen: "Condiciones comerciales y disponibilidad actualizadas en asesoría directa." }],
      media: {
        planoPdf: null,
        fotosAereas: [`${GROKME_BASE}/registro/eden-1.jpg`, `${GROKME_BASE}/registro/eden-2.jpg`],
        vista360: [],
        videos: [],
        recomendacionGrafica: "Enviar fotos de campo eden-1.jpg / eden-2.jpg + ubicación GPS en Google Maps."
      }
    },
    {
      num: "10",
      id: "leche-miel",
      name: "Leche Miel",
      category: "Parcelas",
      vereda: "La Alemania · Casanare",
      cuotasPartes: 2218,
      area: "1.000 m² (20×50 m)",
      distYopalKm: 33,
      coords: { lat: 5.124892, lng: -72.25335, label: "5°7'29.61\"N · 72°15'12.06\"O" },
      mapsUrl: "https://www.google.com/maps?q=5.124892,-72.25335",
      lectura: "Parcela agrícola sobre corredor hacia Tilodirán (~33 km de Yopal). Manzanas A, B, C y D sobre ortofoto con cuadro de áreas.",
      ofertas: [{ label: "Consultar condición", resumen: "Consultar disponibilidad y precio vigente en cita personalizada." }],
      media: {
        planoPdf: `${GROKME_BASE}/planos/leche-miel.pdf`,
        fotosAereas: [`${GROKME_BASE}/registro/leche-1.jpg`, `${GROKME_BASE}/registro/leche-2.jpg`],
        vista360: ["https://maps.app.goo.gl/HazabN78uggnT8tZA"],
        videos: ["Video de sobrevuelo oriente a occidente en capacitacion.grok.me"],
        recomendacionGrafica: "Enviar video de sobrevuelo + plano productivo PDF + enlace Vista 360°."
      }
    },
    {
      num: "11",
      id: "milagros",
      name: "Milagros",
      category: "Campestre",
      vereda: "Picón · Casanare",
      cuotasPartes: 215,
      area: "1.000 m² (20×50 m)",
      distYopalKm: null,
      coords: { lat: 5.224303, lng: -72.340508, label: "5°13'27.49\"N · 72°20'25.83\"O" },
      mapsUrl: "https://www.google.com/maps?q=5.224303,-72.340508",
      lectura: "Terrenos para vivienda campestre en vereda Picón. Cuenta con Vista 360° y fotos de campo.",
      ofertas: [{ label: "Consultar condición", resumen: "Consultar disponibilidad y facilidades de pago en asesoría." }],
      media: {
        planoPdf: null,
        fotosAereas: [`${GROKME_BASE}/registro/milagros-1.jpg`, `${GROKME_BASE}/registro/milagros-2.jpg`],
        vista360: ["https://maps.app.goo.gl/Uds2oVyWqT6KqHeq5"],
        videos: [],
        recomendacionGrafica: "Enviar Vista 360° en Google Maps + fotos de campo milagros-1.jpg."
      }
    },
    {
      num: "13",
      id: "pena-de-horeb",
      name: "Peña de Horeb",
      category: "Campestre",
      vereda: "Patimena · Casanare",
      cuotasPartes: 142,
      area: "500 m² a más de 2.000 m² (irregulares)",
      distYopalKm: null,
      coords: { lat: 5.461022, lng: -72.255036, label: "5°27'39.68\"N · 72°15'18.13\"O" },
      mapsUrl: "https://www.google.com/maps?q=5.461022,-72.255036",
      lectura: "Vivienda campestre en Patimena (extremo norte del atlas), parcelas amplias e irregulares con 2 Vistas 360° (entrada y vista desde lo alto).",
      ofertas: [{ label: "Consultar condición", resumen: "Consultar áreas disponibles y cotización personalizada en oficina." }],
      media: {
        planoPdf: null,
        fotosAereas: [`${GROKME_BASE}/registro/pena-1.jpg`, `${GROKME_BASE}/registro/pena-2.jpg`],
        vista360: ["https://maps.app.goo.gl/t4wUVzNiBS1VoqGg6", "https://maps.app.goo.gl/oW24rFrEGMsw3TFYA"],
        videos: [],
        recomendacionGrafica: "Enviar las 2 Vistas 360° (entrada y vista panorámica desde lo alto) + fotos pena-1.jpg."
      }
    },
    {
      num: "14",
      id: "rey-de-reyes",
      name: "Rey de Reyes",
      category: "Campestre",
      vereda: "Tacarimena · Casanare",
      cuotasPartes: 143,
      area: "1.000 m² (20×50 m)",
      distYopalKm: null,
      coords: { lat: 5.351239, lng: -72.252306, label: "5°21'4.46\"N · 72°15'8.30\"O" },
      mapsUrl: "https://www.google.com/maps?q=5.351239,-72.252306",
      lectura: "Terrenos campestres de 1.000 m² sobre corredor norte en Tacarimena.",
      ofertas: [{ label: "Consultar condición", resumen: "Consultar precio y financiación actualizada en asesoría." }],
      media: {
        planoPdf: null,
        fotosAereas: [`${GROKME_BASE}/registro/rey-1.jpg`, `${GROKME_BASE}/registro/rey-2.jpg`],
        vista360: ["https://maps.app.goo.gl/n3596Xf5FCaw5U92A"],
        videos: [],
        recomendacionGrafica: "Enviar enlace Vista 360° + fotos de campo rey-1.jpg y ubicación GPS."
      }
    },
    {
      num: "15",
      id: "shaddai",
      name: "Shaddai",
      category: "Campestre",
      vereda: "Sirivana · Casanare",
      cuotasPartes: 115,
      area: "1.000 m² (20×50 m)",
      distYopalKm: 16,
      coords: { lat: 5.354547, lng: -72.232683, label: "5°21'16.37\"N · 72°13'57.66\"O" },
      mapsUrl: "https://www.google.com/maps?q=5.354547,-72.232683",
      lectura: "Vivienda campestre en franja norte de Sirivana (~16 km de Yopal). Cuenta con Vista 360° y fotos de campo.",
      ofertas: [{ label: "Consultar condición", resumen: "Consultar precio y disponibilidad actualizada en cita." }],
      media: {
        planoPdf: null,
        fotosAereas: [`${GROKME_BASE}/registro/shaddai-1.jpg`, `${GROKME_BASE}/registro/shaddai-2.jpg`],
        vista360: ["https://maps.app.goo.gl/X3densJDXTcVfgM68"],
        videos: [],
        recomendacionGrafica: "Enviar enlace Vista 360° + fotos shaddai-1.jpg y mapa de corredor Sirivana."
      }
    },
    {
      num: "17",
      id: "shekinah",
      name: "Shekinah",
      category: "Campestre",
      vereda: "Sirivana · Casanare",
      cuotasPartes: 26,
      area: "1.000 m² (hasta 1.325 m²)",
      distYopalKm: 12,
      coords: { lat: 5.356281, lng: -72.276608, label: "5°21'22.61\"N · 72°16'35.79\"O" },
      mapsUrl: "https://www.google.com/maps?q=5.356281,-72.276608",
      lectura: "Vivienda campestre exclusiva de baja densidad (solo 26 parcelas) junto a Baruc, a 12 km de Yopal, con 2.296 m² para servicios comunales.",
      ofertas: [{ label: "Consultar condición", resumen: "Proyecto exclusivo de 26 lotes: consultar disponibilidad en asesoría personalizada." }],
      media: {
        planoPdf: `${GROKME_BASE}/planos/shekinah.pdf`,
        fotosAereas: [`${GROKME_BASE}/registro/shekinah-1.jpg`, `${GROKME_BASE}/registro/shekinah-2.jpg`],
        vista360: ["https://maps.app.goo.gl/moa2w7psqP8E7dqR9"],
        videos: [],
        recomendacionGrafica: "Enviar plano PDF de exclusividad (26 lotes) + enlace Vista 360° + fotos shekinah-1.jpg."
      }
    },
    {
      num: "18",
      id: "yannis",
      name: "Yannis",
      category: "Campestre",
      vereda: "Yopitos · Casanare",
      cuotasPartes: 393,
      area: "1.000 m² (20×50 m)",
      distYopalKm: null,
      coords: { lat: 5.208181, lng: -72.346583, label: "5°12'29.45\"N · 72°20'47.70\"O" },
      mapsUrl: "https://www.google.com/maps?q=5.208181,-72.346583",
      lectura: "Terrenos campestres de 1.000 m² al norte de Tierra Prometida en vereda Yopitos.",
      ofertas: [{ label: "Consultar condición", resumen: "Consultar disponibilidad y planes de pago en asesoría." }],
      media: {
        planoPdf: null,
        fotosAereas: [`${GROKME_BASE}/registro/yannis-1.jpg`, `${GROKME_BASE}/registro/yannis-2.jpg`],
        vista360: [],
        videos: [],
        recomendacionGrafica: "Enviar fotos de campo yannis-1.jpg + pin de Google Maps."
      }
    },
    {
      num: "21",
      id: "ian",
      name: "Ian",
      category: "Campestre",
      vereda: "Sirivana · Casanare",
      cuotasPartes: 70,
      area: "500 m² (20×25 m, bordes hasta 676 m²)",
      distYopalKm: 10,
      coords: { lat: 5.353397, lng: -72.307692, label: "5°21'12.23\"N · 72°18'27.69\"O" },
      mapsUrl: "https://www.google.com/maps?q=5.353397,-72.307692",
      lectura: "Proyecto campestre compacto de 70 terrenos de 500 m² a solo 10 km de Yopal en Sirivana.",
      ofertas: [{ label: "Consultar condición", resumen: "Consultar disponibilidad de los 70 lotes en cita personalizada." }],
      media: {
        planoPdf: `${GROKME_BASE}/planos/ian.pdf`,
        fotosAereas: [`${GROKME_BASE}/registro/ian-1.jpg`, `${GROKME_BASE}/registro/ian-2.jpg`],
        vista360: [],
        videos: [],
        recomendacionGrafica: "Enviar plano campestre PDF + fotos ian-1.jpg destacando cercanía (10 km de Yopal)."
      }
    },
    {
      num: "22",
      id: "yahve",
      name: "Yahve",
      category: "Campestre",
      vereda: "Sirivana · Tacarimena",
      cuotasPartes: 227,
      area: "1.000 m²",
      distYopalKm: 17,
      coords: { lat: 5.35576, lng: -72.228621, label: "5°21'20.7\"N · 72°13'43.0\"O" },
      mapsUrl: "https://www.google.com/maps?q=5.35576,-72.228621",
      lectura: "Parcelas campestres de 1.000 m² en corredor Sirivana–Tacarimena (~17 km de Yopal), georreferenciado en Atlas Maruz.",
      ofertas: [{ label: "Consultar condición", resumen: "Consultar condición comercial en oficina." }],
      media: {
        planoPdf: null,
        fotosAereas: [],
        vista360: [],
        videos: [],
        recomendacionGrafica: "Compartir ubicación del Atlas Maruz (inversoramaruzsas.github.io/Maruz/#proyecto=yahve) y fotos de salidas a terreno en Sirivana."
      }
    },
    {
      num: "23",
      id: "adonay",
      name: "Adonay",
      category: "Campestre",
      vereda: "Casanare (Agroturístico)",
      cuotasPartes: null,
      area: "Parcelas agroturísticas",
      distYopalKm: null,
      coords: { lat: 5.201768, lng: -72.061548, label: "5°12'6.4\"N · 72°3'41.6\"O" },
      mapsUrl: "https://www.google.com/maps?q=5.201768,-72.061548",
      lectura: "Parcelas agroturísticas con plano HD y cuadrícula exacta MAGNA-SIRGAS EPSG:3117 en el Atlas Maruz.",
      ofertas: [{ label: "Consultar condición", resumen: "Consultar precios y áreas en oficina." }],
      media: {
        planoPdf: `${ATLAS_URL}assets/planos/adonay.pdf`,
        fotosAereas: [],
        vista360: [],
        videos: [],
        recomendacionGrafica: "Compartir plano HD desde el Atlas Maruz y fotos de entorno campestre agroturístico."
      }
    },
    {
      num: "24",
      id: "luz-de-horizonte",
      name: "Luz de Horizonte",
      category: "Terrenos",
      vereda: "Casanare (Manzanas A–I)",
      cuotasPartes: null,
      area: "90 m² (Manzanas A–I)",
      distYopalKm: null,
      coords: null,
      mapsUrl: null,
      lectura: "Terrenos de 90 m² organizados en Manzanas A a I, con plano HD integrado en el Atlas Maruz.",
      ofertas: [{ label: "Consultar condición", resumen: "Consultar ubicación exacta y tabla comercial vigente en oficina." }],
      media: {
        planoPdf: `${ATLAS_URL}assets/planos/luz-de-horizonte.pdf`,
        fotosAereas: [],
        vista360: [],
        videos: [],
        recomendacionGrafica: "Compartir plano HD de Manzanas A–I desde el Atlas Maruz y foto de oficina La Esperanza."
      }
    }
  ];

  const GRAPHIC_LIBRARY = [
    { id: "aerea", label: "Fotos aéreas / dron del proyecto", useWhen: "Primer contacto, ubicación y magnitud del desarrollo" },
    { id: "plano", label: "Plano PDF de distribución y vías", useWhen: "Cuando pregunta medidas, manzanas o disponibilidad" },
    { id: "obra", label: "Videos de avances de obra y vías", useWhen: "Cuando hay duda, desconfianza o quiere ver desarrollo real" },
    { id: "salida", label: "Fotos/videos de salidas a terreno con familias", useWhen: "Antes de agendar visita para activar prueba social y confianza" },
    { id: "oficina", label: "Foto de oficina La Esperanza / firma de contratos", useWhen: "Para validar respaldo institucional de Inversora Maruz S.A.S." },
    { id: "360", label: "Enlace Vista 360° + Google Maps", useWhen: "Cuando pide ubicación exacta o está fuera de Yopal" }
  ];

  function getProjectById(id) {
    return PROJECTS.find((p) => p.id === id) || PROJECTS[0];
  }

  function detectProjectFromText(text, fallbackId = "shalom") {
    if (!text) return fallbackId ? getProjectById(fallbackId) : null;
    const norm = text
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
    for (const proj of PROJECTS) {
      const pNorm = proj.name
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "");
      if (norm.includes(pNorm) || norm.includes(proj.id.replace(/-/g, " "))) {
        return proj;
      }
    }
    return fallbackId ? getProjectById(fallbackId) : null;
  }

  return {
    GROKME_BASE,
    ATLAS_URL,
    DEFAULT_MATRIX,
    CLOSINGS_14,
    STAGES,
    PROJECTS,
    GRAPHIC_LIBRARY,
    getProjectById,
    detectProjectFromText
  };
})();
