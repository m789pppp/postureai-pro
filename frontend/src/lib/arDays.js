/**
 * Arabic count of days with the right noun form: "يوم واحد", "يومين",
 * "3 أيام" (3 to 10), "11 يوم" (11 and up). The app wrote "3 يوم" and
 * "4 يوم كمان", which reads as a mistake.
 */
export function arDays(n) {
  const v = Math.round(Number(n) || 0);
  if (v === 1) return "يوم واحد";
  if (v === 2) return "يومين";
  if (v >= 3 && v <= 10) return `${v} أيام`;
  return `${v} يوم`;
}
