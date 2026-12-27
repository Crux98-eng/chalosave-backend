import { SavingsEntry } from '../models/SavingsEntry.js';
import { UserChallenge } from '../models/UserChallenge.js';
import { moneyToMinor } from '../utils/money.js';
import { runInTransaction } from '../utils/transaction.js';
import { applyLifecycle } from './progress.service.js';
import { evaluateAchievements } from './achievement.service.js';
import {
  acquireIdempotencyLock,
  completeIdempotencyLock,
  computeRequestHash,
  releaseIdempotencyLock,
} from './idempotency.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_SAVED_AT = new Date('2020-01-01T00:00:00.000Z');

function invalid(message, statusCode = 422) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function normalizeOptionalString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function validateSavedAtForChallenge(savedAt, userChallenge) {
  const date = savedAt ? new Date(savedAt) : new Date();
  if (Number.isNaN(date.getTime())) {
    throw invalid('Savings date is invalid');
  }
  if (date < MIN_SAVED_AT) {
    throw invalid('Savings date cannot be before 2020-01-01');
  }
  const challengeStart = new Date(userChallenge.startDate);
  const minAllowed = new Date(Math.min(
    Date.UTC(challengeStart.getUTCFullYear(), challengeStart.getUTCMonth(), challengeStart.getUTCDate()) - 365 * DAY_MS,
    Date.now() - 365 * DAY_MS,
  ));
  const maxAllowed = new Date(Math.max(
    Date.now() + DAY_MS,
    new Date(userChallenge.endDate).getTime() + 7 * DAY_MS,
  ));
  if (date < minAllowed || date > maxAllowed) {
    throw invalid('Savings date is outside the valid range for this challenge');
  }
  return date;
}

function buildCreateRequestHash(userChallengeId, amountMinor, payload) {
  return computeRequestHash({
    userChallengeId: String(userChallengeId),
    amountMinor,
    savedAt: payload.savedAt ? new Date(payload.savedAt).toISOString() : null,
    description: normalizeOptionalString(payload.description) ?? null,
    note: normalizeOptionalString(payload.note) ?? null,
    attachmentUrl: normalizeOptionalString(payload.attachmentUrl) ?? null,
  });
}

function buildCorrectionRequestHash(entryId, amountMinor, payload) {
  return computeRequestHash({
    entryId: String(entryId),
    amountMinor,
    reason: payload.reason.trim(),
    savedAt: payload.savedAt ? new Date(payload.savedAt).toISOString() : null,
    description: normalizeOptionalString(payload.description) ?? null,
    note: normalizeOptionalString(payload.note) ?? null,
  });
}

function matchesLegacySavingsPayload(existing, payload, amountMinor) {
  if (String(existing.userChallenge) !== String(payload.userChallengeId)) return false;
  if (existing.amountMinor !== amountMinor) return false;
  if (payload.savedAt && new Date(existing.savedAt).toISOString() !== new Date(payload.savedAt).toISOString()) {
    return false;
  }
  if ((existing.description ?? undefined) !== normalizeOptionalString(payload.description)) return false;
  if ((existing.note ?? undefined) !== normalizeOptionalString(payload.note)) return false;
  if ((existing.attachmentUrl ?? undefined) !== normalizeOptionalString(payload.attachmentUrl)) return false;
  return true;
}

export async function createSavingsEntry(user, payload, idempotencyKey) {
  const amountMinor = moneyToMinor(payload.amount);
  if (!amountMinor) throw invalid('Amount must be a positive value with at most two decimal places');

  const requestHash = idempotencyKey
    ? buildCreateRequestHash(payload.userChallengeId, amountMinor, payload)
    : null;

  let lock = null;
  if (idempotencyKey) {
    lock = await acquireIdempotencyLock({
      userId: user._id,
      operation: 'SAVINGS_CREATE',
      key: idempotencyKey,
      requestHash,
    });
    if (lock.type === 'replay') {
      return { ...lock.result, duplicate: true };
    }
  }

  try {
    // Backward compatibility for legacy SavingsEntry records created before IdempotencyRecord existed.
    if (idempotencyKey) {
      const legacy = await SavingsEntry.findOne({ user: user._id, idempotencyKey });
      if (legacy) {
        if (!matchesLegacySavingsPayload(legacy, payload, amountMinor)) {
          throw invalid('Idempotency-Key was already used with a different request payload', 409);
        }
        const challenge = await UserChallenge.findById(legacy.userChallenge);
        const progress = challenge ? await applyLifecycle(challenge) : undefined;
        const responseBody = { entry: legacy.toJSON(), progress };
        await completeIdempotencyLock(lock, {
          resourceId: legacy._id,
          responseStatus: 201,
          responseBody,
        });
        return { entry: legacy, progress, duplicate: true };
      }
    }

    const executeCreate = async (session = null) => {
      const challengeQuery = UserChallenge.findOne({ _id: payload.userChallengeId, user: user._id });
      if (session) challengeQuery.session(session);
      const userChallenge = await challengeQuery;
      if (!userChallenge) throw invalid('Challenge participation not found', 404);
      if (!['ACTIVE', 'COMPLETED'].includes(userChallenge.status)) {
        throw invalid('Savings can only be recorded for an active or completed challenge');
      }

      const savedAt = validateSavedAtForChallenge(payload.savedAt, userChallenge);
      const entryDoc = {
        user: user._id,
        userChallenge: userChallenge._id,
        amountMinor,
        currency: userChallenge.currency,
        savedAt,
        description: normalizeOptionalString(payload.description),
        note: normalizeOptionalString(payload.note),
        attachmentUrl: normalizeOptionalString(payload.attachmentUrl),
        ...(idempotencyKey ? { idempotencyKey } : {}),
      };

      const createdDocs = await SavingsEntry.create([entryDoc], session ? { session } : undefined);
      const entry = Array.isArray(createdDocs) ? createdDocs[0] : createdDocs;

      try {
        const progress = await applyLifecycle(userChallenge, { session });
        await evaluateAchievements(user._id, 'FIRST_SAVING', { session });
        const responseBody = { entry: entry.toJSON(), progress };
        await completeIdempotencyLock(
          lock,
          { resourceId: entry._id, responseStatus: 201, responseBody },
          session,
        );
        return { entry, progress, duplicate: false };
      } catch (error) {
        if (!session) {
          // Standalone topology compensation: remove newly created entry if downstream update fails.
          await SavingsEntry.deleteOne({ _id: entry._id }).catch(() => undefined);
        }
        throw error;
      }
    };

    return await runInTransaction(
      (session) => executeCreate(session),
      {
        context: 'createSavingsEntry',
        onStandaloneFallback: () => executeCreate(null),
      },
    );
  } catch (error) {
    await releaseIdempotencyLock(lock);
    throw error;
  }
}

