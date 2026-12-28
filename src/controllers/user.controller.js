import { User } from '../models/User.js';
import { UserChallenge } from '../models/UserChallenge.js';
import { UserAchievement } from '../models/Achievement.js';
import { AuditLog } from '../models/AuditLog.js';
import { Group, GroupMember } from '../models/Group.js';
import { ChatMessage } from '../models/ChatMessage.js';
import { Challenge } from '../models/Challenge.js';
import { Notification } from '../models/Notification.js';
import { SavingsEntry } from '../models/SavingsEntry.js';
import { IdempotencyRecord } from '../models/IdempotencyRecord.js';
import { audit } from '../services/audit.service.js';
import { disconnectUserSockets } from '../realtime/groupChat.js';
import { pageMeta, pagination } from '../utils/pagination.js';
import { safeSearchRegex } from '../utils/regex.js';
import { runInTransaction } from '../utils/transaction.js';
import { ok } from '../utils/response.js';
import { evaluateAccess } from '../services/access.service.js';
export async function getMe(req, res) { return ok(res, { data: { user: req.user, access: evaluateAccess(req.user) } }); }
export async function updateMe(req, res) { const allowed = req.validated.body; Object.assign(req.user, allowed); await req.user.save(); await audit(req, 'PROFILE_UPDATED', 'Profile updated'); return ok(res, { message: 'Profile updated', data: { user: req.user } }); }
export async function deleteAccount(req, res) {
  const userId = req.user._id;

  const runCleanup = async (session = null) => {
    const sessionOpts = session ? { session } : undefined;
    const ownedGroupIdsQuery = Group.distinct('_id', { owner: userId });
    if (session) ownedGroupIdsQuery.session(session);
    const ownedGroupIds = await ownedGroupIdsQuery;

    await Group.deleteMany({ _id: { $in: ownedGroupIds } }, sessionOpts);
    await GroupMember.deleteMany({ $or: [{ user: userId }, { group: { $in: ownedGroupIds } }] }, sessionOpts);
    await ChatMessage.deleteMany({ $or: [{ user: userId }, { group: { $in: ownedGroupIds } }] }, sessionOpts);
    await SavingsEntry.deleteMany({ user: userId }, sessionOpts);
    await UserChallenge.deleteMany({ user: userId }, sessionOpts);
    await UserAchievement.deleteMany({ user: userId }, sessionOpts);
    await Notification.deleteMany({ user: userId }, sessionOpts);
    await IdempotencyRecord.deleteMany({ user: userId }, sessionOpts);
    await AuditLog.deleteMany({ user: userId }, sessionOpts);
    await Challenge.updateMany({ createdBy: userId }, { $unset: { createdBy: 1 } }, sessionOpts);

    const deleted = await User.findByIdAndDelete(userId, sessionOpts);
    if (!deleted) {
      const error = new Error('Account not found');
      error.statusCode = 404;
      throw error;
    }
  };
  

  await runInTransaction(
    (session) => runCleanup(session),
    {
      context: 'deleteAccount',
      onStandaloneFallback: async () => {
        // Standalone MongoDB fallback: lock account as PENDING_DELETION first so
        // concurrent financial writes are blocked and repeated DELETE /users/me calls can safely resume.
        await User.updateOne(
          { _id: userId, status: { $in: ['ACTIVE', 'PENDING_DELETION'] } },
          { $set: { status: 'PENDING_DELETION' }, $unset: { refreshTokens: 1 } },
        );
        await runCleanup(null);
      },
    },
  );

  disconnectUserSockets(userId.toString());
  return ok(res, { message: 'Account and associated personal data permanently deleted', data: null });
}
export async function registerDevice(req, res) { const { token, platform } = req.body; if (typeof token !== 'string' || token.length < 10) { const error = new Error('A valid device token is required'); error.statusCode = 422; throw error; } req.user.deviceTokens = req.user.deviceTokens.filter((item) => item.token !== token); req.user.deviceTokens.push({ token, platform: typeof platform === 'string' ? platform : undefined }); await req.user.save(); return ok(res, { message: 'Device registered', data: null }); }
export async function removeDevice(req, res) { req.user.deviceTokens = req.user.deviceTokens.filter((item) => item.token !== req.params.token); await req.user.save(); return ok(res, { message: 'Device removed', data: null }); }
export async function userSummary(req, res) { const [active, completed, savings] = await Promise.all([UserChallenge.countDocuments({ user: req.user._id, status: { $in: ['ACTIVE', 'PAUSED'] } }), UserChallenge.countDocuments({ user: req.user._id, status: 'COMPLETED' }), SavingsEntry.aggregate([{ $match: { user: req.user._id, status: 'ACTIVE' } }, { $group: { _id: null, totalMinor: { $sum: '$amountMinor' }, entryCount: { $sum: 1 } } }])]); return ok(res, { data: { totalRecordedMinor: savings[0]?.totalMinor || 0, totalEntries: savings[0]?.entryCount || 0, activeChallenges: active, completedChallenges: completed, currency: 'ZMW', disclaimer: 'Recorded savings are self-reported and do not represent funds held or verified by ChaloSave.' } }); }
export async function adminListUsers(req, res) {
  const query = req.validated?.query ?? req.query;
  const { page, limit, skip } = pagination(query);
  const searchRegex = safeSearchRegex(query.search);
  const filter = searchRegex
    ? { $or: [{ fullName: searchRegex }, { email: searchRegex }, { phone: searchRegex }] }
    : {};
  const [users, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    User.countDocuments(filter),
  ]);
  return ok(res, { data: users, meta: pageMeta({ page, limit, total }) });
}

export async function setUserStatus(req, res) {
  const targetId = req.validated.params.id;
  const nextStatus = req.validated.body.status;
  if (req.user._id.equals(targetId)) {
    const error = new Error('You cannot change your own account status');
    error.statusCode = 403;
    throw error;
  }
  const user = await User.findById(targetId);
  if (!user) {
    const error = new Error('User not found');
    error.statusCode = 404;
    throw error;
  }
  if ((user.role === 'SUPER_ADMIN' || user.role === 'ADMIN') && req.user.role !== 'SUPER_ADMIN') {
    const error = new Error('Only a super administrator can change an administrator account status');
    error.statusCode = 403;
    throw error;
  }
  user.status = nextStatus;
  if (nextStatus === 'SUSPENDED') {
    user.refreshTokens.forEach((entry) => { entry.revokedAt = entry.revokedAt || new Date(); });
  }
  await user.save();
  if (nextStatus === 'SUSPENDED') {
    disconnectUserSockets(user._id.toString());
  }
  await audit(req, 'ADMIN_ACCOUNT_STATUS_CHANGED', `Account set to ${user.status}`, { resourceId: user._id, resourceType: 'User' });
  return ok(res, { message: 'User status updated', data: { user } });
}
