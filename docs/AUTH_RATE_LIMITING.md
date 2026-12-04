# Limites de intentos de autenticacion

El backend limita los intentos de autenticacion antes de consultar credenciales, calcular hashes o enviar correos. La proteccion se ejecuta por operacion GraphQL real, no solo por peticion HTTP: aliases y fragmentos no permiten agrupar intentos ilimitados.

No cambia el diseno, los datos guardados ni las respuestas exitosas habituales. Al superar un limite devuelve un error GraphQL `RATE_LIMITED` con un mensaje de espera y `extensions.details.retryAfterSeconds`. No usa `UNAUTHENTICATED` ni cierra las sesiones existentes. El transporte conserva la respuesta GraphQL normal, sin reintentar escrituras automaticamente.

## Limites actuales

El limitador de produccion usa ventanas fijas de 15 minutos en MySQL,
compartidas entre procesos y conservadas tras reiniciar el backend. Cuenta cada
ejecucion admitida, tanto exitosa como fallida. Los intentos rechazados no
prolongan la espera. El limitador en memoria permanece como doble para pruebas,
no como respaldo automatico del servidor.

| Operacion                                                         | Por origen de red | Por origen y destinatario       |
| ----------------------------------------------------------------- | ----------------- | ------------------------------- |
| Todas las operaciones de esta tabla combinadas                    | 120               | No aplica                       |
| Login administrativo y login del contacto combinados              | 120               | 12 por correo                   |
| Verificar contrasena maestra y emitir permiso temporal combinados | 10                | No aplica                       |
| Registrar usuario                                                 | 20                | 5 por correo                    |
| Solicitar recuperacion de contrasena                              | 20                | 3 por correo                    |
| Completar recuperacion mediante enlace                            | 10                | No se usa el token como clave   |
| Cambiar contrasena desde el portal                                | 10                | 5 por identificador de contacto |

Se aplica el primer limite que se alcance. Consultas normales y operaciones comerciales no consumen estos contadores. La logica existente sigue decidiendo si las credenciales, los permisos y los datos son validos.

La identidad de red agrupa IPv6 por prefijo /64 para impedir que rotar la parte final de una direccion genere presupuestos nuevos. IPv4 y su representacion IPv6 mapeada comparten presupuesto. Los correos se normalizan solo para contar; los argumentos originales llegan intactos al caso de uso.

## Configuracion de proxies

Sin proxy inverso, deja `TRUSTED_PROXY_CIDRS` sin configurar. Express usa la conexion directa e ignora encabezados de reenvio proporcionados por el cliente.

Con un proxy, configura esa variable **en el proceso del backend** con las IP o subredes de los proxies que realmente puedan conectarse a el. Por ejemplo, solo para un proxy ejecutado en la misma maquina:

```dotenv
TRUSTED_PROXY_CIDRS=127.0.0.1/32,::1/128
```

No copies el ejemplo para otra topologia. Restringe tambien el acceso directo al backend y comprueba que el proxy gestione correctamente `X-Forwarded-For`. No se aceptan `true`, conteos de saltos, CIDR `/0` ni un prefijo IPv4 mapeado que equivalga a confiar en todo IPv4.

Si el servidor recibe todas las solicitudes desde un proxy no configurado, los usuarios compartiran su limite. Usuarios detras de una misma salida de red tambien pueden compartir el presupuesto. Ajusta las politicas segun mediciones reales antes de abrir el servicio a un volumen mayor.

## Alcance y limitaciones

- Estado durable en `auth_attempt_windows`, tabla creada por `backend/sql/migrations/029_auth_sessions.sql` (consulta [DATABASE_MIGRATIONS.md](DATABASE_MIGRATIONS.md)). Las replicas deben usar la misma base en un unico servidor MySQL escritor para compartir presupuestos y bloqueo nombrado. No se ha validado una topologia multi-primary. El reloj de MySQL determina las ventanas; no el reloj independiente de cada proceso.
- Las ventanas fijas pueden admitir dos presupuestos en un intervalo corto que atraviese su frontera. No son una ventana deslizante.
- No se bloquea una cuenta globalmente por correo: otro origen no puede agotar directamente su presupuesto particular. Esto evita un bloqueo sencillo de la victima, pero no impide ataques distribuidos entre muchas redes.
- Hay un maximo de 10000 claves hash activas. Al llenarse, se rechazan nuevas claves hasta la siguiente ventana; no se eliminan restricciones activas para admitirlas. Las ventanas vencidas se limpian al consumir intentos.
- Un bloqueo nombrado de MySQL y una transaccion serializan la comprobacion y actualizacion de presupuestos. Si no puede comprobarse el limite, no se ejecuta la accion protegida. No se cambia silenciosamente a contadores locales ante una falla de MySQL. Medir su contencion antes de aumentar el volumen: esta implementacion no sustituye una proteccion de borde contra ataques de gran escala.
- Los contadores no guardan contrasenas, tokens de recuperacion ni correos en claro. La ausencia de una IP valida usa un presupuesto comun, no desactiva la proteccion.
- No sustituye TLS, monitoreo ni proteccion de borde. Las cookies, la revocacion y los presupuestos GraphQL se documentan en [SESSION_SECURITY.md](SESSION_SECURITY.md); el estado general del endurecimiento y el contexto operativo completo estan en [HARDENING_PROGRESS.md](HARDENING_PROGRESS.md) y [MANUAL_COMPLETO.md](MANUAL_COMPLETO.md).

## Archivos y pruebas

| Archivo                                                   | Responsabilidad                                                                 |
| --------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `backend/sql/migrations/029_auth_sessions.sql`            | Creacion de la tabla durable `auth_attempt_windows` (junto con `auth_sessions`) |
| `backend/src/security/authAttemptLimiter.js`              | Politicas, ventanas, contadores y capacidad maxima                              |
| `backend/src/security/clientAddress.js`                   | Normalizacion de direccion y validacion de proxies confiables                   |
| `backend/src/graphql/resolvers/mutation/auth.mutation.js` | Consumir el permiso antes de ejecutar cada accion sensible                      |
| `backend/src/server/createApp.js`, `backend/src/index.js` | Identificar la IP mediante Express y pasarla al contexto GraphQL                |
| `backend/src/errors/appErrors.js`                         | Error y tiempo de espera compatibles con los clientes actuales                  |
| `backend/tests/auth-rate-limit*.test.js`                  | Pruebas sin red de limites, concurrencia, memoria, proxies y ejecucion GraphQL  |
| `backend/tests/auth-shared-limiter.test.js`               | Contrato del almacen compartido y rechazo conservador ante fallas               |
| `frontend/src/services/session.test.js`                   | Verifica que el aviso no cierre ninguna de las dos sesiones                     |

Ejecuta `pnpm test:unit`, `pnpm test:frontend` y `pnpm lint`. Las pruebas GraphQL usan el schema real y resolvers reales con las acciones externas simuladas; no se conectan a MySQL ni envian correos.
