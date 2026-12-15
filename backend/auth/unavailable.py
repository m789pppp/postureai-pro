"""
What the protected routes do when auth/middleware.py cannot be imported.

backend.py used to swap in no-op decorators here (`def require_auth(f):
return f`), so a broken import — a missing dependency, a syntax error in
middleware.py — silently opened every admin, HR and tier-gated route to
anyone, with no token checked. Failing closed costs an outage on those
routes; failing open costs the data behind them. These decorators answer
503 instead and never call the wrapped view.

Only Flask is imported, so this module loads even when the middleware's own
dependencies (firebase_admin, etc.) are what failed.
"""
from functools import wraps

from flask import jsonify


def closed(f):
    """Refuse the request: sign-in cannot be checked, so nothing is served."""
    @wraps(f)
    def _refuse(*args, **kwargs):
        return jsonify({
            "error": "Sign-in is unavailable right now. Please try again shortly.",
            "code": "auth_unavailable",
        }), 503
    return _refuse


def closed_tier(*_tiers):
    """Same as `closed`, for the `@require_tier(...)` factory form."""
    return closed
