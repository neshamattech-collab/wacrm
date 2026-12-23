export const meta = {
  name: 'auditoria',
  description: 'Audita wacrm por áreas con el equipo de auditores y comprueba cada hallazgo antes de darlo por bueno',
  whenToUse: 'Revisión completa del código o de algunas áreas. Argumento opcional: lista de áreas (seguridad, whatsapp, automatizaciones, base-datos, frontend, ia-api, calidad, producto) o {areas: [...], foco: "texto"}.',
  phases: [
    { title: 'Auditar', detail: 'un auditor por área, en paralelo' },
    { title: 'Verificar', detail: 'el verificador intenta desmentir cada hallazgo' },
    { title: 'Priorizar', detail: 'orden de trabajo y lotes para /arreglar' },
  ],
}

const AREAS = [
  { clave: 'seguridad', agente: 'auditor-seguridad', prefijo: 'SEC' },
  { clave: 'whatsapp', agente: 'auditor-whatsapp', prefijo: 'WA' },
  { clave: 'automatizaciones', agente: 'auditor-automatizaciones', prefijo: 'AUT' },
  { clave: 'base-datos', agente: 'auditor-base-datos', prefijo: 'DB' },
  { clave: 'frontend', agente: 'auditor-frontend', prefijo: 'UI' },
  { clave: 'ia-api', agente: 'auditor-ia-api', prefijo: 'IA' },
  { clave: 'calidad', agente: 'auditor-calidad', prefijo: 'DX' },
  { clave: 'producto', agente: 'analista-producto', prefijo: 'PROD' },
]

const pedido = Array.isArray(args) ? args : args && Array.isArray(args.areas) ? args.areas : null
const foco = args && !Array.isArray(args) && args.foco ? String(args.foco) : ''
const maximo = args && !Array.isArray(args) && args.maximo ? Number(args.maximo) : 15
const areas = pedido ? AREAS.filter((a) => pedido.includes(a.clave)) : AREAS
if (!areas.length) throw new Error('Ninguna de las áreas pedidas existe. Usa: ' + AREAS.map((a) => a.clave).join(', '))

const HALLAZGOS = {
  type: 'object',
  properties: {
    hallazgos: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          titulo: { type: 'string' },
          severidad: { type: 'string', enum: ['critica', 'alta', 'media', 'baja'] },
          archivo: { type: 'string' },
          linea: { type: 'integer' },
          cita: { type: 'string' },
          escenario: { type: 'string' },
          arreglo: { type: 'string' },
          esfuerzo: { type: 'string', enum: ['S', 'M', 'L', 'XL'] },
          automatizable: { type: 'string', enum: ['si', 'parcial', 'no'] },
          confianza: { type: 'string', enum: ['confirmado', 'plausible'] },
        },
        required: ['id', 'titulo', 'severidad', 'archivo', 'escenario', 'arreglo', 'esfuerzo', 'automatizable', 'confianza'],
      },
    },
    no_revisado: { type: 'string' },
  },
  required: ['hallazgos'],
}

const VEREDICTOS = {
  type: 'object',
  properties: {
    veredictos: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          veredicto: { type: 'string', enum: ['confirmado', 'refutado', 'dudoso'] },
          motivo: { type: 'string' },
          severidad_corregida: { type: 'string', enum: ['critica', 'alta', 'media', 'baja'] },
        },
        required: ['id', 'veredicto', 'motivo'],
      },
    },
  },
  required: ['veredictos'],
}

const PLAN = {
  type: 'object',
  properties: {
    resumen: { type: 'string' },
    orden: {
      type: 'array',
      items: { type: 'object', properties: { id: { type: 'string' }, porque: { type: 'string' } }, required: ['id', 'porque'] },
    },
    lotes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          nombre: { type: 'string' },
          ids: { type: 'array', items: { type: 'string' } },
          riesgo: { type: 'string' },
        },
        required: ['nombre', 'ids', 'riesgo'],
      },
    },
  },
  required: ['resumen', 'orden', 'lotes'],
}

