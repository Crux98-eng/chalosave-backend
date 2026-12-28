import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

import { createApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { Achievement, UserAchievement } from '../src/models/Achievement.js';
import { Challenge } from '../src/models/Challenge.js';
import { Group, GroupMember } from '../src/models/Group.js';
import { SavingsEntry } from '../src/models/SavingsEntry.js';
import { User } from '../src/models/User.js';
import { UserChallenge } from '../src/models/UserChallenge.js';
import { evaluateAchievements } from '../src/services/achievement.service.js';
import { issueAccessToken } from '../src/services/auth.service.js';
import { createTrial } from '../src/services/access.service.js';
import { normalizeZambianPhone, zambianPhoneVariants } from '../src/utils/phone.js';
import { escapeRegex, safeSearchRegex } from '../src/utils/regex.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, '..', '..', 'chalosave');

let mongo;
let app;
let ipCounter = 1;

function nextTestIp() {
  ipCounter += 1;
  return `10.0.0.${ipCounter}`;
}

async function createSeedUser({ email, phone, role = 'USER' }) {
  const user = await User.create({
    fullName: 'Chanda Mwila',
    email,
    phone,
    role,
    passwordHash: await User.hashPassword('SecurePass1'),
    termsAcceptedAt: new Date(),
    trial: createTrial(),
  });
  return { user, accessToken: issueAccessToken(user) };
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Promise.all([
    User.init(),
    GroupMember.init(),
    UserAchievement.init(),
    Challenge.init(),
  ]);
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

async function registerUser(overrides = {}) {
  const payload = {
    fullName: 'Chanda Mwila',
    email: `user-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`,
    phone: '0971234567',
    password: 'SecurePass1',
    termsAccepted: true,
    ...overrides,
  };
  return request(app)
    .post('/api/v1/auth/register')
    .set('X-Forwarded-For', nextTestIp())
    .send(payload);
}

describe('Phase 1: Production JWT secret validation', () => {
  const strongAccess = 'a-very-strong-production-access-secret-123456';
  const strongRefresh = 'a-different-strong-production-refresh-secret-7890';

  test('rejects missing JWT secrets in production', () => {
    expect(() => parseEnv({ NODE_ENV: 'production' })).toThrow(/JWT_ACCESS_SECRET/);
    expect(() => parseEnv({ NODE_ENV: 'production', JWT_ACCESS_SECRET: strongAccess })).toThrow(/JWT_REFRESH_SECRET/);
  });

  test('rejects insecure default or identical JWT secrets in production', () => {
    expect(() => parseEnv({
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: 'development-only-access-secret-change-me',
      JWT_REFRESH_SECRET: strongRefresh,
    })).toThrow(/JWT_ACCESS_SECRET/);

    expect(() => parseEnv({
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: strongAccess,
      JWT_REFRESH_SECRET: 'replace-with-a-different-32-character-secret',
    })).toThrow(/JWT_REFRESH_SECRET/);

    expect(() => parseEnv({
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: strongAccess,
      JWT_REFRESH_SECRET: strongAccess,
    })).toThrow(/must differ/);
  });

  test('accepts distinct strong JWT secrets in production and defaults in development/test', () => {
    const prod = parseEnv({
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: strongAccess,
      JWT_REFRESH_SECRET: strongRefresh,
    });
    expect(prod.JWT_ACCESS_SECRET).toBe(strongAccess);
    expect(prod.JWT_REFRESH_SECRET).toBe(strongRefresh);

    const dev = parseEnv({ NODE_ENV: 'development' });
    expect(dev.JWT_ACCESS_SECRET.length).toBeGreaterThanOrEqual(32);
  });
});

describe('Phase 1: Zambian phone canonicalization', () => {
  test('normalizes 097, 26097, and +26097 variants consistently', () => {
    expect(normalizeZambianPhone('0971234567')).toBe('+260971234567');
    expect(normalizeZambianPhone('260971234567')).toBe('+260971234567');
    expect(normalizeZambianPhone('+260971234567')).toBe('+260971234567');
    expect(zambianPhoneVariants('0971234567')).toEqual(['+260971234567', '260971234567', '0971234567']);
  });

  test('prevents duplicate phone registration across 097, 26097, and +26097 formats', async () => {
    const first = await registerUser({ email: 'one@example.com', phone: '0971234567' });
    expect(first.status).toBe(201);
    expect(first.body.data.user.phone).toBe('+260971234567');

    const second = await registerUser({ email: 'two@example.com', phone: '260971234567' });
    expect(second.status).toBe(409);

    const third = await registerUser({ email: 'three@example.com', phone: '+260971234567' });
    expect(third.status).toBe(409);
  });

  test('prevents duplicate registration against legacy un-canonicalized phone records', async () => {
    await User.create({
      fullName: 'Legacy User',
      email: 'legacy@example.com',
      phone: '0961234567',
      passwordHash: await User.hashPassword('SecurePass1'),
      termsAcceptedAt: new Date(),
    });

    const dup = await registerUser({ email: 'new@example.com', phone: '+260961234567' });
    expect(dup.status).toBe(409);
  });

  test('allows login using alternative valid Zambian phone formats', async () => {
    const reg = await registerUser({ email: 'login@example.com', phone: '0975551234' });
    expect(reg.status).toBe(201);

    for (const identifier of ['0975551234', '260975551234', '+260975551234']) {
      const res = await request(app).post('/api/v1/auth/login').send({ identifier, password: 'SecurePass1' });
      expect(res.status).toBe(200);
      expect(res.body.data.tokens.accessToken).toBeTruthy();
    }

    await User.create({
      fullName: 'Legacy Login User',
      email: 'legacylogin@example.com',
      phone: '0954443322',
      passwordHash: await User.hashPassword('SecurePass1'),
      termsAcceptedAt: new Date(),
    });

    const legacyLogin = await request(app).post('/api/v1/auth/login').send({
      identifier: '+260954443322',
      password: 'SecurePass1',
    });
    expect(legacyLogin.status).toBe(200);
  });
});

describe('Phase 1: GroupMember and UserAchievement unique indexes', () => {
  test('GroupMember enforces unique compound index on { group, user } under concurrency', async () => {
    const indexes = await GroupMember.collection.indexes();
    expect(indexes.some((idx) => idx.unique && idx.key.group === 1 && idx.key.user === 1)).toBe(true);

    const { user: owner } = await createSeedUser({ email: 'owner@example.com', phone: '+260970000001' });
    const { user: joiner, accessToken: joinerToken } = await createSeedUser({ email: 'joiner@example.com', phone: '+260970000002' });

    const group = await Group.create({
      name: 'Save Together',
      owner: owner._id,
      privacy: 'PUBLIC',
    });

    const [resA, resB] = await Promise.all([
      request(app).post(`/api/v1/groups/${group._id}/join`).set('Authorization', `Bearer ${joinerToken}`),
      request(app).post(`/api/v1/groups/${group._id}/join`).set('Authorization', `Bearer ${joinerToken}`),
    ]);

    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);

    const count = await GroupMember.countDocuments({ group: group._id, user: joiner._id });
    expect(count).toBe(1);

    await expect(
      GroupMember.create({ group: group._id, user: joiner._id }),
    ).rejects.toMatchObject({ code: 11000 });
  });

  test('UserAchievement enforces unique compound index on { user, achievement } and prevents duplicates', async () => {
    const indexes = await UserAchievement.collection.indexes();
    expect(indexes.some((idx) => idx.unique && idx.key.user === 1 && idx.key.achievement === 1)).toBe(true);

    const { user: achiever } = await createSeedUser({ email: 'achiever@example.com', phone: '+260970000003' });
    const userId = achiever._id;

    const achievement = await Achievement.create({
      key: 'FIRST_DEPOSIT',
      title: 'First Deposit',
      rule: 'FIRST_SAVING',
      threshold: 1,
      isActive: true,
    });

    const challenge = await UserChallenge.create({
      user: userId,
      title: 'Test Goal',
      targetAmountMinor: 1000,
      durationDays: 10,
      startDate: new Date(),
      endDate: new Date(Date.now() + 10 * 86400000),
    });

    await SavingsEntry.create({
      user: userId,
      userChallenge: challenge._id,
      amountMinor: 500,
      savedAt: new Date(),
    });

    await Promise.all([
      evaluateAchievements(userId, 'FIRST_SAVING'),
      evaluateAchievements(userId, 'FIRST_SAVING'),
    ]);

    const awardCount = await UserAchievement.countDocuments({ user: userId, achievement: achievement._id });
    expect(awardCount).toBe(1);

    await expect(
      UserAchievement.create({ user: userId, achievement: achievement._id }),
    ).rejects.toMatchObject({ code: 11000 });
  });
});

describe('Phase 1: Regex injection and ReDoS protection', () => {
  test('escapes regex metacharacters cleanly', () => {
    expect(escapeRegex('(a+)+$')).toBe('\\(a\\+\\)\\+\\$');
    expect(safeSearchRegex('   ')).toBeNull();
  });

  test('handles malicious regex and ReDoS payloads safely on challenge and admin search', async () => {
    await Challenge.create({
      title: 'Special (K5+) Goal',
      description: 'Literal [save] plan',
      category: 'DAILY',
      targetAmountMinor: 5000,
      durationDays: 10,
      isActive: true,
    });

    const invalidSyntaxRes = await request(app).get('/api/v1/challenges').query({ search: '(' });
    expect(invalidSyntaxRes.status).toBe(200);
    expect(invalidSyntaxRes.body.data).toHaveLength(1);

    const redosRes = await request(app).get('/api/v1/challenges').query({ search: '(a+)+$' });
    expect(redosRes.status).toBe(200);
    expect(redosRes.body.data).toHaveLength(0);

    const tooLongRes = await request(app).get('/api/v1/challenges').query({ search: 'x'.repeat(101) });
    expect(tooLongRes.status).toBe(422);

    const { accessToken: adminAccessToken } = await createSeedUser({
      email: 'adminsearch@example.com',
      phone: '+260970000004',
      role: 'ADMIN',
    });

    const adminSearch = await request(app)
      .get('/api/v1/admin/users')
      .query({ search: '[unclosed(' })
      .set('Authorization', `Bearer ${adminAccessToken}`);
    expect(adminSearch.status).toBe(200);
  });
});

describe('Phase 1: Admin validation and privilege checks', () => {
  test('validates admin requests and enforces role hierarchy and self-modification protection', async () => {
    const { user: regularUser, accessToken: regularToken } = await createSeedUser({ email: 'regular@example.com', phone: '+260970000010', role: 'USER' });
    const { user: adminUser, accessToken: adminToken } = await createSeedUser({ email: 'admin@example.com', phone: '+260970000011', role: 'ADMIN' });
    const { user: superUser, accessToken: superToken } = await createSeedUser({ email: 'super@example.com', phone: '+260970000012', role: 'SUPER_ADMIN' });

    const regularUserId = regularUser._id.toString();
    const adminUserId = adminUser._id.toString();
    const superUserId = superUser._id.toString();

    // Non-admin rejected
    const forbidden = await request(app)
      .patch(`/api/v1/admin/users/${regularUserId}/status`)
      .set('Authorization', `Bearer ${regularToken}`)
      .send({ status: 'SUSPENDED' });
    expect(forbidden.status).toBe(403);

    // Invalid objectId & invalid status rejected with 422 (never 500)
    const badId = await request(app)
      .patch('/api/v1/admin/users/not-an-id/status')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'SUSPENDED' });
    expect(badId.status).toBe(422);

    const badStatus = await request(app)
      .patch(`/api/v1/admin/users/${regularUserId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'INVALID_STATUS' });
    expect(badStatus.status).toBe(422);

    // Admin cannot change own status
    const selfChange = await request(app)
      .patch(`/api/v1/admin/users/${adminUserId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'SUSPENDED' });
    expect(selfChange.status).toBe(403);

    // Admin cannot change SUPER_ADMIN status
    const modifySuper = await request(app)
      .patch(`/api/v1/admin/users/${superUserId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'SUSPENDED' });
    expect(modifySuper.status).toBe(403);

    // SUPER_ADMIN can suspend regular user and their session becomes unusable
    const suspendOk = await request(app)
      .patch(`/api/v1/admin/users/${regularUserId}/status`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({ status: 'SUSPENDED' });
    expect(suspendOk.status).toBe(200);
    expect(suspendOk.body.data.user.status).toBe('SUSPENDED');

    const suspendedAccess = await request(app)
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${regularToken}`);
    expect(suspendedAccess.status).toBe(401);
  });
});

