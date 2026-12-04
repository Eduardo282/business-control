# Guía completa de arquitectura y funcionamiento — Business Control

Esta guía explica **cómo está estructurado, qué arquitectura usa y cómo funciona paso a paso** el proyecto `business-control`, verificada directamente contra el código fuente actual del repositorio.

> [!NOTE]
> Para el manual extendido de operación, instalación y referencia detallada consulta [MANUAL_COMPLETO.md](MANUAL_COMPLETO.md) y el seguimiento de endurecimiento en [HARDENING_PROGRESS.md](HARDENING_PROGRESS.md).

---

## 1. Qué hace el proyecto (visión de negocio)

**Business Control** es una plataforma comercial B2B compuesta por **dos interfaces web dentro de una misma aplicación React** que consumen el mismo backend y la misma base de datos MySQL:

1. **Backoffice interno** (`/login`, `/register`, `/roles`, `/`, `/clientes`, `/productos`, `/registrar-productos`, `/cotizaciones/*`, `/ventas/*`, `/soporte`): operado por el equipo interno (`ADMIN`, `VENTAS`, `SOPORTE`) para gestionar clientes, contactos, catálogo de productos y servicios, cotizaciones, ventas y soporte técnico.
2. **Portal de contactos** (`/portal/*`): espacio aislado para los contactos autorizados de cada cliente (`CONTACT_PORTAL`), donde consultan y responden cotizaciones, solicitan nuevas desde el catálogo, revisan sus ventas y servicios activos, gestionan su contraseña y conversan con soporte en tiempo real.

### Mapa real de rutas ([routes.jsx](../frontend/src/routes.jsx))

| Superficie | Rutas activas | Comportamiento clave |
| --- | --- | --- |
| **Autenticación y gobierno (Backoffice)** | `/login`, `/register` (`MasterPasswordGate`), `/roles` (`RolesAccessGate`) | Inicio de sesión interno y gestión protegida por contraseña maestra efímera (JWT de propósito acotado de 15 min). |
| **Operación Backoffice** | `/` ([Home.jsx](../frontend/src/pages/home/Home.jsx)), `/clientes`, `/clientes/:id`, `/productos`, `/productos/:id`, `/registrar-productos`, `/cotizaciones/nueva`, `/cotizaciones/historial`, `/cotizaciones/aceptadas` ([AcceptedSales.jsx](../frontend/src/pages/home/AcceptedSales.jsx)), `/cotizaciones/:id`, `/ventas`, `/ventas/:id`, `/soporte` | `/` renderiza directamente `Clients` para `ADMIN` y `VENTAS` (y un aviso de módulo en integración para `SOPORTE`). La ruta heredada `/polizas` redirige a `/cotizaciones/aceptadas`. |
| **Autenticación y recuperación (Portal)** | `/portal/login`, `/portal/forgot-password`, `/portal/reset-password` | Acceso de contactos y restablecimiento mediante enlace de un solo uso ligado a la versión de credencial. |
| **Operación Portal** | `/portal` (redirige a `/portal/dashboard`), `/portal/dashboard` (`"Mis Servicios"` en [PortalDashboard.jsx](../frontend/src/pages/portal/PortalDashboard.jsx)), `/portal/quotes` ([PortalQuotes.jsx](../frontend/src/pages/portal/PortalQuotes.jsx) con `?filter=recent` últimos 7 días o `?filter=older` historial anterior), `/portal/quotes/:id`, `/portal/sales`, `/portal/sales/:id`, `/portal/catalog`, `/portal/support`, `/portal/settings` | Hidrata la sesión `portal` de forma independiente a `admin` y reutiliza vistas de detalle (`QuoteDetail`, `SaleDetail`) adaptadas al contexto `/portal`. |

### Ciclo comercial completo

```mermaid
stateDiagram-v2
  [*] --> Catalogo: Backoffice registra catalogo
  Catalogo --> Cotizacion: Backoffice crea cotizacion
  Catalogo --> Solicitud: Contacto solicita desde Portal
  Solicitud --> Cotizacion: Backoffice resuelve solicitud
  Cotizacion --> Enviada: Envio por correo o publicacion en Portal
  Enviada --> Aceptada: Contacto acepta en Portal
  Enviada --> Rechazada: Contacto o Backoffice rechaza
  Aceptada --> Venta: Backoffice genera venta total o parcial
  Venta --> Asignacion: Producto o servicio asignado al contacto
  Asignacion --> Soporte: Chat persistente en tiempo real
```

### Roles del sistema

| Rol | Superficie | Responsabilidad |
| --- | --- | --- |
| `ADMIN` | Backoffice | Control total: clientes, contactos, catálogo, cotizaciones, ventas, soporte, usuarios y roles |
| `VENTAS` | Backoffice | Operación comercial: clientes, contactos, catálogo, cotizaciones, ventas y soporte |
| `SOPORTE` | Backoffice | Atención en centro de soporte y consulta operativa *(ver nota de brecha RBAC en sección 10)* |
| `CONTACT_PORTAL` | Portal (`/portal/*`) | Contacto de un cliente con `is_active = 1` y `has_portal_access = 1`; solo accede a sus propios recursos |

---

## 2. Qué arquitectura usa (y por qué)

**Business Control es un Monolito Modular con Arquitectura Pragmática por Capas y Raíces de Composición Explícitas.**