// Usa el agente del equipo; si esta sesión no lo tiene registrado, le pasa su definición a un agente genérico.
const conRol = (rol, prompt, opts) =>
  agent(prompt, Object.assign({}, opts, { agentType: rol })).catch(() =>
    agent(`Lee .claude/agents/${rol}.md y actúa siguiendo esas instrucciones al pie de la letra.\n\n${prompt}`, opts)
  )

const porArea = await pipeline(
  areas,
  (a) =>
    conRol(
      a.agente,
      `Audita tu área completa de este repositorio. ${foco ? 'Pon el foco en: ' + foco + '. ' : ''}` +
        `Devuelve como máximo ${maximo} hallazgos, los de más impacto, con IDs ${a.prefijo}-01, ${a.prefijo}-02, etc. ` +
        `En "archivo" pon la ruta relativa a la raíz del repositorio y en "cita" la línea de código que lo demuestra.`,
      { label: `auditar:${a.clave}`, phase: 'Auditar', schema: HALLAZGOS }
    ),
  (r, a) => {
    if (!r || !r.hallazgos || !r.hallazgos.length) return { area: a.clave, hallazgos: [], veredictos: [] }
    return conRol(
      'verificador',
      `Intenta desmentir cada uno de estos hallazgos del área "${a.clave}" releyendo el código. ` +
        `Devuelve un veredicto por cada ID, sin saltarte ninguno.\n\n${JSON.stringify(r.hallazgos)}`,
      { label: `verificar:${a.clave}`, phase: 'Verificar', schema: VEREDICTOS }
    ).then(
      (v) => ({ area: a.clave, hallazgos: r.hallazgos, veredictos: (v && v.veredictos) || [], no_revisado: r.no_revisado || '' }),
      (e) => ({ area: a.clave, hallazgos: r.hallazgos, veredictos: [], error: String((e && e.message) || e) })
    )
  }
)

const confirmados = []
const descartados = []
const sinVerificar = []
const areasFallidas = areas.filter((a, i) => !porArea[i]).map((a) => a.clave)
for (const r of porArea.filter(Boolean)) {
  for (const h of r.hallazgos) {
    const v = r.veredictos.find((x) => x.id === h.id)
    const item = Object.assign({ area: r.area }, h, {
      veredicto: v ? v.veredicto : 'sin verificar',
      motivo_verificacion: v ? v.motivo : '',
    })
    if (v && v.severidad_corregida) item.severidad = v.severidad_corregida
    if (!v) sinVerificar.push(item)
    else if (v.veredicto === 'refutado') descartados.push(item)
    else confirmados.push(item)
  }
}
log(
  `${confirmados.length} hallazgos resisten la verificación, ${descartados.length} descartados, ${sinVerificar.length} sin verificar` +
    (areasFallidas.length ? `. Áreas que no terminaron: ${areasFallidas.join(', ')}` : '')
)

phase('Priorizar')
const plan = confirmados.length
  ? await agent(
      `Eres quien coordina el trabajo de un equipo de agentes sobre un CRM de WhatsApp. Con estos hallazgos ya verificados, ` +
        `propón el orden de trabajo (los 10 primeros, con el motivo en una frase) y agrúpalos en lotes que un agente implementador ` +
        `pueda hacer de una vez sin pisarse con otro lote (mismos archivos, mismo lote). Deja fuera de los lotes lo que necesite ` +
        `una decisión de una persona. Prioriza por daño real al negocio (mensajes perdidos o duplicados, datos de clientes, permisos) ` +
        `frente a esfuerzo.\n\n` +
        JSON.stringify(
          confirmados.map((h) => ({
            id: h.id,
            area: h.area,
            titulo: h.titulo,
            severidad: h.severidad,
            esfuerzo: h.esfuerzo,
            automatizable: h.automatizable,
            archivo: h.archivo,
            veredicto: h.veredicto,
          }))
        ),
      { label: 'priorizar', phase: 'Priorizar', schema: PLAN }
    )
  : null

return { confirmados, descartados, sinVerificar, areasFallidas, plan }
