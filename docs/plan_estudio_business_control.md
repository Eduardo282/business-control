# Plan de estudio integral — Dominar Business Control al 100%

> **Objetivo:** comprender, diagnosticar, modificar y evolucionar todo el monorepo de **Business Control** (Frontend, `shared/`, Backend, MySQL, Seguridad y Pruebas) de forma autónoma.
> **Ritmo sugerido:** 1–2 horas diarias durante ~4 semanas. Prioriza profundidad real sobre velocidad.

---

## La idea clave antes de empezar

El monorepo completo suma:
- **Frontend (`frontend/src`)**: 219 archivos fuente (217 módulos `.js`/`.jsx` + 1 hoja `.css` + 1 recurso `.png`) y 70 archivos de pruebas (`289` en total).
- **Backend (`backend/src` + `sql/`)**: 152 archivos de código + 47 archivos de pruebas (`backend/tests/`) + `baseline.sql` + 29 migraciones SQL (`001` a `029`).
- **Reglas compartidas (`shared/`)**: 3 módulos de dominio puro + 2 archivos de pruebas (`shared/tests/`).
- **End-to-End (`tests/e2e/`)**: 6 archivos de pruebas en navegador real con Playwright.

**No necesitas leer los casi 500 archivos uno por uno.** Un sistema bien estructurado funciona como un edificio: tiene **contratos y cimientos** (esquema SQL, GraphQL, sesión, temas, pool, transporte HTTP), **pisos que repiten el mismo plano** (módulos CRUD y tablas) y **cuartos de máquinas especializados** (columnas dinámicas, outbox de correo, cola de PDFs, chat Socket.IO). Si dominas los cimientos, un piso completo de punta a punta y cada cuarto de máquinas, dominas todo el proyecto.

```mermaid
flowchart TD
  F0["Fase 0-1: Fundamentos + Uso real del producto"] --> F2["Fase 2: Contratos (MySQL, GraphQL y shared/)"]
  F2 --> F3["Fase 3-4: Frontend (Cimientos + Módulo Productos + Patrón repetido)"]
  F3 --> F5["Fase 5: Backend por capas (Seguridad, GraphQL, Módulos y Pool)"]
  F5 --> F6["Fase 6: Los 6 motores especiales (REST dinámico, Outbox, PDF, Chat, Portal, Ventas)"]
  F6 --> F7["Fase 7: Suite de pruebas + 7 ejercicios prácticos de código"]
```

**Regla de avance:** no pases a la siguiente fase si no puedes **explicar con tus propias palabras** (en voz alta o en papel) qué hace cada pieza y por qué existe.

---

## Fase 0 — Autoevaluación de fundamentos

Marca con honestidad qué conceptos ya dominas. Si alguno está flojo, repásalo con un ejemplo aislado de 20 líneas antes de buscarlo dentro del proyecto.

### Frontend y JavaScript
| Concepto | ¿Lo puedes explicar y usar? | Dónde aparece en el proyecto |
| --- | --- | --- |
| ES Modules (`import`/`export`), `async/await`, `Promise` | ☐ | Todo el monorepo (`"type": "module"`) |
| React: props, estado (`useState`), efectos (`useEffect`), `useMemo`, `useCallback` | ☐ | Todas las pantallas y controladores |
| Custom Hooks (`useAlgo`) y separación contenedor / vista | ☐ | `useClientsController.js`, `useProductsTable.js` |
| Context API (`createContext`, `Provider`, `useContext`) | ☐ | `AuthContext.jsx`, `ThemeContext.jsx`, `NotificationContext.jsx` |
| React Router v6 (`Routes`, `Outlet`, `useParams`, `Navigate`) | ☐ | `routes.jsx`, `Layout.jsx`, `PortalLayout.jsx` |
| TanStack Query v5 (`useQuery`, `useMutation`, `queryKey`, invalidación) | ☐ | `main.jsx`, `useClientRecord.js`, `useSalesPage.js` |
| TanStack Table v8 (columnas, ordenamiento, paginación, expansión) | ☐ | `useClientsTable.js`, `useProductsTable.js` |
| Tailwind CSS y variante `dark:` | ☐ | Todos los componentes `.jsx` |