No es una implementación purista de Clean Architecture ni Hexagonal (decisión consciente del proyecto para evitar sobreingeniería), sino un **monolito modular en consolidación**:

- **Módulos de dominio consolidados** (`quotes`, `sales`, `products`, `clients`, `contacts`, `services`): separan `application/` (casos de uso), `domain/` (reglas puras) e `infrastructure/` (adaptadores de conexión/folios en `products`, `quotes`, `sales`), cableados desde un archivo raíz (`*Actions.js`) que actúa como *composition root*.
- **Áreas más planas o transversales** (`users`, `drafts`, `chat`, servicios dinámicos de Excel): conservan una estructura directa orientada a archivos/capas horizontales.
- **Un núcleo compartido (`shared/`)**: concentra reglas de negocio puras (precios con IVA 16%, resumen/límites de ventas y validación de fortaleza de contraseñas del backoffice) importadas tanto por el frontend como por el backend para evitar divergencias de cálculo.

### Mapa general de arquitectura

```mermaid
flowchart LR
  subgraph Client["Frontend (React 18 + Vite + TanStack Query/Table)"]
    BO["Backoffice (/)"]
    PT["Portal (/portal/*)"]
  end

  subgraph Edge["Borde y Seguridad (Express 5 + Nginx)"]
    AUTH["Sesiones HttpOnly + CSRF + Rate Limiter"]
  end

  subgraph Transports["Canales del Backend"]
    GQL["Apollo Server 5 (/graphql + Query Budget + DataLoaders)"]
    REST["Rutas REST (/api/clients, /api/contacts, /auth/*)"]
    WS["Socket.IO (chat.gateway.js)"]
  end

  subgraph Core["Logica de Negocio"]
    MOD["Modulos y Casos de Uso (backend/src/modules/*)"]
    SH["Reglas Compartidas (shared/)"]
  end

  subgraph Infra["Persistencia e Infraestructura"]
    REPO["Repositorios + Bounded Pool"]
    DB[("MySQL 8 (24 tablas)")]
    OUTBOX["Email Outbox Cifrado + Worker SMTP / ZeroBounce"]
    PDF["Cola Acotada PDF (Puppeteer / Chromium)"]
  end

  BO --> AUTH
  PT --> AUTH
  AUTH --> GQL
  AUTH --> REST
  AUTH --> WS

  GQL --> MOD
  REST --> MOD
  MOD --> SH
  BO -.-> SH
  MOD --> REPO
  MOD --> OUTBOX
  MOD --> PDF
  WS --> DB
  REPO --> DB
  OUTBOX --> DB
```

---

## 3. Estructura del monorepo (`pnpm` workspaces)

El proyecto usa `pnpm@11.1.1` en modo ESM (`"type": "module"`) con 3 paquetes definidos en [pnpm-workspace.yaml](../pnpm-workspace.yaml) y scripts centralizados en [package.json](../package.json).

> [!NOTE]
> **Endurecimiento de cadena de suministro (`pnpm-workspace.yaml`)**: el workspace aplica `strictDepBuilds: true`, `minimumReleaseAge: 4320` (exige al menos 3 días de publicación antes de instalar versiones nuevas), `onlyBuiltDependencies: []` y `allowBuilds` en `false` para `@apollo/protobufjs`, `core-js`, `esbuild` y `puppeteer`, bloqueando la ejecución automática de scripts de postinstalación de terceros.

```text
business-control/
├── frontend/                   # SPA React 18 (Backoffice + Portal)
│   ├── index.html              # Script pre-paint de tema (theme vs portal_theme)
│   ├── src/
│   │   ├── main.jsx            # Arranque, QueryClient y montaje React
│   │   ├── routes.jsx          # Mapa de rutas, lazy loading y gates de acceso
│   │   ├── actionsAPI/         # Operaciones GraphQL/REST y seguimiento email.api.js
│   │   ├── components/         # UI reutilizable, layout y auth gates
│   │   ├── context/            # AuthContext, ThemeContext, NotificationContext
│   │   ├── features/           # Logica pura de dominio extraida en frontend (ej. quotes)
│   │   ├── hooks/              # Hooks transversales (borradores persistentes, cache ventas)
│   │   ├── pages/
│   │   │   ├── auth/           # Login, Registro, Roles
│   │   │   ├── home/           # Vistas Backoffice por feature (incluye quotes/hooks/useQuotePdf.js y sales/saleExport.js)
│   │   │   └── portal/         # Pantallas del Portal de Contactos
│   │   ├── services/           # Sesion en memoria, transporte HTTP, CSRF, cache por sesion
│   │   └── utils/              # graphqlClient, socketManager, excelExport, pdfTableExport
│   ├── vite.config.js          # Aliases (@icons, @shared) y code splitting manual
│   └── nginx.conf              # Reverse proxy same-origin (/graphql, /api, /auth, /socket.io)
│
├── backend/                    # API Node.js + Express 5 + Apollo 5 + Socket.IO
│   ├── src/
│   │   ├── index.js            # Secuencia de arranque y apagado elegante
│   │   ├── server/             # createApp.js (Express) y createApolloGraphqlServer.js
│   │   ├── config/             # env.js, db.js, boundedPool.js, dbMetrics.js
│   │   ├── security/           # Sesiones MySQL, CSRF, rate limiter, IP/proxy
│   │   ├── middlewares/        # auth.middleware.js y requireBackofficeRole
│   │   ├── graphql/            # schema.graphql, resolvers/, dataloaders/, policies/, queryBudget.js
│   │   ├── routes/             # REST dinamico: clients.routes.js y contacts.routes.js
│   │   ├── chat/               # Gateway Socket.IO, chat.auth.js, chat.access.js, handlers/
│   │   ├── modules/            # Dominio y casos de uso (clients, contacts, products, quotes, sales, services, users, drafts)
│   │   ├── repositories/       # 11 repositorios SQL parametrizados + pagination.js
│   │   ├── services/           # Email Outbox, PDF Queue, Excel/Columnas dinamicas, Fulfillment
│   │   ├── migrations/         # Ejecutor de migraciones con lock MySQL y checksums SHA-256
│   │   ├── diagnostics/        # Diagnostico SQL opt-in de solo lectura (dbPerformance.js)
│   │   ├── errors/             # Errores tipados de aplicacion y correo
│   │   └── utils/              # email, htmlEscape, jwt, logger, password, portalUrl, serviceStatus, zerobounce
│   ├── sql/
│   │   ├── baseline.sql        # Esquema inicial completo
│   │   ├── migrations/         # Migraciones incrementales 001 a 029
│   │   └── seeds.sql           # Datos de demostracion (solo desarrollo)
│   └── tests/                  # Pruebas unitarias aisladas (run-unit.js) e integracion MySQL
│
├── shared/                     # Reglas puras compartidas sin dependencias externas
│   ├── quotePricingRules.js    # IVA 16%, descuentos, redondeo y totales
│   ├── salesSummary.js         # Limites y formato de exportacion/resumen de ventas
│   └── validation.js           # Reglas de fortaleza de contrasena del backoffice
│
├── tests/e2e/                  # Pruebas End-to-End con Playwright (6 archivos)
├── docs/                       # Manual y guias de seguridad/rendimiento/operacion
├── docker-compose.yml          # Stack local: db (MySQL 8) + backend + frontend (Nginx)
└── .github/workflows/          # Quality Gate en GitHub Actions
```

