export function ok(res, { status = 200, message = 'Success', data, meta } = {}) {
  return res.status(status).json({ success: true, message, data, ...(meta ? { meta } : {}) });
}

export function created(res, options = {}) { return ok(res, { status: 201, ...options }); }