### Backend, API, Seguridad y Base de Datos
| Concepto | ¿Lo puedes explicar y usar? | Dónde aparece en el proyecto |
| --- | --- | --- |
| Express: cadena de middlewares (`req`, `res`, `next`) y códigos HTTP | ☐ | `createApp.js`, `auth.middleware.js`, `routes/` |
| GraphQL: schema, `Query`, `Mutation`, `input`, resolvers y problema N+1 | ☐ | `schema.graphql`, `resolvers/`, `createLoaders.js` |
| Cookies `HttpOnly`, `SameSite=Strict`, CORS con credenciales y CSRF | ☐ | `sessions.js`, `sessionHttp.js`, `createApiClient.js` |
| SQL relacional: `JOIN`, claves foráneas (`ON DELETE`), transacciones (`BEGIN`/`COMMIT`/`ROLLBACK`) e índices | ☐ | `baseline.sql`, `repositories/*.repository.js` |
| WebSockets / eventos bidireccionales y salas (rooms) | ☐ | `chat.gateway.js`, `socketManager.js` |

---

## Fase 1 — Usarlo como usuario y mapear el negocio (Días 1–2)

El código es la traducción técnica de reglas comerciales. Si no conoces primero el flujo comercial, el código parece arbitrario.

1. Levanta el entorno local siguiendo [README.md](../README.md):
   ```powershell
   docker compose up -d db
   pnpm dev:backend
   pnpm dev:frontend
   ```
2. Ejecuta las pruebas sin base de datos para confirmar tu línea base:
   ```powershell
   pnpm test
   ```
3. Completa el **ciclo comercial de punta a punta** en el navegador:
   - Como `ADMIN`/`VENTAS`: registra categoría y producto → crea cliente y contacto → habilita acceso al portal al contacto → crea cotización → envíala al portal.
   - Como `CONTACT_PORTAL` (en `/portal/login`): revisa el catálogo → solicita o acepta la cotización → abre una conversación de soporte.
   - De vuelta en Backoffice: atiende el chat en `/soporte` → convierte la cotización aceptada en venta en `/cotizaciones/aceptadas` → consulta `/ventas` y exporta PDF/Excel/Word.
4. **Entregable:** una hoja en tu cuaderno con la tabla `Pantalla | Ruta URL | Rol permitido | Qué tablas toca`.

---

## Fase 2 — Los 3 contratos maestros (Días 3–4)

Antes de leer lógica, lee los **tres contratos** que mandan sobre todo el sistema. Con esto tendrás el mapa completo de datos y operaciones:

| Orden | Archivo | Qué debes identificar al leerlo |
| --- | --- | --- |
| 1 | [baseline.sql](../backend/sql/baseline.sql) y `backend/sql/migrations/` (`025`–`029`) | Las **24 tablas activas**, cómo se conectan `clients` → `client_contacts` → `quotes` → `quote_items` → `sales` → `sale_items`, por qué `sale_items.quote_item_id` es `UNIQUE`, y dónde se guardan sesiones (`auth_sessions`) y correos (`email_outbox`). |
| 2 | [schema.graphql](../backend/src/graphql/schema.graphql) | Todas las `Query` y `Mutation` disponibles, qué tipos devuelven y qué `input` reciben. |
| 3 | [quotePricingRules.js](../shared/quotePricingRules.js), [salesSummary.js](../shared/salesSummary.js), [validation.js](../shared/validation.js) | Por qué el IVA (16%), los descuentos y los topes de exportación de ventas viven en `shared/` para React y Node.js, y cuál es el alcance exacto de `validation.js`: valida la fortaleza de contraseñas del **backoffice** (`>= 8` caracteres, mayúscula, minúscula, dígito y símbolo en `userActions.js`, `Login.jsx` y `Register.jsx`), mientras que el portal aplica longitud mínima `>= 6` en [portalPasswordActions.js](../backend/src/modules/users/portalPasswordActions.js), [PortalSettings.jsx](../frontend/src/pages/portal/PortalSettings.jsx) y [PortalResetPassword.jsx](../frontend/src/pages/portal/PortalResetPassword.jsx). |