---

## 4. Backend por dentro

### 4.1 Secuencia de arranque
Al iniciar [index.js](../backend/src/index.js):
1. Valida variables de entorno en [env.js](../backend/src/config/env.js).
2. Ejecuta migraciones pendientes si `RUN_MIGRATIONS=true`.
3. Construye Express mediante [createApp.js](../backend/src/server/createApp.js) (Helmet, HSTS, CORS estricto con credenciales, parche de cookies `HttpOnly` + `SameSite=Strict`, middleware de sesión, protección CSRF y rutas REST).
4. En producción exige TLS directo o `ALLOW_UNSECURE_HTTP=true` (detrás de un proxy inverso que termine HTTPS).
5. Monta Apollo Server 5 en `/graphql` con `graphqlDocumentGuard()` y `createLoaders()` por petición.
6. Inicializa Socket.IO ([chat.gateway.js](../backend/src/chat/chat.gateway.js)).
7. Arranca el worker de correo si `EMAIL_WORKER_ENABLED=true` y registra handlers de apagado limpio (`SIGTERM`/`SIGINT`).

### 4.2 Por qué existen 3 canales de comunicación

| Canal | Ubicación | Por qué se usa aquí |
| --- | --- | --- |
| **GraphQL** (`/graphql`) | [schema.graphql](../backend/src/graphql/schema.graphql) y `backend/src/graphql/resolvers/` | API principal tipada para autenticación, clientes, contactos, catálogo, cotizaciones, ventas, servicios, borradores y roles. Permite pedir solo los campos necesarios y resuelve relaciones sin N+1 usando DataLoaders propios ([createLoaders.js](../backend/src/graphql/dataloaders/createLoaders.js)). |
| **REST** (`/api/*`, `/auth/*`) | [clients.routes.js](../backend/src/routes/clients.routes.js), [contacts.routes.js](../backend/src/routes/contacts.routes.js), [sessionHttp.js](../backend/src/security/sessionHttp.js) | GraphQL exige un esquema estático; las tablas `clients` y `client_contacts` soportan **columnas dinámicas creadas en tiempo de ejecución** e importación masiva desde Excel/Drive. Además `/auth/session`, `/auth/csrf` y `/auth/logout` gestionan el ciclo HTTP de cookies y CSRF. |
| **Socket.IO** (`/socket.io`) | [chat.gateway.js](../backend/src/chat/chat.gateway.js) | Mensajería bidireccional instantánea, cola de agentes, indicadores de escritura y desconexión en vivo al revocar sesión. |

