import mongoose from 'mongoose';
import { logger } from './logger.js';

export function isTransactionUnsupportedError(error) {
  if (!error) return false;
  const message = String(error.message || '');
  return (
    error.code === 20
    || error.codeName === 'IllegalOperation'
    || message.includes('Transaction numbers are only allowed on a replica set member or mongos')
    || message.includes('does not support transactions')
  );
}

/**
 * Runs a multi-document database operation inside a MongoDB ACID transaction
 * when supported by the deployment topology (Atlas / replica set / mongos).
 *
 * If MongoDB reports that standalone topology does not support transactions,
 * falls back to `onStandaloneFallback` (when provided) instead of silently
 * pretending sequential writes are transactional.
 */
export async function runInTransaction(operation, { onStandaloneFallback, context = 'database' } = {}) {
  const session = await mongoose.startSession();
  let committedResult;

  try {
    await session.withTransaction(async () => {
      committedResult = await operation(session);
    });
    return committedResult;
  } catch (error) {
    if (isTransactionUnsupportedError(error) && typeof onStandaloneFallback === 'function') {
      logger.warn(
        { err: error.message, context },
        'MongoDB transactions are unsupported on this standalone topology; executing safe compensating fallback',
      );
      return await onStandaloneFallback();
    }
    throw error;
  } finally {
    await session.endSession();
  }
}
