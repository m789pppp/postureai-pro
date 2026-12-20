# Privacy rights: what the law asks and what Posmoz does

Checked 20 December 2026 against Egypt's Personal Data Protection Law No. 151 of 2020,
its Executive Regulations (in force November 2025), and the GDPR for users outside Egypt.
The user-facing text is in `frontend/src/lib/legalDocs.js`.

## Rights of the data subject (Law 151/2020, art. 2)

| Right | Where the user does it | Status |
|---|---|---|
| Know what is held and get a copy | Settings > Privacy & your data > Download my data (`/api/user/export`) | Done. Symptom logs, calibration, reports, AI insights, notifications and payments were missing from the export; added 20 Dec 2026 |
| Withdraw consent | Camera and health data: Settings > Privacy. Statistics cookies: same tab (switch). Marketing email: same tab (switch) | Done. Cookies and marketing could not be changed after sign-up before 20 Dec 2026 |
| Correct or update | Name and profession in Settings > Profile. Email and anything else by email | Done |
| Erase | Delete account (`/api/account/delete`), delete one session in My sessions | Done. Symptom logs were left behind on deletion; fixed 20 Dec 2026 |
| Limit processing / object | Cookie and marketing switches; AI features run only when the user opens them | Done |
| Be told of a breach | Process below | Process only |
| Answer time | Policy promises 6 working days, free (art. 2 allows a fee; Posmoz charges none) | Done |

## Sensitive data and transfers

- Posture results and the symptom log are health data, which the law treats as sensitive
  (art. 1, art. 12): explicit consent is required. The camera consent dialog now names
  health data and storage outside Egypt; `CAMERA_VERSION` was bumped to 2026-12-20 so every
  user is asked once more.
- Storage is outside Egypt (Firebase, Vercel `iad1`, Gemini, Groq): art. 14-15 require
  explicit consent, which the same dialog collects.

## Breach response (art. 7)

1. Contain the breach and record what happened, when, and which users are affected.
2. Notify the Personal Data Protection Center within 72 hours of becoming aware.
3. Tell affected users within 3 working days of notifying the Center.
4. Keep a written record of the breach and the actions taken.

## Steps that are the owner's, not the code's

- **PDPC licence.** Processing sensitive data and transferring data abroad need a licence
  or permit from the Personal Data Protection Center (art. 12, 14). The one-year grace
  period after the Executive Regulations ended on 1 November 2026. Up to 100,000 records
  are exempt from licence fees.
- **DPO.** A natural person running the service is not required to appoint a data
  protection officer; a company would be.
- **Legal entity.** Posmoz is not a registered company, so in law the person running it is
  the controller. Registering a company changes the policy's "who we are" line.
