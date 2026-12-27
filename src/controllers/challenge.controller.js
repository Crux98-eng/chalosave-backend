import crypto from 'node:crypto';
import { Challenge } from '../models/Challenge.js';
import { User } from '../models/User.js';
import { UserChallenge } from '../models/UserChallenge.js';
import { SavingsEntry } from '../models/SavingsEntry.js';
import { moneyToMinor } from '../utils/money.js';
import { pageMeta, pagination } from '../utils/pagination.js';
import { created, ok } from '../utils/response.js';
import { applyLifecycle, progressFor } from '../services/progress.service.js';
import { audit } from '../services/audit.service.js';
import { safeSearchRegex } from '../utils/regex.js';
import { runInTransaction } from '../utils/transaction.js';
function prepare(body) { const targetAmountMinor = moneyToMinor(body.targetAmount); if (!targetAmountMinor) { const error = new Error('Target amount must be positive with at most two decimal places'); error.statusCode = 422; throw error; } const suggestedAmountMinor = body.rules?.suggestedAmount === undefined ? undefined : moneyToMinor(body.rules.suggestedAmount); if (body.rules?.suggestedAmount !== undefined && !suggestedAmountMinor) { const error = new Error('Suggested amount must be positive'); error.statusCode = 422; throw error; } return { ...body, targetAmountMinor, rules: { ...body.rules, suggestedAmountMinor }, targetAmount: undefined }; }
export async function listChallenges(req, res) {
  const query = req.validated?.query ?? req.query;
  const { page, limit, skip } = pagination(query);
  const filter = { isActive: true, isArchived: false };
  if (query.category) filter.category = query.category;
  if (query.featured === 'true') filter.isFeatured = true;
  const searchRegex = safeSearchRegex(query.search);
  if (searchRegex) filter.$or = [{ title: searchRegex }, { description: searchRegex }];
  const [items, total] = await Promise.all([
    Challenge.find(filter).sort({ isFeatured: -1, createdAt: -1 }).skip(skip).limit(limit),
    Challenge.countDocuments(filter),
  ]);
  return ok(res, { data: items, meta: pageMeta({ page, limit, total }) });
}
export async function getChallenge(req, res) { const challenge = await Challenge.findOne({ _id: req.params.id, isArchived: false }); if (!challenge || (!challenge.isActive && req.user?.role === 'USER')) { const error = new Error('Challenge not found'); error.statusCode = 404; throw error; } return ok(res, { data: { challenge } }); }
export async function createChallenge(req, res) { const challenge = await Challenge.create({ ...prepare(req.validated.body), createdBy: req.user._id }); await audit(req, 'CHALLENGE_CREATED', 'Challenge template created', { resourceId: challenge._id, resourceType: 'Challenge' }); return created(res, { message: 'Challenge created', data: { challenge } }); }
export async function updateChallenge(req, res) { const challenge = await Challenge.findById(req.params.id); if (!challenge) { const error = new Error('Challenge not found'); error.statusCode = 404; throw error; } Object.assign(challenge, prepare(req.validated.body)); await challenge.save(); await audit(req, 'CHALLENGE_UPDATED', 'Challenge template updated', { resourceId: challenge._id, resourceType: 'Challenge' }); return ok(res, { message: 'Challenge updated', data: { challenge } }); }
export async function archiveChallenge(req, res) { const challenge = await Challenge.findById(req.params.id); if (!challenge) { const error = new Error('Challenge not found'); error.statusCode = 404; throw error; } challenge.isArchived = true; challenge.isActive = false; await challenge.save(); return ok(res, { message: 'Challenge archived', data: null }); }
export async function startChallenge(req, res) {
  const challenge = await Challenge.findOne({ _id: req.params.id, isActive: true, isArchived: false });
  if (!challenge) {
    const error = new Error('Challenge not found or unavailable');
    error.statusCode = 404;
    throw error;
  }

  const startDate = req.validated.body.startDate || new Date();
  const endDate = new Date(startDate);
  endDate.setUTCDate(endDate.getUTCDate() + challenge.durationDays);

  const executeStart = async (session = null) => {
    if (!challenge.rules.allowDuplicateParticipation) {
      if (session) {
        // Touch the user document in the transaction so concurrent starts for the same user serialize.
        await User.updateOne({ _id: req.user._id }, { $currentDate: { updatedAt: true } }, { session });
      }
      const existsQuery = UserChallenge.exists({
        user: req.user._id,
        challenge: challenge._id,
        status: { $in: ['ACTIVE', 'PAUSED'] },
      });
      if (session) existsQuery.session(session);
      if (await existsQuery) {
        const error = new Error('You already have an active participation in this challenge');
        error.statusCode = 409;
        throw error;
      }
    }

    const createdDocs = await UserChallenge.create([{
      user: req.user._id,
      challenge: challenge._id,
      title: challenge.title,
      category: challenge.category,
      targetAmountMinor: challenge.targetAmountMinor,
      currency: challenge.currency,
      durationDays: challenge.durationDays,
      rules: challenge.rules.toObject(),
      startDate,
      endDate,
    }], session ? { session } : undefined);
    const userChallenge = Array.isArray(createdDocs) ? createdDocs[0] : createdDocs;
    const progress = await applyLifecycle(userChallenge, { session });
    return { userChallenge, progress };
  };

  const { userChallenge, progress } = await runInTransaction(
    (session) => executeStart(session),
    { context: 'startChallenge', onStandaloneFallback: () => executeStart(null) },
  );

  await audit(req, 'CHALLENGE_STARTED', 'Challenge participation started', {
    resourceId: userChallenge._id,
    resourceType: 'UserChallenge',
  });
  return created(res, { message: 'Challenge started', data: { userChallenge, progress } });
}
export async function createPersonalGoal(req, res) { const body = req.validated.body; const prepared = prepare({ ...body, category: 'CUSTOM', description: body.description || body.title, durationDays: body.durationDays || 30 }); const startDate = new Date(); const endDate = new Date(startDate); endDate.setUTCDate(endDate.getUTCDate() + prepared.durationDays); const userChallenge = await UserChallenge.create({ user: req.user._id, title: prepared.title, category: 'CUSTOM', targetAmountMinor: prepared.targetAmountMinor, currency: prepared.currency, durationDays: prepared.durationDays, rules: prepared.rules || {}, startDate, endDate }); return created(res, { message: 'Personal goal created', data: { userChallenge } }); }
export async function listMyChallenges(req, res) { const { page, limit, skip } = pagination(req.query); const filter = { user: req.user._id }; if (req.query.status) filter.status = req.query.status; const [items, total] = await Promise.all([UserChallenge.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit), UserChallenge.countDocuments(filter)]); const data = await Promise.all(items.map(async (item) => ({ userChallenge: item, progress: await applyLifecycle(item) }))); return ok(res, { data, meta: pageMeta({ page, limit, total }) }); }
export async function getMyChallenge(req, res) { const userChallenge = await UserChallenge.findOne({ _id: req.params.id, user: req.user._id }); if (!userChallenge) { const error = new Error('Challenge participation not found'); error.statusCode = 404; throw error; } return ok(res, { data: { userChallenge, progress: await applyLifecycle(userChallenge) } }); }
export async function pauseChallenge(req, res) {
  const item = await UserChallenge.findOneAndUpdate(
    { _id: req.params.id, user: req.user._id, status: 'ACTIVE', 'rules.allowPause': true },
    { $set: { status: 'PAUSED', pausedAt: new Date() } },
    { new: true },
  );
  if (!item) {
    const existing = await UserChallenge.findOne({ _id: req.params.id, user: req.user._id });
    if (!existing) {
      const error = new Error('Challenge participation not found');
      error.statusCode = 404;
      throw error;
    }
    const error = new Error('This challenge cannot be paused');
    error.statusCode = 422;
    throw error;
  }
  return ok(res, { message: 'Challenge paused', data: { userChallenge: item } });
}

