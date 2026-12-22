// Which currency to show a person: Egyptian pounds for someone in Egypt, US
// dollars for everyone else. Language is not the test: an Egyptian reading the
// app in English pays in pounds (owner's report, 22 Dec 2026, where the
// "trial is over" screen showed $9.99 to him in Cairo).
//
// In order: the visitor's own choice this session, the country the landing
// page looked up from the IP (cached in sessionStorage), the device time zone,
// an Egyptian phone number on the profile, then the language.
export function isEgyptVisitor({ isAr = false, profile = null } = {}) {
  try {
    const o = sessionStorage.getItem("posmoz_currency_override");
    if (o === "EGP") return true;
    if (o === "USD") return false;
  } catch { /* storage blocked */ }
  try {
    const c = sessionStorage.getItem("posmoz_geo_country");
    if (c) return c === "EG";
  } catch { /* storage blocked */ }
  try {
    if (Intl.DateTimeFormat().resolvedOptions().timeZone === "Africa/Cairo") return true;
  } catch { /* no Intl */ }
  const phone = String(profile?.phone || profile?.phoneNumber || "").replace(/[\s-]/g, "");
  if (/^(\+20|0020|01[0125]\d{8}$)/.test(phone)) return true;
  if (String(profile?.country || "").toUpperCase() === "EG") return true;
  return !!isAr;
}