export async function correctSavingsEntry(user, entryId, payload, idempotencyKey) {
  const amountMinor = moneyToMinor(payload.amount);
  if (!amountMinor) throw invalid('Amount must be a positive value with at most two decimal places');

  const requestHash = idempotencyKey
    ? buildCorrectionRequestHash(entryId, amountMinor, payload)
    : null;

  let lock = null;
  if (idempotencyKey) {
    lock = await acquireIdempotencyLock({
      userId: user._id,
      operation: 'SAVINGS_CORRECT',
      key: idempotencyKey,
      requestHash,
    });
    if (lock.type === 'replay') {
      return { ...lock.result, duplicate: true };
    }
  }

  try {
    const executeCorrection = async (session = null) => {
      const updateOptions = session ? { new: true, session } : { new: true };
      // Conditional atomic transition ensures two concurrent corrections cannot reverse the same entry.
      const original = await SavingsEntry.findOneAndUpdate(
        { _id: entryId, user: user._id, status: 'ACTIVE' },
        { $set: { status: 'REVERSED' } },
        updateOptions,
      );

      if (!original) {
        const lookup = SavingsEntry.findOne({ _id: entryId, user: user._id });
        if (session) lookup.session(session);
        const existing = await lookup;
        if (!existing) throw invalid('Savings entry not found', 404);
        throw invalid('This entry has already been corrected');
      }

      const challengeQuery = UserChallenge.findOne({ _id: original.userChallenge, user: user._id });
      if (session) challengeQuery.session(session);
      const challenge = await challengeQuery;
      if (!challenge) {
        if (!session) {
          await SavingsEntry.updateOne({ _id: original._id, status: 'REVERSED' }, { $set: { status: 'ACTIVE' } }).catch(() => undefined);
        }
        throw invalid('Challenge participation not found', 404);
      }

      let savedAt;
      try {
        savedAt = validateSavedAtForChallenge(payload.savedAt || original.savedAt, challenge);
      } catch (error) {
        if (!session) {
          await SavingsEntry.updateOne({ _id: original._id, status: 'REVERSED' }, { $set: { status: 'ACTIVE' } }).catch(() => undefined);
        }
        throw error;
      }

      const replacementDoc = {
        user: user._id,
        userChallenge: original.userChallenge,
        amountMinor,
        currency: original.currency,
        savedAt,
        description: normalizeOptionalString(payload.description),
        note: normalizeOptionalString(payload.note),
        correctionOf: original._id,
        correctionReason: payload.reason.trim(),
      };

      let entry = null;
      try {
        const createdDocs = await SavingsEntry.create([replacementDoc], session ? { session } : undefined);
        entry = Array.isArray(createdDocs) ? createdDocs[0] : createdDocs;
        const progress = await applyLifecycle(challenge, { session });
        const responseBody = { original: original.toJSON(), entry: entry.toJSON(), progress };
        await completeIdempotencyLock(
          lock,
          { resourceId: entry._id, responseStatus: 201, responseBody },
          session,
        );
        return { original, entry, progress, duplicate: false };
      } catch (error) {
        if (!session) {
          if (entry?._id) await SavingsEntry.deleteOne({ _id: entry._id }).catch(() => undefined);
          await SavingsEntry.updateOne({ _id: original._id, status: 'REVERSED' }, { $set: { status: 'ACTIVE' } }).catch(() => undefined);
        }
        throw error;
      }
    };

    return await runInTransaction(
      (session) => executeCorrection(session),
      {
        context: 'correctSavingsEntry',
        onStandaloneFallback: () => executeCorrection(null),
      },
    );
  } catch (error) {
    await releaseIdempotencyLock(lock);
    throw error;
  }
}