### 4.3 Capas de seguridad reales en el backend
- **Sesiones opacas en MySQL** ([sessions.js](../backend/src/security/sessions.js), [sessionStore.js](../backend/src/security/sessionStore.js)): tokens aleatorios de 256 bits en cookies `HttpOnly` (`bc_admin_session` y `bc_portal_session`, prefijo `__Host-` con HTTPS), guardados como hash SHA-256 en `auth_sessions`. Incluyen **credential binding**: si cambia la contraseña, rol, estado activo o se elimina el usuario/contacto, la sesión se invalida de inmediato.
- **Protección CSRF** ([sessionHttp.js](../backend/src/security/sessionHttp.js)): toda escritura valida el header `Origin` y el token `X-CSRF-Token` con comparación en tiempo constante (`timingSafeEqual`), tanto en sesión autenticada como en el flujo previo al login (cookie HMAC de 15 minutos).
- **JWT solo para propósitos acotados** ([jwt.js](../backend/src/utils/jwt.js), [authorization.js](../backend/src/modules/users/authorization.js)): ya NO se usa JWT para sesiones de login; solo emite permisos efímeros de 15 minutos con firma separada por propósito (permiso maestro para gestión de usuarios/roles y enlaces de recuperación de contraseña de un solo uso).
- **Rate Limiting compartido en MySQL** ([authAttemptLimiter.js](../backend/src/security/authAttemptLimiter.js)): protege las 8 mutaciones de autenticación con ventanas fijas de 15 minutos por IP, por grupo y por objetivo (email/ID), incluso frente a aliases de GraphQL.
- **Presupuesto anti-DoS en GraphQL** ([queryBudget.js](../backend/src/graphql/queryBudget.js)): límite de documento (`64 KB`), profundidad máxima `10`, sin batching HTTP, presupuesto estático de AST y límites en tiempo de ejecución (máximo **1 operación pesada por petición** entre las 4 registradas: `generateQuotePdf`, `sendQuoteEmail`, `sendSaleEmail` y `resolveQuoteRequest`; tope de `5,000` elementos por lista y `12 MB` de respuesta).

### 4.4 Subsistemas de infraestructura endurecidos
- **Pool de MySQL acotado** ([boundedPool.js](../backend/src/config/boundedPool.js)): envuelve `mysql2` con límite explícito de conexiones (`10`), cola finita de espera (`50`), timeout de adquisición (`3s`), destrucción de sockets colgados y protección contra doble liberación.
- **Email Outbox transaccional cifrado e integración con PDFs** ([outbox.js](../backend/src/services/email/outbox.js), [worker.js](../backend/src/services/email/worker.js), [preparePayload.js](../backend/src/services/email/preparePayload.js)): cifra los payloads en reposo con `EMAIL_OUTBOX_KEY`, deduplica por `dedup_key` + `email_outbox_intents` y distingue estados (`queued`, `preparing`, `sending`, `accepted`, `failed`, `uncertain`) sin reenviar a ciegas ante respuestas SMTP ambiguas. Interactúa con la generación de PDF en dos modos según el caso de uso:
  - **Envío manual** (`sendQuoteEmailAction` en [quoteEmail.usecase.js](../backend/src/modules/quotes/application/quoteEmail.usecase.js)): valida destinatario (ZeroBounce) y renderiza el PDF en la cola acotada **antes** de encolar el mensaje cifrado en `email_outbox`.
  - **Resolución de solicitud del portal** (`resolveQuoteRequestAction` en [quoteRequests.usecase.js](../backend/src/modules/quotes/application/quoteRequests.usecase.js)): guarda la actualización comercial y el intent en `email_outbox` (`preparation: { type: "resolved-quote", quoteId }`) dentro de la **misma transacción MySQL**, delegando al worker (`preparePayload.js`) la validación de correo y el renderizado asíncrono del PDF antes del despacho SMTP.
- **Cola acotada de PDFs con Puppeteer** ([pdfWorkQueue.js](../backend/src/services/pdf/pdfWorkQueue.js), [pdfRenderer.js](../backend/src/services/pdf/pdfRenderer.js)): reutiliza un único Chromium con máximo 2 renders simultáneos, cola de 8, timeout de 30s y limpieza garantizada con `SIGKILL` para evitar procesos zombis.
- **Paginación consistente de ventas** ([salesPage.js](../backend/src/modules/sales/salesPage.js)): separa resúmenes paginados del detalle completo, usa lecturas `REPEATABLE READ` con facetas agregadas y firma un `snapshotToken` SHA-256 para garantizar exportaciones consistentes de hasta 10,000 filas.
- **Migraciones verificables** ([runMigrations.js](../backend/src/migrations/runMigrations.js)): adquiere un `GET_LOCK` en MySQL, verifica checksums SHA-256 de archivos ya aplicados y registra estado `'running'` antes de ejecutar DDL para impedir reintentos silenciosos tras un fallo.
- **Diagnóstico SQL opt-in** ([dbPerformance.js](../backend/src/diagnostics/dbPerformance.js), `pnpm --dir backend db:diagnose`): herramienta CLI acotada que exige variables explícitas `DB_DIAGNOSTICS_ENABLED=true` y `DB_DIAGNOSTICS_HOST/PORT/USER/PASSWORD/DATABASE` (no carga `.env`), abre una única conexión en `START TRANSACTION READ ONLY` y consulta planes `EXPLAIN FORMAT=JSON` o resúmenes de `performance_schema`.

---

## 5. Frontend por dentro

### 5.1 Dos aplicaciones lógicas en una sola SPA
El enrutador [routes.jsx](../frontend/src/routes.jsx) carga pantallas con `React.lazy`, `Suspense` y `ErrorBoundary`:
- **Backoffice**: envuelto en `ProtectedRoute` + [Layout.jsx](../frontend/src/pages/home/Layout.jsx) (`Sidebar` + `Topbar` + `AmbientGlowBackground`) + `RoleGate`. Las rutas sensibles `/register` y `/roles` añaden `MasterPasswordGate` y `RolesAccessGate`.
- **Portal**: bajo `/portal/*`, montado dentro de [PortalLayout.jsx](../frontend/src/pages/portal/PortalLayout.jsx) que hidrata la sesión `portal` de forma independiente a `admin`. Reutiliza pantallas de detalle como `QuoteDetail` y `SaleDetail`.

