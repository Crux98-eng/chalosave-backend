import { z } from 'zod';
import { ZAMBIAN_PHONE_REGEX, normalizeZambianPhone } from '../utils/phone.js';
import { moneyToMinor } from '../utils/money.js';
const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid identifier');
const date = z.coerce.date();
const MIN_VALID_DATE = new Date('2020-01-01T00:00:00.000Z');
const MAX_FUTURE_START_MS = 366 * 24 * 60 * 60 * 1000;
const financialAmount = z.union([z.string(), z.number()]).refine(
  (value) => moneyToMinor(value) !== null,
  'Amount must be a positive finite value with at most two decimal places',
);
const supportedCurrency = z.string().trim().toUpperCase().refine(
  (value) => value === 'ZMW',
  'Only ZMW currency is currently supported',
).default('ZMW');
const phone = z.string().trim().regex(ZAMBIAN_PHONE_REGEX, 'Use a valid Zambian phone number').transform((value) => normalizeZambianPhone(value));
const password = z.string().min(8).max(128).regex(/[A-Z]/, 'Password must include an uppercase letter').regex(/[a-z]/, 'Password must include a lowercase letter').regex(/\d/, 'Password must include a number');
export const registerSchema = z.object({ body: z.object({ fullName: z.string().trim().min(2).max(100), email: z.string().trim().email().toLowerCase(), phone, password, dateOfBirth: date.optional(), termsAccepted: z.literal(true, { error: 'You must accept the terms and privacy policy' }) }) });
export const loginSchema = z.object({ body: z.object({ identifier: z.string().trim().min(3), password: z.string().min(1) }) });
export const refreshSchema = z.object({ body: z.object({ refreshToken: z.string().min(1) }) });
export const passwordSchema = z.object({ body: z.object({ currentPassword: z.string().min(1), newPassword: password }) });
export const forgotSchema = z.object({ body: z.object({ email: z.string().email() }) });
export const resetSchema = z.object({ body: z.object({ token: z.string().min(20), newPassword: password }) });
export const profileSchema = z.object({ body: z.object({ fullName: z.string().trim().min(2).max(100).optional(), dateOfBirth: date.optional(), profileImageUrl: z.string().url().optional(), preferences: z.object({ reminders: z.boolean().optional(), achievements: z.boolean().optional(), push: z.boolean().optional() }).optional(), privacy: z.object({ profileVisible: z.boolean().optional(), shareDisplayName: z.boolean().optional(), shareAmounts: z.boolean().optional() }).optional() }) });
export const challengeSchema = z.object({ body: z.object({ title: z.string().trim().min(3).max(120), description: z.string().trim().min(3).max(2000), category: z.enum(['FIXED_TARGET', 'DAILY', 'WEEKLY', 'MONTHLY', 'INCREMENTAL', 'CUSTOM', 'FUNNY', 'GROUP']), targetAmount: financialAmount, currency: supportedCurrency, durationDays: z.coerce.number().int().min(1).max(3650), difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']).optional(), instructions: z.string().max(2000).optional(), coverImageUrl: z.string().url().optional(), rules: z.object({ schedule: z.enum(['FLEXIBLE', 'DAILY', 'WEEKLY', 'MONTHLY']).optional(), suggestedAmount: financialAmount.optional(), allowPause: z.boolean().optional(), allowDuplicateParticipation: z.boolean().optional() }).optional(), isActive: z.boolean().optional(), isFeatured: z.boolean().optional() }) });
export const personalGoalSchema = z.object({ body: z.object({ title: z.string().trim().min(3).max(120), description: z.string().trim().max(2000).optional(), targetAmount: financialAmount, currency: supportedCurrency, durationDays: z.coerce.number().int().min(1).max(3650).default(30), rules: z.object({ schedule: z.enum(['FLEXIBLE', 'DAILY', 'WEEKLY', 'MONTHLY']).optional(), allowPause: z.boolean().optional() }).optional() }) });
export const participationSchema = z.object({ body: z.object({ startDate: date.refine((d) => d >= MIN_VALID_DATE && d.getTime() <= Date.now() + MAX_FUTURE_START_MS, 'Start date is outside the allowed range').optional() }) });
export const savingsSchema = z.object({ body: z.object({ userChallengeId: objectId, amount: financialAmount, savedAt: date.refine((d) => d >= MIN_VALID_DATE, 'Savings date cannot be before 2020-01-01').optional(), description: z.string().trim().max(300).optional(), note: z.string().trim().max(2000).optional(), attachmentUrl: z.string().url().optional() }) });
export const correctionSchema = z.object({ body: z.object({ amount: financialAmount, reason: z.string().trim().min(3).max(500), savedAt: date.refine((d) => d >= MIN_VALID_DATE, 'Savings date cannot be before 2020-01-01').optional(), description: z.string().trim().max(300).optional(), note: z.string().trim().max(2000).optional() }) });
export const savingsQuerySchema = z.object({ query: z.object({ page: z.coerce.number().int().min(1).optional(), limit: z.coerce.number().int().min(1).max(100).optional(), userChallengeId: objectId.optional(), status: z.enum(['ACTIVE', 'REVERSED']).optional(), from: date.optional(), to: date.optional() }) });
export const statisticsQuerySchema = z.object({ query: z.object({ from: date.optional(), to: date.optional(), period: z.enum(['daily', 'weekly', 'monthly']).optional() }) });
export const groupSchema = z.object({ body: z.object({ name: z.string().trim().min(2).max(100), description: z.string().trim().max(1000).optional(), privacy: z.enum(['PUBLIC', 'PRIVATE', 'INVITE_ONLY']).optional(), memberSavingsVisible: z.boolean().optional() }) });
export const groupInviteSchema = z.object({ body: z.object({ userId: objectId }) });
export const groupDiscoverSchema = z.object({ query: z.object({ page: z.coerce.number().int().min(1).optional(), limit: z.coerce.number().int().min(1).max(100).optional() }) });
export const groupMessageQuerySchema = z.object({ params: z.object({ id: objectId }), query: z.object({ page: z.coerce.number().int().min(1).optional(), limit: z.coerce.number().int().min(1).max(100).optional(), before: date.optional() }) });
export const idParamSchema = z.object({ params: z.object({ id: objectId }) });
export const challengeQuerySchema = z.object({ query: z.object({ page: z.coerce.number().int().min(1).optional(), limit: z.coerce.number().int().min(1).max(100).optional(), category: z.enum(['FIXED_TARGET', 'DAILY', 'WEEKLY', 'MONTHLY', 'INCREMENTAL', 'CUSTOM', 'FUNNY', 'GROUP']).optional(), featured: z.enum(['true', 'false']).optional(), search: z.string().trim().max(100).optional() }) });
export const adminUsersQuerySchema = z.object({ query: z.object({ page: z.coerce.number().int().min(1).optional(), limit: z.coerce.number().int().min(1).max(100).optional(), search: z.string().trim().max(100).optional() }) });
export const adminUserStatusSchema = z.object({ params: z.object({ id: objectId }), body: z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']) }) });
export const adminAuditLogsQuerySchema = z.object({ query: z.object({ limit: z.coerce.number().int().min(1).max(100).optional() }) });
