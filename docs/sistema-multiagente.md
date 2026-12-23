# Sistema multiagente

Este repositorio trae un equipo de agentes de Claude Code con un papel fijo cada
uno, y tres orquestaciones que los ponen a trabajar en orden. Todo vive en la
carpeta `.claude/`, así que cualquier sesión de Claude Code abierta sobre este
código arranca con el mismo equipo.

## El equipo

Las definiciones están en `.claude/agents/`. Cada archivo es un agente: la
cabecera dice cuándo usarlo y el cuerpo son sus instrucciones.

| Grupo | Agente | Qué hace |
|---|---|---|
| Auditoría | `auditor-seguridad` | Permisos por rol, aislamiento entre cuentas, webhooks, claves de API, cifrado |
| | `auditor-whatsapp` | Recepción, envío, difusiones, plantillas y media |
| | `auditor-automatizaciones` | Motor de automatizaciones, flows, cron y webhooks salientes |
| | `auditor-base-datos` | Migraciones, RLS, integridad, índices y consultas |
| | `auditor-frontend` | Interfaz, rendimiento, accesibilidad, móvil y traducciones |
| | `auditor-ia-api` | Asistente de IA, API pública y servidor MCP |
| | `auditor-calidad` | Tests, CI, dependencias, despliegue y qué automatizar |
| | `analista-producto` | Qué falta en el producto, roadmap y cambio de marca |
| Verificación y arreglos | `verificador` | Intenta desmentir cada hallazgo releyendo el código |
| | `implementador` | Hace una tarea en su propia copia de trabajo, con su test |
| | `revisor` | Aprueba el cambio o lo devuelve con correcciones |
| Contenido | `investigador-mercado` | Web, competencia y precios, con fuente |
| | `creador-ganchos` | Primeras frases para vídeos, carruseles y publicaciones |
| | `creador-contenido` | Guiones, carruseles, publicaciones, correos y esquemas de artículo |
| | `editor-contenido` | Contrasta cada afirmación con el producto y corta lo flojo |

Para pedirle algo a uno solo, nómbralo en la conversación: "usa el
auditor-whatsapp para revisar el envío de plantillas".

## Las orquestaciones

Están en `.claude/workflows/` y se lanzan escribiendo su nombre en Claude Code.

### `/auditoria`

Ocho auditores en paralelo, un verificador por área y un plan de trabajo al
final. Devuelve los hallazgos que resisten la verificación, los descartados y
los lotes propuestos para `/arreglar`.

```
/auditoria
/auditoria ["seguridad", "whatsapp"]
/auditoria {"areas": ["frontend"], "foco": "la bandeja en móvil"}
```

### `/arreglar`

Recibe tareas ya comprobadas. Cada una la hace un implementador en su propia
copia de trabajo (`../wacrm-wt/<id>`, rama `agentes/<id>`), la revisa el revisor
y, si hace falta, se corrige una vez. Lo aprobado se junta en una rama y se
corren typecheck, lint, tests y build. No hace push: eso lo decides tú.

```
/arreglar [{"id": "WA-08", "titulo": "…", "arreglo": "…", "archivo": "src/…"}]
/arreglar {"tareas": [...], "base": "main", "rama": "agentes/lote-1"}
```

### `/contenido`

Cinco creadores de ganchos (uno por ángulo), selección del editor, un creador
por formato, edición contra el producto real y un calendario de 30 días.

```
/contenido
/contenido {"marca": "Mi CRM", "tema": "difusiones", "dosier": "ruta/al/dosier.md"}
```

## Reglas del equipo

- Los auditores, el verificador y el revisor son de solo lectura.
- El implementador nunca edita una migración existente, no cambia contratos
  públicos y no hace push.
- El repositorio es público: los hallazgos de seguridad no se escriben en
  issues, PR, commits ni archivos del repo.
- El contenido solo afirma lo que el producto hace de verdad. No se dice que es
  multicanal, gratis del todo, que conecta por QR, ni que es de Meta.

## Añadir un agente

Crea `.claude/agents/<nombre>.md` con esta cabecera y escribe debajo sus
instrucciones:

```
---
name: nombre-del-agente
description: Qué hace y cuándo usarlo.
---
```

Para que participe en una orquestación, añádelo a la lista correspondiente en
`.claude/workflows/`.

## Mantener el fork al día

Todo esto vive en `.claude/` y en este archivo, que el proyecto original no
tiene, así que sincronizar con él no da conflictos por el sistema de agentes.
