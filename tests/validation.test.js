import { groupMessageQuerySchema, groupSchema, registerSchema, savingsSchema } from '../src/validators/schemas.js';
import { ChatMessage } from '../src/models/ChatMessage.js';
import mongoose from 'mongoose';
describe('request validation', () => {
  test('accepts a valid Zambian registration', () => expect(registerSchema.safeParse({ body: { fullName: 'Chanda Mwila', email: 'CHANDA@example.com', phone: '0971234567', password: 'SecurePass1', termsAccepted: true } }).success).toBe(true));
  test('rejects an unaccepted terms agreement', () => expect(registerSchema.safeParse({ body: { fullName: 'Chanda Mwila', email: 'chanda@example.com', phone: '0971234567', password: 'SecurePass1', termsAccepted: false } }).success).toBe(false));
  test('requires a challenge for savings records', () => expect(savingsSchema.safeParse({ body: { amount: '5.00' } }).success).toBe(false));
  test('accepts public groups and rejects invalid group privacy', () => {
    const body = { name: 'Community', privacy: 'PUBLIC' };
    expect(groupSchema.safeParse({ body }).success).toBe(true);
    expect(groupSchema.safeParse({ body: { ...body, privacy: 'OPEN' } }).success).toBe(false);
  });
  test('validates group chat history identifiers and bounds', () => {
    expect(groupMessageQuerySchema.safeParse({ params: { id: '65f000000000000000000000' }, query: { limit: '100' } }).success).toBe(true);
    expect(groupMessageQuerySchema.safeParse({ params: { id: 'not-an-id' }, query: {} }).success).toBe(false);
    expect(groupMessageQuerySchema.safeParse({ params: { id: '65f000000000000000000000' }, query: { limit: '101' } }).success).toBe(false);
  });
  test('trims chat messages and rejects messages over the limit', async () => {
    const fields = { group: new mongoose.Types.ObjectId(), user: new mongoose.Types.ObjectId() };
    const message = new ChatMessage({ ...fields, text: '  Hello group  ' });
    await message.validate();
    expect(message.text).toBe('Hello group');
    await expect(new ChatMessage({ ...fields, text: 'x'.repeat(2001) }).validate()).rejects.toThrow();
  });
});
