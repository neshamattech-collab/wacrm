export const meta = {
  name: 'arreglar',
  description: 'Implementa tareas del backlog, cada una en su copia del código, con revisión y tests, y las junta en una rama',
  whenToUse: 'Con una lista de tareas ya comprobadas. Argumento: [{id, titulo, arreglo, archivo, escenario}] o {tareas: [...], base: "main", rama: "agentes/lote"}.',
  phases: [
    { title: 'Implementar', detail: 'un implementador por tarea, cada uno en su copia de trabajo' },
    { title: 'Revisar', detail: 'el revisor aprueba o devuelve cada cambio' },
    { title: 'Corregir', detail: 'una ronda de corrección si el revisor lo pide' },
    { title: 'Integrar', detail: 'junta lo aprobado en una rama y corre todas las comprobaciones' },
  ],
}

const tareas = Array.isArray(args) ? args : (args && args.tareas) || []
const base = (args && !Array.isArray(args) && args.base) || 'main'
const ramaFinal = (args && !Array.isArray(args) && args.rama) || 'agentes/lote'
if (!tareas.length) throw new Error('Pasa la lista de tareas como argumento: [{id, titulo, arreglo, archivo}]')

const slug = (t) => String(t.id).toLowerCase().replace(/[^a-z0-9]+/g, '-')
const rama = (t) => 'agentes/' + slug(t)
const copia = (t) => '../wacrm-wt/' + slug(t)

const RESULTADO = {
  type: 'object',
  properties: {
    hecho: { type: 'boolean' },
    rama: { type: 'string' },
    commit: { type: 'string' },
    archivos: { type: 'array', items: { type: 'string' } },
    pruebas: { type: 'string' },
    notas: { type: 'string' },
  },
  required: ['hecho', 'rama', 'pruebas', 'notas'],
}

const REVISION = {
  type: 'object',
  properties: {
    aprobado: { type: 'boolean' },
    problemas: { type: 'array', items: { type: 'string' } },
    resumen: { type: 'string' },
  },
  required: ['aprobado', 'problemas', 'resumen'],
}

const INTEGRACION = {
  type: 'object',
  properties: {
    rama: { type: 'string' },
    integradas: { type: 'array', items: { type: 'string' } },
    excluidas: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, motivo: { type: 'string' } }, required: ['id', 'motivo'] } },
    typecheck: { type: 'string' },
    lint: { type: 'string' },
    tests: { type: 'string' },
    build: { type: 'string' },
    notas: { type: 'string' },
  },
  required: ['rama', 'integradas', 'excluidas', 'typecheck', 'lint', 'tests', 'notas'],
}

// Usa el agente del equipo; si esta sesión no lo tiene registrado, le pasa su definición a un agente genérico.
const conRol = (rol, prompt, opts) =>
  agent(prompt, Object.assign({}, opts, { agentType: rol })).catch(() =>
    agent(`Lee .claude/agents/${rol}.md y actúa siguiendo esas instrucciones al pie de la letra.\n\n${prompt}`, opts)
  )

const describir = (t) =>
  `Tarea ${t.id}: ${t.titulo}\n` +
  (t.escenario ? `Qué pasa hoy: ${t.escenario}\n` : '') +
  (t.arreglo ? `Arreglo propuesto: ${t.arreglo}\n` : '') +
  (t.archivo ? `Dónde: ${t.archivo}${t.linea ? ':' + t.linea : ''}\n` : '') +
  (t.notas ? `Notas: ${t.notas}\n` : '')

const resultados = await pipeline(
  tareas,
  (t) =>
    conRol(
      'implementador',
      `${describir(t)}\nRama base: ${base}. Tu rama: ${rama(t)}. Tu copia de trabajo: ${copia(t)} (relativa a la raíz del repositorio). ` +
        `El arreglo propuesto es una orientación: si al leer el código ves que no es correcto o que el problema no existe, no fuerces el cambio; ` +
        `devuelve hecho=false y explica por qué.`,
      { label: `implementar:${t.id}`, phase: 'Implementar', schema: RESULTADO }
    ),
  (r, t) => {
    if (!r || !r.hecho) return { tarea: t, impl: r, revision: null }
    return conRol(
      'revisor',
      `${describir(t)}\nRevisa el cambio de la rama ${r.rama || rama(t)} contra la base ${base}. La copia de trabajo está en ${copia(t)}. ` +
        `El implementador dice: ${r.notas}`,
      { label: `revisar:${t.id}`, phase: 'Revisar', schema: REVISION }
    ).then(
      (v) => ({ tarea: t, impl: r, revision: v }),
      () => ({ tarea: t, impl: r, revision: null })
    )
  },
  (x, t) => {
    if (!x || !x.revision || x.revision.aprobado) return x
    return conRol(
      'implementador',
      `${describir(t)}\nYa hiciste este cambio en la rama ${x.impl.rama || rama(t)} (copia de trabajo ${copia(t)}) y el revisor lo devolvió. ` +
        `Corrige exactamente estos problemas con un commit nuevo en la misma rama, y vuelve a correr typecheck, lint y tests:\n- ` +
        x.revision.problemas.join('\n- '),
      { label: `corregir:${t.id}`, phase: 'Corregir', schema: RESULTADO }
    ).then(
      (r2) => Object.assign({}, x, { correccion: r2 }),
      () => x
    )
  }
)

