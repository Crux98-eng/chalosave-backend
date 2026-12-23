import crypto from 'node:crypto';
export function requestContext(req, res, next) { req.id = req.headers['x-request-id'] || crypto.randomUUID(); res.setHeader('X-Request-Id', req.id); next(); }
export function sanitizeInput(req, _res, next) { const clean = (value) => { if (Array.isArray(value)) return value.map(clean); if (value && typeof value === 'object') { for (const key of Object.keys(value)) { if (key.startsWith('$') || key.includes('.')) delete value[key]; else value[key] = clean(value[key]); } } return value; }; clean(req.body); clean(req.query); next(); }
