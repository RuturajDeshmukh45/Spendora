import { createApp } from './createApp.js';
import { createPgDatabase } from './lib/db.js';
import { createRedisClient } from './lib/redis.js';

const db = createPgDatabase();
const cache = createRedisClient();

const app = createApp({
  db,
  cache,
});

export default app;