export async function resumeChallenge(req, res) {
  const now = new Date();
  const executeResume = async (session = null) => {
    const query = UserChallenge.findOne({ _id: req.params.id, user: req.user._id, status: 'PAUSED' });
    if (session) query.session(session);
    const existing = await query;
    if (!existing) {
      const error = new Error('Paused challenge participation not found');
      error.statusCode = 404;
      throw error;
    }
    const pausedAtMs = existing.pausedAt ? existing.pausedAt.getTime() : now.getTime();
    const pausedDays = Math.max(0, Math.ceil((now.getTime() - pausedAtMs) / 86400000));
    const nextEndDate = new Date(existing.endDate);
    nextEndDate.setUTCDate(nextEndDate.getUTCDate() + pausedDays);

    const updated = await UserChallenge.findOneAndUpdate(
      { _id: existing._id, user: req.user._id, status: 'PAUSED' },
      {
        $set: { status: 'ACTIVE', endDate: nextEndDate },
        $inc: { pausedDays },
        $unset: { pausedAt: 1 },
      },
      session ? { new: true, session } : { new: true },
    );
    if (!updated) {
      const error = new Error('Paused challenge participation not found');
      error.statusCode = 404;
      throw error;
    }
    return updated;
  };

  const item = await runInTransaction(
    (session) => executeResume(session),
    { context: 'resumeChallenge', onStandaloneFallback: () => executeResume(null) },
  );
  return ok(res, { message: 'Challenge resumed', data: { userChallenge: item } });
}
export async function cancelChallenge(req, res) { const item = await UserChallenge.findOneAndUpdate({ _id: req.params.id, user: req.user._id, status: { $in: ['ACTIVE', 'PAUSED'] } }, { status: 'CANCELLED', cancelledAt: new Date() }, { new: true }); if (!item) { const error = new Error('Active challenge participation not found'); error.statusCode = 404; throw error; } return ok(res, { message: 'Challenge cancelled', data: { userChallenge: item } }); }
export async function createShare(req, res) { const item = await UserChallenge.findOne({ _id: req.params.id, user: req.user._id }).select('+shareToken'); if (!item) { const error = new Error('Challenge participation not found'); error.statusCode = 404; throw error; } item.shareEnabled = true; item.shareToken = crypto.randomBytes(24).toString('base64url'); await item.save(); return ok(res, { message: 'Share link enabled', data: { token: item.shareToken } }); }
export async function revokeShare(req, res) { const item = await UserChallenge.findOneAndUpdate({ _id: req.params.id, user: req.user._id }, { shareEnabled: false, $unset: { shareToken: 1 } }, { new: true }); if (!item) { const error = new Error('Challenge participation not found'); error.statusCode = 404; throw error; } return ok(res, { message: 'Share link revoked', data: null }); }
export async function publicShare(req, res) { const item = await UserChallenge.findOne({ shareToken: req.params.token, shareEnabled: true }).select('+shareToken').populate('user', 'fullName privacy').lean(); if (!item) { const error = new Error('Shared progress not found'); error.statusCode = 404; throw error; } const progress = await progressFor(item); return ok(res, { data: { challengeTitle: item.title, targetAmountMinor: item.targetAmountMinor, amountRecordedMinor: item.user.privacy?.shareAmounts ? progress.totalSavedMinor : undefined, progressPercentage: progress.percentage, status: item.status, displayName: item.user.privacy?.shareDisplayName ? item.user.fullName : 'A ChaloSave member', currency: item.currency } }); }
export async function savingsForChallenge(req, res) { const item = await UserChallenge.findOne({ _id: req.params.id, user: req.user._id }); if (!item) { const error = new Error('Challenge participation not found'); error.statusCode = 404; throw error; } const entries = await SavingsEntry.find({ userChallenge: item._id }).sort({ savedAt: -1 }); return ok(res, { data: entries }); }
