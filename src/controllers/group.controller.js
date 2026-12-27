import { Group, GroupMember } from '../models/Group.js';
import { User } from '../models/User.js';
import { ChatMessage } from '../models/ChatMessage.js';
import { created, ok } from '../utils/response.js';
import { pagination, pageMeta } from '../utils/pagination.js';
import { removeUserFromGroupSockets } from '../realtime/groupChat.js';
export async function createGroup(req, res) { const group = await Group.create({ ...req.validated.body, owner: req.user._id }); await GroupMember.create({ group: group._id, user: req.user._id, role: 'OWNER' }); return created(res, { message: 'Group created', data: { group } }); }
export async function myGroups(req, res) { const memberships = await GroupMember.find({ user: req.user._id }).populate('group'); return ok(res, { data: memberships.map((item) => ({ group: item.group, role: item.role })) }); }
export async function discover(req, res) {
  const { page, limit, skip } = pagination(req.validated.query);
  const [groups, total] = await Promise.all([
    Group.find({ privacy: 'PUBLIC' }).populate('owner', 'fullName profileImageUrl').sort({ createdAt: -1 }).skip(skip).limit(limit),
    Group.countDocuments({ privacy: 'PUBLIC' }),
  ]);
  return ok(res, { data: groups, meta: pageMeta({ page, limit, total }) });
}
export async function members(req, res) { const membership = await GroupMember.exists({ group: req.params.id, user: req.user._id }); if (!membership) { const error = new Error('You are not a member of this group'); error.statusCode = 403; throw error; } const list = await GroupMember.find({ group: req.params.id }).populate('user', 'fullName profileImageUrl'); return ok(res, { data: list }); }
export async function invite(req, res) {
  const group = await Group.findById(req.params.id);
  if (!group) { const error = new Error('Group not found'); error.statusCode = 404; throw error; }
  if (!group.owner.equals(req.user._id)) { const error = new Error('Only the group owner can add members'); error.statusCode = 403; throw error; }
  const user = await User.findOne({ _id: req.validated.body.userId, status: 'ACTIVE' });
  if (!user) { const error = new Error('Active user not found'); error.statusCode = 404; throw error; }
  const existing = await GroupMember.exists({ group: group._id, user: user._id });
  if (existing) { const error = new Error('User is already a member of this group'); error.statusCode = 409; throw error; }
  try {
    const member = await GroupMember.create({ group: group._id, user: user._id });
    return created(res, { message: 'Member added', data: { member } });
  } catch (error) {
    if (error.code === 11000) {
      const conflict = new Error('User is already a member of this group');
      conflict.statusCode = 409;
      throw conflict;
    }
    throw error;
  }
}
export async function join(req, res) {
  const group = await Group.findById(req.params.id);
  if (!group) { const error = new Error('Group not found'); error.statusCode = 404; throw error; }
  if (group.privacy !== 'PUBLIC') { const error = new Error('This group can only be joined by invitation'); error.statusCode = 403; throw error; }
  const existing = await GroupMember.exists({ group: group._id, user: req.user._id });
  if (existing) { const error = new Error('You are already a member of this group'); error.statusCode = 409; throw error; }
  try {
    const member = await GroupMember.create({ group: group._id, user: req.user._id });
    return created(res, { message: 'Joined group', data: { member } });
  } catch (error) {
    if (error.code === 11000) {
      const conflict = new Error('You are already a member of this group');
      conflict.statusCode = 409;
      throw conflict;
    }
    throw error;
  }
}
export async function messages(req, res) {
  const { page, limit, skip } = pagination(req.validated.query);
  const filter = { group: req.params.id, ...(req.validated.query.before ? { createdAt: { $lt: req.validated.query.before } } : {}) };
  const membership = await GroupMember.exists({ group: req.params.id, user: req.user._id });
  if (!membership) { const error = new Error('You are not a member of this group'); error.statusCode = 403; throw error; }
  const [items, total] = await Promise.all([
    ChatMessage.find(filter).populate('user', 'fullName profileImageUrl').sort({ createdAt: -1 }).skip(skip).limit(limit + 1),
    ChatMessage.countDocuments(filter),
  ]);
  const hasMore = items.length > limit;
  if (hasMore) items.pop();
  return ok(res, { data: items.reverse(), meta: { ...pageMeta({ page, limit, total }), hasMore } });
}
export async function leave(req, res) { const group = await Group.findById(req.params.id); if (!group) { const error = new Error('Group not found'); error.statusCode = 404; throw error; } if (group.owner.equals(req.user._id)) { const error = new Error('The owner cannot leave their group; transfer or delete it first'); error.statusCode = 422; throw error; } await GroupMember.deleteOne({ group: group._id, user: req.user._id }); await removeUserFromGroupSockets(group._id.toString(), req.user._id.toString()); return ok(res, { message: 'You left the group', data: null }); }
