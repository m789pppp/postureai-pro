# Posmoz individual plans

Decided 19 Dec 2026. Prices and features live in `frontend/src/lib/plans.js`;
`backend/tests/test_pricing_consistency.py` keeps the server tables and the
Kashier handler on the same numbers.

| Plan  | Egypt (EGP / month) | Outside Egypt (USD / month) | Year |
|-------|--------------------:|----------------------------:|------|
| Basic | 149                 | 5.99                        | 10 months |
| Pro   | 249                 | 9.99                        | 10 months |
| Elite | 399                 | 14.99                       | 10 months |

Raised the same day from 79 / 149 / 249 EGP and $3.99 / $7.99 / $12.99: the
founder judged 79 EGP too cheap for a health tool, and wants the price to read
as premium while staying reasonable. This is a Posmoz pricing decision, not a
figure from a study.

## Market references (read 19 Dec 2026)

- One physiotherapy visit in Cairo: examination fees on Vezeeta's first page of
  physiotherapists run 250 to 690 EGP, median 400 EGP
  (vezeeta.com/en/doctor/physiotherapy-and-sport-injuries/cairo). Elite costs
  less a month than one visit.
- Netflix Egypt: Basic 110, Standard 190, Premium 270 EGP a month
  (help.netflix.com/en/node/24926/EG). Pro sits between Standard and Premium.
- Spotify Premium Egypt: Individual 79 EGP a month (spotify.com/eg-en/premium).
- Posture Pal (AirPods motion sensors): $6.99 a month (App Store listing).
- Zen Posture (iPhone): in-app subscriptions from $3.99 to $8.99 a month
  (App Store listing).
- SitApp, webcam posture monitoring: Pro $3.99 a month (Capterra listing).

## What each plan includes

- Basic: live sessions with alerts (sound and notifications, also while you
  work in another window), setup guide and camera checks, history and
  analytics, a PDF report per session, Symptom log, Posmoz Coach 10 messages a
  month.
- Pro: Basic plus Side check (neck angle from a side photo), compare sessions,
  the voice coach, AI analysis, progress and comparison PDFs, the
  physiotherapist report, one partner account, Coach 30 messages a month.
- Elite: Pro plus AI forecast, the Posture DNA report, shareable report links,
  Coach with no monthly limit.

Company plans (Starter, Growth, Enterprise) are unchanged; company sign-up is
still closed.
