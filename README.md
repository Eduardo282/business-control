# Business Control

[![Quality Gate](https://github.com/Eduardo282/business-control/actions/workflows/playwright.yml/badge.svg)](https://github.com/Eduardo282/business-control/actions/workflows/playwright.yml)

Business Control es una aplicación web para administrar clientes, contactos, productos, cotizaciones y ventas desde un backoffice, con un portal independiente para los contactos de cada cliente. El sistema centraliza el ciclo comercial, desde el registro del catálogo y la creación de una cotización hasta su respuesta en el portal, la generación de la venta y el soporte posterior.

El repositorio es un monorepo de `pnpm` compuesto por una aplicación React, una API Node.js con GraphQL y REST, reglas de negocio compartidas y una base de datos MySQL.

## Vista rápida

| Componente   | Responsabilidad                                       | Puerto local                             |
| ------------ | ----------------------------------------------------- | ---------------------------------------- |
| Frontend     | Backoffice y portal de contactos                      | `5173`                                   |
| Backend      | GraphQL, REST, autenticación, PDF, correo y Socket.IO | `4000`                                   |
| MySQL        | Persistencia principal                                | `3306` local o `3307` con Docker Compose |
| GraphQL      | Endpoint principal de la API                          | `http://localhost:4000/graphql`          |
| Health check | Estado básico del backend                             | `http://localhost:4000/health`           |

## Funcionalidades principales

### Backoffice

- Sesiones revocables en MySQL con cookies `HttpOnly` (`SameSite=Strict`), protección CSRF, cero tokens en `localStorage`/`sessionStorage` y acceso por roles `ADMIN`, `VENTAS` y `SOPORTE`.
- Registro, edición, consulta y eliminación de clientes (conservando snapshots históricos en cotizaciones y ventas) y desactivación lógica de contactos.
- Importación masiva desde Excel/Drive y columnas dinámicas en tiempo de ejecución para clientes y contactos.
- Catálogo de productos, servicios, categorías, precios e historial de cambios y versiones.
- Creación de cotizaciones con productos, cantidades, descuentos, IVA (16%) y reglas de precios compartidas.
- Generación de PDF de cotizaciones (Puppeteer) y envío por correo electrónico mediante cola durable cifrada.
- Historial y seguimiento del estado de las cotizaciones y solicitudes provenientes del portal.
- Registro de cotizaciones aceptadas y generación de ventas totales o parciales (sin duplicar partidas vendidas).
- Listado paginado de ventas con filtros/facetas, caché por sesión, detalle de partidas y exportación documental (PDF, Excel y Word `.doc`).
- Exportación de tablas a PDF y Excel.
- Borradores persistentes para formularios de trabajo (`form_drafts`).
- Chat de soporte en tiempo real con los contactos del portal.
- Tema claro/oscuro independiente para backoffice y portal.

### Portal de contactos

- Inicio de sesión independiente con cookie `HttpOnly` propia para contactos autorizados.
- Panel con productos, servicios activos, cotizaciones y actividad reciente.
- Consulta, aceptación, rechazo, ocultado lógico y solicitud de nuevas cotizaciones.
- Consulta paginada y detalle de ventas generadas a partir de cotizaciones aceptadas.
- Catálogo de productos y servicios disponibles.
- Chat de soporte en tiempo real con aislamiento de conversaciones por contacto.
- Recuperación de contraseña (enlaces de un solo uso de 15 minutos) y ajustes de cuenta.

### Roles de acceso

| Rol              | Superficie | Alcance efectivo                                                                                      |
| ---------------- | ---------- | ----------------------------------------------------------------------------------------------------- |
| `ADMIN`          | Backoffice | Acceso completo: clientes, contactos, catálogo, cotizaciones, ventas, soporte, usuarios y roles       |
| `VENTAS`         | Backoffice | Operación comercial: clientes, contactos, catálogo, cotizaciones, ventas y soporte                    |
| `SOPORTE`        | Backoffice | Centro de soporte y catálogo *(la UI muestra rutas de cotizaciones/ventas, pero el backend las restringe a `ADMIN`/`VENTAS`)* |
| `CONTACT_PORTAL` | Portal     | Contacto activo con `has_portal_access = 1`; aislado estrictamente a sus propios documentos y soporte |

## Stack tecnológico

| Área            | Tecnologías principales                                                      |
| --------------- | ---------------------------------------------------------------------------- |
| Frontend        | React 18, Vite 5, React Router, TanStack Query, TanStack Table, Tailwind CSS |
| Backend         | Node.js, Express 5, Apollo Server 5, GraphQL, Socket.IO                      |
| Datos           | MySQL 8, `mysql2`, migraciones SQL versionadas                               |
| Seguridad       | Sesiones MySQL, cookies `HttpOnly`/`SameSite=Strict`, CSRF, Web Locks, `BroadcastChannel`, JWT de propósito restringido, bcryptjs, Helmet y CORS |
| Documentos      | Puppeteer, jsPDF, jsPDF-AutoTable, html2canvas, ExcelJS, SheetJS y exportación Word (`.doc`) |
| Integraciones   | Nodemailer y validación de correo con ZeroBounce, obligatoria en producción  |
| Calidad         | ESLint, Vitest, Node Test Runner, Playwright y GitHub Actions                |
| Infraestructura | pnpm workspaces, Docker Compose y Nginx                                      |

## Arquitectura actual

Business Control funciona como un **monolito modular con arquitectura pragmática por capas**: frontend, backend y base de datos se despliegan como componentes separados, pero pertenecen al mismo producto y repositorio.

- **Backend:** los módulos principales (`clients`, `contacts`, `products`, `quotes`, `sales`, `services`) separan casos de uso (`application/`), reglas de dominio (`domain/`) y adaptadores (`infrastructure/`), conectados por raíces de composición (`*Actions.js`). Áreas más acotadas (`users`, `drafts`, `chat`) mantienen una estructura directa. No se presenta como una implementación purista de Clean Architecture o arquitectura hexagonal.
- **Frontend:** las pantallas consolidadas siguen el patrón **Página → Controlador / Tabla (`@tanstack/react-table`) / Exportación → Vista presentacional**, con caché de `TanStack Query` aislada por sesión. En Docker, Nginx actúa como proxy inverso en el mismo origen para `/graphql`, `/api/`, `/auth/` y `/socket.io/`.
- **Reglas compartidas (`shared/`):** concentra las reglas puras que deben coincidir entre frontend y backend (cálculo de cotizaciones con IVA 16%, resumen/límites de exportación de ventas y fortaleza de contraseñas).

```text
React / Vite (Backoffice + Portal)
    |
    |-- GraphQL (/graphql) ---------------> Apollo 5 + Query Budget + DataLoaders
    |                                             |
    |                                             v
    |                                    Módulos / Casos de uso (*Actions.js)
    |                                       |           |              |
    |-- REST (/api/clients, /api/contacts)->|           v              v
    |-- REST (/auth/session, /csrf, /logout)|     Email Outbox    Cola PDF
    |                                       v     (SMTP/Worker)  (Puppeteer)
    |                               Repositorios + Bounded Pool
    |                                       |
    |                                       v
    |                                   MySQL 8
    |
    `-- Socket.IO (/socket.io) ---------> Chat de soporte (auth por paquete) -> MySQL 8
```

## Estructura del repositorio

```text
business-control/
|-- frontend/                 # Aplicación React 18: backoffice y portal
|   |-- src/actionsAPI/       # Operaciones GraphQL y REST por dominio
|   |-- src/components/       # Componentes reutilizables, layout y gates de acceso
|   |-- src/context/          # AuthContext, ThemeContext y NotificationContext
|   |-- src/features/         # Dominio frontend extraído (ej. quotes)
|   |-- src/hooks/            # Hooks transversales (borradores persistentes, etc.)
|   |-- src/pages/auth/       # Login, registro (MasterPasswordGate) y roles
|   |-- src/pages/home/       # Pantallas del backoffice divididas por módulo
|   |-- src/pages/portal/     # Pantallas del portal de contactos
|   |-- src/services/         # Sesión en memoria, transporte HTTP, CSRF y caché por sesión
|   |-- src/utils/            # GraphQL client, Socket.IO, PDF, Excel y utilidades
|   |-- src/routes.jsx        # Mapa de navegación, lazy loading y control de roles
|   `-- nginx.conf            # Proxy inverso same-origin para Docker
|-- backend/
|   |-- src/chat/             # Gateway Socket.IO, auth por paquete, acceso y handlers
|   |-- src/config/           # Validación de entorno, bounded pool y métricas DB
|   |-- src/diagnostics/      # Diagnóstico SQL opt-in (dbPerformance.js)
|   |-- src/errors/           # Errores tipados de aplicación y correo
|   |-- src/graphql/          # Schema, resolvers, políticas, DataLoaders y Query Budget
|   |-- src/middlewares/      # Autenticación de sesiones y autorización REST
|   |-- src/migrations/       # Ejecutor de migraciones con lock MySQL y checksums SHA-256
|   |-- src/modules/          # Casos de uso y dominio agrupados por módulo
|   |-- src/repositories/     # Persistencia MySQL parametrizada
|   |-- src/routes/           # Endpoints REST dinámicos de clientes y contactos
|   |-- src/security/         # Sesiones MySQL, CSRF, rate limiter y proxies confiables
|   |-- src/server/           # Construcción de Express 5 y Apollo Server 5
|   |-- src/services/         # Email Outbox, cola PDF, Excel/columnas dinámicas y fulfillment
|   `-- sql/                  # Baseline, migraciones (001–029) y seeds de demostración
|-- shared/                   # Reglas compartidas: quotePricingRules, salesSummary, validation
|-- tests/                    # Pruebas end-to-end con Playwright
|-- docs/                     # Manual técnico y guías de seguridad, correo, PDF y rendimiento
|-- docker-compose.yml        # MySQL 8, backend y frontend (Nginx)
`-- .github/workflows/        # Quality Gate de CI
```

## Inicio rápido con Docker

Docker Compose reúne MySQL, backend y frontend en un solo entorno.

### Requisitos

- Docker Desktop con Docker Compose.
- Puertos disponibles: `80`, `4000` y `3307`, o sus equivalentes configurados.

> [!IMPORTANT]
> Las columnas `client_id` de servicios, cotizaciones y ventas permiten `NULL`, en concordancia con sus relaciones `ON DELETE SET NULL`. La instalación completa desde cero debe validarse contra MySQL antes de desplegar. Docker Compose sigue siendo una configuración local, no una configuración segura de producción. Consulta el [estado de las mejoras](docs/HARDENING_PROGRESS.md).

### 1. Preparar las variables

PowerShell:

```powershell
Copy-Item .env.docker .env
```

Bash:

```bash
cp .env.docker .env
```

Antes de iniciar, edita `.env` y reemplaza las claves y contraseñas de ejemplo. Como `docker-compose.yml` ejecuta el backend con `NODE_ENV=production`, `validateEnv()` exige además:

- `MYSQL_ROOT_PASSWORD` y `MASTER_PASSWORD`.
- `JWT_SECRET` (y opcionalmente `SESSION_CSRF_SECRET`) de al menos **32 caracteres**.
- `EMAIL_OUTBOX_KEY` de exactamente **64 caracteres hexadecimales**.
- `SMTP_USER`, `SMTP_PASS` y `ZEROBOUNCE_API_KEY`.
- `VITE_API_URL=/graphql` (recomendado con Docker/Nginx para mantener el mismo origen y cookies `SameSite=Strict`).

### 2. Construir e iniciar

```bash
docker compose up -d --build
```

Cuando el volumen está vacío, MySQL intenta crear el esquema desde `backend/sql/baseline.sql`. El backend ejecuta las migraciones pendientes porque el contenedor define `RUN_MIGRATIONS=true`.

Servicios disponibles con los puertos predeterminados:

- Aplicación: `http://localhost`
- GraphQL: `http://localhost:4000/graphql`
- Health check: `http://localhost:4000/health`
- MySQL desde el host: `localhost:3307`

### 3. Cargar datos de demostración (opcional)

`backend/sql/seeds.sql` contiene usuarios y datos de demostración. Debe utilizarse solamente en entornos locales o de prueba.

PowerShell:

```powershell
Get-Content -Raw .\backend\sql\seeds.sql | docker compose exec -T db sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE"'
```

Bash:

```bash
docker compose exec -T db sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE"' < backend/sql/seeds.sql
```

Las cuentas de demostración están documentadas dentro del archivo de seeds. No deben conservarse en un despliegue real.

### Comandos útiles de Docker

```bash
docker compose ps
docker compose logs -f backend
docker compose down
```

`docker compose down -v` elimina también el volumen y todos los datos de MySQL. Utilízalo solamente cuando realmente quieras reiniciar la base de datos.

## Desarrollo local

### Requisitos

- Node.js 22 o superior. La imagen Docker usa Node 22 y CI usa Node 24.
- pnpm `11.1.1`.
- MySQL 8, local o mediante el servicio `db` de Docker Compose.

### 1. Instalar dependencias

```bash
corepack enable
corepack prepare pnpm@11.1.1 --activate
pnpm install --frozen-lockfile
```

> [!NOTE]
> `pnpm-workspace.yaml` aplica endurecimiento de cadena de suministro (`strictDepBuilds: true`, `minimumReleaseAge: 4320` minutos / 72 horas y bloqueo explícito de scripts de compilación en `allowBuilds`). Si agregas una dependencia recién publicada o que requiera compilar binarios nativos, deberás autorizarla explícitamente allí.

### 2. Configurar el backend

PowerShell:

```powershell
Copy-Item backend/.env.example backend/.env
```

Bash:

```bash
cp backend/.env.example backend/.env
```

Configuración mínima para usar la base de datos de Docker en desarrollo:

```dotenv
PORT=4000
MYSQL_HOST=127.0.0.1
MYSQL_PORT=3307
MYSQL_USER=root
MYSQL_PASSWORD=<tu_contrasena>
MYSQL_DATABASE=business_control
JWT_SECRET=<una_clave_larga_y_aleatoria>
JWT_EXPIRES_IN=7d
MASTER_PASSWORD=<contrasena_maestra_local>
CORS_ORIGIN=http://localhost:5173
RUN_MIGRATIONS=true
```

Para correo y validación de direcciones agrega `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` y `ZEROBOUNCE_API_KEY`. La cola de correo requiere además `EMAIL_OUTBOX_KEY` (64 caracteres hexadecimales), las migraciones 026–028 y al menos una instancia con `EMAIL_WORKER_ENABLED=true`. Consulta la [activación y recuperación de correo](docs/EMAIL_DELIVERY.md) antes de habilitarla.

### 3. Configurar el frontend

PowerShell:

```powershell
Copy-Item frontend/.env.example frontend/.env
```

Bash:

```bash
cp frontend/.env.example frontend/.env
```

```dotenv
VITE_API_URL=http://localhost:4000/graphql
```

`VITE_API_URL` se incorpora durante la compilación del frontend. Si cambia, reinicia Vite o vuelve a construir la aplicación.

### 4. Preparar la base de datos

Para utilizar solamente MySQL desde Docker:

```bash
docker compose up -d db
```

Con una base MySQL que ya tenga un esquema compatible, configura la conexión y ejecuta las migraciones pendientes:

```bash
pnpm --dir backend migrate
```

La tabla `schema_migrations` registra cada archivo aplicado desde `backend/sql/migrations/`, su checksum y su estado. El ejecutor bloquea ejecuciones simultaneas y detiene archivos modificados o intentos incompletos. Las instalaciones con el historial antiguo requieren una revision y adopcion explicita de checksums antes de aplicar nuevos archivos: consulta [migraciones verificables](docs/DATABASE_MIGRATIONS.md).

Importa el baseline solamente en una base nueva y seleccionada explícitamente. Para verificar baseline y migraciones sin usar la base habitual, utiliza el [entorno de pruebas aislado](docs/HARDENING_PROGRESS.md#pruebas-con-mysql).

### 5. Iniciar frontend y backend

Terminal 1:

```bash
pnpm dev:backend
```

Terminal 2:

```bash
pnpm dev:frontend
```

Abre `http://localhost:5173`. El backend quedará disponible en `http://localhost:4000`.

## Variables de entorno

### Backend

| Variable                        | Uso                                               | Requerida                  |
| ------------------------------- | ------------------------------------------------- | -------------------------- |
| `NODE_ENV`                      | Modo de ejecución (`development`, `test`, `production`); activa validaciones estrictas, CSP, TLS y desactiva introspección GraphQL | No, usa `development` |
| `PORT`                          | Puerto HTTP/HTTPS del backend                     | No, usa `4000`             |
| `MYSQL_HOST`                    | Host de MySQL                                     | Sí                         |
| `MYSQL_PORT`                    | Puerto de MySQL                                   | No, usa `3306`             |
| `MYSQL_USER`                    | Usuario de MySQL                                  | Sí                         |
| `MYSQL_PASSWORD`                | Contraseña de MySQL                               | Según el servidor          |
| `MYSQL_DATABASE`                | Base de datos principal                           | Sí                         |
| `MYSQL_CONNECTION_LIMIT`        | Límite de conexiones simultáneas del pool         | No, usa `10`               |
| `MYSQL_QUEUE_LIMIT`             | Máximo de peticiones esperando conexión           | No, usa `50`               |
| `MYSQL_ACQUIRE_TIMEOUT_MS`      | Tiempo máximo esperando conexión (ms)             | No, usa `3000`             |
| `MYSQL_CONNECT_TIMEOUT_MS`      | Timeout de apertura de conexión MySQL (ms)        | No, usa `10000`            |
| `MYSQL_METRICS_LOG_INTERVAL_MS` | Intervalo de log de métricas del pool (`0` = off) | No, usa `0`                |
| `DB_DIAGNOSTICS_ENABLED`        | Habilita CLI de diagnóstico SQL (`db:diagnose`)   | No (`true` opt-in)         |
| `DB_DIAGNOSTICS_*`              | Conexión dedicada para `db:diagnose` (`HOST`, `PORT`, `USER`, `PASSWORD`, `DATABASE`); no carga `.env` ni recurre a `MYSQL_*` | Sí al ejecutar `db:diagnose` |
| `JWT_SECRET`                    | Firma de tokens de propósito restringido (≥32 caracteres en prod si sirve de respaldo CSRF) | Sí en producción |
| `JWT_EXPIRES_IN`                | Vigencia de los tokens                            | No, usa `7d`               |
| `SESSION_CSRF_SECRET`           | Firma de la protección CSRF previa al acceso (≥32 caracteres en producción) | Preferir clave independiente; respaldo `JWT_SECRET` |
| `SESSION_TTL_MS`                | Vigencia absoluta de sesiones (`60000`–`604800000` ms) | No, usa siete días (`604800000`) |
| `SESSION_COOKIE_SECURE`         | Cookies Secure fuera de producción                | Producción siempre usa Secure |
| `MASTER_PASSWORD`               | Acceso protegido a registro y gestión sensible    | Sí en producción           |
| `TRUSTED_PROXY_CIDRS`            | IP/CIDR de proxies confiables para identificar al cliente | Solo detrás de proxies verificados |
| `CORS_ORIGIN`                   | Origen permitido para el frontend                 | Sí                         |
| `RUN_MIGRATIONS`                | Ejecuta migraciones al iniciar cuando vale `true` | No                         |
| `SMTP_HOST`, `SMTP_PORT`        | Servidor de correo                                | Para envío de correo       |
| `SMTP_USER`, `SMTP_PASS`        | Credenciales SMTP                                 | Sí en producción           |
| `EMAIL_OUTBOX_KEY`             | Clave estable para cifrado e identidad de correos (64 caracteres hexadecimales) | Sí para correo; obligatoria en producción |
| `EMAIL_WORKER_ENABLED`         | Procesa correos pendientes cuando vale `true`      | Activar en al menos una instancia |
| `PORTAL_URL`                   | URL pública del frontend para enlaces de acceso   | Para correo del portal     |
| `ZEROBOUNCE_API_KEY`            | Validación externa de correos                     | Sí en producción           |
| `PUPPETEER_EXECUTABLE_PATH`     | Ruta al binario local/contenedor de Chromium      | No (definida en Docker)    |
| `LOG_LEVEL`                     | Nivel del logger                                  | No, usa `info`             |
| `SSL_KEY_PATH`, `SSL_CERT_PATH` | TLS directo desde Node                            | Solo si Node termina HTTPS |
| `ALLOW_UNSECURE_HTTP`           | Permite HTTP de producción detrás de un proxy TLS | Solo en ese escenario      |

El backend también acepta `ZERO_BOUNCE_API_KEY` como alias de `ZEROBOUNCE_API_KEY`.

### Frontend

| Variable       | Uso                                                                            |
| -------------- | ------------------------------------------------------------------------------ |
| `VITE_API_URL` | Endpoint GraphQL: URL absoluta en desarrollo o `/graphql` en el mismo origen público |

### Pruebas de integración y E2E

| Variable                   | Uso                                                                                       |
| -------------------------- | ----------------------------------------------------------------------------------------- |
| `MYSQL_TEST_DATABASE`      | Nombre de base desechable; **debe** empezar con `test_` o terminar con `_test`            |
| `PLAYWRIGHT_START_SERVERS` | Inicia automáticamente backend y Vite durante Playwright cuando vale `true`               |
| `E2E_USE_TEST_DATABASE`    | Conecta el entorno E2E a `MYSQL_TEST_DATABASE`                                            |
| `E2E_BASE_URL`, `E2E_API_URL` | Sobrescriben URLs del frontend y GraphQL durante ejecuciones E2E                       |
| `E2E_BACKEND_PORT`, `E2E_FRONTEND_PORT` | Puertos dedicados cuando Playwright levanta sus propios servidores           |

### Docker Compose

`DB_EXTERNAL_PORT`, `BACKEND_PORT` y `FRONTEND_PORT` permiten cambiar los puertos publicados. `MYSQL_ROOT_PASSWORD`, `MYSQL_DATABASE`, `JWT_SECRET`, `MASTER_PASSWORD`, SMTP y CORS se inyectan a sus contenedores correspondientes.

## Scripts disponibles

Ejecuta estos comandos desde la raíz del repositorio.

| Comando                    | Descripción                                        |
| -------------------------- | -------------------------------------------------- |
| `pnpm dev:frontend`        | Inicia Vite en modo desarrollo                     |
| `pnpm dev:backend`         | Inicia el backend con Nodemon                      |
| `pnpm build`               | Genera el build de producción del frontend         |
| `pnpm lint`                | Ejecuta ESLint en el repositorio                   |
| `pnpm lint:fix`            | Ejecuta ESLint intentando corregir errores         |
| `pnpm test`                | Pruebas compartidas, frontend y backend sin MySQL  |
| `pnpm test:unit`           | Reglas compartidas y backend con red bloqueada     |
| `pnpm test:frontend`       | Pruebas frontend con Vitest y jsdom                |
| `pnpm test:frontend:watch` | Pruebas frontend en modo watch                     |
| `pnpm test:integration`    | Alias de la integración explícita con MySQL de prueba |
| `pnpm test:integration:db` | Integración explícita contra MySQL de prueba       |
| `pnpm test:e2e`            | Pruebas Playwright                                 |
| `pnpm test:e2e:ui`         | Interfaz interactiva de Playwright                 |
| `pnpm test:e2e:real`       | Flujo E2E real levantando backend y BD desechable  |
| `pnpm test:coverage`       | Cobertura frontend en `coverage/frontend/`         |
| `pnpm test:ci`             | Unitarias, frontend, backend y build               |

Comandos operativos del backend:

| Comando                           | Descripción                                                       |
| --------------------------------- | ----------------------------------------------------------------- |
| `pnpm --dir backend migrate`      | Aplica migraciones SQL pendientes con bloqueo y checksums SHA-256 |
| `pnpm --dir backend email:verify` | Verifica el estado y reconciliación de la cola de correo          |
| `pnpm --dir backend db:diagnose`  | Diagnóstico SQL (`performance_schema` y `EXPLAIN`, opt-in)        |

Las pruebas E2E pueden iniciar sus propios servidores configurando `PLAYWRIGHT_START_SERVERS=true`. Consulta `playwright.config.js` para las variables de base de datos y URLs de prueba.

La integración y el E2E real exigen `MYSQL_TEST_DATABASE`, `MYSQL_HOST` y `MYSQL_USER` explícitos; no cargan `backend/.env`. Recrean las tablas de la base desechable seleccionada. No uses una base con datos que necesites conservar. Las pruebas normales (`pnpm test`) no ejecutan ese proceso.

## Base de datos

La persistencia en MySQL 8 (24 tablas activas tras las migraciones `001`–`029`: 23 de negocio y seguridad más `schema_migrations`) se organiza alrededor de estos grupos:

- Usuarios, roles, borradores (`form_drafts`) y control de esquema (`schema_migrations`).
- Sesiones revocables (`auth_sessions`) y contadores compartidos de autenticación (`auth_attempt_windows`).
- Clientes, columnas dinámicas (`clients_column_meta`) y contactos (`client_contacts`).
- Productos, categorías, precios e historial de actualizaciones.
- Cotizaciones, partidas y estados de respuesta.
- Ventas y partidas de venta (`sale_items.quote_item_id` único para evitar vender una partida dos veces).
- Productos asignados (`contact_products`, `client_products`) y servicios (`services`).
- Conversaciones y mensajes inmutables de soporte (`support_conversations`, `support_messages`).
- Cola de correo saliente cifrada e intenciones idempotentes (`email_outbox`, `email_outbox_intents`).

> [!NOTE]
> El módulo histórico de pólizas (`policies` / tipo `POLICY`) fue retirado en la migración `025_remove_business_policies.sql`.

Reglas de eliminación y conservación:

- **Contactos (backoffice):** desactivación lógica (`is_active = 0`, `has_portal_access = 0`).
- **Clientes (backoffice):** borrado físico tras copiar snapshots de nombres en cotizaciones/ventas y revocar sesiones del portal.
- **Cotizaciones y ventas (backoffice vs portal):** desde backoffice es borrado físico (bloqueado en cotizaciones que ya tienen venta); desde el portal solo oculta el registro al contacto (`is_deleted_portal = 1`).
- **Mensajes de soporte:** inmutables (`ON DELETE RESTRICT`).

Archivos principales:

- `backend/sql/baseline.sql`: esquema inicial para una base nueva.
- `backend/sql/migrations/`: cambios incrementales versionados (`001`–`029`).
- `backend/sql/seeds.sql`: datos de demostración para desarrollo.

No edites una base compartida manualmente para simular una migración. Agrega un archivo SQL nuevo y ejecuta `pnpm --dir backend migrate`.

## API e integraciones

- **GraphQL (`/graphql`):** interfaz principal para autenticación, roles, productos, categorías, cotizaciones, ventas (incluyendo paginación por snapshot `salesPage` y facetas), clientes, contactos y borradores. Protegida por `depthLimit(10)`, límite de documento (64 KB), presupuesto de consultas (`queryBudgetPlugin`) y DataLoaders contra N+1.
- **REST (`/api/*`, `/auth/*`, `/health`):**
  - `/api/clients` y `/api/contacts`: operaciones dinámicas de clientes y contactos (soporta columnas agregadas en tiempo de ejecución vía `ALTER TABLE` e importación masiva desde Excel/Drive).
  - `/auth/session`, `/auth/csrf` y `/auth/logout`: ciclo HTTP de sesiones `HttpOnly` y tokens CSRF.
  - `/health`: comprobación básica de estado del servidor.
- **Socket.IO (`/socket.io`):** conversaciones de soporte en tiempo real con autenticación por cookie `HttpOnly`, revalidación en cada evento y desconexión al revocar la sesión.
- **PDF y Word:** cotizaciones renderizadas en backend con Puppeteer (capacidad acotada: 2 concurrentes, cola de 8), reportes tabulares en frontend con jsPDF/AutoTable y exportación documental de ventas a PDF (`html2canvas` + jsPDF) y Word (`.doc`). Consulta los [límites y errores del generador](docs/PDF_CAPACITY.md).
- **Excel:** exportaciones con ExcelJS e importaciones con SheetJS (`xlsx`).
- **Correo:** cola MySQL cifrada, worker y transporte SMTP con Nodemailer; validación de direcciones con ZeroBounce. Cotizaciones, ventas y acceso al portal distinguen pendientes, aceptación y resultados inciertos, sin inventar fechas ni reenviar automáticamente ante ambigüedad. Consulta la [activación, recuperación y límites](docs/EMAIL_DELIVERY.md).

El contrato GraphQL completo está en [`backend/src/graphql/schema.graphql`](backend/src/graphql/schema.graphql).

## Seguridad

El proyecto incluye sesiones revocables en MySQL, cookies HttpOnly/Secure/SameSite, protección CSRF, hash de contraseñas con bcrypt, autorización por roles, políticas para recursos, Helmet y CORS configurable. JWT permanece para capacidades de propósito restringido, no para guardar sesiones de login en el navegador.

La administración de usuarios y roles se autoriza en el servidor mediante una sesión administrativa o un permiso temporal de 15 minutos emitido al verificar la contraseña maestra. Los enlaces de recuperación del portal duran 15 minutos, se invalidan después de cambiar la contraseña y no sirven para iniciar sesión. El chat verifica la propiedad de las conversaciones y desconecta sesiones revocadas, incluso inactivas; entre procesos la propagación usa comprobaciones periódicas. Consulta el [contrato, activación y límites de sesiones](docs/SESSION_SECURITY.md), incluida la migración 029 y el requisito de HTTPS.

Las operaciones de autenticación tienen contadores MySQL compartidos por origen y destinatario, incluso al agruparlas mediante aliases GraphQL. Un rechazo informa el tiempo de espera sin cerrar la sesión. GraphQL también limita costo, tamaño y resultados sin truncarlos silenciosamente. Consulta los [límites y configuración de proxies](docs/AUTH_RATE_LIMITING.md).

Antes de desplegar:

1. Sustituye todas las credenciales y claves de demostración (`MASTER_PASSWORD`, `MYSQL_PASSWORD`, SMTP y ZeroBounce).
2. Configura `JWT_SECRET` y `SESSION_CSRF_SECRET` independientes (mínimo 32 caracteres aleatorios) y `EMAIL_OUTBOX_KEY` (64 caracteres hexadecimales).
3. Configura HTTPS directo o mediante un proxy inverso verificando `TRUSTED_PROXY_CIDRS`.
4. Restringe `CORS_ORIGIN` y `PORTAL_URL` al dominio real.
5. Adopta/verifica checksums de migraciones (`001`–`029`) sobre un respaldo probado y activa `EMAIL_WORKER_ENABLED=true` en al menos una instancia.
6. No cargues `backend/sql/seeds.sql` en producción y usa un usuario MySQL con privilegios mínimos.
7. Mantén `.env` fuera del control de versiones.

Estas medidas reducen riesgos, pero no sustituyen una auditoría de seguridad del entorno final.

## Calidad y CI

El workflow [`Quality Gate`](.github/workflows/playwright.yml) se ejecuta en pushes y pull requests hacia `main` o `master`.

La canalización valida:

1. Instalación reproducible con `pnpm install --frozen-lockfile`.
2. ESLint.
3. Pruebas compartidas, backend aislado y frontend.
4. Cobertura con Vitest.
5. MySQL de integración.
6. Pruebas de integración backend con baseline y migraciones sobre una base desechable.
7. Build de producción.
8. Smoke tests E2E con Playwright y Chromium.

## Solución de problemas

### Vite muestra `504 Outdated Optimize Dep`

Ocurre cuando cambian dependencias mientras el servidor sigue abierto. Detén Vite, limpia su caché y vuelve a iniciarlo:

```powershell
Remove-Item -Recurse -Force frontend/node_modules/.vite
pnpm --dir frontend dev --force
```

### El backend no conecta con MySQL

- Usa `MYSQL_PORT=3307` si el backend corre en el host y MySQL está en Docker.
- Usa `MYSQL_HOST=db` y `MYSQL_PORT=3306` solamente dentro de Docker Compose.
- Verifica `docker compose ps` y `http://localhost:4000/health`.

### MySQL rechaza el baseline en una base vacía

Las columnas `client_id` de `services`, `quotes` y `sales` ya se alinearon con `ON DELETE SET NULL`. Si persiste el error, comprueba que usas el baseline actualizado y que seleccionaste la base de destino. La prueba de instalación debe hacerse sobre una base desechable, nunca recreando las tablas de una base compartida.

### El PDF no encuentra Chromium

Docker ya incluye Chromium. En ejecución local, configura `PUPPETEER_EXECUTABLE_PATH` si Puppeteer no puede localizar un navegador compatible.

### Respuestas `No autenticado` o errores CSRF en local

- Comprueba que `CORS_ORIGIN` en `backend/.env` coincida exactamente con el origen donde abres el navegador (por ejemplo `http://localhost:5173`, sin barra final).
- Sobre HTTP local, mantén `SESSION_COOKIE_SECURE=false`; con `true` el navegador descartará las cookies `Secure`.
- Si cambiaste contraseña, rol o estado activo del usuario/contacto, `credential_binding` invalida la sesión previa automáticamente y debes volver a iniciar sesión.

### Los correos no se envían

Revisa SMTP, `EMAIL_OUTBOX_KEY`, migraciones 026–028 y `EMAIL_WORKER_ENABLED`. Con el worker desactivado se guardan pendientes, pero no se envían. Un resultado incierto requiere verificación; no lo reenvíes a ciegas. Consulta la [guía de correo](docs/EMAIL_DELIVERY.md).

## Documentación adicional

- [`docs/HARDENING_PROGRESS.md`](docs/HARDENING_PROGRESS.md): mejoras aplicadas (etapas 1–8), verificación, punto de regreso y pendientes de producción.
- [`docs/SESSION_SECURITY.md`](docs/SESSION_SECURITY.md): cookies `HttpOnly`, CSRF, revocación, proxy y presupuestos GraphQL.
- [`docs/AUTH_RATE_LIMITING.md`](docs/AUTH_RATE_LIMITING.md): límites compartidos de intentos de autenticación y configuración de proxies.
- [`docs/DATABASE_MIGRATIONS.md`](docs/DATABASE_MIGRATIONS.md): migraciones verificables con lock MySQL, checksums SHA-256 y adopción de historial antiguo.
- [`docs/EMAIL_DELIVERY.md`](docs/EMAIL_DELIVERY.md): cola durable cifrada de correo, confirmación SMTP y recuperación.
- [`docs/PDF_CAPACITY.md`](docs/PDF_CAPACITY.md): capacidad acotada de Puppeteer, colas y manejo de errores.
- [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md): paginación de ventas, caché por sesión, límites del pool y mediciones de rendimiento.
- [`docs/MANUAL_COMPLETO.md`](docs/MANUAL_COMPLETO.md): recorrido funcional, técnico y operativo extendido del sistema.
- [`backend/src/graphql/schema.graphql`](backend/src/graphql/schema.graphql): contrato GraphQL.
- [`backend/sql/baseline.sql`](backend/sql/baseline.sql): esquema de base de datos.
- [`playwright.config.js`](playwright.config.js): configuración E2E.
- [`vitest.config.js`](vitest.config.js): pruebas y cobertura frontend.

## Estado del proyecto

Business Control está en desarrollo activo. Cuenta con flujos de backoffice y portal, pruebas automatizadas, CI y configuración Docker para desarrollo. La arquitectura se está consolidando gradualmente por dominios; los cambios nuevos deben respetar los módulos existentes, mantener las reglas de negocio compartidas y evitar reescrituras masivas sin cobertura. Los requisitos de producción y las comprobaciones todavía pendientes están documentados en el estado de las mejoras.
