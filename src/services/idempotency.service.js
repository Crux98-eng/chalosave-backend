import crypto from 'node:crypto';
import { IdempotencyRecord, IDEMPOTENCY_TTL_MS } from '../models/IdempotencyRecord.js';

const IN_PROGRESS_WAIT_MS = 1500;
const IN_PROGRESS_POLL_MS = 40;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stableStringify(value) {
  if (value === null || value === undefined) return 'null';
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (typeof value === 'object') {
    const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function computeRequestHash(payload) {
  return crypto.createHash('sha256').update(stableStringify(payload)).digest('hex');
}

function conflict(message, statusCode = 409) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

/**
 * Acquires a database-backed idempotency lock scoped to `(userId, operation, key)`.
 * Returns either:
 *   - `{ type: 'replay', result }` when a completed matching record exists
 *   - `{ type: 'acquired', recordId, lockToken }` when the caller owns execution
 * Throws `409` on payload mismatch or unresolved concurrent execution.
 */
export async function acquireIdempotencyLock({ userId, operation, key, requestHash }) {
  const lockToken = crypto.randomUUID();

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const created = await IdempotencyRecord.create({
        user: userId,
        operation,
        key,
        requestHash,
        lockToken,
        status: 'IN_PROGRESS',
        expiresAt: new Date(Date.now() + IDEMPOTENCY_TTL_MS),
      });
      return { type: 'acquired', recordId: created._id, lockToken };
    } catch (error) {
      if (error.code !== 11000) throw error;

      const deadline = Date.now() + IN_PROGRESS_WAIT_MS;
      while (true) {
        const existing = await IdempotencyRecord.findOne({ user: userId, operation, key }).lean();
        if (!existing) {
          // Prior in-flight request failed and released its lock; retry acquisition once.
          break;
        }
        if (existing.requestHash !== requestHash) {
          throw conflict('Idempotency-Key was already used with a different request payload');
        }
        if (existing.status === 'COMPLETED' && existing.responseBody) {
          return { type: 'replay', result: existing.responseBody };
        }
        if (Date.now() >= deadline) {
          throw conflict('A request with this Idempotency-Key is already in progress. Please retry shortly.');
        }
        await sleep(IN_PROGRESS_POLL_MS);
      }
    }
  }

  throw conflict('Unable to acquire idempotency lock. Please retry shortly.');
}

export async function completeIdempotencyLock(lock, { resourceId, responseStatus, responseBody }, session) {
  if (!lock) return;
  const options = session ? { session } : {};
  await IdempotencyRecord.updateOne(
    { _id: lock.recordId, lockToken: lock.lockToken },
    {
      $set: {
        status: 'COMPLETED',
        resourceId,
        responseStatus,
        responseBody,
      },
    },
    options,
  );
}

export async function releaseIdempotencyLock(lock) {
  if (!lock) return;
  await IdempotencyRecord.deleteOne({
    _id: lock.recordId,
    lockToken: lock.lockToken,
    status: 'IN_PROGRESS',
  }).catch(() => undefined);
}
