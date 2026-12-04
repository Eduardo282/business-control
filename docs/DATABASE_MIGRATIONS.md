# Migraciones verificables de MySQL

El ejecutor protege el historial de migraciones con un bloqueo por base de datos,
checksums SHA-256 y estados de ejecucion. No convierte los cambios de estructura
en operaciones completamente reversibles y no reemplaza un respaldo.

## Ejecucion normal

1. Prueba el despliegue en una base desechable y verifica un respaldo restaurable.
2. Deten otros procesos de migracion, especialmente versiones anteriores del ejecutor.
3. Confirma la conexion configurada en el backend y ejecuta:

```bash
pnpm --dir backend migrate
```

Las migraciones conservan su orden por nombre y usan una sola conexion fisica.
El bloqueo espera como maximo 30 segundos. Si otro proceso sigue migrando, este
intento termina sin ejecutar archivos. El bloqueo es cooperativo: otros programas
que no usan este ejecutor no lo respetan. Esta solucion apunta a un unico servidor
MySQL de escritura, no a multiples primarios independientes.

No actives `RUN_MIGRATIONS=true` en una instalacion antigua sin completar primero
la revision y adopcion del historial descrita abajo. Si falta esa adopcion, el
arranque se detiene antes de aplicar migraciones pendientes.

## Actualizar una instalacion existente

El historial antiguo solo guardaba nombres, no el contenido aplicado. El nuevo
ejecutor agrega tres columnas a `schema_migrations`: `checksum`, `status` y
`failed_statement`. No altera datos comerciales para realizar esta ampliacion.

Los registros anteriores quedan como `applied`, con checksum nulo. El ejecutor
normal se detiene con `MIGRATION_CHECKSUM_REQUIRED`; no asume silenciosamente que
los archivos actuales sean los que se ejecutaron en el pasado.

1. Compara los archivos historicos con la version desplegada y revisa que los
   cambios esperados existan en el esquema. El ejecutor antiguo podia ignorar
   errores, por lo que un registro antiguo no demuestra una aplicacion completa.
2. Despues de esa revision y del respaldo, registra la version de confianza:

```bash
pnpm --dir backend migrate --adopt-legacy-checksums
```

3. Ejecuta `pnpm --dir backend migrate` por separado para aplicar lo pendiente.

La adopcion solo rellena checksums nulos de registros existentes con estado
`applied`. No modifica checksums conocidos, no desbloquea fallos y **no ejecuta
migraciones pendientes**. Establece un punto de confianza desde ahora; no prueba
que el contenido historico haya sido identico.

## Garantias y limites

| Situacion | Comportamiento |
| --- | --- |
| Archivo aplicado modificado o eliminado | Detiene la ejecucion antes de cualquier archivo pendiente. |
| Diferencias CRLF/LF entre Windows y Linux | Normaliza a LF antes de calcular el checksum y ejecutar el SQL. Otros cambios, incluso comentarios, alteran el checksum. |
| Dos despliegues usando este ejecutor | Comparten un bloqueo nombrado de MySQL para la misma base. |
| Fallo o interrupcion | Conserva un registro `failed` o `running`; no reejecuta automaticamente. |
| Error SQL nuevo | No se ignora por contener "duplicate" o "already exists". |
| Columna repetida en un archivo historico conocido | `legacyCompatibility.js` solo acepta `ER_DUP_FIELDNAME` en 16 migraciones historicas fijadas (subconjunto de `001`–`024`: `001`, `002`, `004`, `006`, `007`, `008`, `009`, `011`, `012`, `016`, `017`, `020`, `021`, `022`, `023` y `024`), verificando archivo, checksum SHA-256, sentencia exacta y metadatos de columna en MySQL (tipo, nulabilidad, default, `EXTRA` y codificacion/colacion heredada de la tabla). |
| Duplicado de datos o indice | Falla; no se omite un `ER_DUP_ENTRY` ni un indice duplicado. |
| Liberacion del bloqueo no confirmada | Destruye la conexion para no devolver un bloqueo retenido al pool. |
| Rollback no confirmado | No intenta un COMMIT posterior del registro de fallo; destruye la conexion y conserva el marcador previo. |

### Codigos de error explicitos

| Codigo | Causa |
| --- | --- |
| `MIGRATION_DATABASE_REQUIRED` | La conexion no tiene base de datos activa (`SELECT DATABASE()` nulo) antes de migrar. |
| `MIGRATION_LOCK_UNAVAILABLE` | No se obtuvo `GET_LOCK` dentro del tiempo de espera; no se ejecuta ningun archivo. |
| `MIGRATION_RECOVERY_REQUIRED` | Existe una fila en `schema_migrations` con estado distinto de `applied` (`running` o `failed`). |
| `MIGRATION_FILE_MISSING` | Un archivo registrado como aplicado en `schema_migrations` ya no existe en disco. |
| `MIGRATION_CHECKSUM_MISMATCH` | El checksum SHA-256 actual de una migracion aplicada difiere del registrado en `schema_migrations`. |
| `MIGRATION_CHECKSUM_REQUIRED` | Hay registros antiguos con `checksum IS NULL` y no se ejecuto `--adopt-legacy-checksums`. |
| `MIGRATION_JOURNAL_FAILED` | No se pudo confirmar el marcador inicial `running`; se descarta la conexion sin ejecutar sentencias SQL del archivo. |
| `MIGRATION_EXECUTION_FAILED` | Fallo una sentencia SQL; se intenta `ROLLBACK` y registrar `status = 'failed'` con `failed_statement`. |
| `MIGRATION_LOCK_RELEASE_FAILED` | Fallo o no se confirmo `RELEASE_LOCK`; la conexion se destruye para no devolver un bloqueo activo al pool. |

