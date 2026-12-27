import mongoose from 'mongoose';

const IDEMPOTENCY_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const idempotencyRecordSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  operation: { type: String, enum: ['SAVINGS_CREATE', 'SAVINGS_CORRECT'], required: true },
  key: { type: String, required: true, trim: true, minlength: 8, maxlength: 128 },
  requestHash: { type: String, required: true },
  lockToken: { type: String, required: true },
  status: { type: String, enum: ['IN_PROGRESS', 'COMPLETED'], default: 'IN_PROGRESS', required: true },
  resourceId: { type: mongoose.Schema.Types.ObjectId, ref: 'SavingsEntry' },
  responseStatus: { type: Number },
  responseBody: { type: mongoose.Schema.Types.Mixed },
  expiresAt: {
    type: Date,
    required: true,
    default: () => new Date(Date.now() + IDEMPOTENCY_TTL_MS),
  },
}, { timestamps: true });

idempotencyRecordSchema.index({ user: 1, operation: 1, key: 1 }, { unique: true });
idempotencyRecordSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const IdempotencyRecord = mongoose.model('IdempotencyRecord', idempotencyRecordSchema);
export { IDEMPOTENCY_TTL_MS };