> [!IMPORTANT]
> Revisa en [MANUAL_COMPLETO.md](MANUAL_COMPLETO.md) y en [guia_arquitectura_business_control.md](guia_arquitectura_business_control.md) (sección 7) la **matriz de eliminación**: eliminar un contacto lo deshabilita (`is_active = 0`), eliminar desde el portal solo oculta cotizaciones/ventas (`is_deleted_portal = 1`), eliminar una asignación en `contact_products` (backoffice o portal) borra físicamente y arrastra en cascada su registro en `services`, eliminar cliente o venta desde backoffice borra físicamente tras guardar snapshots, y los mensajes de chat son inmutables.

**Entregable:** dibuja a mano las relaciones entre las 8 tablas comerciales principales y anota al lado qué pasa al "eliminar" cada una.

---

## Fase 3 — Cimientos del Frontend (Días 5–7)

Lee **únicamente estos 9 archivos clave** en orden. Para cada uno escribe 3 líneas: qué responsabilidad tiene, de quién depende y quién lo consume.

| Orden | Archivo | Pregunta que debes poder responder |
| --- | --- | --- |
| 1 | [index.html](../frontend/index.html) y [ThemeContext.jsx](../frontend/src/context/ThemeContext.jsx) | ¿Cómo evita el script pre-paint el parpadeo de color separando `theme` (backoffice) y `portal_theme` (`/portal*`), cómo sincroniza pestañas vía `storage` y cómo usa `startViewTransition` respetando `prefers-reduced-motion`? |
| 2 | [main.jsx](../frontend/src/main.jsx) | ¿Qué providers envuelven la aplicación y cómo se configura `QueryClient`? |
| 3 | [App.jsx](../frontend/src/App.jsx) | ¿Cómo se inicializa la app antes de pintar rutas? |
| 4 | [routes.jsx](../frontend/src/routes.jsx) | ¿Cómo se dividen las rutas de Backoffice y Portal, cuáles usan `React.lazy`, y qué protegen `ProtectedRoute`, `RoleGate`, `MasterPasswordGate` y `RolesAccessGate`? |
| 5 | [Layout.jsx](../frontend/src/pages/home/Layout.jsx) | ¿Cómo ensambla el shell del backoffice (`Sidebar`, `Topbar` y `AmbientGlowBackground` de `components/layout/`) junto con el `Outlet` de cada ruta? |
| 6 | [AuthContext.jsx](../frontend/src/context/AuthContext.jsx) | ¿Cómo se hidrata la sesión del backoffice al recargar el navegador? |
| 7 | [session.js](../frontend/src/services/session.js) | ¿Por qué la sesión vive en memoria RAM con dos slots (`admin` y `portal`) y borra tokens viejos de `localStorage`? |
| 8 | [createApiClient.js](../frontend/src/services/createApiClient.js) | ¿Por qué existen 3 clientes Axios (`axiosClient`, `adminAxiosClient`, `portalAxiosClient`) y qué hacen los headers `X-Session-Kind` y `X-CSRF-Token`? |
| 9 | [graphqlClient.js](../frontend/src/utils/graphqlClient.js) | ¿Cómo envía `gql()` las operaciones GraphQL y cómo traduce errores de sesión/CSRF/rate-limit? |

**Entregable:** diagrama en papel del árbol de rutas (Backoffice vs Portal) indicando qué guard protege cada grupo y qué clave de tema usa cada superficie.