### 5.2 Patrón arquitectónico de las pantallas
Las pantallas refactorizadas siguen un patrón consistente de **separación Container / Controller / Table / View**:

```text
Página delgada (ej. Clients.jsx, Products.jsx, Sales.jsx)
  ├── Hook controlador (ej. useClientsController.js) -> estado, fetch, mutaciones, modales
  ├── Hook de tabla (ej. useClientsTable.js)         -> @tanstack/react-table v8, filtros, orden
  ├── Hook de exportación (ej. useClientExports.js)  -> ExcelJS / jsPDF
  └── Vista presentacional (ej. ClientsView.jsx)     -> Toolbar, Table, Pagination, Modals
```

### 5.3 Gestión de sesión, estado, caché y seguimiento de correos
- **Cero tokens en almacenamiento del navegador** ([session.js](../frontend/src/services/session.js)): la identidad pública y el token CSRF viven únicamente en memoria RAM (con slots separados `admin` y `portal`). Al arrancar limpia cualquier residuo antiguo (`bc_token` / `bc_portal_token`).
- **Sincronización y concurrencia entre pestañas**:
  - `BroadcastChannel("business-control:sessions")` propaga inicios y cierres de sesión entre pestañas.
  - [sessionCookieLock.js](../frontend/src/services/sessionCookieLock.js) usa la API nativa `navigator.locks` para serializar cambios de cookies y evitar carreras entre `login`, `logout` y `bootstrap`.
  - [sessionQueryCache.js](../frontend/src/services/sessionQueryCache.js) aísla las claves de **TanStack Query v5** por `sessionId` y purga la caché al instante si la sesión cambia o expira.
- **Clientes HTTP** ([createApiClient.js](../frontend/src/services/createApiClient.js)): genera 3 instancias de Axios (`axiosClient` adaptable por ruta, `adminAxiosClient` fija al backoffice y `portalAxiosClient` fija al portal). Toda llamada GraphQL pasa por `gql()` en [graphqlClient.js](../frontend/src/utils/graphqlClient.js).
- **Seguimiento automático de envíos de correo** ([email.api.js](../frontend/src/actionsAPI/email.api.js)): `withEmailIntent` preserva el mismo `request_id` ante fallos de red o recibos transitorios para impedir reenvíos accidentales, mientras `isEmailDeliveryPending` y `waitForEmailDelivery` consultan `emailDelivery` cada 2s (hasta 30 intentos) cuando un correo queda en `queued`, `preparing`, `sending` o `accepted` pendiente de `email_sent_at`, actualizando la UI sin recargar la página.
- **Notificaciones y borradores**: `AuthContext`, `NotificationContext` (polling cada 30s solo con pestaña visible) y `usePersistedFormDraft` (espejo local + persistencia remota en MySQL `form_drafts`).

### 5.4 Arquitectura de temas Claro / Oscuro
- **Script pre-paint sin parpadeo** ([index.html](../frontend/index.html)): antes de cargar React, inspecciona `location.pathname` para elegir `portal_theme` (en `/portal*`) o `theme` (en backoffice), usa `"dark"` como valor por defecto y aplica la clase `.dark`, `data-theme` y `style.colorScheme` sobre `<html>`.
- **Sincronización reactiva** ([ThemeContext.jsx](../frontend/src/context/ThemeContext.jsx)): aplica cambios de ámbito (`admin` vs `portal`) antes del pintado con `useLayoutEffect`, sincroniza preferencias entre pestañas mediante el evento `window` `storage` y ejecuta transiciones suaves con `document.startViewTransition` respetando `prefers-reduced-motion: reduce`.

### 5.5 Agrupación de variantes/folios, columnas dinámicas y exportaciones
- **Agrupación de variantes y selección de folios**:
  - En `/productos` y `/portal/catalog`, `groupProductsByName` ([productHelpers.jsx](../frontend/src/pages/home/products/productHelpers.jsx)) agrupa productos homónimos con distintos folios y abre [FolioSelectionModal.jsx](../frontend/src/pages/home/products/FolioSelectionModal.jsx) para elegir la variante activa.
  - En `/cotizaciones/nueva`, `groupQuoteProductResults` ([productGrouping.js](../frontend/src/pages/home/create-quote/productGrouping.js)) consolida resultados del buscador y [QuoteProductVariantSelect.jsx](../frontend/src/pages/home/create-quote/QuoteProductVariantSelect.jsx) permite alternar el folio directamente en la fila.
  - En `/portal/dashboard` (`"Mis Servicios"`), `groupServicesByName` ([portalDashboardHelpers.js](../frontend/src/pages/portal/dashboard/portalDashboardHelpers.js)) agrupa servicios por nombre y despliega un selector modal de folios/vigencias.
- **Reglas de columnas en Clientes y Detalle de Cliente** ([clientTableHelpers.js](../frontend/src/pages/home/clients/clientTableHelpers.js), [clientDetailHelpers.js](../frontend/src/pages/home/client-detail/clientDetailHelpers.js)):
  - `DEFAULT_VISIBLE_CLIENT_COLUMNS` mantiene siempre fijas las **4 columnas principales** (`business_name`, `rfc`, `email1`, `celular`), evitando que el orden de un Excel importado reemplace datos esenciales.
  - `SYSTEM_CLIENT_COLUMNS` y `CLIENT_DETAIL_HIDDEN_FIELDS` ocultan banderas internas y posibles columnas de contactos (`full_name`, `puesto`, etc.) creadas por importaciones cruzadas.
  - En [ClientGeneralDetails.jsx](../frontend/src/pages/home/client-detail/ClientGeneralDetails.jsx), `getClientGeneralFields` muestra `"—"` en las columnas base (`CORE_CLIENT_GENERAL_COLUMNS`), omite campos dinámicos personalizados cuando están vacíos y mantiene `rfc` en modo solo lectura al editar.
