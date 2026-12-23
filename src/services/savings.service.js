import { SavingsEntry } from '../models/SavingsEntry.js';
import { UserChallenge } from '../models/UserChallenge.js';
import { moneyToMinor } from '../utils/money.js';
import { applyLifecycle } from './progress.service.js';
import { evaluateAchievements } from './achievement.service.js';

function invalid(message) { const error = new Error(message); error.statusCode = 422; return error; }
export async function createSavingsEntry(user, payload, idempotencyKey) {
  const amountMinor = moneyToMinor(payload.amount); if (!amountMinor) throw invalid('Amount must be a positive value with at most two decimal places');
  const userChallenge = await UserChallenge.findOne({ _id: payload.userChallengeId, user: user._id }); if (!userChallenge) { const error = new Error('Challenge participation not found'); error.statusCode = 404; throw error; }
  if (!['ACTIVE', 'COMPLETED'].includes(userChallenge.status)) throw invalid('Savings can only be recorded for an active or completed challenge');
  if (idempotencyKey) { const existing = await SavingsEntry.findOne({ user: user._id, idempotencyKey }); if (existing) return { entry: existing, duplicate: true, progress: await applyLifecycle(userChallenge) }; }
  try { const entry = await SavingsEntry.create({ user: user._id, userChallenge: userChallenge._id, amountMinor, currency: userChallenge.currency, savedAt: payload.savedAt || new Date(), description: payload.description, note: payload.note, attachmentUrl: payload.attachmentUrl, idempotencyKey }); const progress = await applyLifecycle(userChallenge); await evaluateAchievements(user._id, 'FIRST_SAVING'); return { entry, progress, duplicate: false }; } catch (error) { if (error.code === 11000 && idempotencyKey) { const entry = await SavingsEntry.findOne({ user: user._id, idempotencyKey }); return { entry, duplicate: true, progress: await applyLifecycle(userChallenge) }; } throw error; }
}
export async function correctSavingsEntry(user, entryId, payload) { const original = await SavingsEntry.findOne({ _id: entryId, user: user._id }); if (!original) { const error = new Error('Savings entry not found'); error.statusCode = 404; throw error; } if (original.status === 'REVERSED') throw invalid('This entry has already been corrected'); const amountMinor = moneyToMinor(payload.amount); if (!amountMinor) throw invalid('Amount must be a positive value with at most two decimal places'); original.status = 'REVERSED'; await original.save(); const entry = await SavingsEntry.create({ user: user._id, userChallenge: original.userChallenge, amountMinor, currency: original.currency, savedAt: payload.savedAt || original.savedAt, description: payload.description, note: payload.note, correctionOf: original._id, correctionReason: payload.reason }); const challenge = await UserChallenge.findById(original.userChallenge); return { original, entry, progress: await applyLifecycle(challenge) }; }
