import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Challenge } from '../src/models/Challenge.js';
import { UserChallenge } from '../src/models/UserChallenge.js';
import { SavingsEntry } from '../src/models/SavingsEntry.js';
import { Group, GroupMember } from '../src/models/Group.js';
import { initializeLegacyTrials } from '../src/scripts/migrateTrials.js';
import { evaluateAccess, TRIAL_DURATION_MS } from '../src/services/access.service.js';

let mongo;
let app;

const registration = (suffix = 'phase4') => ({
  fullName: 'Chanda Mwila',
  email: `${suffix}@example.com`,
  phone: `097${String(Math.floor(Math.random() * 10_000_000)).padStart(7, '0')}`,
  password: 'SecurePass1',
  termsAccepted: true,
});

async function register(suffix) {
  const response = await request(app).post('/api/v1/auth/register').send(registration(suffix));
  expect(response.status).toBe(201);
  return response.body.data;
}

async function createSavingsFixture(userId) {
  const challenge = await Challenge.create({
    title: 'Daily saver',
    description: 'A test savings challenge',
    category: 'DAILY',
    targetAmountMinor: 10000,
    currency: 'ZMW',
    durationDays: 30,
    isActive: true,
    rules: { allowPause: true, allowDuplicateParticipation: true },
  });
  const now = new Date();
  const userChallenge = await UserChallenge.create({
    user: userId,
    challenge: challenge._id,
    title: challenge.title,
    category: challenge.category,
    targetAmountMinor: challenge.targetAmountMinor,
    currency: challenge.currency,
    durationDays: challenge.durationDays,
    rules: { allowPause: true },
    startDate: now,
    endDate: new Date(now.getTime() + 30 * 86400000),
  });
  const entry = await SavingsEntry.create({
    user: userId,
    userChallenge: userChallenge._id,
    amountMinor: 500,
    currency: 'ZMW',
    savedAt: now,
  });
  return { challenge, userChallenge, entry };
}

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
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

