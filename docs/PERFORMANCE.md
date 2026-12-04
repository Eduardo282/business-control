# Rendimiento: medicion y operacion

Esta etapa reduce trabajo innecesario sin cambiar las reglas comerciales ni el
diseno. Los resultados locales deben distinguirse de una medicion en produccion;
no se promete un tiempo de respuesta fijo para cualquier volumen o equipo.

## Reglas de esta etapa

- Separar resumen y detalle de ventas. Una tabla no necesita notas, domicilios,
  listas de contactos ni descripciones completas de cada producto.
- Aplicar visibilidad, busqueda y filtros antes de contar y paginar. Los permisos
  del administrador, vendedor y contacto tambien gobiernan conteos y opciones.
- Conservar exportaciones completas de los resultados filtrados. Una pagina de
  cien filas no representa necesariamente toda la exportacion.
- Mantener cache por identidad de sesion y criterios. Cancelar respuestas de una
  identidad anterior e invalidar recursos relacionados despues de las escrituras.
- Separar espera por conexion de duracion SQL. Filas devueltas no equivale a filas
  examinadas por MySQL; esta ultima medida requiere diagnostico del servidor.
- No aumentar conexiones ni agregar indices por intuicion. Usar planes y carga
  representativa, con memoria y errores incluidos en el informe.

## Contrato de ventas

El listado usa operaciones nuevas de resumen paginado; el detalle mantiene sus
partidas, notas y datos completos. Los campos de la tabla no necesitan descargar
las descripciones de productos ni todos los contactos del cliente. Las APIs
anteriores permanecen disponibles para sus consumidores existentes.

| Flujo | Comportamiento |
| --- | --- |
| Tabla del administrador y del contacto | Paginas en servidor, maximo 100 filas; conteo dentro del mismo alcance autorizado. |
| Busqueda del administrador | Conserva normalizacion, correo del contacto, importe y fecha mostrados; recibe la zona horaria del navegador. |
| Busqueda del portal | Conserva su busqueda distinta en minusculas, sin imponerle la normalizacion del administrador. |
| Filtros del administrador | Opciones de todas las ventas visibles, no solo de la pagina ni de los resultados ya filtrados. |
| Exportacion de ventas | Todos los resultados filtrados, lotes de hasta 1000, maximo 10 000 filas y 32 MiB de filas serializadas. |
| Consulta de detalle | Carga independiente y completa; no se recorta el contenido de PDF o Word. |

Cada consulta de exportacion usa una lectura consistente y una huella de los
resultados, criterios y sesion. La huella se comprueba entre lotes y otra vez
despues de generar el documento, antes de descargarlo. Un error, cambio de
sesion, cambio de datos (`SALES_EXPORT_CHANGED`) o limite excedido
(`SALES_EXPORT_TOO_LARGE`, al superar 10 000 filas o 32 MiB) impide guardar un
archivo parcial. El limite de 32 MiB corresponde a las filas serializadas, no al
tamano final del archivo ni a toda la memoria del navegador.

La busqueda conserva el texto concatenado y formateado de la interfaz anterior.
Por ello los casos filtrados recorren resumenes en lotes internos de 100; no se
presentan como busquedas indexadas. La huella de una exportacion tambien recorre
los resultados en cada solicitud: una exportacion estable de 5000 filas necesita
cinco lotes y una validacion final, con seis recorridos. Este costo se debe medir
completo, no extrapolar desde una sola pagina.

## Cache por sesion

Las claves incluyen identidad, tipo de acceso, recurso y criterios de consulta.
Una modificacion relevante cancela lecturas pendientes antes de invalidar la
cache, para que una primera respuesta antigua no vuelva a marcarse como vigente.
Las escrituras de ventas y de sus datos relacionados refrescan esos recursos.
El cambio de sesion elimina la cache de la identidad anterior.

Un fallo temporal de refresco del detalle conserva los datos ya cargados y el
comprobante de correo, con una advertencia no bloqueante. Los errores de sesion,
permisos o registro inexistente siguen ocultando el detalle; una respuesta null
por eliminacion no puede ser revivida por una actualizacion local tardia. La
clasificacion conserva tanto los codigos GraphQL como el estado HTTP.

Esto no detecta instantaneamente modificaciones realizadas fuera de los flujos
de la aplicacion. La politica de vigencia y el refresco al recuperar el foco
siguen siendo necesarios. No es una cache compartida entre servidores ni un
mecanismo general de sincronizacion de todos los dominios.

