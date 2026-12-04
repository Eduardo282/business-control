# Capacidad del generador de PDF

Las cotizaciones generadas en el backend comparten una cola acotada por proceso.
Esta proteccion evita abrir paginas de Chromium sin limite durante una rafaga de
descargas o envios de cotizaciones. No cambia las plantillas, precios ni formato
de los documentos, y no es una cola durable de correo.

## Limites actuales

| Control | Valor predeterminado |
| --- | --- |
| Trabajos activos | 2 |
| Trabajos esperando | 8 |
| Espera maxima antes de iniciar | 5 segundos |
| Presupuesto de generacion por trabajo activo | 30 segundos |
| Espera por operacion de limpieza | 5 segundos |

La espera en cola, la generacion y la limpieza son fases distintas. Los 30 segundos
incluyen el inicio de Chromium y la preparacion/impresion dentro del renderer, no
las consultas previas ni la validacion del correo. No son una promesa de tiempo
total para toda la peticion HTTP.

Los valores de capacidad estan en las opciones de `createPdfRenderer` y
`createPdfWorkQueue` (sin variables de entorno adicionales para esos umbrales).
La ruta al binario de Chromium puede configurarse mediante
`PUPPETEER_EXECUTABLE_PATH` (`/usr/bin/chromium` en la imagen Docker). Antes de
aumentar la concurrencia, mide CPU, memoria y tiempos con documentos representativos.

## Comportamiento

- Reutiliza Chromium y crea un contexto aislado para cada documento.
- Respeta el orden de espera. Un trabajo que vence en la cola se retira y nunca
  se ejecuta posteriormente.
- Conserva el lugar ocupado hasta terminar la limpieza de recursos.
- Si vence el presupuesto de generacion, retira el navegador afectado antes de
  reutilizar capacidad. Esto puede interrumpir el otro trabajo del mismo navegador;
  el error se informa y no hay reintentos automaticos.
- Si no puede cerrar Chromium normalmente, intenta terminar exclusivamente el
  proceso hijo que Puppeteer inicio y espera su salida.
- La salida del proceso se comprueba incluso si `browser.close()` responde
  correctamente: un segundo cierre de Puppeteer puede no hacer nada. Los intentos
  de limpieza de un mismo navegador se serializan y conservan su referencia hasta
  confirmar la salida.
- Si no puede confirmar esa terminacion, rechaza los trabajos en espera y nuevos.
  Es necesario revisar el proceso y reiniciar el backend; no abre navegadores
  adicionales indefinidamente.
- Un fallo de inicio tambien bloquea nuevos trabajos, incluso si parece transitorio:
  Puppeteer puede rechazar antes de terminar de limpiar un proceso iniciado.
  Requiere revisar la causa y reiniciar el backend. Si el navegador aparece despues
  del vencimiento, conserva su referencia y aplica la misma limpieza acotada.
- Una desconexion de Chromium tambien inicia su limpieza. Un evento tardio de un
  navegador antiguo no invalida el navegador nuevo.

Los limites son compartidos por descargas y adjuntos de cotizaciones dentro de
**un proceso Node**. No son limites por usuario ni se comparten entre replicas.
Los PDF de tablas creados en el navegador con jsPDF no usan esta cola.

## Errores y contratos

| Codigo GraphQL | Significado |
| --- | --- |
| `PDF_BUSY` | Cola llena o espera agotada; volver a intentar mas tarde. |
| `PDF_TIMEOUT` | La generacion excedio su presupuesto de tiempo. |
| `PDF_UNAVAILABLE` | No se puede usar el generador de forma segura. |
| `PDF_RENDER_FAILED` | Fallo de Chromium al preparar o imprimir el documento. |

La interfaz usa sus mensajes de error existentes. No se agregaron pantallas ni
se cambian las comprobaciones de permisos. `renderHtmlToPdf` sigue devolviendo
`Buffer`, y `generateQuotePdf` sigue devolviendo una cadena base64 sin prefijo.

