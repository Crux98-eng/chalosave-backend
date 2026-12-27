import { connectDatabase, disconnectDatabase } from '../config/database.js';
import { SavingsEntry } from '../models/SavingsEntry.js';
import { UserChallenge } from '../models/UserChallenge.js';
import { UserAchievement } from '../models/Achievement.js';
import { GroupMember } from '../models/Group.js';
import { IdempotencyRecord } from '../models/IdempotencyRecord.js';

export async function inspectFinancialIntegrity({ syncSafeIndexes = false } = {}) {
  const [
    duplicateIdempotencyKeys,
    duplicateCorrections,
    invalidAmounts,
    nonZmwChallenges,
    nonZmwEntries,
    duplicateGroupMembers,
    duplicateUserAchievements,
    orphanedEntries,
  ] = await Promise.all([
    SavingsEntry.aggregate([
      { $match: { idempotencyKey: { $type: 'string' } } },
      { $group: { _id: { user: '$user', idempotencyKey: '$idempotencyKey' }, count: { $sum: 1 }, ids: { $push: '$_id' } } },
      { $match: { count: { $gt: 1 } } },
    ]),
    SavingsEntry.aggregate([
      { $match: { correctionOf: { $exists: true, $ne: null }, status: 'ACTIVE' } },
      { $group: { _id: '$correctionOf', count: { $sum: 1 }, ids: { $push: '$_id' } } },
      { $match: { count: { $gt: 1 } } },
    ]),
    SavingsEntry.find(
      { $or: [{ amountMinor: { $lte: 0 } }, { amountMinor: { $not: { $type: 'number' } } }] },
      { _id: 1, user: 1, amountMinor: 1 },
    ).lean(),
    UserChallenge.find({ currency: { $ne: 'ZMW' } }, { _id: 1, user: 1, currency: 1 }).lean(),
    SavingsEntry.find({ currency: { $ne: 'ZMW' } }, { _id: 1, user: 1, currency: 1 }).lean(),
    GroupMember.aggregate([
      { $group: { _id: { group: '$group', user: '$user' }, count: { $sum: 1 }, ids: { $push: '$_id' } } },
      { $match: { count: { $gt: 1 } } },
    ]),
    UserAchievement.aggregate([
      { $group: { _id: { user: '$user', achievement: '$achievement' }, count: { $sum: 1 }, ids: { $push: '$_id' } } },
      { $match: { count: { $gt: 1 } } },
    ]),
    SavingsEntry.aggregate([
      { $lookup: { from: 'userchallenges', localField: 'userChallenge', foreignField: '_id', as: 'challenge' } },
      { $match: { challenge: { $size: 0 } } },
      { $project: { _id: 1, user: 1, userChallenge: 1, amountMinor: 1 } },
    ]),
  ]);

  const conflicts = {
    duplicateIdempotencyKeys,
    duplicateCorrections,
    invalidAmounts,
    nonZmwChallenges,
    nonZmwEntries,
    duplicateGroupMembers,
    duplicateUserAchievements,
    orphanedEntries,
  };

  const hasUniqueConflicts = (
    duplicateIdempotencyKeys.length > 0
    || duplicateGroupMembers.length > 0
    || duplicateUserAchievements.length > 0
  );

  let indexesSynced = false;
  if (syncSafeIndexes && !hasUniqueConflicts) {
    await Promise.all([
      SavingsEntry.syncIndexes(),
      UserChallenge.syncIndexes(),
      IdempotencyRecord.syncIndexes(),
      GroupMember.syncIndexes(),
      UserAchievement.syncIndexes(),
    ]);
    indexesSynced = true;
  }

  return {
    ok: !hasUniqueConflicts && duplicateCorrections.length === 0 && invalidAmounts.length === 0 && orphanedEntries.length === 0,
    hasUniqueConflicts,
    indexesSynced,
    conflicts,
  };
}

const isCli = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'));
if (isCli) {
  const apply = process.argv.includes('--sync-indexes');
  try {
    await connectDatabase();
    const report = await inspectFinancialIntegrity({ syncSafeIndexes: apply });
    console.log(JSON.stringify(report, null, 2));
    if (report.hasUniqueConflicts) process.exitCode = 2;
  } finally {
    await disconnectDatabase();
  }
}
