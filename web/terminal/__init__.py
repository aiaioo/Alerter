"""Terminal time tracking: the installer (install.sh, beside this file), the tokens it uses,
and the stretches of work it sends."""

import re
import time
from pathlib import Path

from flask import Blueprint, abort, jsonify, redirect, request, url_for

import auth
import mailer
from db import db, one

bp = Blueprint("terminal", __name__)
INSTALLER = Path(__file__).parent / "install.sh"
JOIN = 10 * 60  # Work on a project this soon after the last carries it on, in seconds.
LONGEST = 2 * 3600  # The most one record counts for, so that a program left running doesn't.
OLDEST = 35 * 86400  # Records older than this aren't taken.
KEEP = 400 * 86400
MOST_SPANS = 20000
LINE = re.compile(r"(\d{1,11}) (\d{1,11}) (https://[^\s@?#]{1,400})")


def site():
    return mailer.base_url(request.host)


def command(token):
    """The line to run in a terminal."""
    return f"curl -fsSL {site()}/install.sh | sh -s -- {token}"


def connected(user_id):
    """[{id, made, used}] of the user's connected terminals, for the account page: those whose command has
    been run (the installer checks in with the token, which sets used_at)."""
    rows = db().execute("SELECT id, created_at, used_at FROM terminal_tokens WHERE user_id = %s AND used_at IS NOT NULL ORDER BY id", (user_id,))
    return [{"id": i, "made": made, "used": used} for i, made, used in rows]


def join(spans):
    """[(start, end)] with those that overlap or are close together made one."""
    out = []
    for start, end in sorted(map(tuple, spans)):
        if out and start - out[-1][1] <= JOIN:
            out[-1][1] = max(out[-1][1], end)
        else:
            out.append([start, end])
    return out


def records(text, now):
    """{address: [(start, end)]} from lines of "start end address"; lines that make no sense are left out."""
    found = {}
    for line in text.splitlines():
        match = LINE.fullmatch(line.strip())
        if not match:
            continue
        start, end = int(match[1]), int(match[2])
        if start <= end and now - OLDEST <= start and end <= now + 300:
            found.setdefault(match[3], []).append((start, min(end, start + LONGEST)))
    return found


@bp.route("/install.sh")
def installer():
    return INSTALLER.read_text().replace("@SITE@", site()), {"Content-Type": "text/plain; charset=utf-8"}


@bp.route("/api/terminal", methods=["POST"])
def add():
    """Takes a plain text body of "start end address" lines, with a terminal token."""
    user = auth.terminal_user()
    if not user:
        abort(401)
    if request.mimetype != "text/plain":
        abort(415)
    now = int(time.time())
    found = records(request.get_data(as_text=True), now)
    with db().transaction():
        # One send at a time for a user, so that two can't join the same stretches twice.
        one("SELECT pg_advisory_xact_lock(%s)", user)
        db().execute("DELETE FROM terminal_spans WHERE user_id = %s AND end_at < %s", (user, now - KEEP))
        for url, new in found.items():
            new = join(new)
            old = db().execute("DELETE FROM terminal_spans WHERE user_id = %s AND url = %s AND end_at >= %s AND start_at <= %s "
                               "RETURNING start_at, end_at", (user, url, new[0][0] - JOIN, new[-1][1] + JOIN)).fetchall()
            for start, end in join([*new, *old]):
                db().execute("INSERT INTO terminal_spans (user_id, url, start_at, end_at) VALUES (%s, %s, %s, %s)", (user, url, start, end))
        if one("SELECT count(*) FROM terminal_spans WHERE user_id = %s", user)[0] > MOST_SPANS:
            abort(429)  # which undoes this send
    return jsonify(ok=True)


@bp.route("/api/terminal", methods=["DELETE"])
def forget():
    """Disconnects the terminal whose token this is: the installer does it to the one it replaces."""
    if not auth.terminal_user():
        abort(401)
    db().execute("DELETE FROM terminal_tokens WHERE token_hash = %s", (auth.bearer_hash(),))
    return jsonify(ok=True)


@bp.route("/api/terminal")
def read():
    """The signed-in user's stretches of work, as the extension gives tabs: [{url, start, end}] in ms."""
    user = auth.current_user()
    if not user:
        abort(401)
    rows = db().execute("SELECT url, start_at, end_at FROM terminal_spans WHERE user_id = %s ORDER BY start_at", (user.id,))
    return jsonify(spans=[{"url": url, "start": start * 1000, "end": end * 1000} for url, start, end in rows])


@bp.route("/terminal/<int:token_id>/disconnect", methods=["POST"])
def disconnect(token_id):
    user = auth.current_user()
    if not user:
        return redirect(url_for("auth.signin", next=url_for("account")))
    db().execute("DELETE FROM terminal_tokens WHERE id = %s AND user_id = %s", (token_id, user.id))
    return redirect(url_for("account", _anchor="terminal"))
