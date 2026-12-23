import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  // dotenv has already populated process.env. A value in .env takes precedence;
  // this fallback only makes local first-run development convenient.
  MONGODB_URI: z.string().min(1).default('mongodb://localhost:27017/chalosave'),
  JWT_ACCESS_SECRET: z.string().min(32).default('development-only-access-secret-change-me'),
  JWT_REFRESH_SECRET: z.string().min(32).default('development-only-refresh-secret-change-me'),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('30d'),
  CLIENT_ORIGIN: z.string().default('http://localhost:8081'),
  LOG_LEVEL: z.string().default('info'),
  ZM_PHONE_PREFIXES: z.string().default('095,096,097,076,077'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) throw new Error(`Invalid environment: ${parsed.error.message}`);
export const env = parsed.data;
export const allowedOrigins = env.CLIENT_ORIGIN.split(',').map((value) => value.trim()).filter(Boolean);
