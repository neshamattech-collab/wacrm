export const meta = {
  name: 'contenido',
  description: 'Genera ganchos y piezas de contenido en español sobre el CRM de WhatsApp, revisados contra el producto real',
  whenToUse: 'Para crear ideas de hooks y contenido listo para grabar o publicar. Argumento opcional: {marca, publico, dosier: "ruta a un dosier de mercado", tema, porAngulo: 12}.',
  phases: [
    { title: 'Ganchos', detail: 'un creador por ángulo, en paralelo' },
    { title: 'Seleccionar', detail: 'el editor quita repetidos y lo que no se sostiene' },
    { title: 'Piezas', detail: 'un creador por formato' },
    { title: 'Editar', detail: 'el editor contrasta cada pieza con el producto' },
    { title: 'Calendario', detail: 'plan de 30 días' },
  ],
}

const o = args && !Array.isArray(args) ? args : {}
const marca = o.marca ? `La marca se llama "${o.marca}".` : 'No hay nombre de marca todavía: habla del producto como "tu CRM de WhatsApp" o "este CRM".'
const publico = o.publico || 'dueños y equipos de ventas o atención de negocios pequeños y medianos que venden por WhatsApp en Latinoamérica y España'
const dosier = o.dosier ? `Hay un dosier de mercado en ${o.dosier}: léelo entero, úsalo para datos y precios y respeta su lista de cosas que no se deben afirmar.` : 'No hay dosier de mercado: no uses cifras de competidores ni de Meta.'
const tema = o.tema ? `Tema de esta tanda: ${o.tema}.` : ''
const porAngulo = o.porAngulo ? Number(o.porAngulo) : 12
const contexto = `${marca} Público: ${publico}. ${dosier} ${tema}`

const ANGULOS = [
  { clave: 'dolor', guia: 'situaciones que duelen hoy: chats sin contestar, clientes que se enfrían, tres personas con un solo teléfono, no saber quién atendió a quién, seguimiento que se olvida' },
  { clave: 'dinero', guia: 'lo que cuesta: pagar por usuario, funciones bloqueadas en planes caros, lo que cobra Meta por mensaje y cómo no pagar de más' },
  { clave: 'riesgo', guia: 'lo que se puede perder: el número bloqueado por usar herramientas no oficiales, los datos de clientes en manos de un proveedor, depender de una persona' },
  { clave: 'demostracion', guia: 'enseñar una función concreta funcionando: una automatización, un flow con botones, el reparto de conversaciones, una difusión con plantilla, el borrador de respuesta con IA, el pipeline' },
  { clave: 'opinion', guia: 'opiniones que llevan la contraria y la historia del producto: código abierto, tus datos en tu propia base, la IA con tu propia clave, poder cambiarlo todo' },
]

const FORMATOS = [
  { clave: 'video', tipo: 'Guion de vídeo corto', cuantos: 6 },
  { clave: 'carrusel', tipo: 'Carrusel', cuantos: 4 },
  { clave: 'linkedin', tipo: 'Publicación de LinkedIn', cuantos: 4 },
  { clave: 'correo', tipo: 'Correo', cuantos: 4 },
  { clave: 'articulo', tipo: 'Esquema de artículo', cuantos: 3 },
]

const GANCHOS = {
  type: 'object',
  properties: {
    ganchos: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          texto: { type: 'string' },
          angulo: { type: 'string' },
          formato: { type: 'string' },
          respaldo: { type: 'string' },
        },
        required: ['texto', 'angulo', 'formato', 'respaldo'],
      },
    },
  },
  required: ['ganchos'],
}

const SELECCION = {
  type: 'object',
  properties: {
    seleccion: GANCHOS.properties.ganchos,
    descartados: {
      type: 'array',
      items: { type: 'object', properties: { texto: { type: 'string' }, motivo: { type: 'string' } }, required: ['texto', 'motivo'] },
    },
  },
  required: ['seleccion', 'descartados'],
}

const PIEZAS = {
  type: 'object',
  properties: {
    piezas: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          tipo: { type: 'string' },
          titulo: { type: 'string' },
          gancho: { type: 'string' },
          cuerpo: { type: 'string' },
          cta: { type: 'string' },
        },
        required: ['tipo', 'titulo', 'gancho', 'cuerpo', 'cta'],
      },
    },
    descartadas: {
      type: 'array',
      items: { type: 'object', properties: { titulo: { type: 'string' }, motivo: { type: 'string' } }, required: ['titulo', 'motivo'] },
    },
  },
  required: ['piezas'],
}

const CALENDARIO = {
  type: 'object',
  properties: {
    calendario: {
      type: 'array',
      items: {
        type: 'object',
        properties: { dia: { type: 'integer' }, formato: { type: 'string' }, tema: { type: 'string' }, gancho: { type: 'string' } },
        required: ['dia', 'formato', 'tema', 'gancho'],
      },
    },
  },
  required: ['calendario'],
}

