import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

export const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests, please try again later' },
});

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { success: false, message: 'Too many authentication attempts, please try again later' },
});

export function createRefreshLimiter({ windowMs = 15 * 60 * 1000, limit = 60 } = {}) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => {
      const token = req.body?.refreshToken;
      if (typeof token === 'string' && token.length > 0) {
        try {
          const payload = jwt.verify(token, env.JWT_REFRESH_SECRET);
          if (typeof payload !== 'string' && typeof payload.sub === 'string') {
            return `refresh:user:${payload.sub}`;
          }
        } catch {
          // Invalid or expired refresh tokens fall back to IP-based throttling
        }
      }
      return `refresh:ip:${ipKeyGenerator(req.ip || '127.0.0.1')}`;
    },
    message: { success: false, message: 'Too many session refresh attempts, please try again later' },
  });
}

export const refreshLimiter = createRefreshLimiter();
