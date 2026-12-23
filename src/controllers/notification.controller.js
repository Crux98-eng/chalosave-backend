import { Notification } from '../models/Notification.js';
import { pageMeta, pagination } from '../utils/pagination.js';
import { ok } from '../utils/response.js';
export async function listNotifications(req, res) { const { page, limit, skip } = pagination(req.query); const filter = { user: req.user._id }; if (req.query.unread === 'true') filter.readAt = null; const [items, total] = await Promise.all([Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit), Notification.countDocuments(filter)]); return ok(res, { data: items, meta: pageMeta({ page, limit, total }) }); }
export async function readNotification(req, res) { const item = await Notification.findOneAndUpdate({ _id: req.params.id, user: req.user._id }, { readAt: new Date() }, { new: true }); if (!item) { const error = new Error('Notification not found'); error.statusCode = 404; throw error; } return ok(res, { message: 'Notification marked as read', data: { notification: item } }); }
export async function readAllNotifications(req, res) { await Notification.updateMany({ user: req.user._id, readAt: null }, { readAt: new Date() }); return ok(res, { message: 'Notifications marked as read', data: null }); }