- **Exportaciones tabulares y documentales**:
  - **Listados tabulares**: exportación a PDF con [pdfTableExport.js](../frontend/src/utils/pdfTableExport.js) y a Excel con [excelExport.js](../frontend/src/utils/excelExport.js).
  - **Cotizaciones** ([useQuotePdf.js](../frontend/src/pages/home/quotes/hooks/useQuotePdf.js)): PDF paginado generado en servidor con Puppeteer (`generateQuotePdf`) y documento Word `.doc` generado en cliente con HTML compatible con MS Word.
  - **Ventas** ([saleExport.js](../frontend/src/pages/home/sales/saleExport.js)): documento Word `.doc` (`exportSaleWord`) y PDF visual en cliente (`exportSalePdf` con `html2canvas` + `jsPDF`), el cual captura en vivo el nodo `[data-export-preview="sale"]` incluyendo sus clases `dark:*` si el tema oscuro está activo.

---

## 6. Paquete `shared/` (única fuente de verdad)

| Archivo | Qué centraliza | Quién lo usa |
| --- | --- | --- |
| [quotePricingRules.js](../shared/quotePricingRules.js) | `IVA_RATE = 0.16`, redondeo monetario, normalización de cantidades/descuentos (0–100%) y cálculo de subtotales/totales | Frontend (`@shared`) para vista en vivo/exportación y Backend (`quotePricing.service.js`, `preparePayload.js`) para cálculo autoritativo |
| [salesSummary.js](../shared/salesSummary.js) | Límites de exportación (lotes de 1,000, máx. 10,000 filas / 32 MB), normalización de búsqueda, formato y facetas | Backend (`salesPage.js`) y Frontend (vistas y exportadores de ventas) |
| [validation.js](../shared/validation.js) | Regla de contraseñas seguras del **backoffice** (`isStrongPassword`: `>= 8` caracteres, mayúscula, minúscula, número y símbolo) | Backend ([userActions.js](../backend/src/modules/users/userActions.js)) y Frontend de backoffice ([Login.jsx](../frontend/src/pages/auth/Login.jsx), [Register.jsx](../frontend/src/pages/auth/Register.jsx)). *Las claves del portal validan `>= 6` caracteres en [portalPasswordActions.js](../backend/src/modules/users/portalPasswordActions.js), [PortalSettings.jsx](../frontend/src/pages/portal/PortalSettings.jsx) y [PortalResetPassword.jsx](../frontend/src/pages/portal/PortalResetPassword.jsx).* |

---

## 7. Base de datos MySQL (24 tablas)

Definida en [baseline.sql](../backend/sql/baseline.sql) más las migraciones `001` a `029`:

- **Identidad y seguridad (6)**: `roles`, `users`, `auth_sessions`, `auth_attempt_windows`, `form_drafts`, `schema_migrations`.
- **Clientes y contactos (3)**: `clients` *(con columnas dinámicas)*, `clients_column_meta`, `client_contacts` *(con columnas dinámicas)*.
- **Catálogo y asignaciones (7)**: `products`, `product_categories`, `product_price_history`, `product_update_history`, `client_products`, `contact_products`, `services`.
- **Comercial (4)**: `quotes`, `quote_items`, `sales`, `sale_items` (`quote_item_id UNIQUE` impide vender dos veces la misma partida).
- **Soporte y mensajería (4)**: `support_conversations`, `support_messages`, `email_outbox`, `email_outbox_intents`.

```mermaid
erDiagram
  CLIENTS ||--o{ CLIENT_CONTACTS : "tiene"
  CLIENTS ||--o{ QUOTES : "recibe"
  CLIENT_CONTACTS ||--o{ QUOTES : "destinatario"
  QUOTES ||--|{ QUOTE_ITEMS : "contiene"
  PRODUCTS ||--o{ QUOTE_ITEMS : "cotizado"
  QUOTES ||--o{ SALES : "origina"
  SALES ||--|{ SALE_ITEMS : "contiene"
  QUOTE_ITEMS ||--o| SALE_ITEMS : "vendido 1 vez"
  CLIENT_CONTACTS ||--o{ CONTACT_PRODUCTS : "posee"
  PRODUCTS ||--o{ CONTACT_PRODUCTS : "asignado"
  CONTACT_PRODUCTS ||--o| SERVICES : "materializa"
  CLIENT_CONTACTS ||--o{ SUPPORT_CONVERSATIONS : "inicia"
  SUPPORT_CONVERSATIONS ||--o{ SUPPORT_MESSAGES : "contiene"
```

> [!NOTE]
> **Retiro de pólizas**: la migración `025_remove_business_policies.sql` eliminó la tabla `policies` y limpió productos/categorías de tipo `POLICY`. La ruta `/polizas` en el frontend hoy redirige a `/cotizaciones/aceptadas`.

### Semántica real de eliminación (muy importante al modificar código)

