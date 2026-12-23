import fs from 'node:fs';

export function todayIn(timezone, date = new Date()) {
  return date.toLocaleDateString('en-CA', { timeZone: timezone }); // YYYY-MM-DD
}

/** Reads the events file on every call, so editing it needs no restart. */
export function upcomingEvents(file, timezone, date = new Date()) {
  let all = [];
  try {
    all = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return [];
  }
  const today = todayIn(timezone, date);
  return all
    .filter((e) => e && typeof e.date === 'string' && e.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 5);
}