---

## Fase 4 — Un módulo vertical y el molde repetido del Frontend (Días 8–12)

### Parte A — Trazar el módulo Productos de punta a punta (Días 8–10)

```mermaid
flowchart LR
  P["Products.jsx (contenedor)"] --> C["useProductsController.js (estado y API)"]
  P --> T["useProductsTable.js (TanStack Table)"]
  P --> E["useProductExports.js (PDF/Excel)"]
  P --> V["ProductsView.jsx (UI pura)"]
  C --> API["actionsAPI/products.api.js"]
  API --> G["utils/graphqlClient.js gql()"]
  G --> Q["backend: products.query.js"]
  Q --> M["modules/products/productActions.js"]
  M --> R["repositories/product.repository.js"]
  R --> DB[("MySQL: products")]
```

**Práctica obligatoria:**
1. Abre `/productos` con **DevTools → Network** (filtra `graphql`) e inspecciona el payload enviado y el JSON recibido.
2. Con **React Developer Tools**, inspecciona el estado dentro de `useProductsController`, incluyendo cómo `groupProductsByName` ([productHelpers.jsx](../frontend/src/pages/home/products/productHelpers.jsx)) consolida variantes del mismo producto y cómo [FolioSelectionModal.jsx](../frontend/src/pages/home/products/FolioSelectionModal.jsx) cambia el folio seleccionado.
3. Coloca un `debugger;` en `useProductsController.js`, recarga la página y sigue la ejecución línea por línea.
4. Sigue la llamada en el backend: [products.query.js](../backend/src/graphql/resolvers/query/products.query.js) → `productActions.js` → [product.repository.js](../backend/src/repositories/product.repository.js).

### Parte B — Reconocer el mismo patrón en el resto del Frontend (Días 11–12)

Compara `pages/home/products/` contra `pages/home/clients/`, `sales-list/`, `quote-history/`, `accepted-sales/` y `portal/catalog/`:

| Rol en el patrón | Ejemplo en Productos | Ejemplo en Clientes | Responsabilidad única |
| --- | --- | --- | --- |
| Contenedor de ruta | `Products.jsx` | `Clients.jsx` | Conectar hooks y pasar props a la vista |
| Hook controlador | `useProductsController.js` | `useClientsController.js` | Estado, llamadas API, filtros, modales |
| Hook de tabla | `useProductsTable.js` | `useClientsTable.js` | Columnas, ordenamiento y paginación |
| Hook de exportación | `useProductExports.js` | `useClientExports.js` | Generación de Excel y PDF |
| Vista presentacional | `ProductsView.jsx` | `ClientsView.jsx` | Renderizar JSX sin lógica de negocio |

> [!TIP]
> Observa también cómo se reutiliza el **patrón de agrupación de variantes por folio** en tres pantallas adicionales: `/portal/catalog` (`groupProductsByName` + `FolioSelectionModal`), `/cotizaciones/nueva` (`groupQuoteProductResults` en [productGrouping.js](../frontend/src/pages/home/create-quote/productGrouping.js) + [QuoteProductVariantSelect.jsx](../frontend/src/pages/home/create-quote/QuoteProductVariantSelect.jsx)) y `/portal/dashboard` (`groupServicesByName` en [portalDashboardHelpers.js](../frontend/src/pages/portal/dashboard/portalDashboardHelpers.js)).

**Entregable:** tabla mapeando controlador, tabla y vista de cada subcarpeta de `frontend/src/pages/home/`.

---

## Fase 5 — Arquitectura interna del Backend (Días 13–17)

Aquí cubres el servidor completo para no ver el backend como una "caja negra".

