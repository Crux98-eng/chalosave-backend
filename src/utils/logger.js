import pino from 'pino';
import { env } from '../config/env.js';

export const LOG_REDACTION_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers.set-cookie',
  '*.password',
  '*.passwordHash',
  '*.accessToken',
  '*.refreshToken',
  '*.token',
];

export const logger = pino({
  level: env.LOG_LEVEL,
  redact: LOG_REDACTION_PATHS,
});