La comprobacion de navegador incluye ventanas estrechas, pero no certifica que
todo el diseno sea responsive: el menu lateral fijo heredado deja poco espacio
al contenido en movil. No se modifica ese layout en esta etapa de rendimiento.
Las capturas y las firmas de los componentes del shell permiten distinguir
esa limitacion previa de los cambios de carga de datos.

## Pool y diagnostico

`backend/src/config/dbOptions.js` valida que todas las opciones sean enteros
seguros dentro de sus rangos permitidos antes de crear el pool:

| Variable | Valor predeterminado | Rango valido | Significado |
| --- | --- | --- | --- |
| `MYSQL_CONNECTION_LIMIT` | 10 | `1`–`100` | Conexiones simultaneas; no se aumento la capacidad por intuicion. |
| `MYSQL_QUEUE_LIMIT` | 50 | `1`–`1000` | Solicitudes que pueden esperar. Una cola llena rechaza trabajo nuevo antes de enviar SQL. |
| `MYSQL_ACQUIRE_TIMEOUT_MS` | 3000 | `1`–`60000` | Espera maxima (ms) para obtener una conexion; no cancela SQL ya admitido ni reintenta escrituras. |
| `MYSQL_CONNECT_TIMEOUT_MS` | 10000 | `1`–`60000` | Limite del driver (ms) para establecer una conexion. |
| `MYSQL_METRICS_LOG_INTERVAL_MS` | 0 | `0` o `1000`–`3600000` | Intervalo de instantaneas JSON por proceso (ms); cero desactiva su publicacion. |

Los limites de cola y espera son protecciones acotadas, no valores optimos
demostrados para cualquier despliegue. Ajustarlos requiere medir latencia,
errores, memoria y saturacion con la carga real.

Las metricas mantienen contadores e histogramas de tamano fijo: espera de
adquisicion, duracion de operaciones, conexiones activas, cola y errores. No
guardan parametros, SQL completo, correos ni credenciales. Una instantanea
corresponde a un proceso; varias replicas deben agregarse externamente.

El diagnostico SQL usa un usuario de lectura con configuracion explicita,
separada de la aplicacion; no carga .env ni cambia configuracion del servidor.
Performance Schema proporciona filas examinadas acumuladas por digest. Comparar
dos muestras permite calcular cambios durante un intervalo; el total historico
no describe por si solo una solicitud. EXPLAIN ofrece estimaciones del optimizador,
no el numero real de filas examinadas en una ejecucion.

Una saturacion se comunica mediante `DB_POOL_BUSY` o `DB_ACQUIRE_TIMEOUT`; el
pool acotado (`backend/src/config/boundedPool.js`) tambien emite `DB_POOL_CLOSED`
cuando el pool ya cerro o esta cerrando, y `DB_CONNECTION_RELEASED` si se intenta
ejecutar una operacion sobre una conexion ya devuelta o liberada. En GraphQL se
deben comprobar `errors[].extensions.code`: un error de aplicacion puede llegar
con HTTP 200. No se debe interpretar ese estado HTTP como una escritura correcta
ni reintentar automaticamente una mutacion. El diagnostico no tiene un endpoint
publico que exponga estas metricas.

```bash
pnpm --dir backend db:diagnose -- --help
pnpm --dir backend db:diagnose -- --digests --limit 20
pnpm --dir backend db:diagnose -- --digests --limit 20 --digest-map ruta/mapa.json
pnpm --dir backend db:diagnose -- --explain sales-list --limit 50 --offset 0
pnpm --dir backend db:diagnose -- --explain sales-list-user --id 1 --limit 50 --offset 0
pnpm --dir backend db:diagnose -- --explain sales-list-portal --id 1 --limit 50 --offset 0
pnpm --dir backend db:diagnose -- --explain quote-by-id --id 1
```

