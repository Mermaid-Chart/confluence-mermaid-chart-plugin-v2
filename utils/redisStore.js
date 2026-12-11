import { Redis } from '@upstash/redis';

export function createRedisStore() {
  const client = new Redis({
    url: process.env.DB_URL || process.env.KV_REST_API_URL,
    token: process.env.DB_TOKEN || process.env.KV_REST_API_TOKEN,
  });

  const redisKey = (key, clientKey) => (clientKey ? `${clientKey}:${key}` : key);

  return {
    get: (key, clientKey) => client.get(redisKey(key, clientKey)),
    // options: Upstash set options, e.g. { ex: seconds } to expire the key.
    set: (key, val, clientKey, options) => client.set(redisKey(key, clientKey), val, options),
    del: (key, clientKey) => client.del(redisKey(key, clientKey)),
  };
}