const hechos = resultados.filter(Boolean)
const listas = hechos.filter((x) => x.impl && x.impl.hecho && x.revision && (x.revision.aprobado || (x.correccion && x.correccion.hecho)))
const fuera = tareas
  .filter((t) => !listas.some((x) => x.tarea.id === t.id))
  .map((t) => {
    const x = hechos.find((y) => y.tarea.id === t.id)
    const motivo = !x ? 'el agente no terminó' : !x.impl || !x.impl.hecho ? 'no se implementó: ' + ((x.impl && x.impl.notas) || 'sin detalle') : !x.revision ? 'sin revisión' : 'el revisor no lo aprobó y la corrección no quedó hecha'
    return { id: t.id, motivo }
  })
log(`${listas.length} de ${tareas.length} tareas listas para integrar` + (fuera.length ? `; fuera: ${fuera.map((f) => f.id).join(', ')}` : ''))

phase('Integrar')
const integracion = listas.length
  ? await agent(
      `Integra ramas de trabajo en una sola rama de este repositorio. No hagas push.\n\n` +
        `1. Desde la raíz del repositorio crea una copia de trabajo: git worktree add ../wacrm-wt/integracion -b ${ramaFinal} ${base} ` +
        `(si la rama ya existe, usa otra copia con esa rama). Si le falta node_modules, enlázalo desde la copia principal con ln -s.\n` +
        `2. Fusiona una a una estas ramas con git merge --no-ff: ${listas.map((x) => (x.impl.rama || rama(x.tarea)) + ' (' + x.tarea.id + ')').join(', ')}. ` +
        `Si una da conflicto que no sea trivial, aborta esa fusión (git merge --abort), déjala fuera y anótala en "excluidas".\n` +
        `3. Con todo fusionado ejecuta npm run typecheck, npm run lint y npm test. Si algo falla por la combinación de dos ramas, ` +
        `averigua cuál y quítala (git reset --hard al commit anterior a esa fusión y vuelve a fusionar las demás); no arregles código tú.\n` +
        `4. Intenta npm run build con estas variables: NEXT_PUBLIC_SUPABASE_URL=https://ci.example.supabase.co NEXT_PUBLIC_SUPABASE_ANON_KEY=ci-dummy-anon-key ` +
        `ENCRYPTION_KEY=0000000000000000000000000000000000000000000000000000000000000000 META_APP_SECRET=ci-dummy-meta-secret. ` +
        `Si el build falla solo por el enlace de node_modules, dilo en "build" y no lo cuentes como fallo del código.\n` +
        `5. Devuelve la rama final, los IDs integrados, los excluidos con su motivo y el resultado literal de cada comprobación (por ejemplo "2031 tests pasan").`,
      { label: 'integrar', phase: 'Integrar', schema: INTEGRACION }
    )
  : null

return {
  rama: integracion ? integracion.rama : null,
  integracion,
  tareas: hechos.map((x) => ({
    id: x.tarea.id,
    titulo: x.tarea.titulo,
    rama: x.impl ? x.impl.rama : null,
    hecho: !!(x.impl && x.impl.hecho),
    aprobado: !!(x.revision && x.revision.aprobado),
    corregido: !!(x.correccion && x.correccion.hecho),
    archivos: (x.correccion && x.correccion.archivos) || (x.impl && x.impl.archivos) || [],
    pruebas: (x.correccion && x.correccion.pruebas) || (x.impl && x.impl.pruebas) || '',
    notas: x.impl ? x.impl.notas : '',
    revision: x.revision ? x.revision.resumen : '',
    problemas: x.revision ? x.revision.problemas : [],
  })),
  fuera,
}
