export function moneyToMinor(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null;
    value = String(value);
  } else if (typeof value === 'string') {
    value = value.trim();
  } else {
    return null;
  }

  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fractional = ''] = value.split('.');
  const minor = Number(whole) * 100 + Number((fractional + '00').slice(0, 2));
  return Number.isSafeInteger(minor) && minor > 0 ? minor : null;
}

export function minorToMoney(minor) { return (minor / 100).toFixed(2); }