## Envio de cotizaciones

El envio manual de cotizacion (`sendQuoteEmailAction` en
`backend/src/modules/quotes/application/quoteEmail.usecase.js`) valida la direccion
y genera el PDF mediante esta cola acotada **antes** de encolar el trabajo cifrado
en `email_outbox`. Si el PDF falla o la cola esta saturada, la mutacion rechaza la
solicitud sin crear un pendiente en la cola ni registrar fecha de envio. El despacho
SMTP ocurre de forma asincrona en el worker, que reconcilia `quotes.email_sent_at`
unicamente cuando SMTP acepta el mensaje.

En la resolucion automatica de solicitudes provenientes del portal
(`resolveQuoteRequestAction` en
`backend/src/modules/quotes/application/quoteRequests.usecase.js` junto con
`backend/src/services/email/preparePayload.js`), la actualizacion comercial y la
intencion de envio (`preparation: { type: "resolved-quote", quoteId }`) se confirman
en la misma transaccion MySQL sin renderizar el PDF en linea. Posteriormente, el
worker genera el PDF de forma diferida a traves de esta misma cola acotada (hasta
tres intentos; si se agotan, marca el trabajo con `EMAIL_PREPARATION_FAILED`) sin
revertir la cotizacion ya resuelta.

Consulta [EMAIL_DELIVERY.md](EMAIL_DELIVERY.md) para el ciclo completo de
`email_outbox`, estados de entrega y reconciliacion.

## Verificacion

```bash
pnpm test:unit
pnpm test:frontend
```

Las pruebas aisladas cubren capacidad, orden, expiracion, errores, limpieza,
rotacion de Chromium, permisos GraphQL, contratos y ausencia de avisos de exito
ante fallos de PDF. No usan MySQL ni SMTP.

Para comprobar el navegador real instalado, ejecuta desde la raiz:

```bash
node backend/tests/smoke/pdf-capacity.smoke.js
```

Es una prueba explicita, fuera del runner aislado: inicia Chromium, utiliza datos
ficticios y HTML local, comprueba los PDF en memoria y cierra el navegador. No
carga `.env`, no conecta a MySQL y no envia correos. El 24 de septiembre de 2026
paso con seis solicitudes concurrentes despues de un calentamiento: un navegador,
maximo dos contextos activos y cero contextos restantes. No reemplaza una prueba
de carga sostenida ni una revision visual completa de los documentos.

## Archivos principales

- `backend/src/services/pdf/pdfWorkQueue.js`: capacidad y vencimiento de espera.
- `backend/src/services/pdf/pdfRenderer.js`: Chromium (`PUPPETEER_EXECUTABLE_PATH`), presupuesto y limpieza.
- `backend/src/services/pdf/pdfErrors.js`: errores tipados internos.
- `backend/src/services/quotePdfGenerator.service.js`: fachada y opciones visuales existentes.
- `backend/src/graphql/pdfErrors.js`: traduccion de errores a GraphQL.
- `backend/src/modules/quotes/application/quotePdf.usecase.js`: generacion directa (`generateQuotePdf`) sobre la cola acotada.
- `backend/src/modules/quotes/application/quoteEmail.usecase.js`: renderizado previo del PDF antes de encolar el envio manual (`sendQuoteEmailAction`).
- `backend/src/modules/quotes/application/quoteRequests.usecase.js` y `backend/src/services/email/preparePayload.js`: preparacion asincrona del PDF en el worker al resolver solicitudes (`EMAIL_PREPARATION_FAILED`).
- `backend/src/modules/quotes/quoteActions.js`: raiz de composicion de las acciones de cotizaciones.

Consulta [EMAIL_DELIVERY.md](EMAIL_DELIVERY.md) para la cola durable de correo y su worker, [PERFORMANCE.md](PERFORMANCE.md) para las mediciones de carga continua de PDF, y [MANUAL_COMPLETO.md](MANUAL_COMPLETO.md) para el contexto general del sistema.
