import mongoose from 'mongoose';

const challengeSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, maxlength: 120, index: true }, description: { type: String, required: true, maxlength: 2000 },
  category: { type: String, required: true, enum: ['FIXED_TARGET', 'DAILY', 'WEEKLY', 'MONTHLY', 'INCREMENTAL', 'CUSTOM', 'FUNNY', 'GROUP'] },
  targetAmountMinor: { type: Number, required: true, min: 1 }, currency: { type: String, default: 'ZMW', uppercase: true }, durationDays: { type: Number, required: true, min: 1 },
  difficulty: { type: String, enum: ['EASY', 'MEDIUM', 'HARD'], default: 'EASY' }, instructions: { type: String, maxlength: 2000 }, coverImageUrl: String,
  rules: { schedule: { type: String, enum: ['FLEXIBLE', 'DAILY', 'WEEKLY', 'MONTHLY'], default: 'FLEXIBLE' }, suggestedAmountMinor: { type: Number, min: 1 }, allowPause: { type: Boolean, default: true }, allowDuplicateParticipation: { type: Boolean, default: false } },
  availabilityStart: Date, availabilityEnd: Date, isActive: { type: Boolean, default: false, index: true }, isFeatured: { type: Boolean, default: false, index: true }, isArchived: { type: Boolean, default: false }, createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });
challengeSchema.index({ isActive: 1, category: 1, createdAt: -1 });
export const Challenge = mongoose.model('Challenge', challengeSchema);