// Usa el agente del equipo; si esta sesión no lo tiene registrado, le pasa su definición a un agente genérico.
const conRol = (rol, prompt, opts) =>
  agent(prompt, Object.assign({}, opts, { agentType: rol })).catch(() =>
    agent(`Lee .claude/agents/${rol}.md y actúa siguiendo esas instrucciones al pie de la letra.\n\n${prompt}`, opts)
  )

phase('Ganchos')
const tandas = await parallel(
  ANGULOS.map((a) => () =>
    conRol(
      'creador-ganchos',
      `${contexto}\n\nEscribe ${porAngulo} ganchos del ángulo "${a.clave}": ${a.guia}. ` +
        `En "angulo" pon "${a.clave}". En "respaldo" pon la función del producto o el dato que lo sostiene y dónde lo comprobaste.`,
      { label: `ganchos:${a.clave}`, phase: 'Ganchos', schema: GANCHOS }
    )
  )
)
// Barrera a propósito: el editor necesita ver todos los ganchos juntos para quitar repetidos entre ángulos.
const todos = tandas.filter(Boolean).flatMap((t) => t.ganchos || [])
log(`${todos.length} ganchos escritos en ${tandas.filter(Boolean).length} de ${ANGULOS.length} ángulos`)
if (!todos.length) throw new Error('Ningún creador de ganchos devolvió resultados')

phase('Seleccionar')
const sel = await conRol(
  'editor-contenido',
  `${contexto}\n\nRevisa estos ganchos. Comprueba el respaldo de cada uno contra el producto, quita los repetidos y los que no se sostienen, ` +
    `corrige el español donde haga falta y devuelve la selección ordenada de mejor a peor. No recortes por recortar: si son buenos, quedan.\n\n` +
    JSON.stringify(todos),
  { label: 'seleccionar', phase: 'Seleccionar', schema: SELECCION }
)
const ganchos = sel && sel.seleccion && sel.seleccion.length ? sel.seleccion : todos
const descartados = (sel && sel.descartados) || []
log(`${ganchos.length} ganchos quedan tras la edición, ${descartados.length} descartados`)

const mejores = JSON.stringify(ganchos.slice(0, 40).map((g) => ({ texto: g.texto, angulo: g.angulo, respaldo: g.respaldo })))
const porFormato = await pipeline(
  FORMATOS,
  (f) =>
    conRol(
      'creador-contenido',
      `${contexto}\n\nEscribe ${f.cuantos} piezas del tipo "${f.tipo}". Parte de los ganchos de esta lista que mejor encajen con el formato ` +
        `(no repitas gancho entre piezas y reparte los ángulos). En "tipo" pon exactamente "${f.tipo}".\n\nGanchos:\n${mejores}`,
      { label: `piezas:${f.clave}`, phase: 'Piezas', schema: PIEZAS }
    ),
  (r, f) => {
    if (!r || !r.piezas || !r.piezas.length) return null
    return conRol(
      'editor-contenido',
      `${contexto}\n\nEdita estas piezas del tipo "${f.tipo}". Contrasta cada afirmación con el producto y el dosier, corrige lo que haga falta ` +
        `y devuelve las piezas ya corregidas con el mismo formato. Lo que no se pueda arreglar va a "descartadas" con el motivo.\n\n` +
        JSON.stringify(r.piezas),
      { label: `editar:${f.clave}`, phase: 'Editar', schema: PIEZAS }
    ).then(
      (e) => (e && e.piezas && e.piezas.length ? e : r),
      () => r
    )
  }
)
const piezas = porFormato.filter(Boolean).flatMap((p) => p.piezas || [])
const piezasDescartadas = porFormato.filter(Boolean).flatMap((p) => p.descartadas || [])
log(`${piezas.length} piezas listas`)

phase('Calendario')
const cal = await agent(
  `${contexto}\n\nArma un calendario de publicación de 30 días (un contenido por día) con estas piezas y ganchos. ` +
    `Alterna formatos y ángulos, empieza por lo que enseña el problema y deja la demostración del producto para después de la primera semana. ` +
    `En "tema" pon el título de la pieza o, si ese día es un gancho suelto, de qué va; en "gancho" la primera frase.\n\n` +
    `Piezas: ${JSON.stringify(piezas.map((p) => ({ tipo: p.tipo, titulo: p.titulo, gancho: p.gancho })))}\n\n` +
    `Ganchos sueltos: ${JSON.stringify(ganchos.slice(0, 40).map((g) => ({ texto: g.texto, angulo: g.angulo, formato: g.formato })))}`,
  { label: 'calendario', phase: 'Calendario', schema: CALENDARIO }
)

return { ganchos, descartados, piezas, piezasDescartadas, calendario: (cal && cal.calendario) || [] }
