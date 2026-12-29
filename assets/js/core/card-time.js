// Normalize only complete dates. Do not guess missing month/day or change a supplied time zone.
export function parseCardTime(input) {
  const raw = typeof input === 'string' ? input.trim() : '';
  const m = raw.match(/^(\d{3,4})([-./])(\d{1,2})\2(\d{1,2})([T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i);
  const invalid = () => Error('卡片時間請填有效日期，例如 2026-01-20 或 112.1.20；可加 HH:mm[:ss] 及時區。');
  if (!m || +m[1] === 0) throw invalid();
  const year = +m[1] + (m[1].length === 3 ? 1911 : 0);
  const month = +m[3], day = +m[4];
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12 || day < 1 || day > days[month - 1] ||
      +(m[6] || 0) >= 24 || +(m[7] || 0) >= 60 || +(m[8] || 0) >= 60) throw invalid();
  const pad = (n, width = 2) => String(n).padStart(width, '0');
  const value = [pad(year, 4), pad(month), pad(day)].join('-') + (m[5] || '');
  // Preserve the existing candidate convention: date-only means local midnight.
  const stamp = Date.parse(m[5] ? value.replace(' ', 'T') : value + 'T00:00:00');
  if (!Number.isFinite(stamp)) throw invalid();
  return {value, stamp};
}
