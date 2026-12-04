# Seguridad de sesiones

La autenticacion del administrador y del portal usa sesiones revocables en MySQL
y cookies que JavaScript no puede leer. Esta etapa cambia el transporte de
autenticacion, no las reglas comerciales ni el diseno de las pantallas.

## Antes de desplegar

1. Respaldar la base y revisar el historial de migraciones con
   [DATABASE_MIGRATIONS.md](DATABASE_MIGRATIONS.md). Aplicar la migracion 029
   mediante el ejecutor del proyecto, primero en un entorno de pruebas.
2. Configurar un secreto fuerte para CSRF, el origen publico exacto y HTTPS.
   La configuracion de desarrollo no es una configuracion de produccion.
3. Servir el frontend, `/graphql`, `/api/`, `/auth/` y `/socket.io/` desde el
   mismo origen publico. La configuracion Nginx incluida enruta esas solicitudes
   al backend; el build de Compose usa `/graphql` como URL predeterminada.
4. Configurar solamente las IP o redes de los proxies realmente confiables.
   No publicar el backend directamente para evitar que se eluda el punto de entrada.
5. Probar acceso, cierre de sesion, cambio de contrasena y revocacion desde dos
   navegadores, incluyendo un chat conectado sin actividad.

Las sesiones antiguas en `bc_token` y `bc_portal_token` (asi como el cache heredado
`bc_portal_contact`) no se convierten en sesiones nuevas y se limpian activamente en
el navegador: hay que iniciar sesion nuevamente. Los JWT de recuperacion y los
permisos temporales de registro son capacidades distintas, no sesiones de inicio de
sesion, y mantienen su finalidad restringida.

## Configuracion

| Variable | Uso |
| --- | --- |
| `SESSION_CSRF_SECRET` | Secreto del servidor para la proteccion CSRF previa al acceso. En produccion exige al menos 32 caracteres; `JWT_SECRET` es el respaldo si no se establece. Preferir un secreto independiente y aleatorio. |
| `SESSION_TTL_MS` | Duracion absoluta de la sesion, sin renovacion silenciosa. Predeterminado: siete dias; valores permitidos: entre 60 segundos y siete dias. |
| `SESSION_COOKIE_SECURE` | Permite cookies Secure en un entorno HTTPS no productivo. Produccion siempre exige Secure, independientemente de esta variable. |
| `CORS_ORIGIN` | Origenes HTTP(S) exactos autorizados, separados por comas. Incluir esquema, host y puerto si corresponde; no rutas ni comodines. |
| `TRUSTED_PROXY_CIDRS` | IP o CIDR de proxies autorizados. Vacio significa no confiar en encabezados reenviados. No admite confiar en todos los clientes ni contar saltos sin identificar redes. |

Compose sigue necesitando terminacion TLS externa y secretos propios. Permitir
HTTP en el tramo interno del backend no desactiva Secure en el navegador.
No quitar Secure para hacer funcionar un despliegue publico sin HTTPS.

## Contrato HTTP

| Operacion | Comportamiento |
| --- | --- |
| `GET /auth/session?kind=admin\|portal` | Devuelve identidad publica, `csrfToken`, `expiresAt` y `sessionId`; no devuelve el secreto de la cookie. Sin sesion crea una proteccion CSRF previa al acceso. |
| `GET /auth/csrf?kind=admin\|portal` | Obtiene la proteccion CSRF del ambito correspondiente. |
| `POST /auth/logout?kind=admin\|portal` | Revoca la sesion en el servidor y limpia sus cookies; requiere CSRF. Tambien se admite DELETE. |
| Login GraphQL | Crea una nueva sesion; entrega identidad y metadatos publicos. El campo antiguo `token` no entrega una credencial utilizable. |
| Solicitudes de escritura | Requieren un Origin autorizado y `X-CSRF-Token`. `X-Session-Kind` identifica el ambito, no autentica al solicitante. |

Los clientes HTTP envian cookies mediante `withCredentials`. El identificador
publico permite reconocer respuestas antiguas, pero NO sirve como credencial.
Las escrituras no se reintentan automaticamente cuando se pierde la respuesta.
La proteccion CSRF tambien aplica a login y recuperacion, no solamente a acciones
de usuarios que ya iniciaron sesion.

## Persistencia y revocacion

El servidor genera un secreto aleatorio de sesion y guarda solamente su hash
SHA-256. Las cookies de administrador y portal son independientes:

- Sesiones autenticadas: `bc_admin_session` y `bc_portal_session`.
- Proteccion CSRF previa al acceso: `bc_admin_csrf` y `bc_portal_csrf`.

Cuando `NODE_ENV === "production"` o `SESSION_COOKIE_SECURE === true`, todas ellas
activan `Secure` y el prefijo `__Host-` (`__Host-bc_admin_session`,
`__Host-bc_portal_session`, `__Host-bc_admin_csrf`, `__Host-bc_portal_csrf`), junto
con `HttpOnly`, `SameSite=Strict` y `Path=/`, sin atributo `Domain`. La migracion
`backend/sql/migrations/029_auth_sessions.sql` agrega `auth_sessions` y
`auth_attempt_windows`, sin reemplazar tablas de negocio.

La revocacion no borra el registro de sesion. Definir una politica operativa de
retencion y limpieza de sesiones vencidas/revocadas antes de un despliegue de
larga duracion; esta etapa no incorpora un borrado periodico de ese historial.

La validacion consulta el estado actual de la identidad y compara su vinculacion
con las credenciales y permisos usados al crear la sesion. Cambios de contrasena,
rol, acceso al portal o estado del contacto/cliente dejan de admitir la sesion
anterior. La revocacion asociada a una escritura se confirma con su transaccion;
no se anuncia como exitosa antes del commit.

La autenticacion vuelve a comprobar el registro durable y el vencimiento despues
de obtener la identidad. Una revocacion posterior a esa ultima comprobacion no
cancela retroactivamente una solicitud ya admitida. Esto no equivale a cancelar
transacciones de negocio que ya comenzaron.

El chat recibe cookies en el handshake, no un token enviado por JavaScript. Las
revocaciones confirmadas en el mismo proceso notifican y desconectan sockets
afectados, aunque esten inactivos. Las otras replicas y cambios realizados
directamente en MySQL se detectan mediante consultas periodicas, actualmente
cada dos segundos: no se promete propagacion instantanea entre procesos.
Cada evento sigue validando la sesion. Si falla la comprobacion periodica de
seguridad, los sockets afectados se cierran de forma conservadora.

Las cookies se comparten entre pestanas del mismo navegador. El portal ya no
puede mantener un contacto distinto en cada pestana mediante sessionStorage, y el
frontend elimina activamente `bc_token`, `bc_portal_token` y `bc_portal_contact`
en `localStorage` y `sessionStorage`. Administrador y portal conservan ambitos
separados; las preferencias de tema y borradores no se convierten en credenciales ni
se eliminan por esta migracion.

Login, logout y obtencion de CSRF usan un bloqueo exclusivo por ambito mediante
[Web Locks](https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API),
compartido entre pestanas del mismo origen. Esto evita que una respuesta tardia
de cierre borre la cookie de un acceso posterior. Se requiere un navegador
compatible y contexto seguro (HTTPS o desarrollo en localhost). Sin esa capacidad
se muestra un error explicito; no hay un respaldo local que finja coordinacion
entre pestanas. BroadcastChannel sincroniza la identidad visible cuando esta
disponible; esa sincronizacion no sustituye el bloqueo de operaciones de cookies.

Las respuestas HTTP de una identidad anterior se rechazan antes de exponer sus
datos. La cache de consultas autenticadas incluye ambito e identificador publico
de sesion, y se cancela/retira al abandonar esa identidad. Un error CSRF limpia
su cache para el siguiente intento explicito, sin repetir la escritura fallida.

El cambio de contrasena del portal termina la sesion anterior. Su confirmacion
puede llegar despues del aviso de revocacion; se reconoce exclusivamente el
resultado de esa operacion y esa identidad, sin permitir datos de otra sesion
ni repetir la escritura. El administrador conserva su sesion independiente.

## Limites y proxy

Los intentos de autenticacion usan contadores MySQL compartidos entre procesos,
incluyendo endpoints equivalentes y aliases GraphQL (detalle completo de politicas y
ventanas en [AUTH_RATE_LIMITING.md](AUTH_RATE_LIMITING.md)). Una transaccion protege
la actualizacion de cada presupuesto; no se permite el acceso si no puede
comprobarse el limite. Es una proteccion para el volumen actual, no una garantia
de capacidad para una carga ilimitada.

Nginx reemplaza `X-Forwarded-For` por la direccion del cliente que ve. Si hay otro
proxy delante, se necesita configurar y comprobar la cadena real de confianza;
de lo contrario todos los usuarios pueden aparecer con la IP del proxy.
La simulacion local no sustituye esa comprobacion en el despliegue definitivo.

