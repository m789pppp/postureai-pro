/**
 * Wall-clock time in Cairo for a given instant.
 *
 * Egypt switches between UTC+2 (winter) and UTC+3 (summer daylight saving),
 * so a fixed "+3 hours" puts every reminder an hour late from November to
 * April. Intl with the Africa/Cairo zone follows the real rule.
 *
 * Returns { hhmm: "09:00", hour: 9, weekday: 0..6 (0 = Sunday) }.
 */
const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function cairoClock(date = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Cairo",
      hourCycle: "h23",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).formatToParts(date).map(p => [p.type, p.value])
  );
  const hour = Number(parts.hour);
  return { hhmm: `${parts.hour}:${parts.minute}`, hour, weekday: WEEKDAYS[parts.weekday] };
}
