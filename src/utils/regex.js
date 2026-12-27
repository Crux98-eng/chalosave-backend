export function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function safeSearchRegex(value, maxLength = 100) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return new RegExp(escapeRegex(trimmed.slice(0, maxLength)), 'i');
}
