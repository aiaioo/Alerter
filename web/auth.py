"""Accounts: sign-up, sign-in, sign-out and sessions. People are identified by
email address, with the same rules, names and tables as Medical Safety's auth.py,
so that code can be shared between the two.

A signed-in browser holds a random token in an HttpOnly cookie, and the browser
extension holds one of its own. The server keeps only each token's SHA-256."""

from __future__ import annotations

import hashlib
import re
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from flask import Blueprint, current_app, redirect, render_template, request, url_for
from werkzeug.security import check_password_hash, generate_password_hash

from db import db, one

SESSION_COOKIE = "mc_session"
SESSION_LIFETIME = timedelta(days=90)
EXTENSION_LIFETIME = timedelta(days=365)
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
EMAIL_MAX_CHARS = 254
PASSWORD_MIN_CHARS = 8
PASSWORD_MAX_CHARS = 1024

bp = Blueprint("auth", __name__)


def normalize_email(email: str) -> str:
    return (email or "").strip().lower()


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


@dataclass(frozen=True)
class User:
    id: int
    email: str
    password_hash: str

    @staticmethod
    def hash_password(password: str) -> str:
        return generate_password_hash(password)

    def check_password(self, password: str) -> bool:
        return check_password_hash(self.password_hash, password)

    @classmethod
    def register(cls, email: str, password: str) -> User | None:
        """The new user, or None if that email is already registered."""
        row = one("INSERT INTO users (email, password_hash) VALUES (%s, %s) "
                  "ON CONFLICT DO NOTHING RETURNING id, email, password_hash",
                  normalize_email(email), cls.hash_password(password))
        return row and cls(*row)

    @classmethod
    def authenticate(cls, email: str, password: str) -> User | None:
        row = one("SELECT id, email, password_hash FROM users WHERE lower(email) = %s", normalize_email(email))
        if row is None:
            # Spend the time a real check would, so that timing doesn't reveal
            # which emails are registered.
            check_password_hash(_DUMMY_PASSWORD_HASH, password)
            return None
        user = cls(*row)
        return user if user.check_password(password) else None


_DUMMY_PASSWORD_HASH = User.hash_password(secrets.token_urlsafe(16))


def create_session(user_id: int, lifetime: timedelta = SESSION_LIFETIME) -> str:
    token = secrets.token_urlsafe(32)
    db().execute("DELETE FROM user_sessions WHERE user_id = %s AND expires_at <= now()", (user_id,))
    db().execute("INSERT INTO user_sessions (token_hash, user_id, expires_at) VALUES (%s, %s, %s)",
                 (_hash_token(token), user_id, datetime.now(timezone.utc) + lifetime))
    return token


def current_user() -> User | None:
    """Who is signed in: by the extension's token, or else by the cookie."""
    header = request.headers.get("Authorization", "")
    token = header[7:] if header.startswith("Bearer ") else request.cookies.get(SESSION_COOKIE)
    if not token:
        return None
    row = one("SELECT u.id, u.email, u.password_hash FROM user_sessions s JOIN users u ON u.id = s.user_id "
              "WHERE s.token_hash = %s AND s.expires_at > now()", _hash_token(token))
    return row and User(*row)


def _cookie_options():
    return {"httponly": True, "samesite": "Lax", "secure": current_app.config["SESSION_COOKIE_SECURE"]}


def _start_session(user: User, next_url: str):
    response = redirect(next_url)
    response.set_cookie(SESSION_COOKIE, create_session(user.id), max_age=SESSION_LIFETIME, **_cookie_options())
    return response


def end_session(next_url: str):
    token = request.cookies.get(SESSION_COOKIE)
    if token:
        db().execute("DELETE FROM user_sessions WHERE token_hash = %s", (_hash_token(token),))
    response = redirect(next_url)
    response.delete_cookie(SESSION_COOKIE, **_cookie_options())
    return response


def _safe_next(raw: str | None) -> str:
    """Only ever a path on this site, never an address someone else supplied."""
    if raw and raw.startswith("/") and not raw.startswith("//") and "\\" not in raw and raw.isprintable():
        return raw
    return url_for("plan")


def _render(mode: str, error: str = "", status: int = 200):
    return render_template("auth.html", mode=mode, error=error, email=normalize_email(request.form.get("email")),
                           next=_safe_next(request.values.get("next"))), status


@bp.route("/signup", methods=["GET", "POST"])
def signup():
    if request.method == "GET":
        return _render("signup")
    email = normalize_email(request.form.get("email"))
    password = request.form.get("password") or ""
    if not EMAIL_RE.match(email) or len(email) > EMAIL_MAX_CHARS:
        return _render("signup", "Please enter a valid email address.", 400)
    if len(password) < PASSWORD_MIN_CHARS:
        return _render("signup", f"Your password must be at least {PASSWORD_MIN_CHARS} characters long.", 400)
    if len(password) > PASSWORD_MAX_CHARS:
        return _render("signup", "That password is too long.", 400)
    if password != (request.form.get("confirm") or ""):
        return _render("signup", "The two passwords don't match.", 400)
    user = User.register(email, password)
    if user is None:
        return _render("signup", "An account with that email already exists. Sign in instead.", 409)
    return _start_session(user, _safe_next(request.values.get("next")))


@bp.route("/signin", methods=["GET", "POST"])
def signin():
    if request.method == "GET":
        return _render("signin")
    password = (request.form.get("password") or "")[:PASSWORD_MAX_CHARS]
    user = User.authenticate(request.form.get("email"), password)
    if user is None:
        return _render("signin", "Incorrect email or password.", 401)
    return _start_session(user, _safe_next(request.values.get("next")))


@bp.route("/signout", methods=["POST"])
def signout():
    return end_session(url_for("auth.signin"))
