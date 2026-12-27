import mongoose from 'mongoose';

const groupSchema = new mongoose.Schema({
  name: { type: String, required: true, maxlength: 100 },
  description: { type: String, maxlength: 1000 },
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  privacy: { type: String, enum: ['PUBLIC', 'PRIVATE', 'INVITE_ONLY'], default: 'INVITE_ONLY' },
  memberSavingsVisible: { type: Boolean, default: false },
}, { timestamps: true });

const groupMemberSchema = new mongoose.Schema({
  group: { type: mongoose.Schema.Types.ObjectId, ref: 'Group', required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  role: { type: String, enum: ['OWNER', 'MEMBER'], default: 'MEMBER' },
}, { timestamps: true });

groupMemberSchema.index({ group: 1, user: 1 }, { unique: true });

export const Group = mongoose.model('Group', groupSchema);
export const GroupMember = mongoose.model('GroupMember', groupMemberSchema);
