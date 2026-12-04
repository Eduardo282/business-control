# Correo durable y confirmacion SMTP

Los correos se guardan cifrados en una cola MySQL antes de responder. Un worker
procesa los pendientes; la interfaz distingue **en cola**, **aceptado por SMTP**,
**fallido** y **no confirmado**. Guardar un pendiente no significa que el mensaje
haya llegado. Esta implementacion cubre cotizaciones, ventas, acceso al portal,
recuperacion de contrasena y notificaciones que usan `sendEmail`.

## Activacion

1. Respalda la base de datos y revisa el historial de migraciones con
   [la guia de migraciones](DATABASE_MIGRATIONS.md). Aplica los archivos 026, 027 y
   028 mediante el ejecutor existente: `pnpm --dir backend migrate`.
   No edites checksums para ocultar una migracion modificada.
2. Genera una clave independiente de 32 bytes y guarda sus 64 caracteres
   hexadecimales en `EMAIL_OUTBOX_KEY`, en tu gestor de secretos. Por ejemplo:
   `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
3. Configura SMTP y `PORTAL_URL` con la URL publica del frontend. `buildPortalUrl`
   (`backend/src/utils/portalUrl.js`) prioriza `PORTAL_URL` y fuera de produccion
   recurre a `CORS_ORIGIN` o `http://localhost:5173`; rechaza credenciales en la URL y,
   cuando `NODE_ENV=production`, exige protocolo `https:` y rechaza hosts de loopback
   (`localhost`, `*.localhost`, `127.*`, `0.0.0.0`, `[::1]`).
4. Activa `EMAIL_WORKER_ENABLED=true` y reinicia el backend. El worker comprueba
   las tablas, columnas, indice unico y pendientes heredados antes de arrancar.
5. En un entorno de pruebas con un destinatario controlado, comprueba un envio,
   consulta su estado y verifica la fecha registrada. Despues prueba un reinicio.

`EMAIL_WORKER_ENABLED=false` permite guardar pendientes, pero **no los procesa**.
Al menos una instancia debe tenerlo activado. Todas las instancias deben compartir
la misma clave y la misma base. En produccion la clave es obligatoria; no se
reutiliza JWT_SECRET ni se simula exito si faltan credenciales SMTP.

**No se han aplicado estas migraciones a la base de la aplicacion ni se han
enviado correos a un proveedor real durante esta tarea.** La activacion requiere
revisar tu configuracion y respaldo, no solo reiniciar el frontend.

## Resultado visible

| Estado | Significado | Accion |
| --- | --- | --- |
| `queued` | Pendiente guardado en MySQL | Consultar correo; no reenviar |
| `preparing` | Preparando contenido o PDF | Consultar correo |
| `sending` | Intento SMTP iniciado | Esperar; no duplicar el intento |
| `accepted` | SMTP acepto todos los destinatarios | No reenviar para reparar una fecha |
| `failed` | Fallo conocido sin aceptacion confirmada | Resolver la causa y crear un nuevo intento |
| `uncertain` | Puede haber llegado; no hay confirmacion durable suficiente | Verificar manualmente con el proveedor |

`success: true` se reserva para `accepted`. La fecha `email_sent_at` solo se
expone cuando el recibo aceptado tambien se reconcilio con el registro comercial.
Una fecha nula tras aceptacion se muestra como advertencia: no se inventa en React.
La reconciliacion conserva estados ACEPTADA, RECHAZADA y CANCELADA.

GraphQL agrega `job_id` y `delivery_status`, sin retirar los campos anteriores.
ADMIN y VENTAS pueden consultar `emailDelivery(job_id)` y el ultimo envio de
bienvenida mediante `portalAccessEmailDelivery(contact_id)`. Las consultas no
devuelven destinatarios, contrasenas, enlaces ni contenido cifrado. El portal
publico no puede inspeccionar estos trabajos.

En el frontend, `frontend/src/actionsAPI/email.api.js` provee seguimiento automatico
sin recargar la pantalla mediante `isEmailDeliveryPending(result)` (activo para
`queued`, `preparing`, `sending` y `accepted` aun sin `email_sent_at`) y
`waitForEmailDelivery(receipt, { intervalMs = 2000, maxAttempts = 30 })`. Los flujos
de `SaleDetail.jsx`, `ManagePortalModal.jsx`, `useQuoteEmail.js` y `useQuoteDetail.js`
consultan `emailDelivery(job_id)` hasta que el trabajo alcanza estado estable o se
agotan los intentos; ante un fallo de lectura conservan el ultimo recibo conocido y
nunca reenvian el correo automaticamente.

## Flujos y transacciones