## Presupuestos GraphQL

Ademas de la profundidad maxima de diez niveles, se controla el costo estimado
antes de ejecutar resolvers. El calculo contempla aliases, fragments, variables
y argumentos de paginacion. No se admiten lotes HTTP de operaciones GraphQL.

| Limite | Valor predeterminado |
| --- | --- |
| Documento GraphQL | 64 KiB |
| Selecciones / campos raiz | 1000 / 50 |
| Costo estimado | 20 millones de unidades del modelo, no milisegundos |
| Operaciones pesadas (`expensiveFields`) | Maximo una por peticion (`generateQuotePdf`, `sendQuoteEmail`, `sendSaleEmail`, `resolveQuoteRequest`) |
| Longitud de alias | 128 caracteres |
| Elementos de una lista de entrada o resultado | 5000 |
| Profundidad de objetos de entrada | 32 |
| Campos resueltos | 100 000 |
| Respuesta serializada | 12 MiB |

Las variables se comprueban antes de la coercion y sus errores estan acotados.
La expansion de listas reserva campos y claves de respuesta antes de completar
sus elementos, incluyendo aliases de `__typename`. Los controles de operaciones
costosas (`expensiveFields`, cada una con peso base adicional de `100 000` unidades en
raiz) respetan directivas y campos fusionados por GraphQL. El colector de campos
proviene de GraphQL 16.14; actualizar esa dependencia exige repetir las pruebas de
presupuestos, pues ese modulo es una API interna del paquete.

Los errores `QUERY_COST_LIMIT`, `QUERY_INPUT_LIMIT` y `QUERY_RESULT_LIMIT` son
explicitos: no se devuelve una tabla recortada como si estuviera completa.
Los valores iniciales conservan consultas y exportaciones actuales dentro de
esos presupuestos; deben ajustarse con mediciones, no solamente por intuicion.

El limite de resultados se aplica despues de resolver una lista. NO agrega
LIMIT a todas las consultas SQL ni cancela trabajo SQL ya iniciado. La paginacion
real en servidor para ventas (`salesPage`, `salesFacets`) y la cache aislada por
identidad de sesion se implementaron en la etapa siguiente; consulta
[PERFORMANCE.md](PERFORMANCE.md). Un error de respuesta despues de una mutacion no
implica que esa mutacion no se haya confirmado: consultar su estado antes de decidir
un reintento.

## Archivos principales

| Archivo | Responsabilidad |
| --- | --- |
| `backend/sql/migrations/029_auth_sessions.sql` | Tablas `auth_sessions` y `auth_attempt_windows` |
| `backend/src/security/sessions.js` | Creacion, hash SHA-256, validacion `credential_binding` y revocacion |
| `backend/src/security/sessionHttp.js` | Cookies `bc_*_session` / `bc_*_csrf`, `/auth/*` y middleware CSRF |
| `backend/src/middlewares/auth.middleware.js` | Hidratacion de sesion por ambito (`X-Session-Kind`) en Express/GraphQL |
| `backend/src/chat/chat.auth.js` | Autenticacion Socket.IO por cookie, revalidacion por evento y cierre por revocacion |
| `backend/src/graphql/queryBudget.js` | Limite de tamano de documento, `expensiveFields`, costo AST y tamano de salida |
| `frontend/src/services/session.js` | Estado de sesion en memoria, `BroadcastChannel` y limpieza legacy |
| `frontend/src/services/authTransport.js`, `createApiClient.js` | Coordinacion con `Web Locks`, `X-CSRF-Token` y descarte de respuestas obsoletas |
| `frontend/src/services/sessionQueryCache.js` | Aislamiento y purga de `TanStack Query` por `sessionId` |

## Verificacion y punto de regreso

Las pruebas de esta etapa y sus resultados se registran en
[HARDENING_PROGRESS.md](HARDENING_PROGRESS.md); la arquitectura general y operativa
esta en [MANUAL_COMPLETO.md](MANUAL_COMPLETO.md). No se considera verificado un
despliegue real solo porque pasen pruebas aisladas.

El estado anterior a esta etapa esta en
`scratch/checkpoints/session-security-20260930/manifest.json`, con copias y
SHA-256 de 476 archivos. Para revertir, comparar el cambio contra ese respaldo
y retirar solamente esta etapa, conservando trabajo anterior o posterior.
No usar un reset general. Ese respaldo es de codigo, no de datos MySQL; revertir
codigo no restaura sesiones ni revierte automaticamente una migracion aplicada.