```mermaid
flowchart LR
  REQ["Petición HTTP"] --> APP["createApp.js (Helmet, CORS, Cookies)"]
  APP --> MW["auth.middleware.js + sessionHttp.js (CSRF)"]
  MW --> GQL["createApolloGraphqlServer.js + queryBudget.js"]
  GQL --> RES["Resolver + Policy + DataLoaders"]
  RES --> ACT["*Actions.js (Composition Root)"]
  ACT --> UC["application/*.usecase.js + domain/"]
  UC --> REPO["repositories/*.repository.js"]
  REPO --> POOL["boundedPool.js -> MySQL 8"]
```

### Día 13 — Arranque y configuración
- Lee [index.js](../backend/src/index.js), [env.js](../backend/src/config/env.js) y [createApp.js](../backend/src/server/createApp.js).
- Entiende qué valida `validateEnv()` en producción, cómo se fuerzan las banderas de seguridad en cookies y cómo se apaga limpiamente el servidor (`SIGTERM`/`SIGINT`).

### Día 14 — Seguridad real: sesiones opacas, CSRF y rate limiting
- Lee [auth.middleware.js](../backend/src/middlewares/auth.middleware.js) → [sessions.js](../backend/src/security/sessions.js) → [sessionStore.js](../backend/src/security/sessionStore.js) → [sessionHttp.js](../backend/src/security/sessionHttp.js) → [authAttemptLimiter.js](../backend/src/security/authAttemptLimiter.js).
- Preguntas clave: ¿Qué es `credential_binding` y por qué invalida la sesión al instante si cambia el rol o la contraseña? ¿Cómo bloquea `authAttemptLimiter` ataques con aliases GraphQL usando MySQL? Apóyate en [SESSION_SECURITY.md](SESSION_SECURITY.md).

### Día 15 — Capa GraphQL: presupuestos anti-DoS, políticas y DataLoaders
- Lee [createApolloGraphqlServer.js](../backend/src/server/createApolloGraphqlServer.js), [queryBudget.js](../backend/src/graphql/queryBudget.js), [createLoaders.js](../backend/src/graphql/dataloaders/createLoaders.js) y [quoteAccess.policy.js](../backend/src/graphql/policies/quoteAccess.policy.js).
- Entiende cómo `BatchLoader` agrupa lecturas por petición con `queueMicrotask` para evitar cientos de queries repetidas (N+1) y cómo `queryBudgetPlugin` frena consultas abusivas y restringe a 1 por petición las 4 operaciones costosas (`generateQuotePdf`, `sendQuoteEmail`, `sendSaleEmail`, `resolveQuoteRequest`).

### Días 16–17 — Módulos de dominio, repositorios y `boundedPool`
- Estudia `backend/src/modules/quotes/` como módulo modelo de arquitectura por capas:
  1. Raíz de composición: [quoteActions.js](../backend/src/modules/quotes/quoteActions.js) y [createQuote.js](../backend/src/modules/quotes/createQuote.js).
  2. Caso de uso: [createQuote.usecase.js](../backend/src/modules/quotes/application/createQuote.usecase.js).
  3. Reglas puras de dominio: [quoteRules.js](../backend/src/modules/quotes/domain/quoteRules.js).
  4. Persistencia transaccional: [quote.repository.js](../backend/src/repositories/quote.repository.js) sobre [boundedPool.js](../backend/src/config/boundedPool.js).
- Compara cómo ese mismo esquema se repite en `modules/sales/`, `modules/products/`, `modules/clients/`, `modules/contacts/` y `modules/services/`.

**Entregable:** diagrama de secuencia de `createQuote` desde el resolver hasta el `COMMIT` en MySQL, indicando qué capa valida permisos, cuál recalcula precios y cuál ejecuta SQL.

---

## Fase 6 — Los 6 motores especializados del proyecto (Días 18–24)

Dedica un día a cada uno de los subsistemas que tienen ingeniería a medida:

