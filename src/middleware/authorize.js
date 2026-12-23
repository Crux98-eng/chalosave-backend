export const authorize = (...roles) => (req, _res, next) => {
  if (!roles.includes(req.user.role)) { const error = new Error('You do not have permission to access this resource'); error.statusCode = 403; return next(error); }
  return next();
};
