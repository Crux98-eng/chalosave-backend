import mongoose from 'mongoose';

const achievementSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true, uppercase: true },
  title: { type: String, required: true },
  description: String,
  iconUrl: String,
  rule: { type: String, enum: ['FIRST_SAVING', 'FIRST_COMPLETION', 'SAVINGS_COUNT', 'STREAK_DAYS'], required: true },
  threshold: { type: Number, default: 1 },
  isActive: { type: Boolean, default: true },
}, { timestamps: true });

const userAchievementSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  achievement: { type: mongoose.Schema.Types.ObjectId, ref: 'Achievement', required: true },
  awardedAt: { type: Date, default: Date.now },
}, { timestamps: true });

userAchievementSchema.index({ user: 1, achievement: 1 }, { unique: true });

export const Achievement = mongoose.model('Achievement', achievementSchema);
export const UserAchievement = mongoose.model('UserAchievement', userAchievementSchema);
