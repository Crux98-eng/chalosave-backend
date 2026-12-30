import { isValidationError } from './validate.js';
import { logger } from '../utils/logger.js';
export function notFound(req, _res, next) { const error = new Error(`Route not found: ${req.method} ${req.originalUrl}`); error.statusCode = 404; next(error); }
export function errorHandler(error, req, res, _next) {
  const status = error.statusCode || error.status || (error.code === 11000 ? 409 : isValidationError(error) ? 422 : 500);
  const errors = isValidationError(error) ? error.issues.map((issue) => ({ field: issue.path.slice(1).join('.') || issue.path.join('.'), message: issue.message })) : undefined;
  if (status >= 500) logger.error({ requestId: req.id, statusCode: status }, 'Unhandled request error');
  const message = status === 500
    ? 'An unexpected server error occurred'
    : status === 502
      ? 'The service is temporarily unavailable'
      : status === 503
        ? 'The service is temporarily unavailable'
        : error.code === 11000
          ? 'A record with these unique details already exists'
          : error.message;
  return res.status(status).json({
    success: false,
    message,
    ...(typeof error.code === 'string' ? { code: error.code } : {}),
    ...(error.access ? { access: error.access } : {}),
    ...(errors ? { errors } : {}),
  });
}
