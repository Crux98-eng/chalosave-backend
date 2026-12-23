import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { User } from '../models/User.js';

export async function authenticate(req, _res, next) {
  try {
    const value = req.headers.authorization;
    if (!value?.startsWith('Bearer ')) { const error = new Error('Authentication is required'); error.statusCode = 401; throw error; }
    const payload = jwt.verify(value.slice(7), env.JWT_ACCESS_SECRET);
    const user = await User.findById(payload.sub);
    if (!user || user.status !== 'ACTIVE') { const error = new Error('Account is unavailable'); error.statusCode = 401; throw error; }
    req.user = user; req.auth = payload; return next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') { error.statusCode = 401; error.message = 'Invalid or expired access token'; }
    return next(error);
  }
}
