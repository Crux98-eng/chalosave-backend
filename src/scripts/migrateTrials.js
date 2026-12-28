import { pathToFileURL } from 'node:url';
import { connectDatabase, disconnectDatabase } from '../config/database.js';
import { User } from '../models/User.js';
import { createTrial } from '../services/access.service.js';

const uninitializedFilter = {
  'trial.startedAt': { $exists: false },
  'trial.endsAt': { $exists: false },
};
const incompleteFilter = {
  $or: [
    { 'trial.startedAt': { $exists: false }, 'trial.endsAt': { $exists: true } },
    { 'trial.startedAt': { $exists: true }, 'trial.endsAt': { $exists: false } },
  ],
};

export async function initializeLegacyTrials({ apply = false, now = new Date() } = {}) {
  const [wouldUpdate, incomplete] = await Promise.all([
    User.countDocuments(uninitializedFilter),
    User.countDocuments(incompleteFilter),
  ]);
  const report = { wouldUpdate, updated: 0, incomplete };
  if (!apply || wouldUpdate === 0) return report;

  const result = await User.updateMany(uninitializedFilter, { $set: { trial: createTrial(now) } });
  report.updated = result.modifiedCount;
  return report;
}

async function main() {
  const apply = process.argv.includes('--apply');
  const confirmed = process.argv.includes('--confirm');
  if (apply && !confirmed) {
    throw new Error('Applying the trial migration requires both --apply and --confirm.');
  }

  await connectDatabase();
  try {
    const report = await initializeLegacyTrials({ apply });
    console.log(JSON.stringify({ mode: apply ? 'applied' : 'dry-run', ...report }, null, 2));
    if (report.incomplete > 0) {
      console.warn(`${report.incomplete} users have partial trial data and were left unchanged for manual review.`);
    }
  } finally {
    await disconnectDatabase();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