describe('Phase 4: trial and access control', () => {
  test('registration creates a server-timed 72-hour trial and ignores client trial fields', async () => {
    const before = Date.now();
    const body = {
      ...registration('trial-registration'),
      trial: {
        startedAt: '2000-01-01T00:00:00.000Z',
        endsAt: '2099-01-01T00:00:00.000Z',
      },
    };
    const response = await request(app).post('/api/v1/auth/register').send(body);
    const after = Date.now();

    expect(response.status).toBe(201);
    const user = await User.findById(response.body.data.user._id);
    expect(user.trial.endsAt.getTime() - user.trial.startedAt.getTime()).toBe(TRIAL_DURATION_MS);
    expect(user.trial.startedAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(user.trial.startedAt.getTime()).toBeLessThanOrEqual(after);
    expect(response.body.data.access.status).toBe('trial_active');
  });

  test('login does not restart or extend a trial', async () => {
    const session = await register('trial-login');
    const user = await User.findById(session.user._id);
    const startedAt = new Date(Date.now() - 60 * 60 * 1000);
    const endsAt = new Date(startedAt.getTime() + TRIAL_DURATION_MS);
    user.trial = { startedAt, endsAt };
    await user.save();

    const login = await request(app).post('/api/v1/auth/login').send({
      identifier: user.email,
      password: 'SecurePass1',
    });

    expect(login.status).toBe(200);
    const afterLogin = await User.findById(user._id);
    expect(afterLogin.trial.startedAt.getTime()).toBe(startedAt.getTime());
    expect(afterLogin.trial.endsAt.getTime()).toBe(endsAt.getTime());
  });

  test('access changes at the exact end time and handles missing trial data safely', () => {
    const startedAt = new Date('2026-12-01T10:00:00.000Z');
    const endsAt = new Date(startedAt.getTime() + TRIAL_DURATION_MS);

    expect(evaluateAccess({ trial: { startedAt, endsAt } }, new Date(endsAt.getTime() - 1)).status)
      .toBe('trial_active');
    expect(evaluateAccess({ trial: { startedAt, endsAt } }, endsAt).status)
      .toBe('trial_expired');
    expect(evaluateAccess({}, new Date()).status).toBe('no_entitlement');
    expect(evaluateAccess({}, new Date()).mode).toBe('read_only');
  });

  test('legacy migration is dry-run by default, idempotent, and preserves savings', async () => {
    const legacy = await User.create({
      ...registration('legacy-migration'),
      passwordHash: await User.hashPassword('SecurePass1'),
      termsAcceptedAt: new Date(),
    });
    const alreadyStartedAt = new Date('2026-12-20T00:00:00.000Z');
    const existing = await User.create({
      ...registration('existing-trial'),
      passwordHash: await User.hashPassword('SecurePass1'),
      termsAcceptedAt: new Date(),
      trial: { startedAt: alreadyStartedAt, endsAt: new Date(alreadyStartedAt.getTime() + TRIAL_DURATION_MS) },
    });
    const { entry } = await createSavingsFixture(legacy._id);
    const migrationTime = new Date('2026-12-27T08:00:00.000Z');

    expect(await initializeLegacyTrials({ now: migrationTime })).toEqual({
      wouldUpdate: 1,
      updated: 0,
      incomplete: 0,
    });
    expect((await User.findById(legacy._id)).trial.startedAt).toBeUndefined();

    const first = await initializeLegacyTrials({ apply: true, now: migrationTime });
    const second = await initializeLegacyTrials({ apply: true, now: new Date('2027-01-01T00:00:00.000Z') });

    expect(first).toEqual({ wouldUpdate: 1, updated: 1, incomplete: 0 });
    expect(second).toEqual({ wouldUpdate: 0, updated: 0, incomplete: 0 });
    const migrated = await User.findById(legacy._id);
    expect(migrated.trial.startedAt.getTime()).toBe(migrationTime.getTime());
    expect(migrated.trial.endsAt.getTime() - migrated.trial.startedAt.getTime()).toBe(TRIAL_DURATION_MS);
    expect((await User.findById(existing._id)).trial.startedAt.getTime()).toBe(alreadyStartedAt.getTime());
    expect(await SavingsEntry.findById(entry._id).lean()).toMatchObject({ amountMinor: 500, user: legacy._id });
  });

  test('expired users retain reads and all protected HTTP write routes are denied', async () => {
    const session = await register('expired-routes');
    const { challenge, userChallenge, entry } = await createSavingsFixture(session.user._id);
    const group = await Group.create({ name: 'Existing circle', owner: session.user._id, privacy: 'PUBLIC' });
    await GroupMember.create({ group: group._id, user: session.user._id, role: 'OWNER' });
    await User.updateOne({ _id: session.user._id }, {
      $set: {
        'trial.startedAt': new Date(Date.now() - 4 * 86400000),
        'trial.endsAt': new Date(Date.now() - 86400000),
      },
    });
    const auth = { Authorization: `Bearer ${session.tokens.accessToken}` };

    expect((await request(app).get('/api/v1/savings').set(auth)).status).toBe(200);
    expect((await request(app).get(`/api/v1/savings/${entry._id}`).set(auth)).status).toBe(200);
    const writes = [
      ['post', '/api/v1/savings', {}],
      ['post', `/api/v1/savings/${entry._id}/corrections`, {}],
      ['post', `/api/v1/challenges/${challenge._id}/start`, {}],
      ['post', '/api/v1/my-challenges/personal', {}],
      ['post', `/api/v1/my-challenges/${userChallenge._id}/pause`, {}],
      ['post', `/api/v1/my-challenges/${userChallenge._id}/resume`, {}],
      ['post', `/api/v1/my-challenges/${userChallenge._id}/cancel`, {}],
      ['post', `/api/v1/my-challenges/${userChallenge._id}/share`, {}],
      ['delete', `/api/v1/my-challenges/${userChallenge._id}/share`],
      ['post', '/api/v1/groups', {}],
      ['post', `/api/v1/groups/${group._id}/join`],
      ['post', `/api/v1/groups/${group._id}/members`, {}],
      ['delete', `/api/v1/groups/${group._id}/members/me`],
    ];

    for (const [method, path, body] of writes) {
      const response = await request(app)[method](path).set(auth).send(body);
      expect(response.status).toBe(403);
      expect(response.body.code).toBe('TRIAL_EXPIRED');
      expect(response.body.access.mode).toBe('read_only');
      expect(response.body.access.status).toBe('trial_expired');
    }

    expect((await SavingsEntry.findById(entry._id)).status).toBe('ACTIVE');
    expect(await SavingsEntry.countDocuments({ user: session.user._id })).toBe(1);
    expect(await UserChallenge.countDocuments({ user: session.user._id })).toBe(1);
    expect(await Group.countDocuments({ owner: session.user._id })).toBe(1);
    expect((await request(app).delete(`/api/v1/savings/${entry._id}`).set(auth)).status).toBe(404);
    expect(await SavingsEntry.findById(entry._id)).not.toBeNull();
  });

  test('profile updates cannot change trial fields and expired users can still log out', async () => {
    const session = await register('expired-account-ops');
    const user = await User.findById(session.user._id);
    const expiredEnd = new Date(Date.now() - 1000);
    await User.updateOne({ _id: user._id }, { $set: { 'trial.endsAt': expiredEnd } });
    const auth = { Authorization: `Bearer ${session.tokens.accessToken}` };

    const profile = await request(app).patch('/api/v1/users/me').set(auth).send({
      fullName: 'Updated Name',
      trial: { startedAt: new Date().toISOString(), endsAt: '2099-01-01T00:00:00.000Z' },
      subscriptionEntitlement: { planId: 'premium' },
    });
    expect(profile.status).toBe(200);
    const updated = await User.findById(user._id);
    expect(updated.fullName).toBe('Updated Name');
    expect(updated.trial.endsAt.getTime()).toBe(expiredEnd.getTime());
    expect((await request(app).get('/api/v1/users/me').set(auth)).body.data.access.mode).toBe('read_only');

    const logout = await request(app).post('/api/v1/auth/logout').send({
      refreshToken: session.tokens.refreshToken,
    });
    expect(logout.status).toBe(200);
  });

  test('missing legacy trial is read-only and a verified future subscription restores write access', async () => {
    const session = await register('future-subscription');
    const user = await User.findById(session.user._id);
    user.trial = undefined;
    await user.save();
    const auth = { Authorization: `Bearer ${session.tokens.accessToken}` };
    const legacyAccess = await request(app).get('/api/v1/users/me').set(auth);
    expect(legacyAccess.body.data.access.status).toBe('no_entitlement');
    expect(legacyAccess.body.data.access.mode).toBe('read_only');
    const deniedLegacyWrite = await request(app).post('/api/v1/groups').set(auth).send({ name: 'No access' });
    expect(deniedLegacyWrite.status).toBe(403);
    expect(deniedLegacyWrite.body.code).toBe('ACCESS_READ_ONLY');

    user.subscriptionEntitlement = {
      planId: 'future-plan',
      provider: 'verified-test-provider',
      startsAt: new Date(Date.now() - 1000),
      endsAt: new Date(Date.now() + 86400000),
      verifiedAt: new Date(),
    };
    await user.save();
    const me = await request(app).get('/api/v1/users/me').set(auth);
    expect(me.body.data.access.status).toBe('subscription_active');
    expect(me.body.data.user.subscriptionEntitlement).toBeUndefined();

    const { challenge } = await createSavingsFixture(user._id);
    const started = await request(app)
      .post(`/api/v1/challenges/${challenge._id}/start`)
      .set(auth)
      .send({});
    expect(started.status).toBe(201);
  });

  test('expired trial does not invalidate authentication; active trial users can write', async () => {
    const session = await register('active-write');
    const user = await User.findById(session.user._id);
    const { challenge } = await createSavingsFixture(user._id);
    const auth = { Authorization: `Bearer ${session.tokens.accessToken}` };

    const started = await request(app)
      .post(`/api/v1/challenges/${challenge._id}/start`)
      .set(auth)
      .send({});
    expect(started.status).toBe(201);
    expect((await request(app).get('/api/v1/users/me').set(auth)).status).toBe(200);

    await User.updateOne({ _id: user._id }, { $set: { 'trial.endsAt': new Date(Date.now() - 1) } });
    expect((await request(app).get('/api/v1/users/me').set(auth)).status).toBe(200);
  });
});
