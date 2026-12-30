import { errorHandler } from '../src/middleware/errorHandler.js';
import { LOG_REDACTION_PATHS, logger } from '../src/utils/logger.js';

function mockResponse() {
  return {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

describe('Phase 5 backend reliability', () => {
  test('503 responses use a safe user message and do not expose stack traces', () => {
    const res = mockResponse();
    const error = new Error('Mongo connection string leaked mongodb://admin:secret@host/db');
    error.statusCode = 503;
    error.stack = 'private stack trace';

    errorHandler(error, { id: 'request-1' }, res, () => {});

    expect(res.statusCode).toBe(503);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toBe('The service is temporarily unavailable');
    expect(JSON.stringify(res.body)).not.toContain('mongodb://');
    expect(JSON.stringify(res.body)).not.toContain('private stack trace');
  });

  test('logger configuration redacts credential and token fields', () => {
    expect(logger).toBeDefined();
    expect(LOG_REDACTION_PATHS).toEqual(expect.arrayContaining([
      'req.headers.authorization',
      '*.password',
      '*.accessToken',
      '*.refreshToken',
      '*.token',
    ]));
  });
});
