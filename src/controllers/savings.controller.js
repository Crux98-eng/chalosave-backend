import { SavingsEntry } from '../models/SavingsEntry.js';
import { audit } from '../services/audit.service.js';
import { correctSavingsEntry, createSavingsEntry } from '../services/savings.service.js';
import { pageMeta, pagination } from '../utils/pagination.js';
import { created, ok } from '../utils/response.js';

function readIdempotencyKey(req) {
  const key = req.get('Idempotency-Key')?.trim();
  if (key !== undefined && (key.length < 8 || key.length > 128)) {
    const error = new Error('Idempotency-Key must be between 8 and 128 characters');
    error.statusCode = 422;
    throw error;
  }
  return key || undefined;
}

export async function createSavings(req, res) {
  const key = readIdempotencyKey(req);
  const result = await createSavingsEntry(req.user, req.validated.body, key);
  await audit(
    req,
    'SAVINGS_ENTRY_CREATED',
    result.duplicate ? 'Idempotent savings request replayed' : 'Savings entry created',
    { resourceId: result.entry._id, resourceType: 'SavingsEntry' },
  );
  return (result.duplicate ? ok : created)(res, {
    message: result.duplicate ? 'Savings entry already recorded' : 'Savings recorded successfully',
    data: result,
  });
}

export async function listSavings(req, res) {
  const query = req.validated?.query ?? req.query;
  const { page, limit, skip } = pagination(query);
  const filter = { user: req.user._id };
  if (query.userChallengeId) filter.userChallenge = query.userChallengeId;
  if (query.status) filter.status = query.status;
  if (query.from || query.to) {
    filter.savedAt = {
      ...(query.from ? { $gte: new Date(query.from) } : {}),
      ...(query.to ? { $lte: new Date(query.to) } : {}),
    };
  }
  const [entries, total] = await Promise.all([
    SavingsEntry.find(filter).sort({ savedAt: -1, createdAt: -1 }).skip(skip).limit(limit),
    SavingsEntry.countDocuments(filter),
  ]);
  return ok(res, { data: entries, meta: pageMeta({ page, limit, total }) });
}

export async function getSavings(req, res) {
  const entry = await SavingsEntry.findOne({ _id: req.params.id, user: req.user._id });
  if (!entry) {
    const error = new Error('Savings entry not found');
    error.statusCode = 404;
    throw error;
  }
  return ok(res, { data: { entry } });
}

export async function correctSavings(req, res) {
  const key = readIdempotencyKey(req);
  const result = await correctSavingsEntry(req.user, req.params.id, req.validated.body, key);
  await audit(
    req,
    'SAVINGS_ENTRY_CORRECTED',
    result.duplicate ? 'Idempotent savings correction replayed' : 'Savings entry corrected without deleting original record',
    { resourceId: result.entry._id, resourceType: 'SavingsEntry' },
  );
  return (result.duplicate ? ok : created)(res, {
    message: result.duplicate ? 'Savings correction already recorded' : 'Savings correction recorded',
    data: result,
  });
}
