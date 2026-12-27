import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

import { createApp } from '../src/app.js';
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
});
