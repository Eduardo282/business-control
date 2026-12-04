# Estado de las mejoras de Business Control

Etapas implementadas: autorizacion en el servidor, sesiones, chat, pruebas aisladas, limites de intentos de autenticacion, protecciones del ejecutor de migraciones, capacidad acotada para PDF, correo durable con confirmacion SMTP y resumenes paginados de ventas con mediciones SQL. No es una declaracion de que el sistema este listo para produccion. Se conserva el stack actual y no se realiza una reescritura ni un cambio de diseno.

## Cambios aplicados

| Area | Cambio | Ubicacion principal |
| --- | --- | --- |
| Usuarios y roles | Registro y gestion requieren sesion ADMIN o permiso firmado de 15 minutos; una validacion solo en el navegador ya no basta. | `backend/src/modules/users/authorization.js`, `userActions.js`, resolvers y schema GraphQL |
| Intentos de acceso (etapa 2) | Limites compartidos entre endpoints equivalentes, control por origen y destinatario, memoria acotada y error temporal sin cerrar sesiones. | `backend/src/security/`, `backend/src/graphql/resolvers/mutation/auth.mutation.js`; [politicas y configuracion](AUTH_RATE_LIMITING.md) |
| Recuperacion del portal | Enlace de 15 minutos con dominio configurado, firma separada y uso unico tras actualizar la contrasena; cambio concurrente protegido por comparacion del hash anterior. | `backend/src/modules/users/portalPasswordActions.js`, `backend/src/utils/jwt.js`, `backend/src/repositories/contact.repository.js` |
| Compatibilidad | Se conservan las firmas de las operaciones existentes salvo los parametros opcionales de autorizacion; los antiguos imports de acciones de contrasena siguen reexportados. | `backend/src/modules/contacts/contactActions.js`, `frontend/src/actionsAPI/` |
| Chat | Propiedad del contacto comprobada antes de leer, escribir, cerrar o emitir eventos; validacion de sesion por evento, desconexion al expirar, asignacion de agente con resultado comprobado. | `backend/src/chat/chat.access.js`, `chat.auth.js`, `chat.service.js`, `handlers/` |
| Sesiones frontend | Identidad publica y CSRF en memoria, cookies fuera del alcance de JavaScript y limpieza del socket correspondiente ante cierre o expiracion. Respuestas antiguas no invalidan un nuevo acceso. HTTP con espera maxima de 60 segundos, sin reintentar escrituras automaticamente. | `frontend/src/services/session.js`, `authTransport.js`, `createApiClient.js`, `context/AuthContext.jsx`, `pages/portal/PortalLayout.jsx` |
| Chat frontend | Retirada de cada listener al desmontar, sin quitar listeners de otros consumidores del socket compartido. | `frontend/src/utils/socketManager.js`, `frontend/src/pages/portal/PortalSupport.jsx` |
| Notificaciones | Actualizacion manual disponible para sus consumidores, peticiones simultaneas deduplicadas, respuestas antiguas descartadas y pausa del polling cuando la pestana no esta visible. | `frontend/src/context/NotificationContext.jsx` |
| Instalacion y pruebas | Baseline coherente con las claves foraneas SET NULL; parser SQL compartido; reinicio de pruebas en una conexion verificada y fijada. | `backend/sql/baseline.sql`, `backend/src/migrations/`, `backend/tests/helpers/` |
| Migraciones (etapa 3) | Bloqueo por base, checksum de archivos, registro durable de ejecucion, rechazo de reintentos incompletos y compatibilidad historica comprobada por metadatos. Adopcion explicita del historial antiguo, sin aplicar archivos pendientes. | `backend/src/migrations/`; [operacion y recuperacion](DATABASE_MIGRATIONS.md) |
| PDF (etapa 4) | Dos trabajos activos, ocho en espera, vencimiento de cola y generacion, limpieza de Chromium y errores visibles. El correo espera el PDF antes de SMTP. | `backend/src/services/pdf/`, `quotePdfGenerator.service.js`, `quoteActions.js`; [limites y alcances](PDF_CAPACITY.md) |
| Correo de cotizaciones (etapa 5) | Espera aceptacion SMTP antes de registrar fecha; no acepta simulaciones como envios, limita solicitudes pendientes y muestra advertencias si no puede guardar el registro o confirmar el resultado. Sin reencolado automatico tras desconexion. | `backend/src/utils/email.js`, `quoteActions.js`, `frontend/src/pages/home/quotes/`; [confirmacion y pendientes](EMAIL_DELIVERY.md) |
| Correo durable (etapa 6) | Cola MySQL cifrada, worker, identidades durables, recuperacion conservadora y reconciliacion sin reenviar SMTP. Incluye cotizaciones, ventas, bienvenida y recuperacion del portal; la interfaz distingue pendiente de aceptado. | `backend/src/services/email/`, `emailOutbox.repository.js`, migraciones 026-028, `frontend/src/actionsAPI/email.api.js`; [activacion y operacion](EMAIL_DELIVERY.md) |
| Seguridad de sesiones (etapa 7, verificada localmente) | Sesiones MySQL con cookies HttpOnly, CSRF, revocacion y sockets inactivos; contadores compartidos y presupuestos GraphQL. La topologia real del proxy requiere su propia comprobacion. | `backend/src/security/session*.js`, migracion 029, transportes HTTP y sockets frontend; [contrato y despliegue](SESSION_SECURITY.md) |
| Rendimiento (etapa 8) | Resumen y detalle separados, paginacion de ventas en admin/portal, cache por sesion con cancelacion y cuarentena, exportaciones completas verificadas, espera del pool acotada y diagnostico de lectura. La revision y las mediciones finales se registran en la guia especifica. | `backend/src/modules/sales/salesPage.js`, `salesPage.repository.js`, `config/boundedPool.js`, hooks y APIs de ventas; [resultados y limites](PERFORMANCE.md) |
| Calidad automatizada | Pruebas normales sin credenciales heredadas, sin archivos .env y con red bloqueada; MySQL y E2E en comandos separados y explicitos. | `package.json`, `backend/package.json`, `backend/tests/run-unit.js`, `.github/workflows/playwright.yml`, `tests/e2e/` |

