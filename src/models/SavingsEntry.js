import mongoose from 'mongoose';

const savingsEntrySchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  userChallenge: { type: mongoose.Schema.Types.ObjectId, ref: 'UserChallenge', required: true, index: true },
  amountMinor: { type: Number, required: true, min: 1 },
  currency: { type: String, required: true, default: 'ZMW' },
  savedAt: { type: Date, required: true, index: true },
  description: { type: String, maxlength: 300 },
  note: { type: String, maxlength: 2000 },
  attachmentUrl: String,
  status: { type: String, enum: ['ACTIVE', 'REVERSED'], default: 'ACTIVE', index: true },
  correctionOf: { type: mongoose.Schema.Types.ObjectId, ref: 'SavingsEntry' },
  correctionReason: { type: String, maxlength: 500 },
  idempotencyKey: { type: String, trim: true },
}, { timestamps: true });

savingsEntrySchema.index({ user: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } });
savingsEntrySchema.index({ userChallenge: 1, status: 1, savedAt: -1 });
savingsEntrySchema.index({ user: 1, status: 1, savedAt: -1, createdAt: -1 });
savingsEntrySchema.index({ correctionOf: 1 }, { sparse: true });

export const SavingsEntry = mongoose.model('SavingsEntry', savingsEntrySchema);