| Flujo | Que se guarda y cuando |
| --- | --- |
| Cotizacion manual | Valida la direccion y genera el mismo PDF; despues guarda el envio durable |
| Solicitud de cotizacion resuelta | Resolucion e intencion de envio en la misma transaccion; PDF y correo preparados en el worker |
| Venta manual | Guarda el mensaje; el worker registra la fecha solo tras aceptacion |
| Venta desde cotizacion | Venta y notificacion automatica se confirman en la misma transaccion |
| Acceso al portal | Credenciales y bienvenida cifrada se confirman juntas; un fallo al guardar la cola revierte esa actualizacion |
| Recuperacion de contrasena | Guarda el enlace cifrado y mantiene una respuesta publica generica |

El acceso habilitado significa que las credenciales se guardaron, **no que la
bienvenida llego**. El modal muestra ambos resultados y recupera el estado durable
al volver a abrirlo. Una respuesta HTTP perdida reutiliza la intencion original,
en lugar de generar otra contrasena y otro correo.

Las credenciales antiguas, contactos deshabilitados, cambios de destinatario y
documentos eliminados se comprueban antes de SMTP. Bienvenidas pendientes vencen
a las 24 horas; recuperaciones vencen antes de la caducidad del token de 15 minutos.

## Duplicados y recuperacion

- Cada solicitud tiene una identidad durable y un Message-ID estable.
- Solicitudes distintas con contenido equivalente comparten un trabajo mientras
  este activo, incierto o aceptado sin reconciliar.
- `email_outbox_intents` conserva cada identidad asociada al trabajo compartido:
  consultar/repetir una solicitud antigua recupera el recibo original incluso
  despues de completarse. Un reenvio deliberado usa una identidad nueva.
- Los conflictos y bloqueos de MySQL se resuelven con transacciones e indices
  unicos, no con una bandera en memoria.
- Preparaciones interrumpidas pueden volver a la cola. Un intento ya marcado
  `sending` que pierde su lease pasa a `uncertain`: nunca vuelve solo a SMTP.
- Solo fallos conocidos previos a la aceptacion, como conexion inicial fallida
  o rechazo temporal de todos los destinatarios, admiten hasta tres intentos.
  Aceptacion parcial, fallos posteriores a DATA y resultados ambiguos no se
  reintentan automaticamente.
- Si falla guardar el recibo, se reintenta **la escritura**, no SMTP. Si se guardo
  el recibo pero falla actualizar la cotizacion/venta, se reintenta solo esa
  reconciliacion, con espera creciente. Tras diez fallos requiere intervencion.

El worker consulta cada dos segundos y procesa un trabajo por ciclo y proceso.
El lease dura cinco minutos. El transporte (`backend/src/utils/email.js`) mantiene
dos conexiones (`maxConnections: 2`), hasta 100 mensajes por conexion
(`maxMessages: 100`), cero reencolados automaticos (`maxRequeues: 0`), un tope por
proceso de `MAX_PENDING_CONFIRMED = 8` entregas simultaneas esperando confirmacion,
limites de DNS/conexion/saludo de diez segundos y socket inactivo de quince segundos.
Estas esperas no son un plazo total. El cierre espera hasta diez segundos al correo
activo y deja el resto recuperable.

### Limites de entrada y codigos de error GraphQL

En `backend/src/services/email/outbox.js`, los adjuntos deben ser `Buffer` o
`Uint8Array`, el payload serializado (incluidos adjuntos en base64) no puede superar
`8 MiB`, y `requestId` (cuando se envia) debe coincidir con `/^[A-Za-z0-9_-]{16,128}$/`.
Cualquier violacion rechaza la operacion con `EMAIL_PAYLOAD_INVALID`.

`backend/src/errors/emailErrors.js` y `backend/src/graphql/emailErrors.js` exponen
los siguientes codigos en `errors[].extensions.code`:

| Codigo GraphQL | Significado |
| --- | --- |
| `EMAIL_OUTBOX_NOT_CONFIGURED` | Falta `EMAIL_OUTBOX_KEY` valida (64 caracteres hexadecimales). |
| `EMAIL_OUTBOX_UNAVAILABLE` | No se pudo registrar o confirmar el trabajo en `email_outbox`. |
| `EMAIL_PAYLOAD_INVALID` | Adjunto invalido, `requestId` fuera de formato o payload superior a `8 MiB`. |
| `EMAIL_NOT_CONFIGURED` | Faltan credenciales `SMTP_USER` o `SMTP_PASS` al despachar. |
| `EMAIL_BUSY` | Se alcanzo el limite de `MAX_PENDING_CONFIRMED = 8` envios SMTP concurrentes en el proceso. |
| `EMAIL_RETRYABLE` | Fallo transitorio previo a la aceptacion SMTP; sujeto a reintentos acotados. |
| `EMAIL_REJECTED` | El servidor SMTP rechazo a todos los destinatarios. |
| `EMAIL_UNCONFIRMED` | Resultado ambiguo o aceptacion parcial; requiere verificacion manual para evitar duplicados. |

## Verificacion manual

Consulta primero los registros del proveedor usando el Message-ID del trabajo.
No interpretes ausencia en la bandeja de entrada como prueba de que no se envio.

Si el proveedor confirma aceptacion, registra **su fecha verificada**, con zona
horaria, y reconcilia sin SMTP:

```bash
pnpm --dir backend email:verify -- <job-id> accepted 2026-09-30T12:30:00Z
```

Si confirma que no hubo envio:

```bash
pnpm --dir backend email:verify -- <job-id> not-sent
```

Esto marca el trabajo como fallido; no lo reencola. Un nuevo envio requiere una
accion deliberada con identidad nueva. Si sigue sin haber evidencia, conserva
`uncertain` y no ejecutes ninguno de esos comandos.

Para un recibo ya aceptado cuya reconciliacion quedo detenida, repara primero el
registro comercial y ejecuta:

```bash
pnpm --dir backend email:verify -- <job-id> reconcile
```

La herramienta no contiene transporte SMTP, rechaza trabajos actuales en cola,
en preparacion o enviandose, y no muestra payloads ni secretos. Requiere acceso
operativo a MySQL; no es un endpoint publico ni debe exponerse en la interfaz.

### Actualizacion desde la primera version incompleta

La migracion 027 deja `content_key=NULL` en trabajos antiguos. Si alguno sigue
sin resolver, la nueva version **bloquea** el arranque del worker y nuevos envios:
no puede inferir de forma segura su identidad a partir de un texto cifrado.

Deten todas las instancias antiguas antes de actualizar. Verifica cada trabajo
heredado. Los `sending` heredados con lease vencido admiten verificacion directa
con `accepted` o `not-sent`, siempre con evidencia del proveedor. Una preparacion heredada inactiva o con lease vencido
puede cerrarse con `not-sent`; una preparacion con lease vigente se rechaza.
Un recibo heredado ya aceptado se cierra mediante `reconcile`. No borres filas
para saltarte la proteccion y no ejecutes la version antigua en paralelo.
Un historial con un checksum diferente de 026 necesita revision de esquema con
la guia de migraciones, no una adopcion indiscriminada de checksums.

## Seguridad y limites

AES-256-GCM autentica el contenido cifrado y su identificador. Guarda una copia
segura de la clave junto con los respaldos: perderla impide recuperar pendientes.
No la rotes cambiando la variable mientras haya trabajos retenidos; una rotacion
requiere migracion de payloads y claves de identidad. Restringe permisos y acceso
a la tabla, incluidos respaldos; los mensajes pueden contener credenciales.

SMTP y MySQL no forman una transaccion distribuida. No se promete exactamente
un envio en todos los fallos: ante ambiguedad se detiene el reintento para evitar
duplicados. Message-ID tampoco obliga al proveedor a deduplicar. Aceptacion SMTP
no significa llegada a bandeja de entrada, lectura ni ausencia de rebote.

Quedan por definir retencion/borrado de payloads y recibos, alertas del worker,
rebotes del proveedor y pruebas de carga. No borres el historial de identidades
sin definir su ventana de idempotencia. Las pruebas simuladas no comprueban
entregabilidad, reputacion de dominio, SPF, DKIM ni DMARC.

## Pruebas y ubicaciones

Las pruebas unitarias y frontend bloquean infraestructura real. Las de integracion
usan una instancia MySQL desechable, sin .env de la aplicacion ni SMTP.

```bash
pnpm test:unit
pnpm test:frontend
pnpm test:integration:db
pnpm lint
pnpm build
```

- `backend/src/services/email/`: cifrado, enqueue (`outbox.js`), preparacion (`preparePayload.js`), worker y verificacion.
- `backend/src/repositories/emailOutbox.repository.js`: persistencia, leases e identidades.
- `backend/sql/migrations/026_*.sql`, `027_*.sql`, `028_*.sql`: cola e indices.
- `backend/src/utils/email.js`: transporte SMTP (`MAX_PENDING_CONFIRMED = 8`, `maxMessages: 100`) y comprobacion de destinatarios.
- `backend/src/utils/portalUrl.js`: construccion y validacion de `PORTAL_URL`.
- `backend/src/errors/emailErrors.js` y `backend/src/graphql/emailErrors.js`: codigos de error de entrega y su traduccion a GraphQL.
- `backend/src/modules/{contacts,quotes,sales,users}/`: casos de uso que guardan mensajes.
- `frontend/src/actionsAPI/email.api.js`: intenciones reutilizables, consultas de estado y seguimiento automatico (`isEmailDeliveryPending`, `waitForEmailDelivery`).
- `ManagePortalModal.jsx`, `SaleDetail.jsx`, `useQuoteEmail.js` y `useQuoteDetail.js`: seguimiento de recibos y avisos sin fechas falsas.

Consulta tambien [PDF_CAPACITY.md](PDF_CAPACITY.md) para la cola de renderizado de adjuntos PDF, [AUTH_RATE_LIMITING.md](AUTH_RATE_LIMITING.md) para los limites en recuperacion de contrasena, [HARDENING_PROGRESS.md](HARDENING_PROGRESS.md) y [MANUAL_COMPLETO.md](MANUAL_COMPLETO.md).
