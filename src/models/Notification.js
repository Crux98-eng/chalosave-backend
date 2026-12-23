import mongoose from 'mongoose';
const notificationSchema = new mongoose.Schema({ user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true }, type: { type: String, required: true }, title: String, body: String, data: mongoose.Schema.Types.Mixed, readAt: Date, dedupeKey: String }, { timestamps: true });
notificationSchema.index({ user: 1, dedupeKey: 1 }, { unique: true, sparse: true });
export const Notification = mongoose.model('Notification', notificationSchema);
