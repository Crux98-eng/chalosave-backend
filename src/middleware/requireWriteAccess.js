import { writeAccessError } from '../services/access.service.js';

export function requireWriteAccess(req, _res, next) {
  const error = writeAccessError(req.user);
  return error ? next(error) : next();
}
