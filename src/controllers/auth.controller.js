import { User } from '../models/User.js';
import { audit } from '../services/audit.service.js';
import { createResetToken, issueTokens, resetPassword, revokeRefreshToken, rotateRefreshToken } from '../services/auth.service.js';
import { createTrial, evaluateAccess } from '../services/access.service.js';
import { zambianPhoneVariants } from '../utils/phone.js';
import { created, ok } from '../utils/response.js';

export async function register(req, res) {
  const body = req.validated.body;
  const phoneVariants = zambianPhoneVariants(body.phone);
  const existing = await User.findOne({ $or: [{ email: body.email }, { phone: { $in: phoneVariants } }] });
  if (existing) {
    const error = new Error('An account already exists with this email or phone number');
    error.statusCode = 409;
    throw error;
  }
  const passwordHash = await User.hashPassword(body.password);
  const trial = createTrial();
  const user = await User.create({
    fullName: body.fullName,
    email: body.email,
    phone: body.phone,
    passwordHash,
    dateOfBirth: body.dateOfBirth,
    termsAcceptedAt: new Date(),
    trial,
  });
  const tokens = await issueTokens(user, req.get('user-agent'));
  await audit(req, 'USER_REGISTERED', 'User registered', { resourceType: 'User', resourceId: user._id });
  return created(res, { message: 'Registration successful', data: { user, tokens, access: evaluateAccess(user) } });
}

export async function login(req, res) {
  const { identifier, password } = req.validated.body;
  const phoneVariants = zambianPhoneVariants(identifier);
  const phoneCandidates = phoneVariants.length ? phoneVariants : [identifier];
  const user = await User.findOne({
    $or: [{ email: identifier.toLowerCase() }, { phone: { $in: phoneCandidates } }],
  }).select('+passwordHash +subscriptionEntitlement');
  if (!user || !(await user.verifyPassword(password))) {
    await audit(req, 'LOGIN_FAILED', 'Failed login attempt', { success: false });
    const error = new Error('Invalid email/phone or password');
    error.statusCode = 401;
    throw error;
  }
  if (user.status !== 'ACTIVE') {
    const error = new Error('This account is unavailable');
    error.statusCode = 403;
    throw error;
  }
  user.lastLoginAt = new Date();
  const tokens = await issueTokens(user, req.get('user-agent'));
  await audit(req, 'LOGIN_SUCCEEDED', 'User logged in');
  return ok(res, { message: 'Login successful', data: { user, tokens, access: evaluateAccess(user) } });
}
export async function refresh(req, res) { const tokens = await rotateRefreshToken(req.validated.body.refreshToken, req.get('user-agent')); return ok(res, { message: 'Tokens refreshed', data: { tokens } }); }
export async function logout(req, res) { await revokeRefreshToken(req.validated.body.refreshToken); await audit(req, 'LOGOUT', 'User logged out'); return ok(res, { message: 'Logged out successfully', data: null }); }
export async function forgotPassword(req, res) { const token = await createResetToken(req.validated.body.email); await audit(req, 'PASSWORD_RESET_REQUESTED', 'Password reset requested', { success: Boolean(token) }); const data = process.env.NODE_ENV === 'test' && token ? { resetToken: token } : null; return ok(res, { message: 'If an account exists, password-reset instructions will be sent', data }); }
export async function reset(req, res) { const user = await resetPassword(req.validated.body.token, req.validated.body.newPassword); await audit(req, 'PASSWORD_RESET', 'Password reset', { resourceId: user._id }); return ok(res, { message: 'Password reset successfully', data: null }); }
export async function changePassword(req, res) { const { currentPassword, newPassword } = req.validated.body; const user = await User.findById(req.user._id).select('+passwordHash'); if (!(await user.verifyPassword(currentPassword))) { const error = new Error('Current password is incorrect'); error.statusCode = 400; throw error; } user.passwordHash = await User.hashPassword(newPassword); user.refreshTokens.forEach((entry) => { entry.revokedAt = new Date(); }); await user.save(); await audit(req, 'PASSWORD_CHANGED', 'Password changed'); return ok(res, { message: 'Password changed; please sign in again', data: null }); }
