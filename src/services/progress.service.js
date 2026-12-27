import { SavingsEntry } from '../models/SavingsEntry.js';
import { UserChallenge } from '../models/UserChallenge.js';

export async function progressFor(userChallenge, { session } = {}) {
  const aggregateQuery = SavingsEntry.aggregate([
    { $match: { userChallenge: userChallenge._id, status: 'ACTIVE' } },
    { $group: { _id: null, totalMinor: { $sum: '$amountMinor' }, entries: { $sum: 1 } } },
  ]);
  if (session) aggregateQuery.session(session);
  const [aggregate] = await aggregateQuery;

  const totalMinor = aggregate?.totalMinor || 0;
  const now = new Date();
  const end = new Date(userChallenge.endDate);
  const start = new Date(userChallenge.startDate);
  const rawPercentage = userChallenge.targetAmountMinor ? (totalMinor / userChallenge.targetAmountMinor) * 100 : 0;

  return {
    userChallengeId: userChallenge._id,
    targetAmountMinor: userChallenge.targetAmountMinor,
    totalSavedMinor: totalMinor,
    remainingMinor: Math.max(userChallenge.targetAmountMinor - totalMinor, 0),
    percentage: Math.min(Math.round(rawPercentage * 100) / 100, 100),
    actualPercentage: Math.round(rawPercentage * 100) / 100,
    entryCount: aggregate?.entries || 0,
    currency: userChallenge.currency,
    startDate: start,
    endDate: end,
    daysElapsed: Math.max(0, Math.ceil((now - start) / 86400000)),
    daysRemaining: Math.max(0, Math.ceil((end - now) / 86400000)),
    status: userChallenge.status,
  };
}

export async function applyLifecycle(userChallenge, { session } = {}) {
  const result = await progressFor(userChallenge, { session });
  const now = new Date();
  const options = session ? { new: true, session } : { new: true };

  if (userChallenge.status === 'ACTIVE' && result.totalSavedMinor >= userChallenge.targetAmountMinor) {
    const updated = await UserChallenge.findOneAndUpdate(
      { _id: userChallenge._id, status: 'ACTIVE' },
      { $set: { status: 'COMPLETED', completedAt: now } },
      options,
    );
    if (updated) {
      userChallenge.status = updated.status;
      userChallenge.completedAt = updated.completedAt;
      result.status = updated.status;
    }
  } else if (userChallenge.status === 'ACTIVE' && now > new Date(userChallenge.endDate)) {
    const updated = await UserChallenge.findOneAndUpdate(
      { _id: userChallenge._id, status: 'ACTIVE' },
      { $set: { status: 'EXPIRED' } },
      options,
    );
    if (updated) {
      userChallenge.status = updated.status;
      result.status = updated.status;
    }
  } else if (userChallenge.status === 'COMPLETED' && result.totalSavedMinor < userChallenge.targetAmountMinor) {
    const nextStatus = now > new Date(userChallenge.endDate) ? 'EXPIRED' : 'ACTIVE';
    const updated = await UserChallenge.findOneAndUpdate(
      { _id: userChallenge._id, status: 'COMPLETED' },
      { $set: { status: nextStatus }, $unset: { completedAt: 1 } },
      options,
    );
    if (updated) {
      userChallenge.status = updated.status;
      userChallenge.completedAt = undefined;
      result.status = updated.status;
    }
  }

  return result;
}