Las reglas comerciales de productos, precios, cotizaciones, ventas y contactos no se redisenaron durante las etapas 1 a 8; con posterioridad a la etapa 8 se incorporaron el endurecimiento integral del tema claro/oscuro, el seguimiento automatico de entregas de correo en interfaz, las columnas principales fijas y ocultas de clientes/contactos, el endurecimiento de dependencias en `pnpm-workspace.yaml` y la separacion modular de seis dominios (ver [Trabajo posterior a la etapa 8](#trabajo-posterior-a-la-etapa-8) y [MANUAL_COMPLETO.md](MANUAL_COMPLETO.md)). No se han aplicado migraciones a la base habitual de la aplicacion. Las pruebas de integracion usan MySQL real en una instancia desechable aislada para verificar persistencia y concurrencia.

## Verificacion local

Resultados comprobados el 24 de septiembre de 2026:

| Comprobacion | Resultado |
| --- | --- |
| Reglas compartidas | 13/13 pruebas correctas |
| Backend aislado | 204/204 pruebas correctas, sin pruebas omitidas |
| Frontend | 313/313 pruebas correctas en 51 archivos |
| Chromium real, sin BD ni SMTP | Seis PDF concurrentes tras calentamiento: un navegador, maximo dos contextos, cero contextos restantes |
| Ultima cobertura seleccionada de frontend (etapa 1) | 97.13% lineas, 82.9% ramas, 76.27% funciones; umbrales existentes superados |
| Lint | Sin errores; 23 advertencias pendientes fuera del alcance de esta etapa |
| Build frontend | Correcto; advertencia por el chunk de ExcelJS de 938.57 kB, cargado bajo demanda |
| Workflow y diff | YAML valido y sin errores de espacios en el diff |

Las pruebas y el build de frontend necesitaron permisos ampliados de lectura por una restriccion de esbuild en Windows. Las revisiones auxiliares de las primeras etapas se interrumpieron por limite de uso. En la etapa 3 se completo una revision estatica independiente del ejecutor de migraciones; se corrigieron los dos hallazgos sobre codificacion de columnas y alcance de las pruebas historicas, y la segunda revision no encontro problemas adicionales en esos cambios. Esto no sustituye pruebas reales con MySQL ni una auditoria de todo el proyecto.

En la etapa 4 la revision independiente encontro cuatro casos limite del ciclo de
vida de Chromium: fallo de inicio con limpieza no confirmada, inicio tardio,
solicitud vencida esperando el retiro de otro navegador y cierres repetidos que
pueden no terminar el proceso. Se corrigieron y se agregaron pruebas de regresion.
El revisor confirmo los tres primeros; su ultima relectura del cuarto cambio se
interrumpio por limite de uso. La version final paso las 21 pruebas especificas
de capacidad con rechazos de promesas estrictos, el conjunto aislado completo,
lint y la prueba con Chromium real. No se presenta esa ultima relectura como
completada.

En la etapa 5 las regresiones se reprodujeron con pruebas antes de aplicar las
correcciones. El conjunto completo suma 530 pruebas correctas. La exploracion
auxiliar de los consumidores frontend se completo; la revision independiente del
diff se interrumpio por limite de uso y no se considera completada. La verificacion
final local incluyo pruebas, build, lint y revision del cambio contra el respaldo
de esta etapa. No se enviaron correos a un proveedor SMTP real ni se verifico la
persistencia en un servidor MySQL real.

### Etapa 6: correo durable (30 de septiembre de 2026)

| Comprobacion | Resultado |
| --- | --- |
| Reglas compartidas | 13/13 correctas |
| Backend aislado | 232/232 correctas, sin omisiones |
| Frontend | 331/331 correctas en 54 archivos |
| Integracion MySQL 8.0.46 | 31/31 correctas, sin omisiones; baseline y migraciones 001-028 |
| Concurrencia MySQL | 640 solicitudes en 20 rondas; cero errores SQL, rechazos o trabajos duplicados en los casos probados |
| Herramienta de verificacion | Tres formas documentadas: accepted, not-sent y reconcile; sin SMTP |
| Lint final | Cero errores; 23 advertencias previas fuera del alcance |
| Build final | Correcto; advertencia de tamano de chunks, sin ocultarla |

Las revisiones independientes de backend y frontend encontraron y corrigieron
asociaciones perdidas entre solicitudes compartidas, bloqueo de trabajos heredados,
consultas que generaban deadlocks y errores de recuperacion de estado en modales.
La ultima revision de esas correcciones no encontro nuevos defectos concretos.
No es una auditoria de todo el proyecto ni una garantia de ausencia de bugs.

La instancia desechable usa datos propios bajo scratch, no la base de la
aplicacion. Los comandos de pruebas no cargaron sus credenciales ni enviaron
correos reales. Las pruebas cubren reinicios, leases, credenciales obsoletas,
respuesta HTTP perdida, recibo SMTP aceptado con persistencia fallida y
reconciliacion comercial sin reenviar. La activacion real y las limitaciones
operativas se documentan en [EMAIL_DELIVERY.md](EMAIL_DELIVERY.md). La instancia
MySQL desechable fue cerrada despues de verificar su identidad; las instancias
MySQL existentes no se detuvieron ni se modificaron.

### Etapa 7: seguridad de sesiones (1 de octubre de 2026)

| Comprobacion | Resultado |
| --- | --- |
| Backend aislado | 294/294 correctas, sin omisiones; incluye las 14 pruebas de presupuestos GraphQL |
| Frontend | 401/401 correctas en 61 archivos; incluye respuestas obsoletas, cache por identidad y carreras de revocacion |
| Reglas compartidas | 13/13 correctas |
| Integracion MySQL 8.0.46 | 33/33 correctas, sin omisiones; baseline y migraciones 001-029 |
| HTTP y sockets entre dos procesos | Nueve comprobaciones correctas: cookies, CSRF, limites compartidos, vencimiento y revocacion de sockets inactivos |
| Chromium real, dos pestanas | Siete comprobaciones correctas de Web Locks y orden de cookies; diez solicitudes HTTP contra un servidor de contrato local, no contra el backend real |
| Lint final | Cero errores; 23 advertencias previas fuera del alcance |
| Build final | Correcto con la configuracion CSS del frontend; permanece el aviso de tamano de ExcelJS |

Son 741 pruebas correctas entre backend, frontend, reglas compartidas e
integracion; las pruebas especificas no se suman otra vez. Las revisiones
independientes de backend, GraphQL y frontend cerraron sus hallazgos concretos.
Esto no garantiza ausencia de bugs ni sustituye una auditoria completa.

Los escenarios HTTP usan dos procesos reales contra MySQL desechable. Treinta
intentos concurrentes de acceso compartieron un presupuesto: doce fueron
admitidos y dieciocho limitados. La comprobacion del proxy simula la cadena de
direcciones de una solicitud; no valida el proxy de produccion. La prueba GET de
documento excesivo usa un limite de encabezados ampliado solo en scratch; el
transporte Node predeterminado puede rechazarlo antes con 431.

El reloj de Node y el servidor MySQL desechable usan UTC en la suite comercial.
Las pruebas adicionales del contador verifican zonas SQL +05:00 y -06:00 sin
alterar la configuracion de conexion de la aplicacion. La instancia desechable
se cerro despues de comprobar su identidad. No se ejecutaron migraciones contra
la base habitual ni se cargaron archivos .env o enviaron correos reales.

El intento inicial de comprobacion multi-pestana no pudo iniciar Chromium y no
se cuenta como aprobado. El intento final si verifico el bloqueo nativo, el orden
entre cierre y nuevo acceso, la convivencia de administrador/portal y cookies
HttpOnly/Secure/SameSite Strict. El navegador y servidor propios se cerraron.
Ese servidor reproduce el contrato HTTP para comprobar el transporte frontend;
no constituye un E2E de la aplicacion completa. El E2E con el backend real, TLS,
el proxy definitivo, respaldo/restauracion y la ejecucion remota siguen pendientes.

### Etapa 8: rendimiento (mediciones del 3 de octubre, cierre del 5 de octubre de 2026)

Resumenes paginados de ventas en admin y portal, detalle completo independiente,
cache por sesion con cancelacion y cuarentena, exportacion de todos los resultados
filtrados y pool con espera acotada. La revision independiente final cerro los
hallazgos concretos; no es una auditoria completa ni una garantia sin bugs.

Son 850 pruebas correctas: 332 backend, 472 frontend, 13 compartidas y 33 de
integracion MySQL desechable. Build correcto; lint sin errores y con las 23
advertencias previas. Doce casos de navegador y dos secuencias de rechazo/
recuperacion verificaron el build final con transporte controlado, no auth E2E.
Se comprobaron Excel reales de hasta 5000 filas y una prueba continua de PDF
de un minuto: 160 documentos, dos simultaneos, cero errores y limpieza confirmada.

En una pagina equivalente de 50 ventas sobre 500, el JSON sin comprimir paso
de 260 760 a 13 063 bytes y la mediana local de 36,3 a 8,3 ms. Las busquedas
exactas y las huellas de exportacion siguen recorriendo resumenes; el indice
probado no demostro beneficio y no se agrego a produccion. No se cargaron .env,
ni se conecto la base habitual o SMTP. Los servicios propios de prueba quedaron
cerrados. El recorte movil heredado, las cargas mayores y el despliegue real
siguen pendientes. Metodologia, evidencia y limites: [PERFORMANCE.md](PERFORMANCE.md).

Comandos que no requieren MySQL:

```bash
pnpm test
pnpm lint
pnpm test:coverage
pnpm build
```

El runner del backend enumera expresamente los archivos de pruebas sin BD. Una prueba nueva debe agregarse a `backend/tests/run-unit.js` despues de comprobar que usa dobles para sus dependencias externas. Las pruebas antiguas con MySQL permanecen separadas; no se eliminan.

La cobertura de Vitest se limita a los archivos incluidos en `vitest.config.js`. Un porcentaje alto de ese informe no representa cobertura de toda la aplicacion.

## Pruebas con MySQL

Estas pruebas **borran y recrean las tablas** de la base seleccionada. Debe ser una base desechable en un servidor de pruebas, preferentemente con un usuario sin permisos sobre otras bases. No cargan automaticamente `backend/.env`.

Configura `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD` y `MYSQL_TEST_DATABASE` en la terminal. El nombre de la base debe comenzar con `test_` o terminar con `_test`. No hay una opcion para ignorar esta restriccion. Tambien se verifica el nombre real devuelto por MySQL antes del primer DROP.

```bash
pnpm test:integration:db
pnpm test:e2e:real
```

El primer comando aplica baseline y migraciones y ejecuta los flujos de clientes, registro de productos y cotizacion/portal. El segundo recrea el entorno antes del flujo real de Playwright. No ejecutes ambos contra la misma base simultaneamente.

Al 24 de septiembre, la instalacion completa y el E2E con MySQL no se habian verificado localmente porque Docker no estaba disponible. El 30 de septiembre se verificaron baseline, migraciones y 31 pruebas de integracion en MySQL 8.0.46 desechable, incluidas las cinco pruebas de seguridad de migraciones. El E2E de navegador con MySQL y la ejecucion del workflow remoto siguen pendientes; no se presentan como completados.

Antes de activar migraciones automaticas en una instalacion que ya tiene `schema_migrations`, revisa la [adopcion del historial antiguo](DATABASE_MIGRATIONS.md#actualizar-una-instalacion-existente). El checksum antiguo no se inventa ni se acepta silenciosamente.

## Punto de regreso

Referencia anterior a esta tarea: `codex/checkpoint-before-hardening-20260921-66b14080`, commit `66b14080fe6cf91c911df2354285ea552108dfae`. El directorio de trabajo estaba limpio al crearla. No se han creado commits de estas mejoras.

La etapa 2 tiene ademas una copia local de 23 archivos previos en `scratch/checkpoints/auth-rate-limit-20260923/`. Su archivo `CHECKPOINT.md` identifica los cambios de esta etapa. Es un respaldo local ignorado por Git; no reemplaza un respaldo externo.

La etapa 3 conserva siete archivos previos en `scratch/checkpoints/migrations-hardening-20260923/`, con su lista de archivos nuevos en `CHECKPOINT.md`. No cambia los archivos SQL historicos, dependencias, pantallas ni datos de MySQL.

La etapa 4 conserva ocho archivos previos en `scratch/checkpoints/pdf-capacity-20260924/`. El manifiesto distingue archivos nuevos de los existentes. No cambia plantillas HTML, estilos, schema GraphQL, SQL ni dependencias; agrega una prueba de frontend sin modificar sus componentes de produccion.

La etapa 5 conserva 16 archivos previos en `scratch/checkpoints/email-confirmation-20260924/`.
No modifica SQL, schema GraphQL, plantillas, estilos ni dependencias. Los cambios
de frontend se limitan a avisos de correo y a no inventar fechas. Los timeouts SMTP
y la desactivacion del reencolado afectan al transporte compartido; los otros
consumidores mantienen su logica de confirmacion y simulacion previa.

Para revertir esta tarea hay que revisar su diff contra esa referencia y retirar solamente sus cambios, conservando cualquier trabajo posterior o ajeno. No utilizar un reset general. Este punto de regreso guarda codigo, no es un respaldo de MySQL. Los tokens temporales de recuperacion anteriores al cambio de firma requieren solicitar un enlace nuevo.

La etapa 6 conserva el estado anterior en `scratch/checkpoints/email-outbox-20260926/`,
con 460 archivos originales verificados por SHA-256. `CHECKPOINT.md` enumera los
archivos propios de la tarea y como revertir solamente esos cambios. Los respaldos
adicionales del 28 y 30 de septiembre no reemplazan el punto de regreso original.
La clave de cifrado y el respaldo de datos necesitan su propia custodia externa.

La etapa 7 conserva 476 archivos originales verificados por SHA-256 en
`scratch/checkpoints/session-security-20260930/`. No reemplaza el punto de
regreso de la etapa 6 ni modifica la base habitual. Las sesiones anteriores
requieren un nuevo acceso; aplicar la migracion 029 en una instalacion real
requiere el proceso de respaldo y revision del historial documentado.

La etapa 8 conserva 502 archivos originales verificados por SHA-256 en
`scratch/checkpoints/performance-20261002/`. Incluye el trabajo anterior de
correo y sesiones, sin sobrescribir sus puntos de regreso. Su catalogo
`TASK_FILES.json` compara esta etapa contra esos originales, no contra HEAD.
No es un respaldo de MySQL. Las mediciones usan una instancia desechable y
no requieren cargar la configuracion secreta de la aplicacion.

## Trabajo posterior a la etapa 8

Conservando intactos los cuadros historicos de las etapas 1 a 8, el repositorio incorporo posteriormente estas mejoras verificables en codigo y suites actuales (documentadas en detalle en [MANUAL_COMPLETO.md](MANUAL_COMPLETO.md)):

- **Cobertura actual de suites:** `70` archivos de prueba en frontend (`Vitest`), `31` archivos de pruebas unitarias aisladas en backend (`backend/tests/run-unit.js`), `2` suites de reglas compartidas (`shared/tests/`) y `7` suites de integracion MySQL desechable (`backend/tests/integration/`).
- **Separacion modular ampliada:** seis modulos del backend (`clients`, `contacts`, `products`, `quotes`, `sales`, `services`) y las vistas complejas del frontend (`sales-list`, `products`, `clients`, `client-detail`, `quotes`) ya operan divididos por responsabilidades; solo `users` y `drafts` permanecen planos en `backend/src/modules/`.
- **Endurecimiento del tema claro/oscuro:** bootstrap sincronico previo al primer pintado en `frontend/index.html`, claves separadas `theme` (backoffice) y `portal_theme` (portal) en `ThemeContext`, sincronizacion entre pestanas mediante `storage`, soporte de `View Transitions` respetando `prefers-reduced-motion` y pruebas especificas (`portalTheme.test.js`).
- **Seguimiento automatico de correo en UI:** `isEmailDeliveryPending` y `waitForEmailDelivery` (`frontend/src/actionsAPI/email.api.js`) consultan `emailDelivery(job_id)` cada dos segundos (hasta 30 intentos) en cotizaciones, ventas y modal de acceso al portal sin reenviar correos ante fallos de lectura.
- **Columnas fijas y depuracion de clientes/contactos:** cuatro columnas principales fijas en `/clientes` (`DEFAULT_VISIBLE_CLIENT_COLUMNS` en `clientConstants.js`), ocultamiento de metadatos internos y columnas ajenas de contacto (`SYSTEM_CLIENT_COLUMNS`, `CLIENT_DETAIL_HIDDEN_FIELDS` en `clientDetailConstants.js`), y omision de campos personalizados vacios en el detalle general del cliente conservando los campos base (`CORE_CLIENT_GENERAL_COLUMNS`).
- **Cadena de suministro en `pnpm`:** `pnpm-workspace.yaml` activa `strictDepBuilds: true`, `minimumReleaseAge: 4320` (72 horas) y bloqueo explicito de scripts de compilacion en `allowBuilds`.

## Proxima etapa

1. Ejecutar el E2E en MySQL desechable y probar respaldo/restauracion. Baseline, migraciones y las cinco pruebas de seguridad de migraciones ya se verificaron en MySQL real aislado. Sigue pendiente revisar el historial de la instalacion real antes del despliegue.
2. Activar la etapa 7 en un entorno de despliegue con HTTPS y validar los proxies en la topologia final. La verificacion local de contadores compartidos, cookies HttpOnly, CSRF y revocacion ya paso; la propagacion entre instancias usa comprobaciones cada dos segundos, no una promesa de desconexion remota instantanea. Revisar retencion de sesiones y alertas antes de desplegar.
3. Validar las mejoras de ventas y los limites del pool con la carga del despliegue real. El resumen paginado y la cache por sesion ya estan implementados; las busquedas exactas y las huellas de exportacion aun recorren resumenes. No hay beneficio demostrado para agregar el indice probado en scratch. Revisar volumen mayor, lectura de contactos/importaciones en navegador y layout movil antes de ampliar alcance.
4. Activar y validar la outbox de correo con el proveedor real tras aplicar migraciones y configurar la clave; definir alertas, retencion y rebotes. Persistencia, deduplicacion y estados consultables ya estan implementados. El PDF de la notificacion automatica de cotizaciones se prepara en el worker; el envio manual conserva su generacion previa. La cola para importaciones requiere justificar su necesidad con mediciones; el PDF paso un minuto de carga aislada, no carga prolongada del sistema completo. Un resultado SMTP incierto requiere evidencia manual, no un reintento automatico.
5. Completar la separacion modular restante en `users` y `drafts` cuando se modifiquen esos flujos; seis modulos de backend (`clients`, `contacts`, `products`, `quotes`, `sales`, `services`) y las tablas principales del frontend (`sales-list`, `products`, `clients`) ya estan modularizados con reexportaciones compatibles y pruebas de contrato.
6. Preparar despliegue con TLS, secretos, usuario MySQL limitado, respaldos, readiness, observabilidad y pruebas de carga. Compose sigue siendo local.

Quedan advertencias de lint en areas fuera de esta etapa y un chunk grande de ExcelJS cargado bajo demanda. No se ocultaron esas advertencias.
