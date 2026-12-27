import mongoose from 'mongoose';

const userChallengeSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  challenge: { type: mongoose.Schema.Types.ObjectId, ref: 'Challenge' },
  title: { type: String, required: true },
  category: String,
  targetAmountMinor: { type: Number, required: true, min: 1 },
  currency: { type: String, default: 'ZMW' },
  durationDays: { type: Number, required: true },
  rules: { schedule: { type: String, default: 'FLEXIBLE' }, allowPause: { type: Boolean, default: true } },
  startDate: { type: Date, required: true },
  endDate: { type: Date, required: true },
  status: { type: String, enum: ['ACTIVE', 'PAUSED', 'COMPLETED', 'CANCELLED', 'EXPIRED'], default: 'ACTIVE', index: true },
  pausedAt: Date,
  pausedDays: { type: Number, default: 0 },
  completedAt: Date,
  cancelledAt: Date,
  shareToken: { type: String, unique: true, sparse: true, select: false },
  shareEnabled: { type: Boolean, default: false },
}, { timestamps: true });

userChallengeSchema.index({ user: 1, challenge: 1, status: 1 });
userChallengeSchema.index({ user: 1, status: 1, createdAt: -1 });

export const UserChallenge = mongoose.model('UserChallenge', userChallengeSchema);
