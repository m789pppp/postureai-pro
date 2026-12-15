"""
If auth/middleware.py fails to import, protected routes must refuse, not open.

backend.py's ImportError branch used to define `require_auth(f): return f`
(and the same for admin, HR and tier), so one broken import made every
protected route public. These tests pin the replacement.
"""
import os
import re
import sys

from flask import Flask

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from auth.unavailable import closed, closed_tier  # noqa: E402


def _client():
    app = Flask(__name__)
    called = []

    @app.route("/admin")
    @closed
    def admin():
        called.append("admin")
        return "secret"

    @app.route("/pro")
    @closed_tier("professional", "elite")
    def pro():
        called.append("pro")
        return "secret"

    return app.test_client(), called


def test_closed_route_answers_503_and_never_runs_the_view():
    client, called = _client()
    r = client.get("/admin")
    assert r.status_code == 503
    assert r.get_json()["code"] == "auth_unavailable"
    assert called == []


def test_closed_tier_route_answers_503_and_never_runs_the_view():
    client, called = _client()
    r = client.get("/pro", headers={"Authorization": "Bearer anything"})
    assert r.status_code == 503
    assert called == []


def test_backend_import_fallback_does_not_pass_views_through():
    src = open(os.path.join(ROOT, "backend.py"), encoding="utf-8").read()
    branch = src.split("except ImportError as _e:", 1)[1].split("try:", 1)[0]
    for name in ("require_auth", "require_admin", "require_hr"):
        assert not re.search(rf"def {name}\(f\):\s*return f", branch), name
        assert re.search(rf"{name}\s*=\s*_auth_closed\b", branch), name
    assert re.search(r"require_tier\s*=\s*_auth_closed_tier\b", branch)