(Tambien puede invocarse directamente `node backend/src/diagnostics/dbPerformance.js ...`).
Antes de las consultas reales se requieren `DB_DIAGNOSTICS_ENABLED=true` y las
variables `DB_DIAGNOSTICS_HOST`, `PORT`, `USER`, `PASSWORD`, `DATABASE`, todas
explicitas con el prefijo `DB_DIAGNOSTICS_` (no usa `MYSQL_*` ni carga `.env`).
Usar credenciales de lectura y permisos SELECT especificos para Performance Schema.
El comando de ayuda no abre una conexion. El diagnostico no ejecuta SQL libre
proporcionado por el usuario; sus plantillas registradas (`EXPLAIN_TEMPLATES`) son
unicamente `sales-list`, `sales-list-user`, `sales-list-portal`, `client-by-id`,
`product-by-id` y `quote-by-id`, con argumentos acotados (`--limit 1..100`,
`--offset 0..1000000` en listados, `--id` entero positivo cuando aplica) y
`--digest-map <path>` opcional (JSON local de hasta 64 KiB para asociar hashes de
servidor verificados con etiquetas registradas sin leer `DIGEST_TEXT`). No ejecuta
EXPLAIN ANALYZE en produccion.

Las plantillas `sales-list*` describen listados SQL directos sobre `sales`, no todas las
consultas del nuevo resumen paginado. Para este ultimo se deben identificar
sus digests ejecutados y comparar contadores antes/despues; no atribuirle los
resultados de una plantilla distinta. Los informes locales conservan el hash
del codigo probado para evitar mezclar versiones durante una medicion.

## Verificacion local completada

Implementacion y revision independiente cerradas; resultados medidos el 3 de
octubre de 2026 y documentacion cerrada el 5 de octubre. Las pruebas aisladas y
las mediciones locales no certifican el despliegue real, el proxy definitivo ni
la estabilidad durante horas. No se cargaron credenciales de la aplicacion.

### Pruebas de la version estable

Comprobadas el 3 de octubre de 2026 con configuracion aislada, sin archivos .env,
base habitual ni SMTP:

| Comprobacion | Resultado |
| --- | --- |
| Backend aislado | 332 pruebas correctas |
| Frontend, despues de las correcciones de cache | 472 pruebas correctas en 65 archivos |
| Reglas compartidas | 13 pruebas correctas |
| Integracion MySQL desechable | 33 pruebas correctas |
| Build | Correcto, 1600 modulos |
| Lint backend/frontend/shared | Cero errores; 23 advertencias existentes |

Total de estas suites: 850 pruebas correctas. Las pruebas especificas de esta etapa son parte
de ese total y no se suman dos veces. *(Nota posterior: este cuadro conserva la fotografia
historica del 3 de octubre de 2026; las refactorizaciones modulares y mejoras posteriores
ampliaron el repositorio a `70` archivos de prueba en frontend y `31` archivos de pruebas
unitarias aisladas en backend; consulta [HARDENING_PROGRESS.md](HARDENING_PROGRESS.md)).*
El build mantiene la advertencia del chunk
ExcelJS cargado bajo demanda: 938,57 kB minificados, 271,04 kB gzip. No se aumento
el umbral para ocultarla. Los logs de esta fase se conservan separados en
`scratch/performance-20261002/writer-final-20261003/`.
El pase final de frontend/build/lint se conserva en `writer-stable3-20261003/`;
backend y reglas compartidas no cambiaron entre ambos pases. La integracion
MySQL se ejecuto despues de las mediciones, en forma secuencial porque recrea
el esquema desechable. No se mezclan pruebas simultaneas sobre la misma base.

La revision independiente de la version final cerro los hallazgos de cache:
lectura inicial pendiente tras mutacion, comprobante oculto por fallo temporal,
reaparicion del detalle tras un rechazo terminal y resurreccion de un registro
null mediante un setter tardio. Sus 50 pruebas especificas verificaron tambien
recuperacion autorizada, observadores compartidos, aislamiento y cancelaciones.
Ese numero es una comprobacion independiente, no 50 pruebas nuevas sumadas al
total de suites. El pool y el diagnostico tienen revision separada y ocho casos
reales de transporte/driver; tampoco se suman como pruebas unitarias adicionales.

### Navegador y documentos de tabla

Chromium real sobre el build final, con transporte de prueba controlado: doce
casos de admin/portal, 50/500/5000 ventas y escritorio/movil, mas dos secuencias
de rechazo y recuperacion. Se renderizan cinco filas; durante tres ciclos de
listado/detalle/regreso hay una consulta de pagina y una de detalle. Las opciones
de filtros se piden una vez al abrirlas; el portal no las solicita. No hubo
errores de pagina ni solicitudes de fixture sin implementar.

