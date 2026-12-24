const UNITS = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

export function parseDuration(input) {
  if (!input) return null;
  const match = /^(\d+)([smhd])$/i.exec(input.trim());
  if (!match) return null;
  const value = Number(match[1]);
  const unit = match[2].toLowerCase();
  const ms = value * UNITS[unit];
  if (!ms || ms > 28 * 86_400_000) return null;
  return { ms, label: `${value}${unit}` };
}