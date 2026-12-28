import jwt from 'jsonwebtoken';
import { Server } from 'socket.io';
import { env, allowedOrigins } from '../config/env.js';
import { GroupMember } from '../models/Group.js';
import { ChatMessage } from '../models/ChatMessage.js';
import { User } from '../models/User.js';
import { writeAccessError } from '../services/access.service.js';
import { logger } from '../utils/logger.js';

let io;
const groupRoom = (groupId) => `group:${groupId}`;

export function initializeGroupChat(httpServer) {
  io = new Server(httpServer, {
    cors: {
      origin(origin, callback) {
        if (env.NODE_ENV === 'development' || !origin || allowedOrigins.includes(origin)) return callback(null, true);
        return callback(new Error('Origin is not allowed by CORS'));
      },
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    let payload;
    try {
      const token = socket.handshake.auth?.token;
      if (typeof token !== 'string') throw new Error('Authentication is required');
      payload = jwt.verify(token, env.JWT_ACCESS_SECRET);
      if (typeof payload === 'string' || typeof payload.sub !== 'string' || typeof payload.exp !== 'number') throw new Error('Invalid access token');
    } catch {
      next(new Error('Invalid or expired access token'));
      return;
    }

    let user;
    try {
      user = await User.findById(payload.sub);
    } catch (error) {
      logger.error({ err: error }, 'Unable to authenticate group chat connection');
      next(new Error('Unable to authenticate connection'));
      return;
    }
    if (!user || user.status !== 'ACTIVE') {
      next(new Error('Account is unavailable'));
      return;
    }
    socket.data.userId = user._id.toString();
    socket.data.tokenExpiresAt = payload.exp * 1000;
    next();
  });

  io.on('connection', (socket) => {
    const expiryTimer = setTimeout(() => socket.disconnect(true), Math.max(0, socket.data.tokenExpiresAt - Date.now()));
    expiryTimer.unref();
    socket.on('disconnect', () => clearTimeout(expiryTimer));

    socket.on('group:join', (payload, acknowledge) => {
      handleEvent(socket, acknowledge, async () => {
        const groupId = payload?.groupId;
        if (typeof groupId !== 'string' || !/^[a-f\d]{24}$/i.test(groupId)) throw clientError('Invalid group ID', 422);
        const membership = await GroupMember.exists({ group: groupId, user: socket.data.userId });
        if (!membership) throw clientError('You are not a member of this group', 403);
        await socket.join(groupRoom(groupId));
        return { groupId };
      });
    });

    socket.on('group:message', (payload, acknowledge) => {
      handleEvent(socket, acknowledge, async () => {
        const groupId = payload?.groupId;
        const text = typeof payload?.text === 'string' ? payload.text.trim() : '';
        if (typeof groupId !== 'string' || !/^[a-f\d]{24}$/i.test(groupId)) throw clientError('Invalid group ID', 422);
        if (!text || text.length > 2000) throw clientError('Message must be between 1 and 2000 characters', 422);
        const membership = await GroupMember.exists({ group: groupId, user: socket.data.userId });
        if (!membership) throw clientError('You are not a member of this group', 403);

        const user = await User.findById(socket.data.userId).select('+subscriptionEntitlement');
        if (!user || user.status !== 'ACTIVE') throw clientError('Account is unavailable', 403);
        const accessError = writeAccessError(user);
        if (accessError) throw accessError;

        const message = await ChatMessage.create({ group: groupId, user: socket.data.userId, text });
        await message.populate('user', 'fullName profileImageUrl');
        const serialized = message.toJSON();
        io.to(groupRoom(groupId)).emit('group:message', serialized);
        return { message: serialized };
      });
    });
  });

  return io;
}

function clientError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function handleEvent(socket, acknowledge, operation) {
  Promise.resolve().then(operation).then((result) => {
    if (typeof acknowledge === 'function') acknowledge({ success: true, data: result });
  }).catch((error) => {
    if (!error.statusCode) logger.error({ err: error }, 'Group chat event failed');
    const response = {
      success: false,
      message: error.statusCode ? error.message : 'Unable to process chat event',
      ...(error.code ? { code: error.code } : {}),
      ...(error.access ? { access: error.access } : {}),
    };
    if (typeof acknowledge === 'function') acknowledge(response);
    else socket.emit('chat:error', response);
  });
}

export async function removeUserFromGroupSockets(groupId, userId) {
  if (!io) return;
  const sockets = await io.in(groupRoom(groupId)).fetchSockets();
  await Promise.all(sockets.filter((socket) => socket.data.userId === userId).map((socket) => socket.leave(groupRoom(groupId))));
}

export function disconnectUserSockets(userId) {
  if (!io) return;
  for (const socket of io.sockets.sockets.values()) {
    if (socket.data.userId === userId) socket.disconnect(true);
  }
}