En admin con 500 ventas y escritorio, las medianas locales fueron 53,9 ms para
abrir detalle, 52,9 ms para regresar y 53,4/40,9 ms para abrir/cerrar filtros.
Incluyen automatizacion y transporte simulado, no son INP, objetivos de SLA ni
un E2E de autenticacion real. La entrada fria es una sola muestra; el adaptador
de fixtures tambien realiza trabajo y no se atribuye todo su tiempo a React.

El DOM se mantuvo en 322 nodos para admin y 249 para portal, independientemente
del volumen. La memoria post-GC de admin paso aproximadamente de 3,7 a 4,7-5,0 MB
y la del portal de 3,5 a 4,3-4,4 MB al poblar la cache. Tres ciclos no certifican
ausencia de fugas. La observacion de tareas largas excluye la generacion de
exportaciones, por lo que no certifica que un Excel grande no bloquee la interfaz.

Se descargaron y leyeron Excel reales con todos los IDs ordenados, sin faltantes
ni duplicados: 50, 500 y 5000 filas. El ultimo tardo 6443,77 ms, incluyendo el
fixture, la interfaz, el renderizado XLSX y la deteccion de descarga; no se atribuye
ese total a ExcelJS ni se suma al tiempo SQL de otra prueba. Cambios de huella,
fallos, lotes truncados y cierre de sesion impidieron descargar archivos.

Las secuencias de rechazo terminal seguido por error temporal y de registro null
seguido por una respuesta tardia mantuvieron oculto el detalle. La recuperacion
requirio una lectura nueva y valida. El aviso de fallo temporal conserva el
comprobante y no tapa la vista previa. Las capturas documentan esos estados.

Las pruebas con el build anterior confirman el mismo recorte movil causado por
el sidebar fijo: a 390 px de ventana, el documento mide 673 px en admin y 475 px
en portal. Ese problema previo y el boton de cierre de modal sin nombre accesible
siguen pendientes; no se presentan los clics automatizados como aprobacion UX.

### Resumen paginado medido

Version estable del backend, misma instancia desechable y forma de los datos de
la linea base. Tres muestras despues de un calentamiento. La columna de filas
examinadas usa diferencias reales de Performance Schema para todas las sentencias
de la solicitud; no son estimaciones de EXPLAIN ni solo filas de la tabla sales.

| Volumen | Solicitud nueva | JSON sin comprimir | Mediana | Filas SQL devueltas | Filas examinadas |
| --- | --- | --- | --- | --- | --- |
| 50 ventas | Resumen, pagina de 5 | 1366 bytes | 4,51 ms | 21 | 285 |
| 500 ventas | Resumen, pagina de 5 | 1407 bytes | 4,39 ms | 21 | 1065 |
| 500 ventas | Resumen, pagina de 50 | 13 063 bytes | 8,30 ms | 201 | 1650 |
| 5000 ventas | Resumen, pagina de 5 | 1448 bytes | 10,35 ms | 21 | 10 065 |
| 5000 ventas | Resumen, pagina de 50 | 13 464 bytes | 14,12 ms | 201 | 10 650 |

La pagina de 50 en 500 ventas reduce la respuesta de 260 760 a 13 063 bytes,
aproximadamente 95 %, comparando la misma cantidad de filas. La pantalla que
antes pedia las 500 ventas completas ahora pide cinco: 2 603 041 frente a 1407
bytes. Son cargas distintas y no se presenta ese segundo caso como una mejora
del mismo listado completo. El detalle de una venta conserva 5179 bytes y ocho
consultas en estas pruebas.

### Exportacion completa medida

El recolector real, conectado a Apollo/MySQL de prueba, reunio 5000 IDs exactos y
ordenados y completo la validacion `beforeSave`: seis solicitudes, 2837,22 ms,
624 sentencias SQL, 120 000 filas devueltas y 1 920 000 filas examinadas. El total
de respuestas fue 1 329 396 bytes. Es una muestra de recoleccion y validacion,
no el tiempo de renderizado de un PDF de 5000 filas.

Una exportacion filtrada a cinco filas sobre 5000 visibles tambien requiere
recorridos completos: dos solicitudes, 812,62 ms y 640 000 filas examinadas.
Se verificaron rechazo por huella modificada, sesion reemplazada, lote truncado
y fallo de solicitud, con cero guardados parciales. Esta seguridad tiene costo;
no se la presenta como exportacion indexada ni como trabajo constante.

### Decision sobre indices

