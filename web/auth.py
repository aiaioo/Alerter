"""Accounts: sign-up, sign-in, sign-out and sessions. People are identified by
email address, with the same rules, names and tables as Medical Safety's auth.py,
so that code can be shared between the two.

A signed-in browser holds a random token in an HttpOnly cookie, and the browser
extension holds one of its own. The server keeps only each token's SHA-256."""

from __future__ import annotations

import base64
import hashlib
import hmac
import re
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from captcha.image import ImageCaptcha
from flask import Blueprint, current_app, redirect, render_template, request, url_for
from werkzeug.security import check_password_hash, generate_password_hash

import mailer
from db import db, one

SESSION_COOKIE = "mc_session"
SESSION_LIFETIME = timedelta(days=90)
EXTENSION_LIFETIME = timedelta(days=365)
RESET_TOKEN_LIFETIME = timedelta(hours=1)
RESET_EMAILS_PER_HOUR = 3  # So the form can't be used to flood an inbox.
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
EMAIL_MAX_CHARS = 254
PASSWORD_MIN_CHARS = 8
PASSWORD_MAX_CHARS = 1024

# The "are you human?" image on the sign-up form, as Medical Safety makes it.
CAPTCHA_LIFETIME = timedelta(minutes=10)
CAPTCHA_LENGTH = 5
CAPTCHA_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # No 0/O or 1/I: easy to confuse.

bp = Blueprint("auth", __name__)
_captcha_image = ImageCaptcha(width=200, height=70)


def new_captcha() -> dict:
    """A fresh challenge, {"id", "image"}. The answer stays on the server."""
    answer = "".join(secrets.choice(CAPTCHA_ALPHABET) for _ in range(CAPTCHA_LENGTH))
    captcha_id = secrets.token_urlsafe(16)
    db().execute("DELETE FROM signup_captchas WHERE expires_at <= now()")
    db().execute("INSERT INTO signup_captchas (id, answer, expires_at) VALUES (%s, %s, %s)",
                 (captcha_id, answer, datetime.now(timezone.utc) + CAPTCHA_LIFETIME))
    png = _captcha_image.generate(answer).getvalue()
    return {"id": captcha_id, "image": "data:image/png;base64," + base64.b64encode(png).decode("ascii")}


def captcha_passed(captcha_id: str, attempt: str) -> bool:
    """Checks a challenge and uses it up."""
    row = one("DELETE FROM signup_captchas WHERE id = %s AND expires_at > now() RETURNING answer", captcha_id)
    return row is not None and hmac.compare_digest(row[0].encode(), (attempt or "").strip().upper().encode())


def normalize_email(email: str) -> str:
    return (email or "").strip().lower()


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


@dataclass(frozen=True)
class User:
    id: int
    email: str
    password_hash: str
    is_admin: bool = False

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


def password_error(password: str, confirm: str) -> str:
    if len(password) < PASSWORD_MIN_CHARS:
        return f"Your password must be at least {PASSWORD_MIN_CHARS} characters long."
    if len(password) > PASSWORD_MAX_CHARS:
        return "That password is too long."
    return "" if password == confirm else "The two passwords don't match."


# A command not run within a day stops working.
UNRUN = "used_at IS NULL AND created_at <= now() - interval '1 day'"


def create_terminal_token(user_id: int) -> str:
    """A token for terminal time tracking. It is not a sign-in: it can only add time records."""
    token = secrets.token_urlsafe(32)
    db().execute(f"DELETE FROM terminal_tokens WHERE user_id = %s AND {UNRUN}", (user_id,))
    db().execute("INSERT INTO terminal_tokens (token_hash, user_id) VALUES (%s, %s)", (_hash_token(token), user_id))
    return token


def bearer_hash() -> str:
    return _hash_token(request.headers.get("Authorization", "")[7:])


def terminal_user() -> int | None:
    """Whose terminal token this request carries, else None."""
    header = request.headers.get("Authorization", "")
    if not header.startswith("Bearer "):
        return None
    row = one(f"UPDATE terminal_tokens SET used_at = now() WHERE token_hash = %s AND NOT ({UNRUN}) RETURNING user_id", _hash_token(header[7:]))
    return row and row[0]


def set_password(user_id: int, password: str) -> None:
    """Saves a new password, signs the account out everywhere (whoever knew the
    old one included) and cancels any reset links."""
    db().execute("UPDATE users SET password_hash = %s WHERE id = %s", (User.hash_password(password), user_id))
    db().execute("DELETE FROM user_sessions WHERE user_id = %s", (user_id,))
    db().execute("DELETE FROM terminal_tokens WHERE user_id = %s", (user_id,))
    db().execute("DELETE FROM email_tokens WHERE user_id = %s AND purpose = 'reset'", (user_id,))


def _by_hand() -> bool:
    """Whether this request is the person using the website: not the extension (which sends its
    token and calls on its own), nor the reads that open pages repeat in the background."""
    return "Authorization" not in request.headers and not (request.method == "GET" and request.path.startswith("/api/"))


