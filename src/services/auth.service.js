import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import { hashToken, randomToken } from '../utils/token.js';

const refreshExpiresMs = () => { const value = env.JWT_REFRESH_EXPIRES_IN; const match = /^(\d+)([dhm])$/.exec(value); return match ? Number(match[1]) * ({ m: 60000, h: 3600000, d: 86400000 }[match[2]]) : 30 * 86400000; };
export function publicUser(user) { return user.toJSON ? user.toJSON() : user; }
export function issueAccessToken(user) { return jwt.sign({ sub: user._id.toString(), role: user.role }, env.JWT_ACCESS_SECRET, { expiresIn: env.JWT_ACCESS_EXPIRES_IN }); }
export async function issueTokens(user, userAgent) {
  const jti = crypto.randomUUID();
  const refreshToken = jwt.sign({ sub: user._id.toString(), jti }, env.JWT_REFRESH_SECRET, { expiresIn: env.JWT_REFRESH_EXPIRES_IN });
  user.refreshTokens = user.refreshTokens.filter((item) => !item.revokedAt && item.expiresAt > new Date()).slice(-4);
  user.refreshTokens.push({ jtiHash: hashToken(jti), expiresAt: new Date(Date.now() + refreshExpiresMs()), userAgent: userAgent?.slice(0, 300) });
  await user.save();
  return { accessToken: issueAccessToken(user), refreshToken, tokenType: 'Bearer', expiresIn: env.JWT_ACCESS_EXPIRES_IN };
}
export async function rotateRefreshToken(value, userAgent) {
  let payload; try { payload = jwt.verify(value, env.JWT_REFRESH_SECRET); } catch { const error = new Error('Invalid or expired refresh token'); error.statusCode = 401; throw error; }
  const user = await User.findById(payload.sub).select('+passwordHash');
  if (!user || user.status !== 'ACTIVE') { const error = new Error('Invalid refresh token'); error.statusCode = 401; throw error; }
  const session = user.refreshTokens.find((entry) => entry.jtiHash === hashToken(payload.jti));
  if (!session || session.revokedAt || session.expiresAt <= new Date()) { user.refreshTokens.forEach((entry) => { entry.revokedAt = entry.revokedAt || new Date(); }); await user.save(); const error = new Error('Refresh token reuse detected; all sessions were revoked'); error.statusCode = 401; throw error; }
  session.revokedAt = new Date(); await user.save(); return issueTokens(user, userAgent);
}
export async function revokeRefreshToken(value) { try { const payload = jwt.verify(value, env.JWT_REFRESH_SECRET, { ignoreExpiration: true }); const user = await User.findById(payload.sub); const session = user?.refreshTokens.find((entry) => entry.jtiHash === hashToken(payload.jti)); if (session && !session.revokedAt) { session.revokedAt = new Date(); await user.save(); } } catch { /* logout is idempotent */ } }
export async function createResetToken(email) { const user = await User.findOne({ email: email.toLowerCase() }).select('+passwordResetTokenHash +passwordResetExpiresAt'); if (!user) return null; const token = randomToken(); user.passwordResetTokenHash = hashToken(token); user.passwordResetExpiresAt = new Date(Date.now() + 60 * 60 * 1000); await user.save(); return token; }
export async function resetPassword(token, newPassword) { const user = await User.findOne({ passwordResetTokenHash: hashToken(token), passwordResetExpiresAt: { $gt: new Date() } }).select('+passwordHash +passwordResetTokenHash +passwordResetExpiresAt'); if (!user) { const error = new Error('Reset token is invalid or expired'); error.statusCode = 400; throw error; } user.passwordHash = await User.hashPassword(newPassword); user.passwordResetTokenHash = undefined; user.passwordResetExpiresAt = undefined; user.refreshTokens.forEach((entry) => { entry.revokedAt = new Date(); }); await user.save(); return user; }
