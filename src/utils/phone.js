export const ZAMBIAN_PHONE_REGEX = /^(?:\+260|260|0)((?:95|96|97|76|77)\d{7})$/;

export function normalizeZambianPhone(value) {
  if (typeof value !== 'string') return null;
  const match = ZAMBIAN_PHONE_REGEX.exec(value.trim());
  return match ? `+260${match[1]}` : null;
}

export function zambianPhoneVariants(value) {
  const normalized = normalizeZambianPhone(value);
  if (!normalized) return [];
  const subscriber = normalized.slice(4);
  return [`+260${subscriber}`, `260${subscriber}`, `0${subscriber}`];
}