def current_user() -> User | None:
    """Who is signed in: by the extension's token, or else by the cookie."""
    header = request.headers.get("Authorization", "")
    token = header[7:] if header.startswith("Bearer ") else request.cookies.get(SESSION_COOKIE)
    if not token:
        return None
    row = one("SELECT u.id, u.email, u.password_hash, u.is_admin FROM user_sessions s JOIN users u ON u.id = s.user_id "
              "WHERE s.token_hash = %s AND s.expires_at > now()", _hash_token(token))
    if row and _by_hand():
        # At most once a minute, so that most requests write nothing.
        db().execute("UPDATE users SET last_active_at = now() WHERE id = %s "
                     "AND (last_active_at IS NULL OR last_active_at < now() - interval '1 minute')", (row[0],))
    return row and User(*row)


def _cookie_options():
    return {"httponly": True, "samesite": "Lax", "secure": current_app.config["SESSION_COOKIE_SECURE"]}


def start_session(user: User, next_url: str):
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
    return url_for("goals")


def _render(mode: str, error: str = "", status: int = 200):
    return render_template("auth.html", mode=mode, error=error, email=normalize_email(request.form.get("email")),
                           next=_safe_next(request.values.get("next")),
                           captcha=new_captcha() if mode == "signup" else None), status


@bp.route("/signup", methods=["GET", "POST"])
def signup():
    if request.method == "GET":
        return _render("signup")
    # Checked first, so that without solving one nothing can be tried, not even
    # whether an email is registered.
    if not captcha_passed(request.form.get("captcha_id") or "", request.form.get("captcha_answer") or ""):
        return _render("signup", "The characters you typed didn't match the image. Please try the new one.", 400)
    email = normalize_email(request.form.get("email"))
    password = request.form.get("password") or ""
    if not EMAIL_RE.match(email) or len(email) > EMAIL_MAX_CHARS:
        return _render("signup", "Please enter a valid email address.", 400)
    error = password_error(password, request.form.get("confirm") or "")
    if error:
        return _render("signup", error, 400)
    if not request.form.get("accept_terms"):
        return _render("signup", "Please accept the terms and conditions.", 400)
    user = User.register(email, password)
    if user is not None:
        db().execute("UPDATE users SET terms_accepted_at = now() WHERE id = %s", (user.id,))
    if user is None:
        return _render("signup", "An account with that email already exists. Sign in instead.", 409)
    return start_session(user, _safe_next(request.values.get("next")))


@bp.route("/signin", methods=["GET", "POST"])
def signin():
    if request.method == "GET":
        return _render("signin")
    password = (request.form.get("password") or "")[:PASSWORD_MAX_CHARS]
    user = User.authenticate(request.form.get("email"), password)
    if user is None:
        return _render("signin", "Incorrect email or password.", 401)
    return start_session(user, _safe_next(request.values.get("next")))


@bp.route("/signout", methods=["POST"])
def signout():
    return end_session(url_for("auth.signin"))


def _send_reset_email(email: str) -> None:
    row = one("SELECT id, email FROM users WHERE lower(email) = %s", email)
    if row is None:
        return
    db().execute("DELETE FROM email_tokens WHERE expires_at <= now()")
    # Links last an hour, so those still here were all sent within it.
    if one("SELECT count(*) FROM email_tokens WHERE user_id = %s AND purpose = 'reset'", row[0])[0] >= RESET_EMAILS_PER_HOUR:
        return
    token = secrets.token_urlsafe(32)
    db().execute("INSERT INTO email_tokens (token_hash, user_id, purpose, expires_at) VALUES (%s, %s, 'reset', %s)",
                 (_hash_token(token), row[0], datetime.now(timezone.utc) + RESET_TOKEN_LIFETIME))
    link = mailer.base_url(request.host) + url_for("auth.reset_password", token=token)
    mailer.send_email(row[1], f"Reset your {mailer.SITE_NAME} password",
                      f"Someone asked to reset the password for your {mailer.SITE_NAME} account.\n\n"
                      f"Choose a new password: {link}\n\n"
                      "This link works once and expires in 1 hour. If you didn't ask for it, you can ignore "
                      "this email: your password hasn't changed.\n")


@bp.route("/forgot-password", methods=["GET", "POST"])
def forgot_password():
    if request.method == "GET":
        return render_template("forgot_password.html")
    email = normalize_email(request.form.get("email"))
    if not EMAIL_RE.match(email) or len(email) > EMAIL_MAX_CHARS:
        return render_template("forgot_password.html", error="Please enter a valid email address."), 400
    # The same answer whether or not there is an account.
    _send_reset_email(email)
    return render_template("forgot_password.html", sent=True)


@bp.route("/reset-password/<token>", methods=["GET", "POST"])
def reset_password(token):
    # Opening the link only looks at the token, so that a mail scanner fetching
    # it doesn't use it up.
    token_hash = _hash_token(token)
    valid = "token_hash = %s AND purpose = 'reset' AND expires_at > now()"
    if not one(f"SELECT 1 FROM email_tokens WHERE {valid}", token_hash):
        return render_template("reset_password.html", invalid=True), 400
    if request.method == "GET":
        return render_template("reset_password.html")
    password = request.form.get("password") or ""
    error = password_error(password, request.form.get("confirm") or "")
    if error:
        return render_template("reset_password.html", error=error), 400
    row = one(f"DELETE FROM email_tokens WHERE {valid} RETURNING user_id", token_hash)
    if not row:
        return render_template("reset_password.html", invalid=True), 400
    set_password(row[0], password)
    return render_template("reset_password.html", done=True)
