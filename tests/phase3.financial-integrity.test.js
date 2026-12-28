import { jest } from '@jest/globals';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

import { createApp } from '../src/app.js';
import { Achievement, UserAchievement } from '../src/models/Achievement.js';
import { Challenge } from '../src/models/Challenge.js';
import { ChatMessage } from '../src/models/ChatMessage.js';
import { Group, GroupMember } from '../src/models/Group.js';
import { IdempotencyRecord } from '../src/models/IdempotencyRecord.js';
import { Notification } from '../src/models/Notification.js';
import { SavingsEntry } from '../src/models/SavingsEntry.js';
import { User } from '../src/models/User.js';
import { UserChallenge } from '../src/models/UserChallenge.js';
import { inspectFinancialIntegrity } from '../src/scripts/checkFinancialIntegrity.js';
import { issueAccessToken } from '../src/services/auth.service.js';
import { createTrial } from '../src/services/access.service.js';
import { moneyToMinor } from '../src/utils/money.js';

let replSet;
let app;
let phoneCounter = 1000000;

async function createTestUser(label = 'user') {
  phoneCounter += 1;
  const user = await User.create({
    fullName: `Saver ${label}`,
    email: `${label}-${phoneCounter}@example.com`,
    phone: `+26097${phoneCounter}`,
    passwordHash: await User.hashPassword('SecurePass1'),
    termsAcceptedAt: new Date(),
    trial: createTrial(),
  });
  return { user, token: issueAccessToken(user) };
}

async function createActiveChallenge(user, overrides = {}) {
  const startDate = new Date();
  const endDate = new Date(startDate.getTime() + 30 * 86400000);
  return UserChallenge.create({
    user: user._id,
    title: 'K100 Goal',
    category: 'CUSTOM',
    targetAmountMinor: 10000,
    currency: 'ZMW',
    durationDays: 30,
    rules: { schedule: 'FLEXIBLE', allowPause: true },
    startDate,
    endDate,
    ...overrides,
  });
}

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  await mongoose.connect(replSet.getUri());
  await Promise.all([
    User.init(),
    Challenge.init(),
    UserChallenge.init(),
    SavingsEntry.init(),
    IdempotencyRecord.init(),
    Achievement.init(),
    UserAchievement.init(),
    Notification.init(),
    Group.init(),
    GroupMember.init(),
  ]);
  app = createApp({ nodeEnv: 'test' });
}, 90000);

afterEach(async () => {
  jest.restoreAllMocks();
  await Promise.all(
    Object.values(mongoose.connection.collections).map((collection) => collection.deleteMany({})),
  );
});

