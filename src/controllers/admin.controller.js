import { AuditLog } from '../models/AuditLog.js';
import { Challenge } from '../models/Challenge.js';
import { SavingsEntry } from '../models/SavingsEntry.js';
import { User } from '../models/User.js';
import { UserChallenge } from '../models/UserChallenge.js';
import { ok } from '../utils/response.js';
export async function systemStats(_req, res) { const [users, challenges, participations, savings] = await Promise.all([User.countDocuments(), Challenge.countDocuments(), UserChallenge.countDocuments(), SavingsEntry.countDocuments({ status: 'ACTIVE' })]); return ok(res, { data: { users, challenges, participations, activeSavingsEntries: savings } }); }
export async function auditLogs(req, res) {
  const limit = req.validated?.query?.limit ?? Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 100, 1), 100);
  const logs = await AuditLog.find({}).sort({ createdAt: -1 }).limit(limit).populate('user', 'fullName email');
  return ok(res, { data: logs });
}
