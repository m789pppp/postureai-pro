# Posmoz individual plans

Decided 19 Dec 2026. Prices and features live in `frontend/src/lib/plans.js`;
`backend/tests/test_pricing_consistency.py` keeps the server tables and the
Kashier handler on the same numbers.

| Plan  | Egypt (EGP / month) | Outside Egypt (USD / month) | Year |
|-------|--------------------:|----------------------------:|------|
| Basic | 79                  | 3.99                        | 10 months |
| Pro   | 149                 | 7.99                        | 10 months |
| Elite | 249                 | 12.99                       | 10 months |

## Market references (read 19 Dec 2026)

- Netflix Egypt: Basic 110, Standard 190, Premium 270 EGP a month
  (help.netflix.com/en/node/24926/EG).
- Spotify Premium Egypt: Individual 79 EGP a month after the intro offer,
  Duo 109, Family 139, Student 39 (spotify.com/eg-en/premium).
- SitApp, webcam posture monitoring for Mac, Windows and Linux: free for one
  hour a day, Pro $3.99 a month, lifetime $89.99 (Capterra listing).
- Posture Pal (AirPods motion sensors): $6.99 a month, $24.99 a year,
  $19.99 one-time Pro (App Store listing).
- Zen Posture (iPhone): in-app subscriptions from $3.99 to $8.99 a month
  (App Store listing).

The previous prices (199 / 399 / 699 EGP, $9.99 / $19.99 / $39.99) put Basic
above Netflix Standard in Egypt and Basic at 2.5 times the closest webcam
competitor abroad, for a product whose accuracy is still being validated.
The new Basic matches Spotify Individual in Egypt and SitApp Pro abroad.
This is a Posmoz pricing decision, not a figure from a study.

## What each plan includes

- Basic: live sessions with alerts, setup guide and camera checks, history and
  analytics, a PDF report per session, Posmoz Coach 10 messages a month.
- Pro: Basic plus Side check (neck angle from a side photo), compare sessions,
  progress and comparison PDFs, the physiotherapist report, one partner
  account, Coach 30 messages a month.
- Elite: Pro plus the Posture DNA report, the voice coach, shareable report
  links, Coach with no monthly limit.

Company plans (Starter, Growth, Enterprise) are unchanged; company sign-up is
still closed.