Se probo solamente en scratch el indice compuesto
`(is_deleted_admin, created_at, id)` sobre la consulta real del resumen de
administrador. En esta muestra MySQL mantuvo el recorrido completo y filesort,
con 5200 filas examinadas tanto antes como despues. No hubo mejora demostrada
(5,65 frente a 5,71 ms en muestras individuales). El indice se retiro y se
verifico la restauracion del esquema. No se agrega una migracion ni un indice
de produccion a partir de este resultado; otras distribuciones de datos necesitan
su propio plan y medicion.

### Linea base medida

Instancia MySQL 8.0 desechable y Apollo real con contexto administrador de prueba,
sin HTTP/autenticacion completa. Tres muestras despues de un calentamiento, con
tres partidas por venta, cuatro contactos por cliente, descripciones de 1024 bytes
y notas de 512 bytes. Los tiempos son locales, no objetivos de produccion.

| Volumen | Solicitud anterior | JSON sin comprimir | Mediana | Filas SQL devueltas |
| --- | --- | --- | --- | --- |
| 50 ventas | Listado completo | 258 861 bytes | 44,6 ms | 341 |
| 500 ventas | Listado completo | 2 603 041 bytes | 229,1 ms | 3401 |
| 500 ventas | API anterior con pagina de 50 | 260 760 bytes | 36,3 ms | 341 |
| 5000 ventas | Listado completo | Sin resultado completo | Rechazo `QUERY_RESULT_LIMIT` en 988,8 ms | 22 001 antes del rechazo |
| 5000 ventas | API anterior con pagina de 50 | 262 410 bytes | 35,2 ms | 341 |

Las pantallas anteriores pedian el listado completo incluso mostrando cinco
filas. La API ya aceptaba limit/offset, pero solo aplicar ese limite en la tabla
del navegador no reduce los datos solicitados. Las ocho consultas del caso de
500 ventas ya usan carga por lotes; no se atribuye ese resultado a un N+1 no medido.
Las filas de la ultima columna son resultados del driver, NO filas examinadas.

La primera muestra no tenia acceso a Performance Schema. Una fase posterior,
con permisos de lectura limitados solamente en la instancia desechable, verifico
una diferencia real de digest: una consulta de 50 filas examino 5050. Esa consulta
es una plantilla de diagnostico anterior, no la medicion final del nuevo listado.
No se sustituye ese contador por la estimacion de EXPLAIN ni se extrapola a todas
las consultas del proyecto.

La generacion PDF anterior tambien se midio con Chromium real y entradas de
negocio simuladas: 33 solicitudes, 29 documentos y cuatro rechazos esperados
`PDF_BUSY` en una rafaga de catorce. Hubo un navegador y maximo dos contextos;
al terminar quedaron cero contextos. Entre los 28 documentos posteriores al
calentamiento, la mediana de generacion mas limpieza fue 838,8 ms y la mediana de
espera 930,3 ms. Esto es una prueba corta de carga repetida, no una garantia de
estabilidad durante horas o de rendimiento con cualquier plantilla.

### PDF bajo carga continua acotada

Despues de cerrar los servicios de las otras mediciones, el generador existente
se probo durante 60 segundos con Chromium real, dos trabajos simultaneos y una
entrada de 30 partidas. Se completaron 160 de 160 documentos, sin errores, mas
un calentamiento excluido. La mediana por trabajo fue 747,74 ms y el p95,
854,67 ms. El runner completo tardo 64,52 segundos, incluida su limpieza.

Las doce muestras de cinco segundos mantuvieron dos trabajos activos y cero
en cola, con uno o dos contextos. Al terminar quedaron cero trabajos y contextos;
los procesos propios de Node y Chromium salieron con codigo cero y se confirmo
su ausencia mediante inventario del sistema. MySQL no se reinicio ni se uso.

El heap de Node inmediatamente despues de GC fue 17,09 MB tras calentamiento,
18,13 MB en el mayor muestreo y 15,87 MB tras cerrar. No incluye toda la memoria
de Chromium ni demuestra ausencia de fugas. Esta prueba cerrada no ejercita
sobrecarga, mayores plantillas ni estabilidad durante horas; tampoco permite
atribuir una mejora frente a la rafaga anterior, que tuvo condiciones distintas.
No se cambiaron el generador, sus plantillas ni sus limites para esta medicion.

