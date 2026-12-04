import mysql from 'mysql2/promise';
import { env } from './env.js';
import { assertDbOptions } from './dbOptions.js';
import { createBoundedPool } from './boundedPool.js';

assertDbOptions(env);

export const pool = createBoundedPool(mysql.createPool({
  host: env.MYSQL_HOST,
  port: env.MYSQL_PORT,
  user: env.MYSQL_USER,
  password: env.MYSQL_PASSWORD,
  database: env.MYSQL_DATABASE,
  idleTimeout: 60000, // Tiempo en milisegundos (60 segundos). Si una conexión del pool pasa 1 minuto sin usarse, se cierra para liberar memoria en el servidor.
  // The wrapper owns the finite queue; no second hidden driver queue.
  queueLimit: env.MYSQL_QUEUE_LIMIT,
  waitForConnections: false,
  connectionLimit: env.MYSQL_CONNECTION_LIMIT,
  connectTimeout: env.MYSQL_CONNECT_TIMEOUT_MS,
  namedPlaceholders: true, // Permite escribir consultas SQL usando parámetros con nombre (ej: :email) pasando un objeto { email: "test@..." }, en lugar de estar obligado a usar solo signos de interrogación posicionales (?).
}), env);

export const getDbMetricsSnapshot = () => pool.snapshot();