Los checksums verifican el historial de **archivos**, no detectan por si solos
cambios manuales en el esquema de la base. El registro `running` se confirma antes
de ejecutar SQL. `applied_at` solo debe interpretarse como fecha de aplicacion
cuando `status = 'applied'`; durante un intento incompleto puede reflejar el inicio.

Las transacciones se conservan para el trabajo que MySQL permite deshacer. Sin
embargo, operaciones DDL como `ALTER TABLE` pueden confirmar implicitamente partes
del trabajo. Un error posterior no garantiza que lo anterior desaparezca.
Consulta la [documentacion de commits implicitos de MySQL](https://dev.mysql.com/doc/refman/8.4/en/implicit-commit.html)
y la [documentacion de bloqueos nombrados](https://dev.mysql.com/doc/refman/8.4/en/locking-functions.html).

La opcion interna `connection` requiere una conexion exclusiva, sin transaccion
de negocio abierta. Se conserva para el bootstrap de pruebas; no debe pasarse una
conexion usada simultaneamente por otras operaciones. El ejecutor puede destruirla
si no puede confirmar una limpieza segura.

## Recuperacion de un fallo

1. Deten despliegues automaticos y respalda el estado actual antes de reparar.
2. Consulta `name`, `status`, `checksum` y `failed_statement` en
   `schema_migrations`. El numero de sentencia comienza en 1; no es el numero de
   linea. Un valor nulo significa que no se identifico una sentencia ejecutada.
3. Inspecciona el SQL y sus efectos reales. Decide una recuperacion revisada:
   restauracion de respaldo o reparacion controlada que complete el cambio.
4. Reconcilia el registro solo despues de verificar el resultado. No borres una
   fila para forzar el reintento ni cambies un checksum para silenciar un error.

No se incluye una opcion `force` ni una recuperacion automatica: algunas
migraciones antiguas reescriben folios o eliminan datos y no son seguras de repetir.

## Pruebas

```bash
pnpm test:unit
```

Las pruebas aisladas verifican bloqueo, checksums, compatibilidad historica,
adopcion, fallos de SQL, fallos de limpieza y conservacion del error original.
No abren conexiones de red ni cargan credenciales del proyecto.

```bash
pnpm test:integration:db
```

Este comando **borra y recrea una base de pruebas**. Requiere el entorno explicito
descrito en [pruebas con MySQL](HARDENING_PROGRESS.md#pruebas-con-mysql). Incluye
pruebas reales de exclusion entre conexiones, baseline completo, rechazo de
archivos modificados, DDL parcialmente aplicado y adopcion de un historial antiguo.

`pnpm test:integration:db` se ejecuto y aprobo localmente sobre una instancia
desechable de MySQL 8.0.46 (`33/33` pruebas correctas, incluidas las cinco suites
de `migration-safety.integration.test.js`, `baseline.sql` y las migraciones
`001`–`029`). Esa comprobacion aislada no sustituye validar y adoptar checksums
sobre un respaldo restaurable de la base real del despliegue antes de habilitar
`RUN_MIGRATIONS=true` en produccion.

## Archivos

- `backend/src/migrations/runMigrations.js`: bloqueo, registro y ejecucion.
- `backend/src/migrations/migrationCatalog.js`: lectura, checksum y validacion previa.
- `backend/src/migrations/splitSqlStatements.js`: separacion determinista de sentencias SQL.
- `backend/src/migrations/legacyCompatibility.js`: excepciones historicas verificadas (`ER_DUP_FIELDNAME` en 16 migraciones fijadas del subconjunto `001`–`024`).
- `backend/src/migrations/cli.js`: ejecucion normal o adopcion explicita.
- `backend/sql/baseline.sql`: esquema inicial completo para bases nuevas.
- `backend/sql/migrations/`: migraciones versionadas `001`–`029`.
- `backend/tests/migrations.test.js`: fallos y contratos del ejecutor.
- `backend/tests/migration-compatibility.test.js`: definiciones historicas aceptadas.
- `backend/tests/integration/migration-safety.integration.test.js`: pruebas con MySQL real desechable.

Consulta tambien [EMAIL_DELIVERY.md](EMAIL_DELIVERY.md) para las migraciones `026`–`028` de la cola de correo, [SESSION_SECURITY.md](SESSION_SECURITY.md) para la migracion `029` de sesiones y limites de autenticacion, y [MANUAL_COMPLETO.md](MANUAL_COMPLETO.md) para la arquitectura general de datos.
