import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

import { createApp } from '../src/app.js';
import { createRefreshLimiter } from '../src/middleware/rateLimiters.js';
import { User } from '../src/models/User.js';

let mongo;
let app;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await User.init();
  app = createApp({ nodeEnv: 'test' });
}, 60000);

afterEach(async () => {
  await Promise.all(
    Object.values(mongoose.connection.collections).map((collection) => collection.deleteMany({})),
  );
});

afterAll(async () => {
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

describe('Phase 2: Backend refresh rotation, reuse detection, and logout', () => {
  test('rotates refresh token once and revokes all sessions on token reuse', async () => {
    const reg = await request(app).post('/api/v1/auth/register').set('X-Forwarded-For', '10.0.1.1').send({
      fullName: 'Chanda Mwila',
      email: 'refresh-test@example.com',
      phone: '0971234567',
      password: 'SecurePass1',
      termsAccepted: true,
    });
    expect(reg.status).toBe(201);
    const oldRefresh = reg.body.data.tokens.refreshToken;

    const refreshed = await request(app).post('/api/v1/auth/refresh').set('X-Forwarded-For', '10.0.1.2').send({ refreshToken: oldRefresh });
    expect(refreshed.status).toBe(200);
    const newRefresh = refreshed.body.data.tokens.refreshToken;
    expect(newRefresh).not.toBe(oldRefresh);

    // Reusing oldRefresh triggers reuse detection and revokes all sessions
    const reuse = await request(app).post('/api/v1/auth/refresh').set('X-Forwarded-For', '10.0.1.3').send({ refreshToken: oldRefresh });
    expect(reuse.status).toBe(401);

    const afterRevoke = await request(app).post('/api/v1/auth/refresh').set('X-Forwarded-For', '10.0.1.4').send({ refreshToken: newRefresh });
    expect(afterRevoke.status).toBe(401);
  });

  test('logout revokes refresh token and is idempotent', async () => {
    const reg = await request(app).post('/api/v1/auth/register').set('X-Forwarded-For', '10.0.1.5').send({
      fullName: 'Chanda Mwila',
      email: 'logout-test@example.com',
      phone: '0972234567',
      password: 'SecurePass1',
      termsAccepted: true,
    });
    expect(reg.status).toBe(201);
    const refreshToken = reg.body.data.tokens.refreshToken;

    const firstLogout = await request(app).post('/api/v1/auth/logout').set('X-Forwarded-For', '10.0.1.6').send({ refreshToken });
    expect(firstLogout.status).toBe(200);

    const secondLogout = await request(app).post('/api/v1/auth/logout').set('X-Forwarded-For', '10.0.1.7').send({ refreshToken });
    expect(secondLogout.status).toBe(200);

    const refreshAfterLogout = await request(app).post('/api/v1/auth/refresh').set('X-Forwarded-For', '10.0.1.8').send({ refreshToken });
    expect(refreshAfterLogout.status).toBe(401);
  });

  test('refreshLimiter isolates distinct users sharing a mobile carrier CGNAT IP and returns Retry-After on 429', async () => {
    const userA = await request(app).post('/api/v1/auth/register').set('X-Forwarded-For', '10.0.2.1').send({
      fullName: 'User A',
      email: 'cgnat-a@example.com',
      phone: '0973111111',
      password: 'SecurePass1',
      termsAccepted: true,
    });
    const userB = await request(app).post('/api/v1/auth/register').set('X-Forwarded-For', '10.0.2.2').send({
      fullName: 'User B',
      email: 'cgnat-b@example.com',
      phone: '0973222222',
      password: 'SecurePass1',
      termsAccepted: true,
    });

    const limitedApp = express();
    limitedApp.set('trust proxy', 1);
    limitedApp.use(express.json());
    limitedApp.post('/refresh', createRefreshLimiter({ windowMs: 60_000, limit: 2 }), (_req, res) => {
      res.status(200).json({ success: true });
    });

    const sharedCarrierIp = '197.221.10.50';
    const tokenA = userA.body.data.tokens.refreshToken;
    const tokenB = userB.body.data.tokens.refreshToken;

    // User A uses their 2 allowed refreshes from the shared carrier IP
    expect((await request(limitedApp).post('/refresh').set('X-Forwarded-For', sharedCarrierIp).send({ refreshToken: tokenA })).status).toBe(200);
    expect((await request(limitedApp).post('/refresh').set('X-Forwarded-For', sharedCarrierIp).send({ refreshToken: tokenA })).status).toBe(200);

    // User A's 3rd attempt is rate-limited with Retry-After header
    const rateLimited = await request(limitedApp).post('/refresh').set('X-Forwarded-For', sharedCarrierIp).send({ refreshToken: tokenA });
    expect(rateLimited.status).toBe(429);
    expect(Number(rateLimited.headers['retry-after'])).toBeGreaterThan(0);

    // User B on the exact same CGNAT IP is NOT blocked by User A's refresh traffic
    const userBAttempt = await request(limitedApp).post('/refresh').set('X-Forwarded-For', sharedCarrierIp).send({ refreshToken: tokenB });
    expect(userBAttempt.status).toBe(200);
  });
});
