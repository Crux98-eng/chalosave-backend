import 'dotenv/config';
import { z } from 'zod';

const INSECURE_ACCESS_DEFAULTS = new Set([
  'development-only-access-secret-change-me',
  'replace-with-at-least-32-random-characters',
]);
const INSECURE_REFRESH_DEFAULTS = new Set([
  'development-only-refresh-secret-change-me',
  'replace-with-a-different-32-character-secret',
]);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  // dotenv has already populated process.env. A value in .env takes precedence;
  // this fallback only makes local first-run development convenient.
  MONGODB_URI: z.string().min(1).default('mongodb://localhost:27017/chalosave'),
  JWT_ACCESS_SECRET: z.string().min(32).optional(),
  JWT_REFRESH_SECRET: z.string().min(32).optional(),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('30d'),
  CLIENT_ORIGIN: z.string().default('http://localhost:8081'),
  LOG_LEVEL: z.string().default('info'),
  ZM_PHONE_PREFIXES: z.string().default('095,096,097,076,077'),
}).superRefine((data, ctx) => {
  if (data.NODE_ENV === 'production') {
    if (!data.JWT_ACCESS_SECRET || INSECURE_ACCESS_DEFAULTS.has(data.JWT_ACCESS_SECRET)) {
      ctx.addIssue({ code: 'custom', path: ['JWT_ACCESS_SECRET'], message: 'JWT_ACCESS_SECRET must be explicitly set to a strong secret in production' });
    }
    if (!data.JWT_REFRESH_SECRET || INSECURE_REFRESH_DEFAULTS.has(data.JWT_REFRESH_SECRET)) {
      ctx.addIssue({ code: 'custom', path: ['JWT_REFRESH_SECRET'], message: 'JWT_REFRESH_SECRET must be explicitly set to a strong secret in production' });
    }
    if (data.JWT_ACCESS_SECRET && data.JWT_REFRESH_SECRET && data.JWT_ACCESS_SECRET === data.JWT_REFRESH_SECRET) {
      ctx.addIssue({ code: 'custom', path: ['JWT_REFRESH_SECRET'], message: 'JWT_REFRESH_SECRET must differ from JWT_ACCESS_SECRET in production' });
    }
  }
}).transform((data) => ({
  ...data,
  JWT_ACCESS_SECRET: data.JWT_ACCESS_SECRET ?? 'development-only-access-secret-change-me',
  JWT_REFRESH_SECRET: data.JWT_REFRESH_SECRET ?? 'development-only-refresh-secret-change-me',
}));

export function parseEnv(rawEnv = process.env) {
  const parsed = schema.safeParse(rawEnv);
  if (!parsed.success) throw new Error(`Invalid environment: ${parsed.error.message}`);
  return parsed.data;
}

export const env = parseEnv(process.env);
export const allowedOrigins = env.CLIENT_ORIGIN.split(',').map((value) => value.trim()).filter(Boolean);