afterAll(async () => {
  await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

describe('Phase 3: Financial data integrity, idempotency, concurrency, and transactions', () => {
  test('1. creates a normal savings entry and updates challenge progress, dashboard, summary, and achievement', async () => {
    const { user, token } = await createTestUser('normal');
    const challenge = await createActiveChallenge(user, { targetAmountMinor: 1000 });
    await Achievement.create({ key: 'FIRST_DEPOSIT', title: 'First Deposit', rule: 'FIRST_SAVING', threshold: 1, isActive: true });

    const res = await request(app)
      .post('/api/v1/savings')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', '11111111-1111-4111-8111-111111111111')
      .send({ userChallengeId: challenge._id.toString(), amount: '10.00', note: 'Initial deposit' });

    expect(res.status).toBe(201);
    expect(res.body.data.duplicate).toBe(false);
    expect(res.body.data.entry.amountMinor).toBe(1000);
    expect(res.body.data.progress.totalSavedMinor).toBe(1000);
    expect(res.body.data.progress.status).toBe('COMPLETED');

    const dbChallenge = await UserChallenge.findById(challenge._id);
    expect(dbChallenge.status).toBe('COMPLETED');
    expect(await SavingsEntry.countDocuments({ user: user._id, status: 'ACTIVE' })).toBe(1);
    expect(await UserAchievement.countDocuments({ user: user._id })).toBe(1);

    const dash = await request(app).get('/api/v1/dashboard').set('Authorization', `Bearer ${token}`);
    expect(dash.status).toBe(200);
    expect(dash.body.data.totalSavingsRecordedMinor).toBe(1000);

    const summary = await request(app).get('/api/v1/users/me/summary').set('Authorization', `Bearer ${token}`);
    expect(summary.status).toBe(200);
    expect(summary.body.data.totalRecordedMinor).toBe(1000);
  });

  test('2. repeating the same idempotency key replays the exact original result without duplicating entries', async () => {
    const { user, token } = await createTestUser('replay');
    const challenge = await createActiveChallenge(user);
    const key = '22222222-2222-4222-8222-222222222222';
    const payload = { userChallengeId: challenge._id.toString(), amount: '12.50', note: 'Lunch savings' };

    const first = await request(app)
      .post('/api/v1/savings')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', key)
      .send(payload);
    expect(first.status).toBe(201);

    const second = await request(app)
      .post('/api/v1/savings')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', key)
      .send(payload);
    expect(second.status).toBe(200);
    expect(second.body.data.duplicate).toBe(true);
    expect(second.body.data.entry._id).toBe(first.body.data.entry._id);

    expect(await SavingsEntry.countDocuments({ user: user._id })).toBe(1);
  });

  test('3. simultaneous requests with the same idempotency key create exactly one savings entry', async () => {
    const { user, token } = await createTestUser('simultaneous-key');
    const challenge = await createActiveChallenge(user);
    const key = '33333333-3333-4333-8333-333333333333';
    const payload = { userChallengeId: challenge._id.toString(), amount: '25.00' };

    const [resA, resB] = await Promise.all([
      request(app).post('/api/v1/savings').set('Authorization', `Bearer ${token}`).set('Idempotency-Key', key).send(payload),
      request(app).post('/api/v1/savings').set('Authorization', `Bearer ${token}`).set('Idempotency-Key', key).send(payload),
    ]);

    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 201]);
    expect(resA.body.data.entry._id).toBe(resB.body.data.entry._id);

    const entries = await SavingsEntry.find({ user: user._id });
    expect(entries).toHaveLength(1);
    expect(entries[0].amountMinor).toBe(2500);
  });

  test('4. rejects reusing an idempotency key with a different payload while scoping keys per user', async () => {
    const { user: userA, token: tokenA } = await createTestUser('key-mismatch-a');
    const { user: userB, token: tokenB } = await createTestUser('key-mismatch-b');
    const challengeA = await createActiveChallenge(userA);
    const challengeB = await createActiveChallenge(userB);
    const sharedKey = '44444444-4444-4444-8444-444444444444';

    const okRes = await request(app)
      .post('/api/v1/savings')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('Idempotency-Key', sharedKey)
      .send({ userChallengeId: challengeA._id.toString(), amount: '10.00' });
    expect(okRes.status).toBe(201);

    // Same user, same key, different amount -> 409 Conflict
    const mismatchRes = await request(app)
      .post('/api/v1/savings')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('Idempotency-Key', sharedKey)
      .send({ userChallengeId: challengeA._id.toString(), amount: '20.00' });
    expect(mismatchRes.status).toBe(409);

    // Different user using the same key succeeds independently
    const userBRes = await request(app)
      .post('/api/v1/savings')
      .set('Authorization', `Bearer ${tokenB}`)
      .set('Idempotency-Key', sharedKey)
      .send({ userChallengeId: challengeB._id.toString(), amount: '20.00' });
    expect(userBRes.status).toBe(201);

    expect(await SavingsEntry.countDocuments({ user: userA._id })).toBe(1);
    expect(await SavingsEntry.countDocuments({ user: userB._id })).toBe(1);
  });

  test('5 & 9. handles concurrent contributions on same challenge and across users with accurate totals and challenge consistency', async () => {
    const { user: userA, token: tokenA } = await createTestUser('concurrent-a');
    const { user: userB, token: tokenB } = await createTestUser('concurrent-b');
    await Achievement.create({ key: 'FIRST_DEPOSIT', title: 'First Deposit', rule: 'FIRST_SAVING', threshold: 1, isActive: true });

    const template = await Challenge.create({
      title: 'Shared Template Goal',
      description: 'Save 30 Kwacha',
      category: 'DAILY',
      targetAmountMinor: 3000,
      durationDays: 10,
      isActive: true,
      rules: { schedule: 'FLEXIBLE', allowPause: true, allowDuplicateParticipation: false },
    });

    // Two concurrent startChallenge requests for same user when duplicates disallowed -> only 1 created
    const [start1, start2] = await Promise.all([
      request(app).post(`/api/v1/challenges/${template._id}/start`).set('Authorization', `Bearer ${tokenA}`).send({}),
      request(app).post(`/api/v1/challenges/${template._id}/start`).set('Authorization', `Bearer ${tokenA}`).send({}),
    ]);
    expect([start1.status, start2.status].sort((a, b) => a - b)).toEqual([201, 409]);
    const ucAId = (start1.status === 201 ? start1 : start2).body.data.userChallenge._id;

    const startB = await request(app).post(`/api/v1/challenges/${template._id}/start`).set('Authorization', `Bearer ${tokenB}`).send({});
    expect(startB.status).toBe(201);
    const ucBId = startB.body.data.userChallenge._id;

    // Concurrent contributions by userA (2 contributions) + userB (1 contribution)
    const [saveA1, saveA2, saveB1] = await Promise.all([
      request(app)
        .post('/api/v1/savings')
        .set('Authorization', `Bearer ${tokenA}`)
        .set('Idempotency-Key', '55555555-5555-4555-8555-555555555551')
        .send({ userChallengeId: ucAId, amount: '15.00' }),
      request(app)
        .post('/api/v1/savings')
        .set('Authorization', `Bearer ${tokenA}`)
        .set('Idempotency-Key', '55555555-5555-4555-8555-555555555552')
        .send({ userChallengeId: ucAId, amount: '15.00' }),
      request(app)
        .post('/api/v1/savings')
        .set('Authorization', `Bearer ${tokenB}`)
        .set('Idempotency-Key', '55555555-5555-4555-8555-555555555553')
        .send({ userChallengeId: ucBId, amount: '10.00' }),
    ]);

    expect(saveA1.status).toBe(201);
    expect(saveA2.status).toBe(201);
    expect(saveB1.status).toBe(201);

    const ucA = await UserChallenge.findById(ucAId);
    const ucB = await UserChallenge.findById(ucBId);
    expect(ucA.status).toBe('COMPLETED');
    expect(ucB.status).toBe('ACTIVE');

    const myA = await request(app).get(`/api/v1/my-challenges/${ucAId}`).set('Authorization', `Bearer ${tokenA}`);
    expect(myA.body.data.progress.totalSavedMinor).toBe(3000);
    expect(myA.body.data.progress.entryCount).toBe(2);

    const myB = await request(app).get(`/api/v1/my-challenges/${ucBId}`).set('Authorization', `Bearer ${tokenB}`);
    expect(myB.body.data.progress.totalSavedMinor).toBe(1000);
    expect(myB.body.data.progress.entryCount).toBe(1);

    // Exactly 1 FIRST_DEPOSIT award per user even under concurrent saves
    expect(await UserAchievement.countDocuments({ user: userA._id })).toBe(1);
    expect(await UserAchievement.countDocuments({ user: userB._id })).toBe(1);
  });

  test('6 & 7. concurrent and repeated savings corrections keep history intact and never double-create replacements', async () => {
    const { user, token } = await createTestUser('corrections');
    const challenge = await createActiveChallenge(user, { targetAmountMinor: 1000 });

    const created = await request(app)
      .post('/api/v1/savings')
      .set('Authorization', `Bearer ${token}`)
      .send({ userChallengeId: challenge._id.toString(), amount: '10.00' });
    expect(created.status).toBe(201);
    expect((await UserChallenge.findById(challenge._id)).status).toBe('COMPLETED');
    const entryId = created.body.data.entry._id;

    // Two simultaneous corrections without Idempotency-Key -> exactly 1 succeeds, 1 fails
    const [corrA, corrB] = await Promise.all([
      request(app)
        .post(`/api/v1/savings/${entryId}/corrections`)
        .set('Authorization', `Bearer ${token}`)
        .send({ amount: '4.00', reason: 'Entered wrong amount' }),
      request(app)
        .post(`/api/v1/savings/${entryId}/corrections`)
        .set('Authorization', `Bearer ${token}`)
        .send({ amount: '6.00', reason: 'Entered wrong amount' }),
    ]);

    const sorted = [corrA, corrB].sort((a, b) => a.status - b.status);
    expect(sorted[0].status).toBe(201);
    expect(sorted[1].status).toBe(422);

    const expectedMinor = sorted[0].body.data.entry.amountMinor;
    const originalDb = await SavingsEntry.findById(entryId);
    expect(originalDb.status).toBe('REVERSED');

    const activeEntries = await SavingsEntry.find({ userChallenge: challenge._id, status: 'ACTIVE' });
    expect(activeEntries).toHaveLength(1);
    expect(activeEntries[0].amountMinor).toBe(expectedMinor);
    expect(String(activeEntries[0].correctionOf)).toBe(entryId);

    // Downward correction transitions COMPLETED challenge back to ACTIVE
    const updatedChallenge = await UserChallenge.findById(challenge._id);
    expect(updatedChallenge.status).toBe('ACTIVE');

    // Repeated sequential correction on reversed entry is rejected
    const repeat = await request(app)
      .post(`/api/v1/savings/${entryId}/corrections`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: '5.00', reason: 'Second attempt' });
    expect(repeat.status).toBe(422);

    // Idempotent replay on correction key works without creating extra entries
    const replacementId = activeEntries[0]._id.toString();
    const corrKey = '66666666-6666-4666-8666-666666666666';
    const idempFirst = await request(app)
      .post(`/api/v1/savings/${replacementId}/corrections`)
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', corrKey)
      .send({ amount: '7.00', reason: 'Adjust to 7' });
    expect(idempFirst.status).toBe(201);

    const idempReplay = await request(app)
      .post(`/api/v1/savings/${replacementId}/corrections`)
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', corrKey)
      .send({ amount: '7.00', reason: 'Adjust to 7' });
    expect(idempReplay.status).toBe(200);
    expect(idempReplay.body.data.duplicate).toBe(true);
    expect(idempReplay.body.data.entry._id).toBe(idempFirst.body.data.entry._id);

    const idempMismatch = await request(app)
      .post(`/api/v1/savings/${replacementId}/corrections`)
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', corrKey)
      .send({ amount: '8.00', reason: 'Adjust to 8' });
    expect(idempMismatch.status).toBe(409);

    expect(await SavingsEntry.countDocuments({ userChallenge: challenge._id, status: 'ACTIVE' })).toBe(1);
    expect(await SavingsEntry.countDocuments({ userChallenge: challenge._id, status: 'REVERSED' })).toBe(2);
  });

  test('8. rolls back transaction completely when a downstream write fails during savings creation or correction', async () => {
    const { user, token } = await createTestUser('rollback');
    const challenge = await createActiveChallenge(user, { targetAmountMinor: 500 });
    const idemKey = '77777777-7777-4777-8777-777777777777';

    // Simulate failure during challenge lifecycle update after SavingsEntry.create inside transaction
    const spy = jest.spyOn(UserChallenge, 'findOneAndUpdate').mockRejectedValueOnce(new Error('Simulated DB write failure'));

    const failedCreate = await request(app)
      .post('/api/v1/savings')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', idemKey)
      .send({ userChallengeId: challenge._id.toString(), amount: '5.00' });
    expect(failedCreate.status).toBe(500);
    spy.mockRestore();

    // Transaction rolled back: zero SavingsEntry rows, challenge still ACTIVE, idempotency lock released
    expect(await SavingsEntry.countDocuments({ user: user._id })).toBe(0);
    expect((await UserChallenge.findById(challenge._id)).status).toBe('ACTIVE');
    expect(await IdempotencyRecord.countDocuments({ user: user._id })).toBe(0);

    // Retrying with the SAME key succeeds cleanly after failure
    const retryCreate = await request(app)
      .post('/api/v1/savings')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', idemKey)
      .send({ userChallengeId: challenge._id.toString(), amount: '5.00' });
    expect(retryCreate.status).toBe(201);
    expect(await SavingsEntry.countDocuments({ user: user._id })).toBe(1);

    // Simulate failure inside correction after SavingsEntry.findOneAndUpdate reversed original
    const entryId = retryCreate.body.data.entry._id;
    const createSpy = jest.spyOn(SavingsEntry, 'create').mockRejectedValueOnce(new Error('Simulated replacement insert failure'));
    const failedCorrection = await request(app)
      .post(`/api/v1/savings/${entryId}/corrections`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: '4.00', reason: 'Fix' });
    expect(failedCorrection.status).toBe(500);
    createSpy.mockRestore();

    // Original entry rolled back to ACTIVE!
    expect((await SavingsEntry.findById(entryId)).status).toBe('ACTIVE');
  });

  test('10. account deletion rolls back on failure, preserves shared other-user group records, and succeeds on retry', async () => {
    const { user: userA, token: tokenA } = await createTestUser('delete-a');
    const { user: userB, token: tokenB } = await createTestUser('delete-b');

    const ucA = await createActiveChallenge(userA);
    const ucB = await createActiveChallenge(userB);
    await SavingsEntry.create({ user: userA._id, userChallenge: ucA._id, amountMinor: 500, savedAt: new Date() });
    await SavingsEntry.create({ user: userB._id, userChallenge: ucB._id, amountMinor: 700, savedAt: new Date() });

    const ownedGroup = await Group.create({ name: 'A Group', owner: userA._id, privacy: 'PUBLIC' });
    const sharedGroup = await Group.create({ name: 'B Group', owner: userB._id, privacy: 'PUBLIC' });
    await GroupMember.create({ group: ownedGroup._id, user: userA._id, role: 'OWNER' });
    await GroupMember.create({ group: sharedGroup._id, user: userB._id, role: 'OWNER' });
    await GroupMember.create({ group: sharedGroup._id, user: userA._id, role: 'MEMBER' });
    await ChatMessage.create({ group: sharedGroup._id, user: userA._id, text: 'Hello from A' });
    await ChatMessage.create({ group: sharedGroup._id, user: userB._id, text: 'Hello from B' });

    // Simulate failure right at User.findByIdAndDelete inside transaction
    const deleteSpy = jest.spyOn(User, 'findByIdAndDelete').mockRejectedValueOnce(new Error('Simulated deletion failure'));
    const failedDelete = await request(app).delete('/api/v1/users/me').set('Authorization', `Bearer ${tokenA}`);
    expect(failedDelete.status).toBe(500);
    deleteSpy.mockRestore();

    // Everything for userA was rolled back intact
    expect(await User.findById(userA._id)).not.toBeNull();
    expect(await SavingsEntry.countDocuments({ user: userA._id })).toBe(1);
    expect(await Group.findById(ownedGroup._id)).not.toBeNull();

    // Retry succeeds cleanly
    const retryDelete = await request(app).delete('/api/v1/users/me').set('Authorization', `Bearer ${tokenA}`);
    expect(retryDelete.status).toBe(200);

    // UserA's personal data & owned group removed
    expect(await User.findById(userA._id)).toBeNull();
    expect(await SavingsEntry.countDocuments({ user: userA._id })).toBe(0);
    expect(await UserChallenge.countDocuments({ user: userA._id })).toBe(0);
    expect(await Group.findById(ownedGroup._id)).toBeNull();
    expect(await GroupMember.countDocuments({ user: userA._id })).toBe(0);

    // UserB's shared group, membership, message, and savings remain intact
    expect(await Group.findById(sharedGroup._id)).not.toBeNull();
    expect(await GroupMember.countDocuments({ group: sharedGroup._id, user: userB._id })).toBe(1);
    expect(await ChatMessage.countDocuments({ group: sharedGroup._id, user: userB._id })).toBe(1);
    expect(await SavingsEntry.countDocuments({ user: userB._id })).toBe(1);

    const bDash = await request(app).get('/api/v1/dashboard').set('Authorization', `Bearer ${tokenB}`);
    expect(bDash.status).toBe(200);
    expect(bDash.body.data.totalSavingsRecordedMinor).toBe(700);
  });

  test('11. rejects invalid financial amounts, unsupported currencies, and invalid dates', async () => {
    expect(moneyToMinor(Number.NaN)).toBeNull();
    expect(moneyToMinor(Number.POSITIVE_INFINITY)).toBeNull();
    expect(moneyToMinor(Number.NEGATIVE_INFINITY)).toBeNull();
    expect(moneyToMinor('1e5')).toBeNull();
    expect(moneyToMinor('0.00')).toBeNull();
    expect(moneyToMinor('-10.00')).toBeNull();
    expect(moneyToMinor('1.999')).toBeNull();

    const { user, token } = await createTestUser('validation');
    const challenge = await createActiveChallenge(user);

    for (const badAmount of ['0', '-5', '1.999', 'NaN', 'Infinity', 'abc', 0, -1]) {
      const res = await request(app)
        .post('/api/v1/savings')
        .set('Authorization', `Bearer ${token}`)
        .send({ userChallengeId: challenge._id.toString(), amount: badAmount });
      expect(res.status).toBe(422);
    }

    const badDate = await request(app)
      .post('/api/v1/savings')
      .set('Authorization', `Bearer ${token}`)
      .send({ userChallengeId: challenge._id.toString(), amount: '5.00', savedAt: '1999-01-01T00:00:00.000Z' });
    expect(badDate.status).toBe(422);

    const badCurrencyGoal = await request(app)
      .post('/api/v1/my-challenges/personal')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'USD Goal', targetAmount: '50.00', currency: 'USD' });
    expect(badCurrencyGoal.status).toBe(422);

    const badStatsQuery = await request(app)
      .get('/api/v1/dashboard/statistics')
      .query({ from: 'not-a-date' })
      .set('Authorization', `Bearer ${token}`);
    expect(badStatsQuery.status).toBe(422);
  });

  test('12. blocks unauthorized savings reads and corrections by another user', async () => {
    const { user: owner, token: ownerToken } = await createTestUser('owner');
    const { token: attackerToken } = await createTestUser('attacker');
    const challenge = await createActiveChallenge(owner);

    const created = await request(app)
      .post('/api/v1/savings')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ userChallengeId: challenge._id.toString(), amount: '20.00' });
    const entryId = created.body.data.entry._id;

    expect((await request(app).get(`/api/v1/savings/${entryId}`).set('Authorization', `Bearer ${attackerToken}`)).status).toBe(404);
    expect((await request(app)
      .post(`/api/v1/savings/${entryId}/corrections`)
      .set('Authorization', `Bearer ${attackerToken}`)
      .send({ amount: '1.00', reason: 'Malicious edit' })).status).toBe(404);
    expect((await request(app)
      .post('/api/v1/savings')
      .set('Authorization', `Bearer ${attackerToken}`)
      .send({ userChallengeId: challenge._id.toString(), amount: '1.00' })).status).toBe(404);

    const dbEntry = await SavingsEntry.findById(entryId);
    expect(dbEntry.status).toBe('ACTIVE');
    expect(dbEntry.amountMinor).toBe(2000);
  });

  test('13 & 14. supports legacy records without idempotency fields and clients not sending Idempotency-Key', async () => {
    const { user, token } = await createTestUser('legacy-compat');
    const challenge = await createActiveChallenge(user);

    // Existing record created before IdempotencyRecord existed (no idempotencyKey)
    const legacyNoKey = await SavingsEntry.create({
      user: user._id,
      userChallenge: challenge._id,
      amountMinor: 1000,
      savedAt: new Date(),
    });

    // Existing record created with idempotencyKey directly on SavingsEntry (no IdempotencyRecord)
    const legacyKey = '88888888-8888-4888-8888-888888888888';
    const legacyWithKey = await SavingsEntry.create({
      user: user._id,
      userChallenge: challenge._id,
      amountMinor: 1500,
      savedAt: new Date('2026-12-20T00:00:00.000Z'),
      idempotencyKey: legacyKey,
    });

    // Replay matching legacy key returns original entry without duplicating
    const legacyReplay = await request(app)
      .post('/api/v1/savings')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', legacyKey)
      .send({ userChallengeId: challenge._id.toString(), amount: '15.00', savedAt: '2026-12-20T00:00:00.000Z' });
    expect(legacyReplay.status).toBe(200);
    expect(legacyReplay.body.data.duplicate).toBe(true);
    expect(legacyReplay.body.data.entry._id).toBe(legacyWithKey._id.toString());

    // Reusing legacy key with mismatched payload returns 409
    const legacyMismatch = await request(app)
      .post('/api/v1/savings')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', legacyKey)
      .send({ userChallengeId: challenge._id.toString(), amount: '99.00', savedAt: '2026-12-20T00:00:00.000Z' });
    expect(legacyMismatch.status).toBe(409);

    // Client not sending Idempotency-Key at all still works normally
    const noKeyRes1 = await request(app)
      .post('/api/v1/savings')
      .set('Authorization', `Bearer ${token}`)
      .send({ userChallengeId: challenge._id.toString(), amount: '5.00' });
    const noKeyRes2 = await request(app)
      .post('/api/v1/savings')
      .set('Authorization', `Bearer ${token}`)
      .send({ userChallengeId: challenge._id.toString(), amount: '5.00' });
    expect(noKeyRes1.status).toBe(201);
    expect(noKeyRes2.status).toBe(201);

    // Correcting legacy record without IdempotencyRecord works
    const correctLegacy = await request(app)
      .post(`/api/v1/savings/${legacyNoKey._id}/corrections`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: '12.00', reason: 'Legacy adjustment' });
    expect(correctLegacy.status).toBe(201);

    // Total = 1200 (corrected legacy) + 1500 (legacyWithKey) + 500 + 500 = 3700
    const summary = await request(app).get('/api/v1/users/me/summary').set('Authorization', `Bearer ${token}`);
    expect(summary.body.data.totalRecordedMinor).toBe(3700);

    // Non-destructive integrity script reports clean DB
    const integrity = await inspectFinancialIntegrity({ syncSafeIndexes: false });
    expect(integrity.ok).toBe(true);
    expect(integrity.hasUniqueConflicts).toBe(false);
  });
});
