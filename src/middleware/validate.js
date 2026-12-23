import { ZodError } from 'zod';
export const validate = (schema) => (req, _res, next) => {
  const result = schema.safeParse({ body: req.body, query: req.query, params: req.params });
  if (result.success) { req.validated = result.data; return next(); }
  return next(result.error);
};
export const isValidationError = (error) => error instanceof ZodError;
