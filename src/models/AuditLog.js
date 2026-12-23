import mongoose from 'mongoose';
const auditLogSchema = new mongoose.Schema({ user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, eventType: { type: String, required: true, index: true }, description: String, resourceType: String, resourceId: String, requestId: String, ip: String, userAgent: String, success: { type: Boolean, default: true }, metadata: mongoose.Schema.Types.Mixed }, { timestamps: true });
auditLogSchema.index({ createdAt: -1, eventType: 1 });
export const AuditLog = mongoose.model('AuditLog', auditLogSchema);
