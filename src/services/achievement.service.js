import { Achievement, UserAchievement } from '../models/Achievement.js';
import { SavingsEntry } from '../models/SavingsEntry.js';
import { Notification } from '../models/Notification.js';

export async function evaluateAchievements(userId, event, { session } = {}) {
  let definitionsQuery = Achievement.find({ isActive: true, rule: event }).lean();
  if (session) definitionsQuery = definitionsQuery.session(session);
  const definitions = await definitionsQuery;
  if (!definitions.length) return [];

  let count = 0;
  if (event === 'FIRST_SAVING') {
    let countQuery = SavingsEntry.countDocuments({ user: userId, status: 'ACTIVE' });
    if (session) countQuery = countQuery.session(session);
    count = await countQuery;
  }

  const awards = [];
  for (const achievement of definitions) {
    if (event === 'FIRST_SAVING' && count < achievement.threshold) continue;

    // Pre-check existence before insert so MongoDB multi-document transactions are never
    // aborted by a duplicate-key (11000) server error.
    let existsQuery = UserAchievement.exists({ user: userId, achievement: achievement._id });
    if (session) existsQuery = existsQuery.session(session);
    if (await existsQuery) continue;

    try {
      const awardDocs = await UserAchievement.create(
        [{ user: userId, achievement: achievement._id }],
        session ? { session } : undefined,
      );
      const award = Array.isArray(awardDocs) ? awardDocs[0] : awardDocs;
      awards.push(award);

      const dedupeKey = `achievement:${achievement._id}`;
      let notifExistsQuery = Notification.exists({ user: userId, dedupeKey });
      if (session) notifExistsQuery = notifExistsQuery.session(session);
      if (!(await notifExistsQuery)) {
        await Notification.create(
          [{ user: userId, type: 'ACHIEVEMENT', title: 'Achievement unlocked', body: achievement.title, dedupeKey }],
          session ? { session } : undefined,
        );
      }
    } catch (error) {
      if (error.code !== 11000 || session) throw error;
    }
  }
  return awards;
}