1. **Cotizaciones → Ventas parciales, exportaciones y paginación por snapshot** (Día 18):
   - Creación y conversión: [CreateQuote.jsx](../frontend/src/pages/home/CreateQuote.jsx) + [useCreateQuote.js](../frontend/src/pages/home/create-quote/hooks/useCreateQuote.js) → aceptación en portal → [AcceptedSales.jsx](../frontend/src/pages/home/AcceptedSales.jsx) + `SaleSummaryModal` ([acceptedSalesHelpers.jsx](../frontend/src/pages/home/accepted-sales/acceptedSalesHelpers.jsx)) + [useAcceptedSalesController.js](../frontend/src/pages/home/accepted-sales/useAcceptedSalesController.js) → [createSale.usecase.js](../backend/src/modules/sales/application/createSale.usecase.js) (`createSaleFromQuote` e invariante `sale_items.quote_item_id UNIQUE`).
   - Paginación y exportación: [salesPage.js](../backend/src/modules/sales/salesPage.js), [PERFORMANCE.md](PERFORMANCE.md) (`REPEATABLE READ` + `snapshotToken`), [useQuotePdf.js](../frontend/src/pages/home/quotes/hooks/useQuotePdf.js) (PDF en servidor + Word) y [saleExport.js](../frontend/src/pages/home/sales/saleExport.js) (Word + PDF visual con `html2canvas`).
2. **REST y motor de columnas dinámicas de Clientes/Contactos** (Día 19):
   - Backend: [clients.routes.js](../backend/src/routes/clients.routes.js) → [clientsDynamic.service.js](../backend/src/services/clientsDynamic.service.js) → [columnMapper.service.js](../backend/src/services/columnMapper.service.js).
   - Frontend: [clientTableHelpers.js](../frontend/src/pages/home/clients/clientTableHelpers.js), [clientDetailHelpers.js](../frontend/src/pages/home/client-detail/clientDetailHelpers.js) y [ClientGeneralDetails.jsx](../frontend/src/pages/home/client-detail/ClientGeneralDetails.jsx). Entiende cómo se inspecciona `information_schema.COLUMNS`, cuándo ejecuta `ALTER TABLE` y cómo el frontend fija las 4 columnas principales, oculta banderas internas/columnas cruzadas de contactos, omite campos personalizados vacíos y bloquea la edición de `rfc`.
3. **Portal de contactos y concurrencia entre pestañas** (Día 20):
   - Lee [PortalLayout.jsx](../frontend/src/pages/portal/PortalLayout.jsx), [sessionCookieLock.js](../frontend/src/services/sessionCookieLock.js) (`navigator.locks`) y [sessionQueryCache.js](../frontend/src/services/sessionQueryCache.js). Entiende cómo conviven una sesión `admin` y una sesión `portal` en el mismo navegador sin pisarse la caché.
4. **Chat de soporte en tiempo real con Socket.IO** (Día 21):
   - Frontend: [socketManager.js](../frontend/src/utils/socketManager.js), `PortalSupport.jsx`, `AgentSupport.jsx`.
   - Backend: [chat.gateway.js](../backend/src/chat/chat.gateway.js), [chat.auth.js](../backend/src/chat/chat.auth.js) y [chat.access.js](../backend/src/chat/chat.access.js). Observa cómo `socket.use(...)` revalida la sesión en cada paquete y desconecta sesiones revocadas.
5. **Email Outbox cifrado, polling en UI y cola acotada de PDFs con Puppeteer** (Días 22–23):
   - Correo: [outbox.js](../backend/src/services/email/outbox.js), [worker.js](../backend/src/services/email/worker.js), [preparePayload.js](../backend/src/services/email/preparePayload.js) y [EMAIL_DELIVERY.md](EMAIL_DELIVERY.md) (cifrado en reposo, deduplicación, diferencia entre adjunto pre-renderizado en `sendQuoteEmail` vs preparación asíncrona en `resolveQuoteRequest`, y por qué `uncertain` nunca se reenvía a ciegas). En frontend revisa [email.api.js](../frontend/src/actionsAPI/email.api.js) (`withEmailIntent` + `waitForEmailDelivery`).
   - PDF: [pdfWorkQueue.js](../backend/src/services/pdf/pdfWorkQueue.js), [pdfRenderer.js](../backend/src/services/pdf/pdfRenderer.js) y [PDF_CAPACITY.md](PDF_CAPACITY.md) (máximo 2 renders concurrentes, cola de 8 y limpieza de Chromium).
