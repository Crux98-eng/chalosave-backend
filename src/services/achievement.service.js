import { Achievement, UserAchievement } from '../models/Achievement.js';
import { SavingsEntry } from '../models/SavingsEntry.js';
import { Notification } from '../models/Notification.js';
export async function evaluateAchievements(userId, event) {
  const definitions = await Achievement.find({ isActive: true, rule: event }).lean(); const count = event === 'FIRST_SAVING' ? await SavingsEntry.countDocuments({ user: userId, status: 'ACTIVE' }) : 0;
  const awards = []; for (const achievement of definitions) { if (event === 'FIRST_SAVING' && count < achievement.threshold) continue; try { const award = await UserAchievement.create({ user: userId, achievement: achievement._id }); awards.push(award); await Notification.create({ user: userId, type: 'ACHIEVEMENT', title: 'Achievement unlocked', body: achievement.title, dedupeKey: `achievement:${achievement._id}` }); } catch (error) { if (error.code !== 11000) throw error; } } return awards;
}