| Entidad y actor | Acción real en MySQL |
| --- | --- |
| Contacto (Backoffice) | **Deshabilitación lógica** (`is_active = 0, has_portal_access = 0`) tras guardar snapshot `contact_name` y revocar sesiones del portal |
| Cliente (Backoffice) | **Borrado físico** tras guardar snapshots de nombres en `quotes`/`sales` y revocar sesiones del portal |
| Asignación de producto/servicio (Backoffice o Portal) | **Borrado físico** de `contact_products` (`deleteContactProduct` / `deletePortalContactProduct` en [contactProducts.usecase.js](../backend/src/modules/contacts/application/contactProducts.usecase.js), este último restringido a servicios del propio contacto), que elimina en cascada su registro en `services` (`ON DELETE CASCADE`) |
| Cotización (Backoffice) | **Borrado físico** de `quote_items` + `quotes` (bloqueado si tiene venta asociada) |
| Cotización / Venta (Portal) | **Ocultado lógico**: `is_deleted_portal = 1` (el backoffice la sigue viendo) |
| Venta (Backoffice) | **Borrado físico** de `sale_items` + `sales` |
| Mensaje de soporte | **Inmutable**: no se puede eliminar (`ON DELETE RESTRICT`) |

---

## 8. Cuatro flujos reales trazados de punta a punta

Para dominar cualquier proyecto, sigue un cable completo desde el clic hasta la base de datos:

### Flujo 1 — Crear una cotización (GraphQL)
1. **UI**: [CreateQuote.jsx](../frontend/src/pages/home/CreateQuote.jsx) calcula totales en vivo con `shared/quotePricingRules.js` y delega en [useCreateQuote.js](../frontend/src/pages/home/create-quote/hooks/useCreateQuote.js).
2. **Transporte**: `createQuoteApi()` ([quotes.api.js](../frontend/src/actionsAPI/quotes.api.js)) -> `gql()` -> `axiosClient` envía la cookie `bc_admin_session`, `X-Session-Kind: admin` y `X-CSRF-Token`.
3. **Borde**: `authMiddleware` + `createCsrfMiddleware` + `graphqlDocumentGuard` + `queryBudgetPlugin`.
4. **Resolver**: `createQuote` en [quotes.mutation.js](../backend/src/graphql/resolvers/mutation/quotes.mutation.js) valida rol `ADMIN`/`VENTAS` y llama a `createQuoteAction`.
5. **Caso de uso**: [createQuote.usecase.js](../backend/src/modules/quotes/application/createQuote.usecase.js) consulta precios reales en MySQL, **recalcula importes en servidor** (nunca confía en totales del navegador) y resuelve un folio único.
6. **Persistencia**: [quote.repository.js](../backend/src/repositories/quote.repository.js) abre transacción, guarda snapshots de nombres, inserta cabecera (`quotes`) y partidas (`quote_items`), y confirma (`COMMIT`).

### Flujo 2 — Importar clientes con columnas dinámicas (REST)
1. **UI -> REST**: `POST /api/clients/import-local-base64` o `/import-drive` pasa por [clients.routes.js](../backend/src/routes/clients.routes.js) (`requireBackofficeRole`).
2. **Motor dinámico**: [clientsDynamic.service.js](../backend/src/services/clientsDynamic.service.js) parsea el Excel, inspecciona las columnas actuales de `clients` en `information_schema.COLUMNS` y empareja encabezados con [columnMapper.service.js](../backend/src/services/columnMapper.service.js).
3. **Evolución de esquema**: para columnas nuevas, sanitiza nombres, ejecuta `ALTER TABLE clients ADD COLUMN <col> TEXT NULL`, inserta las filas y guarda etiquetas/orden en `clients_column_meta`. En el frontend, las 4 columnas principales (`business_name`, `rfc`, `email1`, `celular`) se mantienen fijas y las secundarias van al panel desplegable.

### Flujo 3 — Chat de soporte en tiempo real (Socket.IO)
1. **Conexión**: [socketManager.js](../frontend/src/utils/socketManager.js) conecta con `withCredentials: true` y `auth: { kind }` (sin enviar tokens en JS).
2. **Seguridad continua**: [chat.auth.js](../backend/src/chat/chat.auth.js) valida `Origin` y la cookie de sesión en el handshake, **revalida la sesión en cada paquete (`socket.use`)** y desconecta en vivo si la sesión se revoca o caduca.
3. **Salas y propiedad**: [chat.access.js](../backend/src/chat/chat.access.js) garantiza que un contacto solo opere su propia conversación (`conv:<id>`), mientras los agentes escuchan la cola en la sala `"agents"`.