6. **Migraciones verificables y borradores persistentes** (Día 24):
   - Lee [runMigrations.js](../backend/src/migrations/runMigrations.js), [DATABASE_MIGRATIONS.md](DATABASE_MIGRATIONS.md) (`GET_LOCK` + checksums SHA-256) y `usePersistedFormDraft.js` (`localStorage` + tabla `form_drafts`).

**Entregable:** ficha resumen de media página por cada uno de los 6 motores ("Qué problema resuelve", "Archivos clave", "Qué pasa si falla").

---

## Fase 7 — Suite de pruebas y escalera de 7 ejercicios reales (Día 25 en adelante)

### Entender cómo se protege el proyecto al hacer cambios
Revisa cómo funcionan los 4 niveles de pruebas antes de tocar código:
1. **Unitarias compartidas y backend aislado** ([run-unit.js](../backend/tests/run-unit.js)): corren con red bloqueada y mocks, sin requerir MySQL (`pnpm test:unit`).
2. **Unitarias y de componentes Frontend** ([vitest.config.js](../vitest.config.js)): Vitest + Testing Library (`pnpm test:frontend`).
3. **Integración real con MySQL desechable** ([run-db-integration.js](../backend/tests/run-db-integration.js)): prueba `baseline.sql` + migraciones + transacciones reales sobre una BD `test_*` (`pnpm test:integration:db`).
4. **End-to-End con navegador real** (`tests/e2e/`): Playwright (`pnpm test:e2e`).

### Escalera de ejercicios prácticos (en una rama `git checkout -b estudio/practica`)

| Nivel | Ejercicio práctico | Capas que dominas al completarlo |
| --- | --- | --- |
| 1 | Ajustar un texto o badge en `ProductsToolbar.jsx` verificando modo claro y oscuro (`dark:`) | Presentación y sistema de temas |
| 2 | Agregar una columna calculada visible en `productColumns.jsx` | TanStack Table |
| 3 | Crear un filtro rápido nuevo en `useProductsController.js` y escribir su test en Vitest | Estado en controladores + Vitest |
| 4 | Escribir una prueba unitaria en `shared/tests/` para un caso borde de descuento o redondeo | Reglas de dominio compartidas |
| 5 | Resolver una inconsistencia real documentada: alinear el permiso del rol `SOPORTE` entre [routes.jsx](../frontend/src/routes.jsx) (`/registrar-productos`, `/cotizaciones/*`, `/ventas/*`) y los resolvers GraphQL ([products.mutation.js](../backend/src/graphql/resolvers/mutation/products.mutation.js), [categories.mutation.js](../backend/src/graphql/resolvers/mutation/categories.mutation.js), [quotes.query.js](../backend/src/graphql/resolvers/query/quotes.query.js) y [sales.query.js](../backend/src/graphql/resolvers/query/sales.query.js)), con test unitario en `backend/tests/` | Autorización full-stack + pruebas backend |
| 6 | Trazar y probar un caso de uso en `backend/src/modules/products/` agregando una validación de negocio en `domain/` y su prueba en `backend/tests/product-registration.test.js` | Arquitectura modular del backend |
| 7 | Cambio vertical completo: nueva columna opcional en migración SQL → `schema.graphql` → resolver → caso de uso → repositorio → `actionsAPI` → formulario y tabla React → tests unitarios | Dominio total del monorepo |

Antes de dar por cerrado cualquier nivel, ejecuta siempre:
```powershell
pnpm lint
pnpm test
pnpm build
```

---

