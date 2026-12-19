"""Individual plan prices must be the same everywhere they are written.

frontend/src/lib/plans.js is where the prices are decided; the server tables
(config/pricing.py, the fallback copy in backend.py) and the Kashier handler
charge them, so a drift means someone is charged a price the page never showed.
"""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PLANS_JS = (ROOT / "frontend/src/lib/plans.js").read_text(encoding="utf-8")


def plans_js_prices():
    out = {}
    for tier in ("basic", "professional", "elite"):
        m = re.search(tier + r":\s*\{\s*egp_monthly:\s*([\d.]+),\s*egp_yearly:\s*([\d.]+),\s*usd_monthly:\s*([\d.]+),\s*usd_yearly:\s*([\d.]+)", PLANS_JS)
        assert m, f"{tier} not found in plans.js"
        out[tier] = tuple(float(x) for x in m.groups())
    return out


def cents(x):
    return int(round(x * 100))


def test_config_pricing_matches_plans_js():
    from config.pricing import PAYMOB_PRICES_EGP, STRIPE_PRICES_USD
    for tier, (em, ey, um, uy) in plans_js_prices().items():
        assert PAYMOB_PRICES_EGP[(tier, "monthly")] == cents(em)
        assert PAYMOB_PRICES_EGP[(tier, "yearly")] == cents(ey)
        assert STRIPE_PRICES_USD[(tier, "monthly")] == cents(um)
        assert STRIPE_PRICES_USD[(tier, "yearly")] == cents(uy)


def test_backend_fallback_matches_plans_js():
    src = (ROOT / "backend/backend.py").read_text(encoding="utf-8")
    for tier, (em, ey, um, uy) in plans_js_prices().items():
        assert re.search(rf'"{tier}":\s*\{{"monthly":\s*{cents(em)},\s*"yearly":\s*{cents(ey)}\}}', src), f"PayMob fallback {tier}"
        assert re.search(rf'"{tier}":\s*\{{"monthly":\s*{cents(um)},\s*"yearly":\s*{cents(uy)}\}}', src), f"Stripe fallback {tier}"


def test_kashier_handler_matches_plans_js():
    src = (ROOT / "api/_handlers/kashier/create-order.js").read_text(encoding="utf-8")
    names = {"basic": "basic", "professional": "pro", "elite": "elite"}
    for tier, (em, ey, _um, _uy) in plans_js_prices().items():
        assert re.search(rf"{names[tier]}:\s*\{{\s*monthly:\s*{int(em)},\s*yearly:\s*{int(ey)}\s*\}}", src), f"Kashier {tier}"


def test_yearly_is_ten_months():
    for tier, (em, ey, um, uy) in plans_js_prices().items():
        assert ey == em * 10, tier
        assert abs(uy - (um * 10 + 0.09)) < 0.011 or abs(uy - um * 10) < 0.011, tier
