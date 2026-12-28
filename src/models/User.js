import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const tokenSchema = new mongoose.Schema({ jtiHash: { type: String, required: true }, expiresAt: { type: Date, required: true }, revokedAt: Date, userAgent: String }, { _id: false });
const subscriptionEntitlementSchema = new mongoose.Schema({
  planId: { type: String, required: true },
  provider: { type: String, required: true },
  providerReference: String,
  startsAt: { type: Date, required: true },
  endsAt: { type: Date, required: true },
  verifiedAt: { type: Date, required: true },
}, { _id: false });
const userSchema = new mongoose.Schema({
  fullName: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
  phone: { type: String, required: true, unique: true, trim: true, index: true },
  passwordHash: { type: String, required: true, select: false }, dateOfBirth: Date, profileImageUrl: String,
  role: { type: String, enum: ['USER', 'ADMIN', 'SUPER_ADMIN'], default: 'USER', index: true },
  status: { type: String, enum: ['ACTIVE', 'SUSPENDED', 'PENDING_DELETION'], default: 'ACTIVE' },
  termsAcceptedAt: { type: Date, required: true },
  trial: { startedAt: Date, endsAt: Date },
  subscriptionEntitlement: { type: subscriptionEntitlementSchema, select: false },
  preferences: { reminders: { type: Boolean, default: true }, achievements: { type: Boolean, default: true }, push: { type: Boolean, default: true } },
  privacy: { profileVisible: { type: Boolean, default: false }, shareDisplayName: { type: Boolean, default: true }, shareAmounts: { type: Boolean, default: false } },
  deviceTokens: [{ token: String, platform: String, createdAt: { type: Date, default: Date.now } }], refreshTokens: [tokenSchema],
  passwordResetTokenHash: { type: String, select: false }, passwordResetExpiresAt: { type: Date, select: false }, lastLoginAt: Date,
}, { timestamps: true, toJSON: { transform: (_doc, ret) => { delete ret.passwordHash; delete ret.refreshTokens; delete ret.passwordResetTokenHash; delete ret.passwordResetExpiresAt; delete ret.trial; delete ret.subscriptionEntitlement; return ret; } } });
userSchema.methods.verifyPassword = function verifyPassword(password) { return bcrypt.compare(password, this.passwordHash); };
userSchema.statics.hashPassword = (password) => bcrypt.hash(password, 12);
export const User = mongoose.model('User', userSchema);
