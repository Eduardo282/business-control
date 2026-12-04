# Manual completo de Business Control

Guía funcional, técnica y operativa del sistema Business Control. Este documento explica qué resuelve el producto, cómo se usa, cómo está construido, cómo se ejecuta y qué condiciones debe respetar una modificación para no romper los flujos existentes.

> [!NOTE]
> Este manual describe el código actual del repositorio. No presenta roadmaps históricos ni propuestas de arquitectura como si ya estuvieran implementadas.

## Contenido

1. [Propósito y audiencia](#1-propósito-y-audiencia)
2. [Resumen del sistema](#2-resumen-del-sistema)
3. [Conceptos y roles](#3-conceptos-y-roles)
4. [Manual del backoffice](#4-manual-del-backoffice)
5. [Manual del portal de contactos](#5-manual-del-portal-de-contactos)
6. [Ciclo comercial completo](#6-ciclo-comercial-completo)
7. [Reglas de eliminación y conservación](#7-reglas-de-eliminación-y-conservación)
8. [Arquitectura actual](#8-arquitectura-actual)
9. [Estructura del repositorio](#9-estructura-del-repositorio)
10. [Frontend](#10-frontend)
11. [Backend](#11-backend)
12. [API e integraciones](#12-api-e-integraciones)
13. [Base de datos](#13-base-de-datos)
14. [Instalación y ejecución](#14-instalación-y-ejecución)
15. [Variables de entorno](#15-variables-de-entorno)
16. [Pruebas y calidad](#16-pruebas-y-calidad)
17. [Seguridad](#17-seguridad)
18. [Operación y diagnóstico](#18-operación-y-diagnóstico)
19. [Convenciones para mantener el proyecto](#19-convenciones-para-mantener-el-proyecto)
20. [Riesgos y limitaciones actuales](#20-riesgos-y-limitaciones-actuales)
21. [Glosario](#21-glosario)
22. [Índice de archivos clave](#22-índice-de-archivos-clave)

## 1. Propósito y audiencia

Business Control centraliza el trabajo comercial entre un equipo interno y los contactos de sus clientes. El producto cubre el registro de clientes y catálogo, la creación y entrega de cotizaciones, la aceptación desde un portal, la generación de ventas y la atención de soporte.

Este manual está pensado para tres perfiles:

| Perfil | Qué encontrará |
| --- | --- |
| Usuario de backoffice | Recorridos de clientes, contactos, productos, cotizaciones, ventas y soporte |
| Contacto de cliente | Funcionamiento del portal, cotizaciones, ventas, catálogo y ajustes |
| Desarrollo y mantenimiento | Arquitectura, API, datos, entorno, pruebas, seguridad y reglas de cambio |

### Lectura recomendada

- Para conocer el producto: secciones 2 a 7.
- Para desarrollar: secciones 8 a 17.
- Para operar o investigar fallos: secciones 18 a 22.
- Para levantar el proyecto rápidamente: sección 14.

## 2. Resumen del sistema

El sistema tiene dos superficies web que consumen el mismo backend y la misma base de datos:

- **Backoffice:** aplicación interna para administración y operación comercial.
- **Portal de contactos:** acceso independiente para contactos autorizados de los clientes.

La solución vive en un monorepo de `pnpm`:

| Componente | Tecnología | Responsabilidad |
| --- | --- | --- |
| Frontend | React 18 y Vite 5 | Backoffice y portal |
| Backend | Node.js, Express 5 y Apollo Server 5 | GraphQL, REST, seguridad, correo, PDF y tiempo real |
| Persistencia | MySQL 8 | Datos comerciales, usuarios, historial y soporte |
| Reglas compartidas | JavaScript ESM | Cálculos y validaciones usados por frontend y backend |
| Infraestructura | Docker Compose y Nginx | Entorno reproducible y servicio del frontend compilado |

### Mapa de alto nivel

```mermaid
flowchart LR
  BO[Backoffice React] --> AUTH[Sesiones HttpOnly + CSRF]
  PORTAL[Portal React] --> AUTH
  AUTH --> GQL[GraphQL + Query Budget]
  AUTH --> REST[REST dinámico y /auth]
  AUTH --> WS[Socket.IO]
  GQL --> USE[Acciones y casos de uso]
  REST --> USE
  USE --> REPO[Repositorios + Bounded Pool]
  REPO --> DB[(MySQL)]
  USE --> MAIL[Email Outbox + Worker SMTP / ZeroBounce]
  MAIL --> DB
  USE --> PDF[Cola Acotada PDF Puppeteer]
  WS --> CHAT[Servicio de soporte]
  CHAT --> DB
```

### Direcciones locales predeterminadas

| Servicio | Dirección |
| --- | --- |
| Frontend en desarrollo | `http://localhost:5173` |
| Frontend con Docker | `http://localhost` |
| GraphQL | `http://localhost:4000/graphql` |
| Health check | `http://localhost:4000/health` |
| MySQL local | `localhost:3306` |
| MySQL publicado por Docker | `localhost:3307` |

## 3. Conceptos y roles

### 3.1 Entidades principales

| Concepto | Significado |
| --- | --- |
| Cliente | Empresa o razón social administrada por el backoffice |
| Contacto | Persona vinculada con un cliente; puede recibir acceso al portal |
| Producto | Elemento comercial del catálogo; también puede representar un servicio |
| Categoría | Clasificación del catálogo, opcionalmente asociada con un tipo de producto |
| Cotización | Propuesta comercial con partidas, cantidades, precios y descuentos |
| Venta | Documento generado desde una cotización aceptada |
| Asignación | Relación de un producto o servicio con un contacto |
| Conversación | Hilo persistente de soporte entre un contacto y el equipo interno |

### 3.2 Roles del backoffice

Los roles base usados por la aplicación son:

| Rol | Acceso visible en la interfaz |
| --- | --- |
| `ADMIN` | Clientes, productos (`/productos` y `/registrar-productos`), cotizaciones, ventas, soporte y tareas administrativas |
| `VENTAS` | Clientes, productos (`/productos` y `/registrar-productos`), cotizaciones, ventas y soporte |
| `SOPORTE` | La interfaz muestra productos (`/productos` y `/registrar-productos`), cotizaciones, ventas y centro de soporte |

La página de clientes está protegida en el frontend para `ADMIN` y `VENTAS`. La interfaz permite que `SOPORTE` abra `/productos`, `/registrar-productos`, cotizaciones, ventas y soporte; sin embargo, las mutaciones de registro/edición de productos y categorías (usadas en `/registrar-productos`) así como los resolvers principales de cotizaciones y ventas solamente autorizan `ADMIN`, `VENTAS` y, en operaciones específicas, `CONTACT_PORTAL`. Por ello, `SOPORTE` puede alcanzar esas pantallas pero no completar sus consultas o mutaciones restringidas. Es una inconsistencia vigente entre frontend y backend.

> [!IMPORTANT]
> Las restricciones del frontend mejoran la navegación, pero no sustituyen la autorización del backend. Los resolvers y rutas deben validar siempre al usuario autenticado y sus roles.

### 3.3 Identidad del portal

El portal usa el rol técnico `CONTACT_PORTAL`. La sesión se mantiene en el servidor en `auth_sessions` mediante la cookie `HttpOnly` `bc_portal_session` (con prefijo `__Host-` en HTTPS) vinculada al `contactId` y a un hash `credential_binding` con el estado activo y contraseña del contacto.

Un contacto deshabilitado, eliminado, con contraseña modificada o sin `has_portal_access` queda invalidado inmediatamente tanto en HTTP/GraphQL como en Socket.IO, donde cada paquete revalida la sesión y la revocación desconecta el socket activo.

### 3.4 Contraseña maestra

El registro de usuarios internos y la gestión de roles están protegidos por el servidor en `requireUserManagementAccess`, que exige una sesión `ADMIN` activa o un permiso temporal firmado de 15 minutos (`masterGrant`, JWT de propósito restringido `backoffice_user_management`) emitido al verificar `MASTER_PASSWORD`. El acceso a `/roles` combina este permiso con una llave de navegación de un solo recorrido; conocer la URL por sí sola nunca concede acceso.

## 4. Manual del backoffice

### 4.1 Inicio de sesión y navegación

1. Abre `/login`.
2. Ingresa las credenciales de un usuario activo.
3. El backend valida los límites compartidos de intentos (`auth_attempt_windows`), crea una sesión opaca en MySQL (`auth_sessions`) y emite la cookie `HttpOnly` `SameSite=Strict` `bc_admin_session` junto con un token CSRF.
4. El frontend conserva únicamente la identidad pública y el token CSRF en memoria RAM (sincronizados entre pestañas mediante `BroadcastChannel` y `Web Locks`), y elimina activamente cualquier residuo antiguo en `localStorage` o `sessionStorage`.
5. Las rutas protegidas validan la sesión hidratada (`GET /auth/session`) antes de mostrar el layout.

La aplicación carga las pantallas con `React.lazy` y `Suspense`. Un error no controlado de interfaz queda contenido por `ErrorBoundary`.

### 4.2 Panel principal y tema visual

La ruta `/` (`Home.jsx`) funciona como entrada del backoffice: renderiza directamente el módulo `Clients` cuando el usuario tiene rol `ADMIN` o `VENTAS`, y muestra un panel informativo de bienvenida para `SOPORTE`.

El sistema claro/oscuro se aplica sin destellos iniciales mediante una IIFE síncrona en `frontend/index.html` antes de montar React, que lee `portal_theme` (rutas bajo `/portal`) o `theme` (backoffice) con `"dark"` como valor predeterminado y ajusta `.dark`, `dataset.theme` y `style.colorScheme` en `<html>`. En tiempo de ejecución, `ThemeContext` mantiene ambas preferencias separadas, aplica cambios de ámbito con `useLayoutEffect`, sincroniza pestañas mediante el evento `storage` y ejecuta `document.startViewTransition` respetando `prefers-reduced-motion: reduce`.

### 4.3 Clientes

Ruta principal: `/clientes`.

Funciones disponibles:

- Listado con cuatro columnas principales fijas (`DEFAULT_VISIBLE_CLIENT_COLUMNS`: `business_name`, `rfc`, `email1`, `celular` en `clientConstants.js`), dejando el resto de columnas en el panel expandible de cada fila.
- Búsqueda, filtros rápidos y paginación.
- Alta y edición de información empresarial (`rfc` es de solo lectura al editar un cliente existente).
- Carga masiva desde archivos tabulares (Excel/Drive).
- Columnas dinámicas para datos adicionales, depurando automáticamente metadatos internos y columnas ajenas de contacto (`SYSTEM_CLIENT_COLUMNS` y `CLIENT_DETAIL_HIDDEN_FIELDS`: `id`, timestamps, hashes, flags de portal/borrado y campos como `nombre_completo`, `full_name`, `correo_electronico`, `puesto`, `position_title`).
- Exportación tabular a PDF y Excel.
- Navegación al detalle del cliente.

El detalle en `/clientes/:id` reúne información general (`ClientGeneralDetails`, donde siempre se muestran las ocho columnas base `CORE_CLIENT_GENERAL_COLUMNS` con `"—"` cuando están vacías y se omiten columnas personalizadas sin valor), contactos, productos asignados y servicios relacionados.

#### Columnas dinámicas

Los campos dinámicos se atienden mediante REST porque sus columnas pueden variar en tiempo de ejecución. `clients_column_meta` conserva metadatos de presentación y los servicios dinámicos controlan lectura, actualización e importación.

#### Eliminación actual de clientes

La operación `deleteClient` elimina físicamente el cliente dentro de una transacción: copia los nombres actuales a los snapshots `client_name` y `contact_name` en `quotes` y `sales` para preservar la lectura histórica, revoca en `auth_sessions` todas las sesiones `portal` asociadas a los contactos de ese `clientId` (notificando y desconectando sockets activos) y ejecuta `DELETE` sobre `clients`.

Aunque la tabla `clients` contiene `is_deleted` y existe una migración de soft delete, la acción actual no usa esa marca. Esta diferencia debe considerarse antes de cambiar el comportamiento.

### 4.4 Contactos

Los contactos se administran desde el detalle del cliente.

Funciones principales:

- Crear, editar y buscar contactos.
- Importar contactos en lote y adaptar la vista a las columnas del archivo importado (`CONTACT_HIDDEN_FIELDS` excluye `id`, `client_id`, timestamps, `portal_password_hash` e `is_deleted`; con una vista Excel activa, las dos columnas principales de cabecera —priorizando `full_name`— y el formulario de edición se limitan a las columnas del Excel, conservando las columnas adicionales de MySQL en el panel expandible).
- Exportar la tabla a PDF o Excel.
- Habilitar o revocar acceso al portal (con seguimiento automático del correo de bienvenida en `ManagePortalModal`).
- Administrar credenciales y datos de contacto.
- Asignar productos o servicios, actualizar fechas de vigencia (`updateContactProductDates`) o retirar asignaciones (`deleteContactProduct`).
- Mostrar por separado contactos activos y deshabilitados.

#### Deshabilitación de contactos

La acción expuesta como `deleteContact` no elimina el registro físico. Dentro de una transacción copia `contact_name` a los snapshots de `quotes` y `sales`, ejecuta:

```sql
UPDATE client_contacts
SET is_active = 0, has_portal_access = 0
WHERE id = ?;
```

y revoca inmediatamente las sesiones `portal` activas del contacto en `auth_sessions` junto con sus sockets de soporte. El contacto permanece en MySQL y pasa a la sección de deshabilitados.

### 4.5 Productos y categorías

Rutas:

- `/productos`: catálogo agrupado y exportaciones.
- `/productos/:id`: detalle, precio e historial.
- `/registrar-productos`: alta de productos y administración de categorías.

Cada producto puede contener:

- Folio.
- Nombre y categoría.
- Tipo comercial (`PRODUCT` o `SERVICE`).
- Precio actual.
- Límite o cantidad de usuarios.
- Descripción.
- Cliente asociado, cuando aplica.
- Versión e historial de cambios.

En `/productos`, `groupProductsByName` agrupa variantes que comparten el mismo nombre comercial y abre `FolioSelectionModal` cuando existen varios folios o versiones para abrir o inspeccionar la variante deseada. Los cambios de precio se registran en `product_price_history`. Las actualizaciones descriptivas se registran en `product_update_history` con versión, tipo de cambio y resumen.

La eliminación de una categoría debe considerar las referencias del catálogo. No se debe convertir una categoría en texto libre desde una sola pantalla sin revisar el contrato GraphQL y la persistencia.

### 4.6 Creación de cotizaciones

Ruta: `/cotizaciones/nueva`.

Flujo normal:

1. Seleccionar cliente (o recibir cliente, contacto y productos precargados mediante parámetros de consulta en la URL).
2. Seleccionar contacto cuando corresponda.
3. Buscar productos del catálogo; `groupQuoteProductResults` y `QuoteProductVariantSelect` agrupan resultados homónimos para elegir el folio o variante exacta.
4. Agregar partidas y cantidades.
5. Ajustar descuentos permitidos.
6. Revisar subtotales y total.
7. Guardar o generar la cotización.
8. Enviar por correo o habilitarla en el portal.

La pantalla está dividida en controlador, componentes de búsqueda, tabla de partidas, modales y vista generada. Los borradores pueden persistirse mediante `form_drafts` para recuperar trabajo no finalizado.

#### Reglas de precios

Las reglas compartidas de cálculo comercial e IVA (16%) viven en `shared/quotePricingRules.js`, mientras los helpers de partidas y borradores del frontend están en `frontend/src/features/quotes/domain/` (`shared/validation.js` valida únicamente fortaleza de contraseñas). El backend vuelve a obtener los productos y recalcula los importes; nunca debe aceptar como verdad final un total calculado únicamente por el navegador.

`quote_items` conserva por partida:

- Producto.
- Cantidad.
- Precio base.
- Precio unitario aplicado.
- Descuento.
- Total.

### 4.7 Historial, cotizaciones aceptadas y detalle de cotizaciones

Rutas:

- `/cotizaciones/historial`: listado general y seguimiento de estados.
- `/cotizaciones/aceptadas` (`AcceptedSales`, hacia donde también redirige la ruta heredada `/polizas`): bandeja de cotizaciones aceptadas con filtros y `SaleSummaryModal` para seleccionar partidas no vendidas y generar ventas totales o parciales.
- `/cotizaciones/:id`: vista completa de la cotización.

Estados persistidos:

| Estado | Uso |
| --- | --- |
| `PENDIENTE` | Cotización creada y aún no respondida |
| `ENVIADA` | Disponible para el contacto o enviada por el flujo comercial |
| `ACEPTADA` | Aceptada por el contacto |
| `RECHAZADA` | Rechazada por el contacto o backoffice |
| `SOLICITADA` | Solicitud iniciada desde el portal |

Desde `/cotizaciones/:id` se puede generar el PDF comercial (Puppeteer en backend), exportar el documento en formato Microsoft Word (`.doc` mediante `useQuotePdf.js`), enviar correo con seguimiento automático de la cola (`waitForEmailDelivery`), cambiar disponibilidad en portal y actualizar el estado según las reglas del flujo.

### 4.8 Solicitudes provenientes del portal

Una solicitud del portal se registra como cotización `SOLICITADA` con `is_contact_requested = 1`. El backoffice puede consultar el conteo pendiente y las notificaciones no leídas.

Al resolver una solicitud, el caso de uso transforma la selección del contacto en una cotización comercial completa, confirma en la misma transacción la intención en `email_outbox` para que el worker renderice el PDF y despache el correo de forma asíncrona, y actualiza su estado. Las notificaciones pueden marcarse como leídas (`markQuoteNotificationRead`) o descartarse individual o masivamente (`dismissQuoteNotification`, `dismissAllQuoteNotifications`) sin borrar el documento comercial.

### 4.9 Servicios asignados

En el modelo de datos, `contact_products` es la relación principal con el contacto. Los servicios asignados se registran además en `services` y se consultan desde el detalle del cliente y el portal del contacto.

Las fechas, licencia y estado de la asignación se actualizan mediante operaciones específicas (`updateContactProductDates`); al eliminar la asignación (`deleteContactProduct` o `deletePortalContactProduct`), se borra físicamente la fila en `contact_products` y MySQL elimina en cascada el registro vinculado en `services`.

### 4.10 Ventas

Rutas:

- `/ventas`.
- `/ventas/:id`.

Una cotización aceptada puede originar una o varias ventas parciales (desde `/cotizaciones/aceptadas` o el detalle). Cada creación selecciona `quote_item_ids` todavía no vendidos; el backend impide reutilizar una partida y la copia a `sale_items`, conservando referencias a la cotización, cliente, contacto y usuario.

Funciones principales:

- Crear una venta desde una cotización.
- Consultar lista paginada (`salesPage`, `salesFacets`) y detalle.
- Enviar la venta por correo con seguimiento automático del recibo (`waitForEmailDelivery`).
- Habilitar o retirar su visibilidad en el portal.
- Exportar el listado (PDF/Excel verificados por huella) o el detalle documental (PDF visual y Word `.doc`).
- Eliminarla desde el backoffice.

La eliminación del backoffice es física: primero elimina `sale_items` y después `sales`. La eliminación desde el portal es lógica y solamente establece `is_deleted_portal = 1` para el contacto propietario.

### 4.11 Soporte

Ruta: `/soporte`.

El centro de soporte permite:

- Consultar la cola de conversaciones.
- Tomar una conversación como agente.
- Intercambiar mensajes en tiempo real.
- Mostrar indicadores de escritura y presencia.
- Recuperar historial paginado.
- Cerrar una conversación.

Los mensajes no se pueden eliminar mediante Socket.IO. Cerrar un chat conserva el historial y agrega eventos de sistema.

### 4.12 Registro de usuarios y roles

- `/register` permite registrar usuarios internos tras validar la contraseña maestra (`MasterPasswordGate`).
- `/roles` administra roles mediante acceso protegido por `RolesAccessGate`.

Las mutaciones de usuarios y roles se autorizan en el servidor mediante `requireUserManagementAccess`, que acepta una sesión `ADMIN` válida o un permiso `masterGrant` vigente (15 minutos). Un mensaje `No autenticado` o `No autorizado` indica que la petición GraphQL no presentó ni sesión administrativa válida ni permiso maestro vigente.

## 5. Manual del portal de contactos

### 5.1 Acceso

Ruta: `/portal/login`.

El contacto debe cumplir simultáneamente:

- Existir en `client_contacts`.
- Estar activo.
- Tener `has_portal_access = 1`.
- Presentar credenciales válidas.

La sesión del portal usa su propia cookie `HttpOnly` (`bc_portal_session`, separada de `bc_admin_session`) con el encabezado `X-Session-Kind: portal` y token CSRF en memoria. El frontend no guarda tokens en `sessionStorage` ni `localStorage`.

### 5.2 Panel ("Mis Servicios")

Rutas: `/portal` (redirige automáticamente a `/portal/dashboard`) y `/portal/dashboard`.

El panel presenta la vista `"Mis Servicios"` junto con accesos a cotizaciones, ventas, catálogo y soporte. Todos los recursos están acotados al `contactId` asociado a la sesión activa en `auth_sessions`. Cuando un contacto posee múltiples instancias de un mismo servicio, `groupServicesByName` las agrupa en una tarjeta y permite abrir un modal con el desglose de licencias, vigencias y acciones (incluida la baja física de una asignación propia mediante `deletePortalContactProduct`).

### 5.3 Cotizaciones

Rutas:

- `/portal/quotes` (admite filtro por query string `?filter=recent` frente a `?filter=older`).
- `/portal/quotes/:id`.

El contacto puede:

- Consultar cotizaciones enviadas a su portal filtrando recientes o anteriores.
- Abrir el detalle.
- Aceptar una cotización `ENVIADA`.
- Rechazarla.
- Eliminarla solamente de su vista.
- Crear una solicitud de cotización o editar una solicitud todavía en estado `SOLICITADA` mediante `EditQuoteModal`.

Aceptar una cotización registra la respuesta del portal. La creación de la venta continúa siendo una operación explícita del backoffice.

La eliminación desde el portal no borra `quotes` ni `quote_items`: marca `is_deleted_portal = 1`. La cotización sigue disponible para el backoffice salvo que éste ejecute su propia eliminación.

### 5.4 Ventas

Rutas:

- `/portal/sales`.
- `/portal/sales/:id`.

`/portal/sales` usa paginación en servidor (`salesPage`) y muestra únicamente ventas asignadas al contacto, habilitadas para portal y no marcadas como eliminadas por ese contacto. Desde `/portal/sales/:id` el contacto puede consultar partidas y exportar el comprobante a PDF o Microsoft Word (`.doc`).

`deletePortalSale` establece `is_deleted_portal = 1`; no elimina la venta de MySQL y no la oculta al administrador. Si el backoffice ejecuta `deleteSale`, la venta y sus partidas se eliminan físicamente.

### 5.5 Catálogo

Ruta: `/portal/catalog`.

El catálogo muestra productos disponibles para portal, agrupando variantes homónimas con `groupProductsByName` y mostrando `FolioSelectionModal` cuando un producto cuenta con varios folios o versiones. El contacto puede seleccionar productos para iniciar una solicitud; la disponibilidad visual no sustituye las validaciones de existencia y precio del backend.

### 5.6 Soporte

Ruta: `/portal/support`.

El contacto puede crear o reanudar una conversación abierta, enviar mensajes, ver el historial, cerrar el chat y calificar la atención.

El gateway de Socket.IO (`chat.auth.js` y `chat.access.js`) valida el `Origin` y la cookie `HttpOnly` durante el handshake (rechazando tokens en `auth.token`), revalida la sesión en cada paquete entrante (`socket.use`), comprueba que `contactId` y `conversationId` pertenezcan al contacto conectado y desconecta inmediatamente sesiones revocadas o vencidas.

### 5.7 Ajustes y recuperación

Rutas:

- `/portal/settings`.
- `/portal/forgot-password`.
- `/portal/reset-password`.

En `/portal/settings`, el cambio de contraseña exige la contraseña actual, valida una longitud mínima de 6 caracteres para la nueva clave, protege contra cambios concurrentes comparando el hash anterior y coordina el cierre esperado de la sesión (`expectedRevocation`) tras revocar la sesión del portal en el servidor, sin afectar una sesión independiente del backoffice. La recuperación genera un token temporal de propósito restringido (vigencia de 15 minutos, de un solo uso tras actualizar la contraseña e inutilizable para iniciar sesión) y encola el correo mediante la outbox cifrada (`email_outbox`). El envío real depende de una configuración SMTP válida y de que el worker esté activo (`EMAIL_WORKER_ENABLED=true`).

## 6. Ciclo comercial completo

```mermaid
stateDiagram-v2
  [*] --> Catalogo
  Catalogo --> Cotizacion: Backoffice crea
  Catalogo --> Solicitud: Contacto solicita
  Solicitud --> Cotizacion: Backoffice resuelve
  Cotizacion --> Enviada: Correo o portal
  Enviada --> Aceptada: Contacto acepta
  Enviada --> Rechazada: Contacto rechaza
  Aceptada --> Venta: Backoffice genera
  Venta --> Asignacion: Producto o servicio asignado
  Asignacion --> Soporte: Atención posterior
```

### Flujo de datos

1. El catálogo define productos, tipos, precios y categorías.
2. Una cotización conserva una fotografía comercial en sus partidas.
3. El portal puede responder solamente documentos asignados a su contacto.
4. Una o varias ventas copian las partidas aceptadas seleccionadas; una partida no puede venderse dos veces.
5. Las asignaciones registran licencia, vigencia y estado operativo.
6. El soporte conserva conversaciones y mensajes independientemente del documento comercial.

### Invariantes importantes

- El backend recalcula y valida importes.
- Una cotización con venta asociada no puede eliminarse físicamente.
- El portal solamente opera recursos del contacto autenticado.
- Ocultar un recurso en el portal no equivale a eliminarlo del backoffice.
- Las partidas se eliminan junto con su documento cuando la eliminación administrativa es física.
- Los nombres snapshot permiten leer históricos aun cuando cambien o desaparezcan relaciones.

## 7. Reglas de eliminación y conservación

Las acciones llamadas "eliminar" no tienen la misma semántica. Esta tabla es el contrato actual:

| Recurso y actor | Comportamiento | Persistencia |
| --- | --- | --- |
| Contacto desde backoffice (`deleteContact`) | Copia snapshot `contact_name` en `quotes`/`sales`, deshabilita y revoca sesiones/sockets `portal` | Conserva `client_contacts` (`is_active = 0`, `has_portal_access = 0`) y revoca `auth_sessions` del contacto |
| Cliente desde backoffice (`deleteClient`) | Copia snapshots `client_name` y `contact_name` en `quotes`/`sales`, revoca sesiones/sockets `portal` de sus contactos y elimina | Borra `clients` físicamente y revoca `auth_sessions` asociadas al `clientId` |
| Cotización desde backoffice (`deleteQuote`) | Borra partidas y cabecera si no existe venta | Elimina `quote_items` y `quotes` |
| Cotización desde portal (`deletePortalQuote`) | La oculta solamente al contacto | Cambia `quotes.is_deleted_portal` a `1` |
| Venta desde backoffice (`deleteSale`) | Borra partidas y cabecera | Elimina `sale_items` y `sales` |
| Venta desde portal (`deletePortalSale`) | La oculta solamente al contacto propietario | Cambia `sales.is_deleted_portal` a `1` |
| Asignación de contacto (`deleteContactProduct` / `deletePortalContactProduct`) | Elimina físicamente la relación autorizada | Borra `contact_products` y en cascada el registro en `services` (`ON DELETE CASCADE`) |
| Mensaje de soporte | No está permitido eliminarlo | Conserva historial |

> [!WARNING]
> Antes de modificar una operación de eliminación, revisa interfaz, resolver, acción, repositorio, claves foráneas y pruebas. Cambiar solamente el botón o solamente el SQL produce comportamientos inconsistentes.

## 8. Arquitectura actual

### 8.1 Clasificación honesta

Business Control es un **monolito modular en transición**. No es una implementación completa de Clean Architecture ni de arquitectura hexagonal.

El repositorio ya contiene:

- Módulos por dominio en backend.
- Casos de uso y dominio explícitos en seis módulos comerciales.
- Repositorios de persistencia.
- Políticas de acceso.
- Componentes, controladores y hooks especializados en frontend.
- Reglas puras compartidas.

También conserva:

- Carpetas horizontales.
- Acciones y servicios con responsabilidades superpuestas.
- Acceso SQL directo en algunos casos de uso.
- Contratos distribuidos entre GraphQL, REST y componentes.

La dirección adecuada es continuar la modularización por flujo sin reescribir todo el producto.

### 8.2 Dependencias principales

```text
Frontend page/view
  -> controller o hook
  -> actionsAPI / cliente HTTP
  -> GraphQL o REST
  -> resolver o route
  -> acción / caso de uso
  -> repositorio o servicio de infraestructura
  -> MySQL / SMTP / PDF / Socket.IO
```

### 8.3 Fronteras existentes

| Frontera | Responsabilidad |
| --- | --- |
| `frontend/src/pages` | Composición de pantallas y flujos |
| `frontend/src/actionsAPI` | Operaciones remotas |
| `frontend/src/features` | Dominio frontend extraído gradualmente (`quotes/domain/`) |
| `backend/src/graphql` | Contrato GraphQL, resolvers, políticas y DataLoaders |
| `backend/src/modules` | Acciones y casos de uso por dominio |
| `backend/src/repositories` | SQL y persistencia |
| `backend/src/services` | Correo, PDF, Excel e integración especializada |
| `shared` | Reglas puras que deben coincidir en ambos lados |

### 8.4 Flujo de una petición GraphQL

1. Express recibe la petición; `authMiddleware` valida la cookie `HttpOnly` según `X-Session-Kind` (`admin` o `portal`) contra `auth_sessions` y `credential_binding`.
2. Para escrituras, `createCsrfMiddleware` verifica `Origin` y `X-CSRF-Token` con comparación en tiempo constante.
3. `graphqlDocumentGuard()` rechaza documentos mayores a 64 KB (HTTP 413).
4. Apollo deshabilita batching HTTP, valida profundidad máxima de 10 (`depthLimit(10)`) y aplica `queryBudgetPlugin()` (costo estático de AST y límites en ejecución de campos, listas y tamaño de respuesta).
5. El contexto expone `user`, `session`, `clientIp` y DataLoaders por petición.
6. El resolver aplica autenticación, roles, políticas de acceso y, en mutaciones de acceso, contadores compartidos de `authAttemptLimiter`.
7. La acción o caso de uso ejecuta reglas de negocio.
8. El repositorio consulta MySQL mediante el pool acotado (`boundedPool.js`).
9. Apollo serializa la respuesta o un error con código estable.

### 8.5 Flujo REST

REST cubre dos necesidades concretas:

- **Clientes y contactos dinámicos** (`/api/clients`, `/api/contacts`): permiten columnas creadas en tiempo de ejecución vía `ALTER TABLE` e importaciones masivas desde Excel/Drive. Aplican `requireBackofficeRole` (`ADMIN` y `VENTAS`), sesión `HttpOnly` y CSRF.
- **Ciclo HTTP de sesión y salud** (`/auth/session`, `/auth/csrf`, `/auth/logout`, `/health`): hidratación de sesión, emisión de cookies preauth CSRF, cierre/revocación y comprobación básica del servidor.

GraphQL y REST no deben implementar reglas comerciales contradictorias. Cuando ambos expongan el mismo caso, deben converger en una acción o servicio común.

## 9. Estructura del repositorio

```text
business-control/
|-- frontend/
|   |-- src/actionsAPI/        # GraphQL, REST y clientes HTTP
|   |-- src/components/        # UI, layout y gates de acceso
|   |-- src/context/           # Autenticación, tema y notificaciones
|   |-- src/features/          # Dominio frontend extraído (partidas y borradores en quotes/domain/)
|   |-- src/hooks/             # Hooks transversales
|   |-- src/pages/auth/        # Login, registro y roles
|   |-- src/pages/home/        # Backoffice
|   |-- src/pages/portal/      # Portal de contactos
|   |-- src/services/          # Sesión en memoria, transporte HTTP, CSRF, caché y notificaciones
|   |-- src/utils/             # PDF, Excel, formato, GraphQL y sockets
|   |-- src/routes.jsx         # Mapa de navegación
|   `-- nginx.conf             # Proxy inverso same-origin para Docker
|-- backend/
|   |-- src/chat/              # Gateway, auth por paquete, acceso, handlers y persistencia de soporte
|   |-- src/config/            # Entorno, bounded pool MySQL y métricas DB
|   |-- src/diagnostics/       # Diagnóstico SQL opt-in (dbPerformance.js)
|   |-- src/errors/            # Errores de aplicación y correo
|   |-- src/graphql/           # Schema, resolvers, políticas, DataLoaders y Query Budget
|   |-- src/middlewares/       # Autenticación de sesiones y autorización REST
|   |-- src/migrations/        # Ejecutor verificable de migraciones SQL
|   |-- src/modules/           # Casos de uso y dominio por módulo
|   |-- src/repositories/      # Persistencia MySQL parametrizada
|   |-- src/routes/            # REST dinámico
|   |-- src/security/          # Sesiones MySQL, CSRF, rate limiter y proxies confiables
|   |-- src/server/            # Construcción de Express 5 y Apollo 5
|   |-- src/services/          # Email Outbox, cola PDF, Excel dinámico y fulfillment
|   |-- src/utils/             # JWT de propósito restringido, password, logger y utilidades
|   `-- sql/                   # Baseline, migraciones (001–029) y seeds
|-- shared/                    # quotePricingRules (precios/IVA), salesSummary y validation (contraseñas)
|-- tests/e2e/                 # Playwright y arranque de entorno real
|-- docs/                      # Manual y guías de seguridad, correo, PDF y rendimiento
|-- .github/workflows/         # Quality Gate
|-- docker-compose.yml
|-- playwright.config.js
|-- vitest.config.js
|-- pnpm-workspace.yaml
`-- package.json
```

## 10. Frontend

### 10.1 Arranque

`frontend/src/main.jsx` monta la aplicación. `frontend/src/routes.jsx` declara rutas, lazy loading, metadata, tema, error boundary y controles de acceso.

### 10.2 Estado y sesión

| Área | Mecanismo |
| --- | --- |
| Sesión backoffice | `AuthContext`, `session.js` (memoria RAM), cookie `HttpOnly` `bc_admin_session`, `BroadcastChannel` y `Web Locks` |
| Sesión portal | `PortalLayout`, `session.js` (slot `portal` separado), cookie `HttpOnly` `bc_portal_session` |
| Caché de servidor | `TanStack Query` v5 con claves aisladas por `sessionId` (`sessionQueryCache.js`) |
| Tema | IIFE previa al primer pintado en `frontend/index.html` + `ThemeContext` (`theme` en backoffice y `portal_theme` en `/portal*`, predeterminado `"dark"`, sincronización entre pestañas con `storage` y `View Transitions` respetando `prefers-reduced-motion`) |
| Notificaciones | `NotificationContext` (polling pausado en pestaña oculta y deduplicado) y `notificationService` |
| Borradores | `usePersistedFormDraft` (espejo local + persistencia remota GraphQL en `form_drafts`) |

### 10.3 Clientes HTTP

`createApiClient` centraliza el cliente Axios con `withCredentials: true`, `X-Session-Kind`, inyección automática de `X-CSRF-Token` bajo `Web Locks` y timeout máximo de 60 segundos sin reintentar escrituras. Expone `axiosClient` (adaptable por ruta), `adminAxiosClient` (fijo al backoffice) y `portalAxiosClient` (fijo al portal).

Las operaciones por dominio viven en `actionsAPI`:

- `auth.api.js`
- `clients.api.js`
- `contacts.api.js`
- `email.api.js`
- `products.api.js`
- `quotes.api.js`
- `sales.api.js`
- `portal.api.js`
- `roles.api.js`
- `formDrafts.api.js`

### 10.4 Patrón de pantallas

Las áreas que ya fueron divididas siguen este patrón:

```text
Página pequeña
  -> controlador/hook
  -> vista
  -> tabla, toolbar, modales y helpers
```

Ejemplos: clientes, detalle de cliente, productos, creación de cotización, historial, cotizaciones aceptadas, listado de ventas, servicios y módulos del portal.

Una ampliación debe continuar este patrón cuando una página empiece a mezclar carga de datos, estado, eventos, modales y renderizado.

### 10.5 PDF, Excel y Word

- `frontend/src/utils/pdfTableExport.js` genera reportes tabulares con jsPDF y AutoTable.
- `frontend/src/utils/excelExport.js` crea libros con ExcelJS y calcula anchos para evitar colisiones.
- SheetJS (`xlsx`) se carga bajo demanda en flujos de importación.
- `frontend/src/pages/home/sales/saleExport.js` exporta el detalle de ventas a PDF visual (`exportSalePdf`, con `html2canvas` + `jsPDF`) y a documento Microsoft Word (`.doc`).
- `useQuotePdf.js` descarga el PDF comercial generado en backend (Puppeteer detrás de una cola acotada) y también exporta el detalle de cotización a Microsoft Word (`.doc`).

Los reportes tabulares (`pdfTableExport.js`, `excelExport.js`), los documentos Word (`.doc`) y los PDFs comerciales renderizados por Puppeteer utilizan plantillas propias independientes del tema claro/oscuro y deben recibir datos normalizados sin truncamiento visual. En cambio, `exportSalePdf` captura con `html2canvas` el nodo DOM vivo de la vista previa de venta, por lo que conserva las clases `dark:*` activas cuando se invoca en modo oscuro.

## 11. Backend

### 11.1 Secuencia de arranque

`backend/src/index.js` ejecuta esta secuencia:

1. Carga variables de entorno.
2. Valida configuración obligatoria (`validateEnv()`).
3. Ejecuta migraciones verificables si `RUN_MIGRATIONS=true`.
4. Crea Express con Helmet, HSTS, CORS estricto, JSON, sesiones `HttpOnly`, protección CSRF y rutas REST (`/auth/*`, `/api/*`, `/health`).
5. Selecciona HTTP o HTTPS.
6. Inicia Apollo Server 5 y monta `/graphql` detrás de `graphqlDocumentGuard()` y `queryBudgetPlugin()`.
7. Inicializa Socket.IO con autenticación por cookie y observador de revocaciones.
8. Inicia el worker de `email_outbox` cuando `EMAIL_WORKER_ENABLED=true`.
9. Escucha en `PORT` y registra apagado elegante en `SIGTERM`/`SIGINT`.

En producción, el backend se niega a iniciar sobre HTTP plano salvo que exista TLS directo o `ALLOW_UNSECURE_HTTP=true` detrás de un proxy que termine HTTPS.

### 11.2 GraphQL

El schema está en `backend/src/graphql/schema.graphql`. Los resolvers se separan por query, mutation y tipos.

Las políticas `quoteAccess.policy.js` y `saleAccess.policy.js` limitan recursos del portal. Los DataLoaders (`createLoaders.js`) reducen lecturas repetidas de usuarios, clientes, contactos, servicios, productos, partidas, cotizaciones y ventas dentro de una petición.

La introspección está deshabilitada cuando `NODE_ENV=production`, el batching HTTP está desactivado y `queryBudgetPlugin()` limita costo, profundidad (10), tamaño de documento (64 KB), operaciones pesadas por petición y tamaño de respuesta (12 MB).

### 11.3 Módulos

| Módulo | Responsabilidad |
| --- | --- |
| `clients` | Alta, edición, consulta y eliminación de clientes con revocación de sesiones |
| `contacts` | Contactos, acceso al portal y asignaciones |
| `drafts` | Borradores persistentes de formularios |
| `services` | Asignaciones de servicios y vigencias |
| `products` | Catálogo, precio, historial y categorías |
| `quotes` | Solicitudes, cotizaciones, estados, PDF, correo y portal |
| `sales` | Creación, listado paginado por snapshot (`salesPage.js`), correo, portal y eliminación de ventas |
| `users` | Usuarios, login, recuperación del portal y roles |

Seis módulos principales operan estructurados por capas bajo raíces de composición (`*Actions.js`): `products`, `quotes` y `sales` separan `application/`, `domain/` e `infrastructure/`, mientras que `clients`, `contacts` y `services` separan `application/` y `domain/` delegando la persistencia directamente en `repositories/`. Los módulos `users` y `drafts` conservan una estructura plana.

### 11.4 Repositorios y pool acotado

Los repositorios contienen SQL parametrizado y transformaciones de persistencia sobre un pool acotado (`boundedPool.js`: límite de conexiones `10`, cola de espera `50`, timeout de adquisición `3s` y protección contra doble liberación). Las operaciones de varias tablas deben usar una conexión y una transacción comunes.

Reglas mínimas:

- No interpolar valores del usuario en SQL.
- Liberar conexiones en `finally`.
- Confirmar o revertir transacciones de forma explícita.
- Mantener las partidas y cabeceras consistentes.
- Aplicar paginación en listados crecientes.

### 11.5 Servicios especializados

| Servicio | Función |
| --- | --- |
| `quotePricing.service.js` | Validación y cálculo autoritativo de precios (usa `shared/quotePricingRules.js`) |
| `services/pdf/` (`pdfWorkQueue.js`, `pdfRenderer.js`) | Cola acotada (2 activos, 8 en espera) y render reutilizable de Chromium con limpieza `SIGKILL` |
| `quotePdfTemplate.service.js` | Plantilla HTML de cotización |
| `services/email/` (`outbox.js`, `worker.js`, `outboxCrypto.js`) | Cola MySQL cifrada de correo, deduplicación por intención y reconciliación SMTP |
| `emailValidator.service.js` | Validación externa de direcciones (ZeroBounce) |
| `excelParser.service.js` y `columnMapper.service.js` | Lectura de hojas importadas y mapeo de encabezados |
| `clientsDynamic.service.js` | Datos y columnas dinámicas de clientes |
| `contactsDynamic.service.js` | Datos y columnas dinámicas de contactos |
| `productFulfillmentRegistry.service.js` | Registro de cumplimiento por tipo (`SERVICE` -> `services`) |

## 12. API e integraciones

### 12.1 Queries GraphQL

| Dominio | Operaciones principales |
| --- | --- |
| Sesión | `me`, `roles` |
| Borradores | `formDraft` |
| Clientes | `clients`, `client`, `searchClients` |
| Contactos | `contactsByClient`, `contact` |
| Productos | `products`, `portalProducts`, `product`, `searchProducts`, `productCategories` |
| Asignaciones | `services` |
| Cotizaciones | `quotes`, `quote`, `quotesByClient`, `pendingQuoteRequestsCount`, `unreadQuoteRequests`, `generateQuotePdf` |
| Ventas | `sales`, `salesPage`, `salesFacets`, `sale` |
| Correo | `emailDelivery`, `portalAccessEmailDelivery` |

### 12.2 Mutaciones GraphQL

| Dominio | Operaciones principales |
| --- | --- |
| Autenticación | `login`, `loginContact`, `registerUser`, `verifyMasterPassword`, `createMasterGrant` |
| Clientes | Crear, carga masiva, actualizar y eliminar |
| Contactos | Crear, carga masiva, actualizar, deshabilitar, asignar productos, `updateContactProductDates` y `deleteContactProduct` |
| Productos | Crear, actualizar, eliminar, cambiar precio y limpiar historial |
| Categorías | Crear, asignar tipo y eliminar |
| Cotizaciones | Crear, resolver solicitud, registrar, enviar, publicar, responder, actualizar estado, eliminar, `markQuoteNotificationRead`, `dismissQuoteNotification` y `dismissAllQuoteNotifications` |
| Ventas | Crear desde cotización, enviar, publicar y eliminar |
| Portal | Solicitar cotización, ocultar cotización o venta, `deletePortalContactProduct`, cambiar y recuperar contraseña |
| Borradores | Guardar y eliminar |
| Roles | Crear y eliminar |

Consulta el contrato exacto en [`backend/src/graphql/schema.graphql`](../backend/src/graphql/schema.graphql).

### 12.3 REST

Las rutas REST se montan bajo `/api/clients`, `/api/contacts`, `/auth/*` y `/health`:

| Método y ruta | Uso |
| --- | --- |
| `GET /auth/session` | Hidrata sesión actual y emite cookie preauth CSRF si no hay sesión |
| `GET /auth/csrf` | Obtiene token CSRF para el ámbito indicado (`X-Session-Kind`) |
| `POST /auth/logout` / `DELETE /auth/logout` | Revoca sesión en MySQL, desconecta sockets y limpia cookies |
| `GET /health` | Estado básico del servidor Express |
| `GET /api/clients/dynamic` | Lista de clientes con columnas dinámicas |
| `PUT /api/clients/:id/dynamic` | Actualización dinámica |
| `POST /api/clients/import-drive` | Importación desde una fuente descargable |
| `POST /api/clients/import-local-base64` | Importación local codificada |
| `GET /api/contacts/client/:clientId/dynamic` | Contactos dinámicos del cliente indicado |
| `PUT /api/contacts/:id/dynamic` | Actualización dinámica de contacto |
| `POST /api/contacts/import-drive` | Importación de contactos |

Las rutas bajo `/api/clients` y `/api/contacts` requieren sesión `HttpOnly` de backoffice (con rol `ADMIN` o `VENTAS`) y token CSRF en escrituras.

### 12.4 Socket.IO

Eventos principales:

| Grupo | Eventos |
| --- | --- |
| Conversación | `conversation:start`, `conversation:join`, `conversation:close`, `conversation:rate` |
| Agente | `conversation:take`, `queue:list` |
| Mensajes | `message:send`, `messages:history`, `messages:seen` |
| Escritura | `typing:start`, `typing:stop` |

`message:delete` responde con error de forma intencional porque el historial se conserva. Ante revocación o expiración de sesión, el servidor emite `session:revoked` y desconecta el socket.

### 12.5 Correo y validación

Los correos de cotizaciones, ventas, bienvenida y recuperación del portal se persisten cifrados en `email_outbox` con intenciones idempotentes (`email_outbox_intents`) y son procesados por un worker sobre Nodemailer/SMTP. ZeroBounce valida direcciones cuando el flujo lo requiere. Consulta [EMAIL_DELIVERY.md](EMAIL_DELIVERY.md).

En producción, `validateEnv()` exige:

- `JWT_SECRET` seguro y `SESSION_CSRF_SECRET` (o respaldo `JWT_SECRET`) de al menos 32 caracteres.
- `EMAIL_OUTBOX_KEY` de exactamente 64 caracteres hexadecimales.
- `MASTER_PASSWORD`.
- `ZERO_BOUNCE_API_KEY` (o `ZEROBOUNCE_API_KEY`).
- `SMTP_USER` y `SMTP_PASS`.

Por lo tanto, ZeroBounce, `EMAIL_OUTBOX_KEY` y las credenciales SMTP son obligatorias para iniciar el backend en producción.

## 13. Base de datos

### 13.1 Grupos de tablas

La base de datos cuenta con **24 tablas activas** tras aplicar las migraciones `001`–`029` (23 tablas de negocio y seguridad más `schema_migrations`):

| Área | Tablas |
| --- | --- |
| Identidad y sesiones | `roles`, `users`, `auth_sessions`, `auth_attempt_windows` |
| Formularios | `form_drafts` |
| Clientes | `clients`, `clients_column_meta`, `client_contacts` |
| Catálogo | `products`, `product_categories`, `product_price_history`, `product_update_history` |
| Asignaciones | `client_products`, `contact_products`, `services` |
| Cotizaciones | `quotes`, `quote_items` |
| Ventas | `sales`, `sale_items` |
| Correo saliente | `email_outbox`, `email_outbox_intents` |
| Soporte | `support_conversations`, `support_messages` |
| Control de esquema | `schema_migrations` |

> [!NOTE]
> El módulo histórico de pólizas (`policies` / `POLICY`) fue eliminado en la migración `025_remove_business_policies.sql`.

### 13.2 Relaciones principales

```mermaid
erDiagram
  CLIENTS ||--o{ CLIENT_CONTACTS : contiene
  CLIENTS ||--o{ QUOTES : recibe
  CLIENT_CONTACTS ||--o{ QUOTES : destinatario
  QUOTES ||--|{ QUOTE_ITEMS : contiene
  PRODUCTS ||--o{ QUOTE_ITEMS : cotizado
  QUOTES ||--o{ SALES : origina
  SALES ||--|{ SALE_ITEMS : contiene
  CLIENT_CONTACTS ||--o{ CONTACT_PRODUCTS : posee
  PRODUCTS ||--o{ CONTACT_PRODUCTS : asignado
  CONTACT_PRODUCTS ||--o| SERVICES : materializa
  CLIENT_CONTACTS ||--o{ SUPPORT_CONVERSATIONS : inicia
  SUPPORT_CONVERSATIONS ||--o{ SUPPORT_MESSAGES : contiene
```

### 13.3 Baseline y migraciones

- `backend/sql/baseline.sql` crea el esquema inicial (con columnas `client_id INT NULL` alineadas a `ON DELETE SET NULL` en `services`, `quotes` y `sales`).
- `backend/sql/migrations/` contiene migraciones versionadas `001` a `029`.
- `schema_migrations` registra cada archivo aplicado junto con su `checksum` SHA-256, estado (`running`, `applied`, `failed`) y `failed_statement`.
- `pnpm --dir backend migrate` adquiere un `GET_LOCK` en MySQL, verifica checksums de migraciones previas, detiene archivos modificados o intentos incompletos y ejecuta solo los pendientes.
- `RUN_MIGRATIONS=true` ejecuta el mismo proceso al arrancar el backend.

> [!IMPORTANT]
> MySQL confirma implícitamente sentencias DDL como `DROP TABLE`. Antes de aplicar migraciones en una instalación existente con historial antiguo sin checksums, realiza respaldo y sigue el procedimiento de adopción explícita (`--adopt-legacy-checksums`) documentado en [DATABASE_MIGRATIONS.md](DATABASE_MIGRATIONS.md).

### 13.4 Seeds

`backend/sql/seeds.sql` contiene cuentas y datos de demostración. Úsalo solamente en entornos locales o de prueba. No documentes ni reutilices sus contraseñas como credenciales reales.

### 13.5 Cómo agregar una migración

1. Crea el siguiente archivo numerado en `backend/sql/migrations/`.
2. Escribe cambios idempotentes cuando sea razonable.
3. Revisa claves foráneas, nulabilidad y datos existentes.
4. Ejecuta la migración sobre una copia de prueba.
5. Ejecuta las pruebas de integración.
6. Verifica también una instalación desde baseline cuando el cambio afecte el esquema inicial.

No edites manualmente una base compartida para simular una migración aplicada.

## 14. Instalación y ejecución

### 14.1 Requisitos

- Node.js 22 o superior.
- pnpm `11.1.1`.
- MySQL 8.
- Docker Desktop, si se usa Docker Compose.

### 14.2 Instalación de dependencias

Desde la raíz:

```bash
corepack enable
corepack prepare pnpm@11.1.1 --activate
pnpm install --frozen-lockfile
```

> [!NOTE]
> `pnpm-workspace.yaml` endurece la instalación de dependencias con `strictDepBuilds: true`, `minimumReleaseAge: 4320` minutos (72 horas desde publicación), `onlyBuiltDependencies: []` y bloqueo explícito en `allowBuilds` (`false` para `@apollo/protobufjs`, `core-js`, `esbuild` y `puppeteer`). Cualquier paquete nuevo que requiera scripts de compilación o tenga menos de 72 horas publicado exige revisión explícita en ese archivo.

### 14.3 Desarrollo local

Prepara los archivos:

PowerShell:

```powershell
Copy-Item backend/.env.example backend/.env
Copy-Item frontend/.env.example frontend/.env
```

Bash:

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

Configura MySQL y después inicia dos terminales:

```bash
pnpm dev:backend
```

```bash
pnpm dev:frontend
```

### 14.4 Docker Compose

Prepara el entorno:

PowerShell:

```powershell
Copy-Item .env.docker .env
```

Bash:

```bash
cp .env.docker .env
```

Revisa y sobrescribe los valores heredados de `.env.docker` antes de levantar los contenedores: la plantilla incluye placeholders y `VITE_API_URL=http://localhost:4000/graphql`, mientras `docker-compose.yml` arranca el backend con `NODE_ENV=production`. Por ello debes sustituir contraseñas y definir `JWT_SECRET`/`SESSION_CSRF_SECRET` (≥32 caracteres), `EMAIL_OUTBOX_KEY` (64 hex), `EMAIL_WORKER_ENABLED`, `PORTAL_URL`, `MASTER_PASSWORD`, `SMTP_USER`/`SMTP_PASS`, `ZEROBOUNCE_API_KEY` y ajustar `VITE_API_URL=/graphql` para operar en el mismo origen detrás de Nginx con cookies `SameSite=Strict`. Después ejecuta:

```bash
docker compose up -d --build
```

> [!IMPORTANT]
> Docker Compose está diseñado como entorno local/desarrollo y no como configuración endurecida de producción. Un volumen ya inicializado no vuelve a importar automáticamente `baseline.sql`; el backend ejecuta las migraciones pendientes al iniciar (`RUN_MIGRATIONS=true`).

Comandos operativos:

```bash
docker compose ps
docker compose logs -f backend
docker compose down
```

`docker compose down -v` elimina el volumen y todos los datos. No lo uses como comando rutinario.

### 14.5 Scripts de raíz y backend

| Comando | Resultado |
| --- | --- |
| `pnpm dev:frontend` | Vite en desarrollo |
| `pnpm dev:backend` | Backend con Nodemon |
| `pnpm --dir backend start` | Inicia el backend con `node src/index.js` (sin Nodemon) |
| `pnpm build` | Build del frontend |
| `pnpm lint` | ESLint del repositorio |
| `pnpm lint:fix` | Correcciones automáticas de ESLint |
| `pnpm test` | Pruebas compartidas, backend aislado y frontend (sin MySQL) |
| `pnpm test:unit` | Reglas compartidas y pruebas unitarias aisladas del backend |
| `pnpm test:frontend` | Vitest frontend |
| `pnpm test:frontend:watch` | Vitest frontend en modo watch |
| `pnpm test:integration` | Alias de `test:integration:db` |
| `pnpm test:integration:db` | Integración explícita contra MySQL desechable |
| `pnpm test:e2e` | Playwright |
| `pnpm test:e2e:ui` | Interfaz interactiva de Playwright |
| `pnpm test:e2e:demo` | Flujo `product-registration` en Chromium headed con trazas activas |
| `pnpm test:e2e:real` | Flujo E2E con backend y base desechable |
| `pnpm test:coverage` | Cobertura frontend |
| `pnpm test:ci` | Unitarias, frontend, backend aislado y build |
| `pnpm --dir backend migrate` | Aplica migraciones SQL pendientes con bloqueo y checksums |
| `pnpm --dir backend email:verify` | Verifica estado y reconciliación de la cola de correo |
| `pnpm --dir backend db:diagnose` | Diagnóstico SQL opt-in (`DB_DIAGNOSTICS_ENABLED=true`) |

## 15. Variables de entorno

### 15.1 Backend

| Variable | Propósito | Condición |
| --- | --- | --- |
| `NODE_ENV` | Modo de ejecución | `development`, `test` o `production` |
| `PORT` | Puerto del backend | Predeterminado `4000` |
| `JWT_SECRET` | Firma de tokens de propósito restringido (y respaldo CSRF ≥32 chars) | Obligatoria y segura en producción |
| `JWT_EXPIRES_IN` | Duración de tokens restringidos | Predeterminado `7d` |
| `SESSION_CSRF_SECRET` | Firma de cookies preauth CSRF (≥32 caracteres en producción) | Preferir clave independiente; respaldo `JWT_SECRET` |
| `SESSION_TTL_MS` | Vigencia absoluta de sesiones (`60000`–`604800000` ms) | Predeterminado `604800000` (7 días) |
| `SESSION_COOKIE_SECURE` | Fuerza cookies `Secure` fuera de producción | Producción siempre usa `Secure` |
| `MYSQL_HOST` | Host de MySQL | Obligatoria |
| `MYSQL_PORT` | Puerto de MySQL | Predeterminado `3306` |
| `MYSQL_USER` | Usuario de MySQL | Obligatoria |
| `MYSQL_PASSWORD` | Contraseña de MySQL | Según el servidor |
| `MYSQL_DATABASE` | Base principal | Obligatoria |
| `MYSQL_CONNECTION_LIMIT` | Límite de conexiones del pool acotado (`1`–`100`) | Predeterminado `10` |
| `MYSQL_QUEUE_LIMIT` | Máximo de peticiones esperando conexión (`1`–`1000`) | Predeterminado `50` |
| `MYSQL_ACQUIRE_TIMEOUT_MS` | Timeout de adquisición de conexión (`1`–`60000` ms) | Predeterminado `3000` |
| `MYSQL_CONNECT_TIMEOUT_MS` | Timeout de conexión inicial MySQL (`1`–`60000` ms) | Predeterminado `10000` |
| `MYSQL_METRICS_LOG_INTERVAL_MS` | Intervalo de log de métricas del pool (`0` o `1000`–`3600000` ms) | Predeterminado `0` |
| `DB_DIAGNOSTICS_ENABLED` | Habilita `db:diagnose` | Opt-in (`true`) |
| `DB_DIAGNOSTICS_HOST`, `PORT`, `USER`, `PASSWORD`, `DATABASE` | Credenciales explícitas de solo lectura para `db:diagnose` | Obligatorias al ejecutar `db:diagnose`; no usa `MYSQL_*` ni carga `.env` |
| `RUN_MIGRATIONS` | Migraciones al iniciar | Se ejecutan cuando vale `true` |
| `CORS_ORIGIN` | Origen permitido | Debe coincidir exactamente con el frontend |
| `TRUSTED_PROXY_CIDRS` | IPs/CIDR de proxies confiables para IP real del cliente | Solo detrás de proxies verificados |
| `PORTAL_URL` | URL pública del frontend para enlaces del portal | Requerida en prod (`https:` y sin loopback); fuera de prod recurre a `CORS_ORIGIN` |
| `MASTER_PASSWORD` | Protección administrativa | Obligatoria en producción |
| `ZEROBOUNCE_API_KEY` | Validación de correo | Obligatoria en producción |
| `SMTP_HOST` | Host SMTP | Predeterminado `smtp.gmail.com` |
| `SMTP_PORT` | Puerto SMTP | Predeterminado `465` |
| `SMTP_USER` | Usuario SMTP | Obligatoria en producción |
| `SMTP_PASS` | Secreto SMTP | Obligatoria en producción |
| `EMAIL_OUTBOX_KEY` | Clave de cifrado e identidad de correos (64 hex) | Obligatoria en producción |
| `EMAIL_WORKER_ENABLED` | Activa el worker que procesa `email_outbox` | Activar en al menos una instancia |
| `PUPPETEER_EXECUTABLE_PATH` | Ruta al binario de Chromium usado por el generador PDF | Definida en Docker (`/usr/bin/chromium`); opcional en local |
| `PUPPETEER_SKIP_CHROMIUM_DOWNLOAD` | Omite descarga automática de Chromium al instalar paquetes | Usada en imagen Docker / entornos con binario provisto |
| `LOG_LEVEL` | Nivel de logs | Predeterminado `info` |
| `SSL_KEY_PATH` | Llave TLS | Necesaria para HTTPS directo |
| `SSL_CERT_PATH` | Certificado TLS | Necesaria para HTTPS directo |
| `ALLOW_UNSECURE_HTTP` | HTTP detrás de proxy TLS | Solo cuando el proxy termina HTTPS |

El backend acepta `ZERO_BOUNCE_API_KEY` como alias de `ZEROBOUNCE_API_KEY`.

### 15.2 Frontend

| Variable | Propósito |
| --- | --- |
| `VITE_API_URL` | Endpoint GraphQL: URL absoluta en desarrollo o `/graphql` en mismo origen tras Nginx |

Ejemplo local:

```dotenv
VITE_API_URL=http://localhost:4000/graphql
```

Vite incorpora esta variable durante el build. Después de cambiarla, reinicia el servidor o reconstruye la imagen.

### 15.3 Pruebas

| Variable | Propósito |
| --- | --- |
| `MYSQL_TEST_DATABASE` | Base aislada desechable; **debe** comenzar con `test_` o terminar con `_test` (requiere `MYSQL_HOST/PORT/USER/PASSWORD` explícitos, sin cargar `.env`) |
| `RUN_INTEGRATION_TESTS` | Habilita integración con DB |
| `PLAYWRIGHT_START_SERVERS` | Permite que Playwright inicie automáticamente backend y Vite (`true`) |
| `E2E_USE_TEST_DATABASE` | Fuerza `MYSQL_TEST_DATABASE` y el bootstrap `start-test-backend.mjs` en Playwright (`true`) |
| `E2E_REAL_FLOW` | Habilita el flujo E2E real completo |
| `E2E_BACKEND_PORT`, `E2E_FRONTEND_PORT` | Puertos locales dedicados para backend y frontend en Playwright (predeterminados `4000` y `5173`) |
| `E2E_BASE_URL`, `E2E_API_URL` | Sobrescriben URL base del frontend y endpoint GraphQL durante E2E |
| `PLAYWRIGHT_TRACE` | Modo de captura de trazas de Playwright (predeterminado `'on'`) |

### 15.4 Docker

`DB_EXTERNAL_PORT`, `BACKEND_PORT` y `FRONTEND_PORT` cambian los puertos publicados. Los secretos se leen desde el `.env` de la raíz.

Nunca confirmes `.env`, credenciales SMTP, contraseñas o claves de producción.

## 16. Pruebas y calidad

### 16.1 Capas de prueba

| Capa | Herramienta | Cobertura principal |
| --- | --- | --- |
| Dominio compartido | Node Test Runner | Pricing e items de cotización |
| Componentes frontend | Vitest, jsdom y Testing Library | UI, hooks, controladores y utilidades |
| Backend | Node Test Runner | Repositorios, acciones, auth, GraphQL y servicios |
| Integración MySQL | Suite backend | Migraciones y persistencia real |
| End-to-end | Playwright | Autenticación, productos y cotizaciones |

### 16.2 Cobertura frontend

`vitest.config.js` aplica umbrales:

| Métrica | Umbral |
| --- | --- |
| Statements | 90% |
| Branches | 70% |
| Functions | 75% |
| Lines | 90% |

La cobertura se limita a una selección explícita de componentes y utilidades. Alcanzar el umbral no significa que toda la aplicación tenga ese porcentaje.

### 16.3 Playwright

Playwright define proyectos para Chromium, Firefox y WebKit. CI ejecuta el proyecto Chromium. Con `PLAYWRIGHT_START_SERVERS=true`, la configuración inicia backend y Vite automáticamente.

El entorno real debe usar una base aislada. Nunca apuntes E2E destructivo a una base de producción.

### 16.4 Quality Gate

El workflow se ejecuta en pushes y pull requests hacia `main` o `master` sobre Node 24 y `pnpm`:

1. Instala dependencias con lockfile (`--frozen-lockfile`).
2. Ejecuta `git diff --check` y ESLint.
3. Ejecuta pruebas compartidas, backend aislado (`test:unit`) y frontend (`test:frontend`).
4. Genera cobertura con Vitest.
5. Inicia servicio MySQL 8.4 de integración.
6. Ejecuta integración backend (`test:integration:db`) sobre base desechable con baseline y migraciones.
7. Compila el frontend (`build:frontend`).
8. Ejecuta smoke tests de Playwright con Chromium.

> [!NOTE]
> El paso actual `git diff --check` se ejecuta después de un checkout limpio y no compara explícitamente el rango del PR. No debe presentarse como garantía completa de whitespace confirmado.

### 16.5 Verificación mínima antes de integrar

```bash
pnpm lint
pnpm test
pnpm build
```

Agrega integración o E2E cuando el cambio afecte SQL, autenticación, permisos, cotizaciones, ventas o portal.

## 17. Seguridad

### 17.1 Controles implementados

- Sesiones opacas revocables en MySQL (`auth_sessions`) con cookies `HttpOnly`, `SameSite=Strict` y `Secure` (prefijo `__Host-` en HTTPS), separadas para backoffice y portal.
- `credential_binding`: cambios de contraseña, rol, estado o eliminación invalidan sesiones activas inmediatamente.
- Protección CSRF (`Origin` + `X-CSRF-Token` en tiempo constante + cookies preauth firmadas por HMAC).
- JWT limitado exclusivamente a propósitos acotados (`masterGrant` y recuperación de contraseña de 15 minutos, nunca sesiones de login).
- Rate limiter compartido en MySQL (`auth_attempt_windows`) para las 8 mutaciones de autenticación, incluso frente a aliases GraphQL.
- Hash de contraseñas con bcryptjs y validación de usuario, rol y políticas en backend.
- Socket.IO autenticado por cookie `HttpOnly`, revalidado en cada paquete (`socket.use`), con validación de propiedad de conversación y desconexión al revocar sesión.
- Helmet, HSTS, frameguard, `nosniff`, CORS estricto con credenciales y respuestas con caché deshabilitada.
- Protección GraphQL: `graphqlDocumentGuard()` (64 KB), `depthLimit(10)`, `allowBatchedHttpRequests: false`, `queryBudgetPlugin()` e introspección deshabilitada en producción.
- HTTP de producción bloqueado salvo configuración explícita de proxy TLS.
- SQL parametrizado en repositorios y escape de contenido en plantillas HTML/correo.
- Cifrado en reposo de correos salientes (`email_outbox`) con `EMAIL_OUTBOX_KEY`.

### 17.2 Almacenamiento de sesión en el navegador

- **Backoffice y Portal**: las credenciales de sesión viven únicamente en cookies `HttpOnly` inaccesibles a JavaScript (`bc_admin_session` y `bc_portal_session`).
- El frontend mantiene únicamente identidad pública y token CSRF en memoria RAM (`frontend/src/services/session.js`), coordinados entre pestañas con `BroadcastChannel` y `Web Locks`, y borra activamente cualquier residuo legado (`bc_token` / `bc_portal_token`).
- La caché de `TanStack Query` se aísla por `sessionId` y se purga sincrónicamente al cambiar o cerrar sesión.

### 17.3 Lista de despliegue

- [ ] Sustituir todos los secretos de ejemplo (`JWT_SECRET`, `SESSION_CSRF_SECRET` ≥32 chars, `MASTER_PASSWORD`, `EMAIL_OUTBOX_KEY` de 64 hex).
- [ ] Configurar HTTPS directo o un proxy TLS confiable con `TRUSTED_PROXY_CIDRS` verificado.
- [ ] Restringir `CORS_ORIGIN` y `PORTAL_URL` al dominio real.
- [ ] Usar un usuario MySQL con privilegios mínimos y aplicar/adoptar migraciones `001`–`029`.
- [ ] Configurar SMTP, ZeroBounce y activar `EMAIL_WORKER_ENABLED=true` en al menos una instancia.
- [ ] No cargar seeds de demostración.
- [ ] Validar restauración de respaldos.
- [ ] Ejecutar pruebas sobre un entorno equivalente (ver [HARDENING_PROGRESS.md](HARDENING_PROGRESS.md)).
- [ ] Revisar logs sin datos sensibles.

## 18. Operación y diagnóstico

### 18.1 Health check

```text
GET /health
```

Respuesta esperada:

```json
{ "ok": true }
```

El health check confirma que Express responde; no demuestra por sí solo que SMTP, ZeroBounce o todos los flujos de MySQL funcionen.

### 18.2 El backend no inicia

Revisa en este orden:

1. Variables obligatorias de producción (`validateEnv()`).
2. Conectividad con MySQL y límites del pool.
3. Estado de migraciones y checksums en `schema_migrations`.
4. Configuración HTTP/HTTPS.
5. Puerto ocupado.
6. Logs estructurados del backend.

### 18.3 MySQL no conecta

- Desde el host hacia Docker usa normalmente `127.0.0.1:3307`.
- Dentro de Compose usa `db:3306`.
- Verifica usuario, contraseña y nombre de base.
- Comprueba `docker compose ps` y que el contenedor `db` esté `healthy`.

### 18.4 Vite muestra dependencias optimizadas desactualizadas

PowerShell:

```powershell
Remove-Item -Recurse -Force frontend/node_modules/.vite
pnpm --dir frontend dev --force
```

### 18.5 Una petición responde `No autenticado` o falla CSRF

Comprueba:

- Que existan las cookies `HttpOnly` esperadas (`bc_admin_session` o `bc_portal_session`) y que el cliente envíe `withCredentials: true`.
- Que `X-Session-Kind` coincida con el ámbito (`admin` vs `portal`) y que `X-CSRF-Token` esté presente en escrituras.
- Que `Origin` coincida exactamente con `CORS_ORIGIN` (y si usas HTTPS/HTTP local, revisa `SESSION_COOKIE_SECURE`).
- Que la sesión no haya expirado ni sido revocada en `auth_sessions` (por cambio de contraseña, rol o desactivación vía `credential_binding`).
- Que el usuario interno o contacto siga activo (y con `has_portal_access = 1` en portal).

### 18.6 El correo no sale

- Revisa `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_OUTBOX_KEY`, las migraciones `026`–`028` y `EMAIL_WORKER_ENABLED=true`.
- Con el worker desactivado los correos quedan persistidos como pendientes en `email_outbox`, pero no se despachan.
- Usa `pnpm --dir backend email:verify` para inspeccionar y reconciliar estados; ante un estado `uncertain` no reenvíes a ciegas sin verificar evidencia SMTP (consulta [EMAIL_DELIVERY.md](EMAIL_DELIVERY.md)).
- Revisa validación de ZeroBounce y políticas del proveedor SMTP.

### 18.7 El PDF falla o no encuentra navegador

- Docker incluye Chromium y define `PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium`. En local, instala un navegador compatible o configura esa variable con una ruta válida.
- Si recibes `PDF_BUSY` o `PDF_TIMEOUT`, el generador alcanzó su capacidad acotada (2 renders activos, 8 en cola, 30s por render); consulta [PDF_CAPACITY.md](PDF_CAPACITY.md).

### 18.8 Un registro desaparece de una tabla

Antes de asumir que fue borrado, identifica la semántica:

- `is_active = 0`: deshabilitado.
- `is_deleted_portal = 1`: oculto solamente en portal.
- `is_deleted_admin = 1`: oculto para backoffice en consultas que usan esa marca.
- `DELETE`: eliminación física.

Revisa la matriz de la sección 7 y consulta MySQL dentro de una transacción de diagnóstico de solo lectura.

## 19. Convenciones para mantener el proyecto

### 19.1 Antes de modificar un flujo

Traza el recorrido completo:

```text
Pantalla
-> hook/controlador
-> actionsAPI
-> GraphQL/REST
-> resolver/ruta
-> acción/caso de uso
-> repositorio/servicio
-> tabla o integración
```

Protege el comportamiento actual con una prueba antes de mover responsabilidades.

### 19.2 Reglas de dependencia

- La UI no ejecuta SQL ni conoce credenciales.
- Los resolvers coordinan; no deben acumular reglas complejas.
- Las acciones expresan casos de uso.
- Los repositorios contienen persistencia.
- Los servicios encapsulan integraciones.
- El dominio compartido no depende de React, Express o MySQL.

### 19.3 Cuándo crear una abstracción

Crea un puerto o interfaz cuando exista una frontera real que deba sustituirse o probarse, por ejemplo:

- MySQL y transacciones.
- Correo.
- PDF.
- Excel.
- Reloj.
- Generación de identificadores.

No crees una interfaz para cada CRUD si solamente duplica nombres sin reducir acoplamiento.

### 19.4 Cambios de frontend

- Mantén páginas pequeñas.
- Extrae carga y eventos a controladores o hooks.
- Separa tablas, toolbars y modales.
- Conserva estados de carga, vacío y error.
- Revisa tema claro y oscuro.
- Verifica desktop y móvil.
- Evita exportar datos truncados de la presentación.

### 19.5 Cambios de backend

- Valida autenticación y roles en servidor.
- Usa parámetros SQL.
- Usa transacciones para escrituras relacionadas.
- Preserva snapshots e historial.
- Define explícitamente soft delete o hard delete.
- Agrega migraciones para cambios de esquema.
- Devuelve errores estables y sin secretos.

### 19.6 Cambios en cotizaciones y ventas

Estos flujos tienen mayor riesgo porque atraviesan varios módulos. Verifica siempre:

- Precio base y unitario.
- Descuento y total.
- Estado permitido.
- Propiedad del contacto.
- Publicación en portal.
- Partidas asociadas.
- Envío de correo y PDF.
- Regla de eliminación.
- Conversión de cotización a venta.

### 19.7 Criterio de terminado

Un cambio está terminado cuando:

- El comportamiento solicitado funciona.
- No cambia contratos no relacionados.
- Las pruebas relevantes pasan.
- El build pasa.
- Las migraciones fueron probadas cuando aplican.
- La documentación refleja el nuevo contrato.
- No quedaron secretos, datos temporales ni archivos generados.

## 20. Riesgos y limitaciones actuales

### 20.1 Arquitectura parcialmente modular

Conviven módulos por dominio con separación `application`/`domain`/`infrastructure` junto con áreas más planas (`users`, `drafts`, `chat`, servicios dinámicos). Un refactor masivo tendría alto riesgo; la consolidación debe continuar por casos de uso pequeños y cubiertos por pruebas.

### 20.2 Semántica de clientes no alineada

El esquema y la migración 022 incluyen `clients.is_deleted`, pero `deleteClientAction` elimina físicamente el cliente después de copiar snapshots históricos y revocar sesiones del portal. El comportamiento debe unificarse antes de depender de la columna como contrato.

### 20.3 Varias semánticas de eliminación

Contactos, clientes, cotizaciones, ventas y portal usan estrategias distintas (deshabilitación, borrado físico, ocultado lógico o inmutabilidad). Sin pruebas de contrato, un cambio aparentemente local puede borrar datos o mostrar registros a un actor incorrecto.

### 20.4 Permisos de `SOPORTE` desalineados

Las rutas frontend permiten a `SOPORTE` abrir `/registrar-productos`, cotizaciones y ventas, mientras las mutaciones de alta y gestión de productos/categorías y los resolvers GraphQL principales de cotizaciones y ventas excluyen ese rol. Se debe decidir el permiso esperado y alinear ambos lados; mostrar la pantalla no concede acceso efectivo.

### 20.5 Cobertura selectiva

Los umbrales de Vitest cubren 15 archivos seleccionados en `vitest.config.js`, no todo el frontend. Los módulos fuera de esa lista necesitan pruebas dirigidas según su riesgo.

### 20.6 Quality Gate de whitespace limitado

El workflow ejecuta `git diff --check` sobre un checkout limpio sin rango explícito. ESLint sí se ejecuta, pero la comprobación no garantiza todos los problemas de whitespace confirmados.

### 20.7 Validación pendiente en entorno real de producción

Aunque las etapas 1 a 8 (sesiones `HttpOnly`, CSRF, rate limiting, migraciones verificables, PDF acotado, `email_outbox` y paginación de ventas) fueron verificadas localmente con pruebas aisladas e integración MySQL desechable, siguen pendientes la validación de topología real del proxy TLS/HTTPS, el envío con proveedor SMTP real en producción, el E2E completo contra backend/MySQL real y las pruebas de respaldo y restauración. Consulta [HARDENING_PROGRESS.md](HARDENING_PROGRESS.md).

## 21. Glosario

| Término | Definición |
| --- | --- |
| Backoffice | Interfaz privada para el equipo interno |
| Portal | Interfaz privada para contactos de clientes |
| Sesión `HttpOnly` | Sesión opaca en MySQL (`auth_sessions`) enviada solo mediante cookie inaccesible a JavaScript |
| CSRF | Protección contra falsificación de peticiones entre sitios (`Origin` + `X-CSRF-Token`) |
| JWT (propósito restringido) | Token firmado usado exclusivamente para permisos efímeros (`masterGrant`, recuperación de clave), no para sesiones de login |
| Outbox de correo | Cola persistente cifrada en MySQL (`email_outbox`) para despacho durable y reconciliable de correos |
| Bounded Pool | Pool de conexiones MySQL con límites explícitos de concurrencia, cola y timeout (`boundedPool.js`) |
| Resolver | Adaptador GraphQL que recibe una operación y llama un caso de uso |
| Caso de uso | Operación de negocio coordinada por una acción o módulo |
| Repositorio | Componente responsable de persistencia y consultas |
| DataLoader | Agrupación y caché por petición para reducir consultas repetidas (evitar N+1) |
| Baseline | SQL destinado a crear el esquema inicial |
| Migración | Cambio incremental y versionado del esquema con checksum SHA-256 |
| Seed | Datos de demostración o prueba |
| Soft delete | Ocultamiento mediante estado o marca sin borrar la fila |
| Hard delete | Eliminación física mediante `DELETE` |
| Snapshot | Copia de un dato histórico para no depender de la relación actual |
| Folio | Identificador comercial legible de un producto, cotización o venta |
| Partida | Línea de producto con cantidad, precio, descuento y total |

## 22. Índice de archivos clave

| Archivo | Responsabilidad |
| --- | --- |
| [`README.md`](../README.md) | Presentación e instalación resumida |
| [`docs/HARDENING_PROGRESS.md`](HARDENING_PROGRESS.md) | Estado de etapas de seguridad y rendimiento (1–8) |
| [`docs/SESSION_SECURITY.md`](SESSION_SECURITY.md) | Contrato de sesiones `HttpOnly`, CSRF y presupuestos GraphQL |
| [`docs/AUTH_RATE_LIMITING.md`](AUTH_RATE_LIMITING.md) | Contadores compartidos de autenticación y proxies |
| [`docs/EMAIL_DELIVERY.md`](EMAIL_DELIVERY.md) | Cola durable cifrada de correo y recuperación |
| [`docs/PDF_CAPACITY.md`](PDF_CAPACITY.md) | Capacidad acotada de Puppeteer y manejo de errores |
| [`docs/DATABASE_MIGRATIONS.md`](DATABASE_MIGRATIONS.md) | Migraciones verificables con checksums y adopción |
| [`docs/PERFORMANCE.md`](PERFORMANCE.md) | Paginación de ventas, caché por sesión y pool acotado |
| [`frontend/src/routes.jsx`](../frontend/src/routes.jsx) | Rutas y gates de interfaz |
| [`frontend/src/services/session.js`](../frontend/src/services/session.js) | Sesión en memoria, `BroadcastChannel` y limpieza legacy |
| [`frontend/src/actionsAPI`](../frontend/src/actionsAPI) | Operaciones remotas del frontend |
| [`frontend/src/utils/pdfTableExport.js`](../frontend/src/utils/pdfTableExport.js) | Exportaciones PDF tabulares |
| [`frontend/src/utils/excelExport.js`](../frontend/src/utils/excelExport.js) | Exportaciones Excel |
| [`backend/src/index.js`](../backend/src/index.js) | Bootstrap del backend |
| [`backend/src/server/createApp.js`](../backend/src/server/createApp.js) | Express, seguridad y middlewares |
| [`backend/src/security`](../backend/src/security) | Sesiones MySQL, CSRF, rate limiter y proxies |
| [`backend/src/graphql/schema.graphql`](../backend/src/graphql/schema.graphql) | Contrato GraphQL |
| [`backend/src/graphql/queryBudget.js`](../backend/src/graphql/queryBudget.js) | Presupuestos y límites anti-DoS GraphQL |
| [`backend/src/modules`](../backend/src/modules) | Casos de uso por dominio |
| [`backend/src/repositories`](../backend/src/repositories) | Persistencia MySQL |
| [`backend/src/services`](../backend/src/services) | Correo outbox, cola PDF, Excel dinámico e integraciones |
| [`backend/src/chat`](../backend/src/chat) | Soporte en tiempo real y autorización por paquete |
| [`backend/sql/baseline.sql`](../backend/sql/baseline.sql) | Esquema inicial |
| [`backend/sql/migrations`](../backend/sql/migrations) | Migraciones versionadas (`001`–`029`) |
| [`shared/quotePricingRules.js`](../shared/quotePricingRules.js) | Reglas compartidas de precios |
| [`shared/salesSummary.js`](../shared/salesSummary.js) | Reglas compartidas de resumen y exportación de ventas |
| [`docker-compose.yml`](../docker-compose.yml) | Entorno de contenedores |
| [`playwright.config.js`](../playwright.config.js) | Configuración E2E |
| [`vitest.config.js`](../vitest.config.js) | Pruebas y cobertura frontend |
| [`.github/workflows/playwright.yml`](../.github/workflows/playwright.yml) | Quality Gate |

---

Este manual debe actualizarse junto con cualquier cambio que modifique rutas, roles, variables de entorno, estados, semánticas de eliminación, estructura de datos o pasos de operación.
