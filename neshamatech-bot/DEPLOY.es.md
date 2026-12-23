# Poner el bot en internet con Railway (paso a paso)

Railway toma el código desde GitHub, lo construye con el `Dockerfile` y le da una dirección https pública. Necesitas una cuenta en railway.com (el plan gratuito de prueba no alcanza para un volumen permanente; revisa el precio actual del plan de pago).

## 1. Crear el servicio
1. En Railway: **New Project → Deploy from GitHub repo** y elige el repositorio del bot.
2. **Importante:** este repositorio es un fork de otro proyecto (wacrm). El bot vive en la carpeta `neshamatech-bot` y en la rama `neshamatech-bot`. En el servicio: **Settings → Source → Branch:** `neshamatech-bot`, y **Root Directory:** `/neshamatech-bot`.
3. Railway detecta el `Dockerfile` y `railway.json` de esa carpeta. El primer build puede fallar porque aún faltan las variables. Es normal.

## 2. Disco permanente (importante)
Sin esto, la base de datos (conversaciones, casos abiertos) se borra en cada despliegue.
1. En el servicio: **Settings → Volumes → Add Volume**.
2. Punto de montaje (*mount path*): `/data`

## 3. Variables
En el servicio: pestaña **Variables → Raw Editor**, y pega esto con tus valores:

```
WHATSAPP_TOKEN=
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_APP_SECRET=
WHATSAPP_VERIFY_TOKEN=
INTERNAL_API_TOKEN=
ANTHROPIC_API_KEY=
ADMIN_PHONES=972XXXXXXXXX
DB_PATH=/data/bot.db
```

- `WHATSAPP_VERIFY_TOKEN` e `INTERNAL_API_TOKEN`: dos textos largos al azar (`openssl rand -hex 24`).
- `ADMIN_PHONES`: tu celular personal, solo números y con código de país.
- Estos valores se escriben aquí, nunca en el código ni en el chat.

## 4. Dirección pública
**Settings → Networking → Generate Domain.** Te da algo como `https://tu-bot.up.railway.app`.
Comprueba que funciona abriendo `https://tu-bot.up.railway.app/healthz`: debe mostrar `{"ok":true}`.

## 5. Conectar Meta
En developers.facebook.com → tu app → **WhatsApp → Configuración**:
- **URL de devolución de llamada:** `https://tu-bot.up.railway.app/webhook`
- **Token de verificación:** el mismo `WHATSAPP_VERIFY_TOKEN`
- Pulsa *Verificar y guardar*, y luego suscríbete al campo **messages**.

## 6. Primera prueba
Desde tu celular personal escribe al número del bot: «hola, ¿cómo funciona NeshamaTech?». Debe contestar en unos segundos.
Prueba también «quiero hablar con una persona»: deberías recibir un aviso en tu celular, y después puedes contestar con `/reply <teléfono> <texto>`.

## Si algo falla
- **No contesta:** en Railway mira *Deployments → View logs*. Si dice `Missing required environment variables`, falta alguna variable.
- **Meta no verifica el webhook:** el token de Meta y `WHATSAPP_VERIFY_TOKEN` deben ser idénticos.
- **Error 401 al responder / "invalid token":** el token permanente caducó o no tiene los permisos de WhatsApp.
- **Contesta con un error de Claude:** revisa `ANTHROPIC_API_KEY` y que la cuenta de console.anthropic.com tenga saldo.

## Cambiar eventos o textos
`knowledge/events.json` y `knowledge/neshamatech.md` viajan dentro del código: edítalos, sube el cambio a GitHub y Railway vuelve a desplegar solo.
