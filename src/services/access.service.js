export const TRIAL_DURATION_MS = 72 * 60 * 60 * 1000;

export function createTrial(startedAt = new Date()) {
  const start = new Date(startedAt);
  return { startedAt: start, endsAt: new Date(start.getTime() + TRIAL_DURATION_MS) };
}

function isDate(value) {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

export function evaluateAccess(user, now = new Date()) {
  const trial = user.trial;
  const trialStartedAt = trial?.startedAt;
  const trialEndsAt = trial?.endsAt;
  const subscription = user.subscriptionEntitlement;
  const subscriptionActive = subscription
    && isDate(subscription.verifiedAt)
    && isDate(subscription.startsAt)
    && isDate(subscription.endsAt)
    && subscription.startsAt <= now
    && subscription.endsAt > now;
  let status = 'no_entitlement';

  if (subscriptionActive) {
    status = 'subscription_active';
  } else if (
    isDate(trialStartedAt)
    && isDate(trialEndsAt)
    && trialStartedAt <= now
    && trialEndsAt > now
  ) {
    status = 'trial_active';
  } else if (isDate(trialEndsAt) && trialEndsAt <= now) {
    status = 'trial_expired';
  }

  return {
    status,
    mode: status === 'trial_active' || status === 'subscription_active' ? 'full_access' : 'read_only',
    trial: isDate(trialStartedAt) && isDate(trialEndsAt)
      ? { startedAt: trialStartedAt, endsAt: trialEndsAt }
      : null,
    subscription: subscriptionActive
      ? { planId: subscription.planId, startsAt: subscription.startsAt, endsAt: subscription.endsAt }
      : null,
    serverTime: now,
  };
}

export function writeAccessError(user, now = new Date()) {
  const access = evaluateAccess(user, now);
  if (access.mode === 'full_access') return null;

  const error = new Error(
    access.status === 'trial_expired'
      ? 'Your free trial has expired. Your account is now in read-only mode.'
      : 'Your account is in read-only mode because it has no active entitlement.',
  );
  error.statusCode = 403;
  error.code = access.status === 'trial_expired' ? 'TRIAL_EXPIRED' : 'ACCESS_READ_ONLY';
  error.access = access;
  return error;
}