### Flujo 4 — Conversión de cotización aceptada a venta y envío durable de correo
1. **Selección comercial**: en `/cotizaciones/aceptadas` ([AcceptedSales.jsx](../frontend/src/pages/home/AcceptedSales.jsx)), `SaleSummaryModal` ([acceptedSalesHelpers.jsx](../frontend/src/pages/home/accepted-sales/acceptedSalesHelpers.jsx)) permite marcar todas o solo algunas partidas pendientes y dispara `createSaleFromQuoteApi()` desde [useAcceptedSalesController.js](../frontend/src/pages/home/accepted-sales/useAcceptedSalesController.js).
2. **Transacción e invariante SQL**: [createSale.usecase.js](../backend/src/modules/sales/application/createSale.usecase.js) (`createSaleFromQuoteAction`) abre transacción, verifica que la cotización esté `ACEPTADA` y sin partidas repetidas, inserta `sales` y `sale_items` (respaldado por `sale_items.quote_item_id UNIQUE` para impedir doble venta), asigna folio `VTA-XXXXXX`, activa visibilidad en portal y encola el aviso en `email_outbox` dentro del mismo `COMMIT` antes de redirigir a `/ventas/:id`.
3. **Despacho SMTP y conciliación en UI**: al enviar correo desde [SaleDetail.jsx](../frontend/src/pages/home/SaleDetail.jsx) ([saleEmail.usecase.js](../backend/src/modules/sales/application/saleEmail.usecase.js)) o desde cotizaciones ([useQuoteEmail.js](../frontend/src/pages/home/quotes/hooks/useQuoteEmail.js)), `withEmailIntent` ([email.api.js](../frontend/src/actionsAPI/email.api.js)) evita duplicados, el worker ([worker.js](../backend/src/services/email/worker.js)) entrega por SMTP y marca `email_sent_at`, y `waitForEmailDelivery` hace polling automático hasta confirmar el envío en pantalla.

---

## 9. Cómo estudiar el proyecto al 100%

Consulta la ruta completa por fases y ejercicios en [plan_estudio_business_control.md](plan_estudio_business_control.md), o sigue este recorrido rápido en 5 pasos:

1. **Contratos primero (30 min)**:
   - Lee [schema.graphql](../backend/src/graphql/schema.graphql) y [baseline.sql](../backend/sql/baseline.sql). Con esos dos archivos ya conoces **todos los datos y todas las operaciones** del sistema.
2. **Arranque y frontera de seguridad (30 min)**:
   - Lee [index.js](../backend/src/index.js), [createApp.js](../backend/src/server/createApp.js) y [routes.jsx](../frontend/src/routes.jsx).
3. **Un módulo vertical completo (1 hora)**:
   - Toma **Cotizaciones** (`quotes`), que es el módulo mejor estructurado: sigue `CreateQuote.jsx` -> `quotes.api.js` -> `quotes.mutation.js` -> `modules/quotes/createQuote.js` -> `createQuote.usecase.js` -> `quote.repository.js`.
4. **Los 3 casos especiales (1 hora)**:
   - Columnas dinámicas (`clientsDynamic.service.js`), chat seguro (`chat.gateway.js` + `chat.auth.js`) y outbox de correo (`services/email/outbox.js`).
5. **Usa las herramientas de mapa que ya tienes en el repo**:
   - **Knowledge Graph (`graphify`)**: ejecuta `graphify query "<tu pregunta>"`, `graphify explain "<concepto>"` o `graphify path "<A>" "<B>"` para ver relaciones exactas sin perderte en grep.
   - **Pruebas como documentación viva**: correr `pnpm test` (sin MySQL) y leer los tests en `backend/tests/` y `frontend/src/**/*.test.*` te muestra los contratos exactos que el sistema garantiza.

---

## 10. Guías especializadas e inconsistencias vigentes en el código

### Documentación especializada en `docs/`
- [MANUAL_COMPLETO.md](MANUAL_COMPLETO.md): manual funcional, técnico y operativo completo.
- [SESSION_SECURITY.md](SESSION_SECURITY.md): cookies `HttpOnly`, CSRF, revocación y presupuestos GraphQL.
- [AUTH_RATE_LIMITING.md](AUTH_RATE_LIMITING.md): límites de intentos de autenticación y proxies.
- [EMAIL_DELIVERY.md](EMAIL_DELIVERY.md): cola cifrada `email_outbox`, worker SMTP y reconciliación.
- [PDF_CAPACITY.md](PDF_CAPACITY.md): capacidad acotada de Puppeteer y manejo de errores.
- [DATABASE_MIGRATIONS.md](DATABASE_MIGRATIONS.md): migraciones verificables con checksums SHA-256.
- [PERFORMANCE.md](PERFORMANCE.md): paginación de ventas por snapshot, caché por sesión y pool acotado.
- [HARDENING_PROGRESS.md](HARDENING_PROGRESS.md): historial verificado de etapas 1 a 8 y trabajo posterior.

### Inconsistencias reales vigentes en el código
1. **Brecha de rol `SOPORTE`**: en el frontend [routes.jsx](../frontend/src/routes.jsx) deja entrar a `SOPORTE` a `/registrar-productos`, `/cotizaciones/*` y `/ventas/*`, pero los resolvers [quotes.query.js](../backend/src/graphql/resolvers/query/quotes.query.js), [sales.query.js](../backend/src/graphql/resolvers/query/sales.query.js), [products.mutation.js](../backend/src/graphql/resolvers/mutation/products.mutation.js) y [categories.mutation.js](../backend/src/graphql/resolvers/mutation/categories.mutation.js) solo permiten `ADMIN`, `VENTAS` y (en consultas específicas) `CONTACT_PORTAL`.
2. **Eliminación de clientes**: aunque `clients` tiene columna `is_deleted`, [deleteClient.usecase.js](../backend/src/modules/clients/application/deleteClient.usecase.js) ejecuta borrado físico tras copiar snapshots de nombres y revocar sesiones del portal.
3. **Cobertura Vitest acotada**: los umbrales de cobertura de [vitest.config.js](../vitest.config.js) solo miden 15 archivos seleccionados, no toda la aplicación.