describe('Phase 1: Production documentation endpoint protection', () => {
  test('disables /docs and /openapi.json in production while allowing them in development', async () => {
    const prodApp = createApp({ nodeEnv: 'production' });
    expect((await request(prodApp).get('/openapi.json')).status).toBe(404);
    expect((await request(prodApp).get('/docs')).status).toBe(404);
    expect((await request(prodApp).get('/docs/')).status).toBe(404);

    const devApp = createApp({ nodeEnv: 'development' });
    const devSpec = await request(devApp).get('/openapi.json');
    expect(devSpec.status).toBe(200);
    expect(devSpec.body.openapi).toBe('3.0.3');
  });
});

describe('Phase 1: Frontend .env Git tracking', () => {
  test('frontend .env is ignored and untracked while .env.example remains tracked', () => {
    const trackedEnv = execFileSync('git', ['-C', frontendRoot, 'ls-files', '.env'], { encoding: 'utf8' }).trim();
    expect(trackedEnv).toBe('');

    const trackedExample = execFileSync('git', ['-C', frontendRoot, 'ls-files', '.env.example'], { encoding: 'utf8' }).trim();
    expect(trackedExample).toBe('.env.example');

    const ignoreCheck = execFileSync('git', ['-C', frontendRoot, 'check-ignore', '.env'], { encoding: 'utf8' }).trim();
    expect(ignoreCheck).toBe('.env');
  });
});