## Herramientas de navegación y diagnóstico

| Herramienta | Cuándo usarla |
| --- | --- |
| `graphify query "<pregunta>"` / `graphify path "<A>" "<B>"` | Consultar quién llama a una función o cómo se conectan dos archivos sin buscar a ciegas |
| `Go to Definition` (F12) y `Find All References` (Shift+F12) | Seguir imports de un componente hasta el SQL del repositorio |
| DevTools → Network (pestañas `Fetch/XHR` y `WS`) | Ver peticiones GraphQL, REST (`/auth/*`, `/api/*`), cookies y tramas Socket.IO |
| React Developer Tools | Inspeccionar props, hooks y re-renders en tiempo real |
| `pnpm --dir backend email:verify` / `db:diagnose` | Diagnosticar cola de correo y planes/digests SQL en solo lectura ([dbPerformance.js](../backend/src/diagnostics/dbPerformance.js) exige variables explícitas `DB_DIAGNOSTICS_ENABLED=true` y `DB_DIAGNOSTICS_*`) |
| Archivos `*.test.js` y `*.test.jsx` | Leer ejemplos reales de entradas y salidas esperadas de cada módulo |
| [guia_arquitectura_business_control.md](guia_arquitectura_business_control.md) y [MANUAL_COMPLETO.md](MANUAL_COMPLETO.md) | Consulta rápida de arquitectura y reglas operativas |

---

## Método de estudio efectivo

1. **Cuaderno de arquitectura:** una hoja por flujo dibujada a mano (UI → API → Resolver → Caso de uso → Repositorio → Tabla). Dibujar fuerza al cerebro a detectar huecos de comprensión.
2. **Técnica Feynman:** al terminar cada sesión, resume en 5 renglones qué aprendiste sin mirar el código.
3. **Regla de los 3 archivos abiertos:** mantén como máximo 3 archivos abiertos a la vez mientras estudias un flujo; si necesitas abrir un cuarto, resume primero el anterior y ciérralo.
4. **La IA como tutor, no como muleta:** úsala para hacer preguntas concretas (*"¿por qué `boundedPool` usa un Proxy?"*) o revisar tu razonamiento, pero escribe tus propias notas y resuelve tú mismo los ejercicios de la Fase 7.
5. **Pregunta siempre "¿qué se rompería si quito esto?":** entender qué riesgo evita cada pieza (`X-CSRF-Token`, `credential_binding`, `quote_item_id UNIQUE`, `snapshotToken`) es lo que convierte a alguien que lee código en el dueño técnico del proyecto.

---

## Checklist global de dominio

- [ ] **Fase 0:** fundamentos autoevaluados (React, Express, GraphQL, SQL, Cookies/CSRF) y huecos cubiertos
- [ ] **Fase 1:** ciclo comercial completo recorrido como Backoffice y como Contacto de Portal
- [ ] **Fase 2:** mapa de las 24 tablas MySQL, contrato `schema.graphql` y paquete `shared/` comprendidos
- [ ] **Fase 3:** árbol de rutas, guards, sistema de temas (`index.html` + `ThemeContext`) y sesión en memoria del Frontend diagramados
- [ ] **Fase 4:** módulo Productos (incluyendo variantes/folios) trazado hasta SQL y patrón Container/Controller/Table/View identificado en todas las vistas
- [ ] **Fase 5:** pipeline del Backend (Express, sesiones `HttpOnly`, CSRF, Query Budget, DataLoaders, módulos por capas y `boundedPool`) comprendido
- [ ] **Fase 6:** fichas completadas de los 6 motores especiales (Ventas/Snapshot, REST dinámico, Portal multi-pestaña, Socket.IO, Email Outbox + PDF Queue, Migraciones + Borradores)
- [ ] **Fase 7:** niveles 1 a 7 de ejercicios prácticos resueltos con `pnpm lint`, `pnpm test` y `pnpm build` en verde