El estado anterior esta respaldado en
`scratch/checkpoints/performance-20261002/`: 502 archivos originales verificados
por SHA-256, incluyendo el trabajo previo de seguridad y correo. Revertir solo
esta etapa requiere comparar contra ese punto, preservando cambios posteriores.
No es un respaldo de MySQL y no autoriza un reset general del proyecto.

### Importaciones y aislamiento de trabajo

La importacion local XLSX de clientes se midio contra la misma base desechable:
100 filas tardaron 59,2 ms y 1000 filas, 119,8 ms. El primer temporizador se
ejecuto a los 16,3 y 28,9 ms, respectivamente. Son muestras individuales, no
percentiles ni una prueba de carga sostenida. La diferencia de heap durante
el trabajo no demuestra una fuga de memoria.

Estos resultados no justifican una reescritura inmediata con workers. El PDF
ya limita su concurrencia y usa Chromium; agregar otro proceso no elimina por
si mismo la espera ni reduce el consumo total. Las importaciones conservan sus
lotes y reglas de escritura. Para archivos mayores debe medirse bloqueo del
event loop y memoria bajo concurrencia antes de decidir el aislamiento.

Si esas mediciones muestran bloqueo, el primer candidato a separar es el
parseo y mapeo puro del archivo, no la autorizacion, las transacciones ni los
avisos de exito parcial. La lectura de contactos en el navegador aun necesita
su propia prueba de volumen; no se extrapola el resultado del backend a ella.

## Evidencia y siguientes mediciones

Las suites normales se reproducen con `pnpm test`, `pnpm lint` y `pnpm build`.
Las 33 pruebas MySQL requieren una base desechable y el procedimiento de
[HARDENING_PROGRESS.md](HARDENING_PROGRESS.md#pruebas-con-mysql); no deben
ejecutarse contra datos de la aplicacion. No equivalen a un E2E completo.

La evidencia local permanece en `scratch/performance-20261002/`: la linea base,
`sales-final-verification/FINAL_REPORT_STABLE3.md`, los resultados SQL, las
descargas/capturas de `browser-stable3/` y el informe/resultados/auditoria de
`pdf-sustained-20261003/`. Los hashes identifican el codigo realmente probado.
Los fixtures y runners de scratch no constituyen un benchmark portable de CI;
no deben ejecutarse en produccion ni confundirse con el diagnostico de lectura.

Antes de desplegar, reiniciar frontend y backend para cargar las nuevas
operaciones de resumen. Medir con el backend, autenticacion, red, proxy y datos
representativos reales. Priorizar busquedas/exportaciones con recorridos grandes,
importaciones de contactos en navegador y carga sostenida mas larga. El layout
movil y las advertencias heredadas siguen siendo trabajo separado, no resultados
aprobados de esta etapa.

## Archivos principales

| Archivo | Responsabilidad |
| --- | --- |
| `shared/salesSummary.js` | Reglas compartidas de resumen, busqueda, huellas y limites (`SALES_EXPORT_TOO_LARGE`, `SALES_EXPORT_CHANGED`) |
| `backend/src/modules/sales/salesPage.js`, `repositories/salesPage.repository.js` | Resumen paginado (`salesPage`), facetas (`salesFacets`) y lotes consistentes |
| `backend/src/config/dbOptions.js` | Valores predeterminados y rangos validos de configuracion del pool |
| `backend/src/config/boundedPool.js`, `config/dbMetrics.js` | Cola acotada, espera maxima, proteccion de liberacion y metricas por proceso |
| `backend/src/diagnostics/dbPerformance.js` | CLI de lectura `db:diagnose` (`Performance Schema` y `EXPLAIN_TEMPLATES`) |
| `frontend/src/services/sessionQueryCache.js` | Claves por `sessionId`, cancelacion de lecturas y cuarentena al cambiar identidad |
| `frontend/src/actionsAPI/sales.api.js`, `pages/home/sales-list/`, `pages/portal/PortalSales.jsx` | Listados paginados, recoleccion verificada para exportacion y manejo de errores del detalle |

Consulta tambien [SESSION_SECURITY.md](SESSION_SECURITY.md) para el aislamiento de sesiones y presupuestos GraphQL, [PDF_CAPACITY.md](PDF_CAPACITY.md) para los limites del generador Puppeteer, y [MANUAL_COMPLETO.md](MANUAL_COMPLETO.md) para el mapa integral de la aplicacion.
