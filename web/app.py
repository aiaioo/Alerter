"""Goal Shepherd site. Accounts and everything they save are kept in PostgreSQL. The
browser extension keeps a copy, so that it can block while offline.

Set DATABASE_URL (default: the local "minclutter" database), then run
`flask --app app init-db` once. In production also set SECRET_KEY and
COOKIE_SECURE=1."""

import functools
import hashlib
import os
import re
import secrets
import time
from datetime import date, datetime
from pathlib import Path

import click
from flask import Flask, abort, jsonify, redirect, render_template, request, session, url_for
from psycopg.types.json import Jsonb

import alarms
import auth
import invites
import preview
import terminal
from db import close_db, db, one

HERE = Path(__file__).parent
KEYS = {"tasks", "goals", "prefs", "settings", "queue", "usage", "breaks", "gcal", "occasions", "routine", "goal-history", "shifts", "actuals", "nextweek", "priorities", "goal-events", "goal-edits", "rough-undo", "content-time", "content-weeks", "content-days", "timesheet"}


def secret_key():
    """SECRET_KEY, or for local use one made once and kept in instance/."""
    if os.environ.get("SECRET_KEY"):
        return os.environ["SECRET_KEY"]
    path = HERE / "instance" / "secret_key"
    if not path.exists():
        path.parent.mkdir(exist_ok=True)
        path.touch(mode=0o600)
        path.write_text(secrets.token_hex(32))
    return path.read_text()


app = Flask(__name__)
app.config.update(
    SECRET_KEY=secret_key(),
    DATABASE_URL=os.environ.get("DATABASE_URL", "dbname=minclutter"),
    # Flask's own session holds only the token that protects forms.
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=os.environ.get("COOKIE_SECURE") == "1",
    MAX_CONTENT_LENGTH=2 * 1024 * 1024,
)


app.teardown_appcontext(close_db)
app.register_blueprint(auth.bp)
app.register_blueprint(invites.bp)
app.register_blueprint(terminal.bp)


def current_user_id():
    user = auth.current_user()
    return user and user.id


# Interruptions saved, a document for each month ("saves-2026-12"), so that only
# the months that changed need sending.
SAVES = re.compile(r"saves-\d{4}-(0[1-9]|1[0-2])")


def documents(user, saves=None):
    """The user's documents. The months of saves are left out unless asked for:
    saves="versions" gives their versions alone, "all" gives them whole."""
    rows = db().execute("SELECT key, value, version FROM documents WHERE user_id = %s", (user,))
    return {key: {"value": None if saves == "versions" and SAVES.fullmatch(key) else value, "version": version}
            for key, value, version in rows if saves or not SAVES.fullmatch(key)}


def csrf_token():
    return session.setdefault("csrf", secrets.token_hex(16))


app.jinja_env.globals["csrf_token"] = csrf_token


@app.before_request
def check_form():
    # Forms carry a token. The API takes only JSON, which other sites can't send.
    if request.method == "POST" and not request.path.startswith("/api/"):
        if not secrets.compare_digest(request.form.get("csrf", "").encode(), session.get("csrf", "-").encode()):
            abort(400, "This form has expired. Go back, reload the page and try again.")


# A script or style is asked for by a fingerprint of what is in it, so that the browser can keep it
# and not ask about each one again on every page; a changed file has a new address. (Not by its time:
# a deploy gives every file a new one, and all of them would be fetched again.)
@functools.lru_cache(maxsize=256)
def fingerprint(path, changed):
    return hashlib.sha256(path.read_bytes()).hexdigest()[:12]


@app.url_defaults
def stamp_static(endpoint, values):
    if endpoint == "static":
        path = Path(app.static_folder) / values.get("filename", "")
        if path.is_file():
            values["v"] = fingerprint(path, path.stat().st_mtime_ns)


@app.after_request
def no_store(response):
    # Pages carry the user's data, which must not be left in a cache.
    if request.endpoint != "static":
        response.headers["Cache-Control"] = "no-store"
    elif request.args.get("v") and response.status_code in (200, 304):
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    # A reset link must not be passed on to other sites.
    # Nor a personal invitation link, to the meeting's video site or any other.
    if request.endpoint == "auth.reset_password" or (request.endpoint or "").startswith("invites."):
        response.headers["Referrer-Policy"] = "no-referrer"
    return response


INSTRUCTION_VIEWS = 10


def page(template, saves=None, instruction=None, **context):
    """A page for a signed-in user, carrying their data for store.js (saves as for documents)."""
    user = current_user_id()
    if not user:
        return redirect(url_for("auth.signin", next=request.path))
    docs = documents(user, saves)
    # A page's line of instruction is shown for the first few times it is opened, then goes.
    show_instruction = bool(instruction) and one(
        "UPDATE users SET instruction_views = instruction_views || jsonb_build_object(%s::text, "
        "COALESCE((instruction_views->>%s)::int, 0) + 1) WHERE id = %s RETURNING (instruction_views->>%s)::int",
        instruction, instruction, user, instruction)[0] <= INSTRUCTION_VIEWS
    return render_template(template, user=user, docs=docs, show_instruction=show_instruction, theme=docs.get("prefs", {}).get("value", {}).get("theme"),
                           grip_side=docs.get("prefs", {}).get("value", {}).get("gripSide"), **context)


# Opening the app goes to the Plan page; Home has its own address.
@app.route("/")
def start():
    return redirect(url_for("plan"))


@app.route("/home/")
def index():
    return page("index.html") if current_user_id() else render_template("index.html")


# A goal's own page, at /goals/#<id>: the details of one goal. All the goals are on the Plan page.
@app.route("/goals/")
def goals():
    return page("goals.html") if current_user_id() else render_template("index.html")


@app.route("/shepherds/")
def shepherd():
    return page("shepherd.html")


# Where the page was; the extension still opens this address.
@app.route("/shepherd/")
def old_shepherd():
    return redirect(url_for("shepherd"), 301)


# The shields are a tab of the Shepherds page; the extension and old links still open this address.
@app.route("/shields/")
def limits():
    if not current_user_id():
        return redirect(url_for("auth.signin", next=request.path))
    return redirect(url_for("shepherd", _anchor="shields"))


# Where the page was; an extension not yet reloaded still links here.
@app.route("/limits/")
def old_limits():
    return redirect(url_for("limits"), 301)


@app.route("/plan/")
def plan():
    # Signed out, this is where visitors land, so it introduces the app.
    return page("plan.html", instruction="plan") if current_user_id() else render_template("index.html")


@app.route("/invite/")
def invite():
    user = auth.current_user()
    if not user:
        return redirect(url_for("auth.signin", next=request.path))
    # The page lives in the Plan page's Meetings tab; on its own it is only that tab's frame.
    if not request.args.get("embed"):
        return redirect(url_for("plan") + "#meetings")
    return page("invite.html", email=user.email, called=invites.called(user.id), verified=invites.verified(user.id))


@app.route("/metrics/")
def metrics():
    return page("metrics.html", "all")


@app.route("/privacy/")
def privacy():
    return render_template("privacy.html")


@app.route("/player")
def player():
    """A YouTube video on a page of its own, framed to play a song before an alarm: no sign-in,
    since the browser extension frames it too, and nothing of any user's is on it."""
    return render_template("player.html")


@app.route("/terms/")
def terms():
    return render_template("terms.html")


def user_devices(user):
    """The user's devices, for the account page: [{label, seen, active, sounds}], oldest first. seen is
    how long ago it checked in, in words; sounds marks the active one that sounds the alarms."""
    rows = db().execute(f"SELECT label, extract(epoch FROM now() - last_seen), {ACTIVE} "
                        "FROM devices WHERE user_id = %s ORDER BY id", (user.id,)).fetchall()
    out = []
    for label, age, active in rows:
        minutes = int(age // 60)
        seen = "just now" if minutes < 2 else f"{minutes} minutes ago" if minutes < 120 else f"{minutes // 60} hours ago" if minutes < 2880 else f"{minutes // 1440} days ago"
        out.append({"label": label or "Unnamed device", "seen": seen, "active": active,
                    "sounds": active and not any(d["sounds"] for d in out)})
    return out


def account_page(user, status=200, **context):
    return render_template("account.html", user=user.id, devices=user_devices(user), docs=documents(user.id), email=user.email, is_admin=user.is_admin, name=one("SELECT name FROM users WHERE id = %s", user.id)[0], terminals=terminal.connected(user.id), password_captcha=auth.new_captcha(),
                           delete_captcha=auth.new_captcha(), **context), status


def check_account_form(user, password_field):
    """What is wrong with a change to the account, or "". The captcha comes
    first, so that passwords can't be guessed without solving one each time."""
    if not auth.captcha_passed(request.form.get("captcha_id") or "", request.form.get("captcha_answer") or ""):
        return "The characters you typed didn't match the image. Please try the new one."
    if not user.check_password(request.form.get(password_field, "")[:auth.PASSWORD_MAX_CHARS]):
        return "Wrong password."
    return ""


@app.route("/account/", methods=["GET", "POST"])
def account():
    """The account page; posting to it deletes the account."""
    user = auth.current_user()
    if not user:
        return redirect(url_for("auth.signin", next=request.path))
    if request.method == "GET":
        return account_page(user, changed="changed" in request.args, named="named" in request.args)
    error = check_account_form(user, "password")
    if not error and not request.form.get("sure"):
        error = "Please tick the box to confirm."
    if error:
        return account_page(user, 400, delete_error=error)
    db().execute("DELETE FROM users WHERE id = %s", (user.id,))
    return auth.end_session(url_for("auth.signup"))


@app.route("/account/name", methods=["POST"])
def change_name():
    user = auth.current_user()
    if not user:
        return redirect(url_for("auth.signin", next=url_for("account")))
    name = " ".join(request.form.get("name", "").split())  # One line: it goes into email titles.
    db().execute("UPDATE users SET name = %s WHERE id = %s", (name[:100], user.id))
    return redirect(url_for("account", named=1))


@app.route("/account/terminal", methods=["POST"])
def connect_terminal():
    """Makes a token for terminal time tracking and shows, this once, the command that uses it."""
    user = auth.current_user()
    if not user:
        return redirect(url_for("auth.signin", next=url_for("account")))
    if len(terminal.connected(user.id)) >= 20:
        abort(400, "Disconnect a terminal you no longer use first.")
    return account_page(user, install_command=terminal.command(auth.create_terminal_token(user.id)))


@app.route("/account/password", methods=["POST"])
def change_password():
    user = auth.current_user()
    if not user:
        return redirect(url_for("auth.signin", next=url_for("account")))
    password = request.form.get("password", "")
    error = check_account_form(user, "current") or auth.password_error(password, request.form.get("confirm", ""))
    if error:
        return account_page(user, 400, password_error=error)
    # Signs out everywhere, then this browser back in.
    auth.set_password(user.id, password)
    return auth.start_session(user, url_for("account", changed=1))


USERS_PER_PAGE = 25


def require_admin():
    """The signed-in administrator. Others are refused."""
    user = auth.current_user()
    if not user or not user.is_admin:
        abort(403)
    return user


@app.route("/admin/")
def admin():
    """The Admin page. Its Users tab lists everyone, newest first, a page at a time."""
    if not auth.current_user():
        return redirect(url_for("auth.signin", next=request.path))
    me = require_admin()
    total = one("SELECT count(*) FROM users")[0]
    pages = max(1, -(-total // USERS_PER_PAGE))
    number = min(max(request.args.get("page", 1, type=int), 1), pages)
    rows = db().execute("SELECT id, email, is_admin, created_at, last_active_at FROM users "
                        "ORDER BY created_at DESC, id DESC LIMIT %s OFFSET %s",
                        (USERS_PER_PAGE, (number - 1) * USERS_PER_PAGE)).fetchall()
    users = [{"id": i, "email": email, "is_admin": is_admin, "joined": joined, "active": active}
             for i, email, is_admin, joined, active in rows]
    docs = documents(me.id)
    return render_template("admin.html", user=me.id, docs=docs, theme=docs.get("prefs", {}).get("value", {}).get("theme"),
                           users=users, total=total, number=number, pages=pages)


@app.route("/admin/users/<int:user_id>", methods=["POST"])
def set_user_admin(user_id):
    """Marks a user as an administrator (admin=1) or not (admin=0)."""
    me = require_admin()
    on = request.form.get("admin")
    if on not in ("0", "1"):
        abort(400)
    # Nobody takes away their own access, so there is always an administrator left.
    if user_id == me.id and on == "0":
        abort(400, "You can't remove your own administrator access.")
    db().execute("UPDATE users SET is_admin = %s WHERE id = %s", (on == "1", user_id))
    return redirect(url_for("admin", page=request.form.get("page", 1, type=int)))


def api_user():
    user = current_user_id()
    if not user:
        abort(401)
    return user


@app.route("/api/token", methods=["POST"])
def new_token():
    user = api_user()
    if not request.is_json:
        abort(415)
    return jsonify(token=auth.create_session(user, auth.EXTENSION_LIFETIME), user=user)


def stored_preview(url, picture=False):
    """What is known of the page at url: {"title", "image"}, and with picture=True also the PDF's
    first page as PNG bytes. Looked up in page_previews, else found, and kept there."""
    row = one("SELECT title, image, picture, fetched_at > now() - (CASE WHEN (title IS NULL AND image IS NULL) OR (image LIKE '/api/%%' AND picture IS NULL) THEN interval '1 day' ELSE interval '30 days' END) "
              "FROM page_previews WHERE url = %s", url)
    if not row or not row[3]:
        found = preview.find(url)
        png = preview.first_page(url) if found["image"] and found["image"].startswith("/api/") else None
        db().execute("INSERT INTO page_previews (url, title, image, picture, fetched_at) VALUES (%s, %s, %s, %s, now()) "
                     "ON CONFLICT (url) DO UPDATE SET title = EXCLUDED.title, image = EXCLUDED.image, picture = EXCLUDED.picture, fetched_at = now()",
                     (url, found["title"], found["image"], png))
        row = (found["title"], found["image"], png, True)
    return {"title": row[0], "image": row[1], **({"picture": row[2]} if picture else {})}


def preview_url():
    api_user()
    url = request.args.get("url", "")
    if len(url) > 2000 or not re.match(r"https?://", url):
        abort(400)
    return url


@app.route("/api/preview")
def page_preview():
    """The hero image and title of a web page, for a preview card."""
    return jsonify(stored_preview(preview_url()))


@app.route("/api/preview-image")
def preview_image():
    """The first page of a PDF, as a picture."""
    png = stored_preview(preview_url(), picture=True).get("picture")
    if not png:
        abort(404)
    return app.response_class(bytes(png), mimetype="image/png", headers={"Cache-Control": "private, max-age=86400"})


@app.route("/api/data")
def read_all():
    return jsonify(documents(api_user(), request.args.get("saves")))


@app.route("/api/alarms")
def alarms_for_extension():
    """What the browser extension plays, worked out here (see alarms.py) so that the extension
    needs no knowledge of the routine, the goals or the calendar. ?date=YYYY-MM-DD is the user's
    own date today, since the server doesn't know their time zone."""
    user = api_user()
    today = request.args.get("date", "")
    try:
        date.fromisoformat(today)
        assert re.fullmatch(r"\d{4}-\d{2}-\d{2}", today)
    except (ValueError, AssertionError):
        abort(400)
    docs = documents(user)
    return jsonify(instructions=alarms.written_out(alarms.instructions_for({k: (docs.get(k) or {}).get("value") for k in ("routine", "goals", "tasks", "shifts", "nextweek", "actuals", "content-days")}, today)))


# The device that sounds the alarms checks in every 15 minutes, the others every 30. A
# device is active if it was seen within two and a half of its check-in intervals: it can miss one.
ALERTER_EVERY, OTHERS_EVERY = 15, 30
ACTIVE = "last_seen > now() - every_minutes * interval '2.5 minutes'"


@app.route("/api/devices/heartbeat", methods=["POST"])
def device_heartbeat():
    """POST {id, label}: registers this device, or notes that it is still there. Answers which
    active device sounds the alarms, the one registered first, and whether that is this one;
    the one that does checks in more often (see ALERTER_EVERY)."""
    user = api_user()
    body = request.get_json(silent=True) if request.is_json else None
    device, label = (body or {}).get("id"), (body or {}).get("label", "")
    if not isinstance(device, str) or not 8 <= len(device) <= 100 or not isinstance(label, str):
        abort(400)
    mine = one("INSERT INTO devices (user_id, device_id, label) VALUES (%s, %s, %s) "
               "ON CONFLICT (user_id, device_id) DO UPDATE SET last_seen = now(), label = COALESCE(NULLIF(EXCLUDED.label, ''), devices.label) RETURNING id",
               user, device, label[:100])[0]
    chosen = one(f"SELECT id FROM devices WHERE user_id = %s AND {ACTIVE} ORDER BY id LIMIT 1", user)[0]
    every = ALERTER_EVERY if chosen == mine else OTHERS_EVERY
    db().execute("UPDATE devices SET every_minutes = %s WHERE id = %s AND every_minutes <> %s", (every, mine, every))
    return jsonify(alerter=chosen == mine, devices=one(f"SELECT count(*) FROM devices WHERE user_id = %s AND {ACTIVE}", user)[0],
                   every=every)


@app.route("/api/data/<key>")
def read_one(key):
    user = api_user()
    if key not in KEYS and not SAVES.fullmatch(key):
        abort(404)
    doc = documents(user, "all").get(key)
    return jsonify(doc) if doc else abort(404)


@app.route("/api/data/<key>", methods=["PUT"])
def write(key):
    """Saves {value, version}, where version is the one the change was made to (0
    for a new document). If it has since moved on, answers 409 with the latest."""
    user = api_user()
    if key not in KEYS and not SAVES.fullmatch(key):
        abort(404)
    if key == "goal-events":
        abort(405)  # only added to, by /api/goal-events
    body = request.get_json()
    if not isinstance(body, dict) or body.get("value") is None or type(body.get("version")) is not int:
        abort(400)
    # A goal calendar saved for a week that is over is never changed: the saved weeks are only added to.
    if key == "goal-history":
        row = one("SELECT value FROM documents WHERE user_id = %s AND key = %s", user, key)
        old = ((row[0] if row else None) or {}).get("weeks") or []
        new = body["value"].get("weeks") if isinstance(body["value"], dict) else None
        if not isinstance(new, list) or new[:len(old)] != old:
            return jsonify(documents(user, "all").get(key, {"value": None, "version": 0})), 409
    value, version = Jsonb(body["value"]), body["version"]
    with db().transaction():
        if version == 0:
            row = one("INSERT INTO documents (user_id, key, value) VALUES (%s, %s, %s) "
                      "ON CONFLICT DO NOTHING RETURNING version", user, key, value)
        else:
            row = one("UPDATE documents SET value = %s, version = version + 1, updated_at = now() "
                      "WHERE user_id = %s AND key = %s AND version = %s RETURNING version", value, user, key, version)
        if row and key == "settings":
            note_switch(user, body["value"])
    if row:
        return jsonify(version=row[0])
    return jsonify(documents(user, "all").get(key, {"value": None, "version": 0})), 409


# A spell with restrictions switched off counts as a break.
BREAK_MS = 5 * 60 * 1000


def note_switch(user, settings):
    """Keeps when restrictions were switched off and, once they are on again, adds that
    time to the breaks, which the extension merges with its own."""
    off = isinstance(settings, dict) and settings.get("enabled") is False
    if off:
        db().execute("INSERT INTO documents (user_id, key, value) VALUES (%s, 'off-since', %s) "
                     "ON CONFLICT DO NOTHING", (user, Jsonb({"at": int(time.time() * 1000)})))
        return
    since = one("DELETE FROM documents WHERE user_id = %s AND key = 'off-since' RETURNING value", user)
    if not since:
        return
    # A break lasts 5 minutes from its start, so a shorter spell is dated back to be already over:
    # otherwise restrictions would stay paused after being switched on.
    start = min(since[0]["at"], int(time.time() * 1000) - BREAK_MS)
    db().execute("INSERT INTO documents (user_id, key, value) VALUES (%s, 'breaks', %s) "
                 "ON CONFLICT (user_id, key) DO UPDATE SET value = documents.value || EXCLUDED.value, "
                 "version = documents.version + 1, updated_at = now()", (user, Jsonb([start])))


# Alarms the user has said they heard, { "2026-12-10|wake": time in ms }, so that
# saying so on one device, browser or tab stops the alarm on all of them.
HEARD_KEEP_MS = 3 * 24 * 60 * 60 * 1000


@app.route("/api/heard", methods=["GET", "POST"])
def heard():
    """GET gives the alarms heard lately; POST {ids: [...]} adds some, as of now."""
    user = api_user()
    now = int(time.time() * 1000)
    if request.method == "POST":
        body = request.get_json(silent=True) if request.is_json else None
        ids = body.get("ids") if isinstance(body, dict) else None
        if not isinstance(ids, list) or len(ids) > 50 or not all(isinstance(i, str) and 0 < len(i) < 200 for i in ids):
            abort(400)
        with db().transaction():
            # Hearing the wake-up, or getting ready for bed, is when the user was up, or going to bed.
            if isinstance(body.get("time"), str):
                saved = update_shifts(user, lambda shifts, routine: alarms.note_heard(shifts, ids, body["time"]))
            row = one("SELECT value FROM documents WHERE user_id = %s AND key = 'heard' FOR UPDATE", user)
            merged = {**((row[0] if row else {}).get("ids") or {}), **{i: now for i in ids}}
            kept = {i: at for i, at in merged.items() if at >= now - HEARD_KEEP_MS}
            db().execute("INSERT INTO documents (user_id, key, value) VALUES (%s, 'heard', %s) "
                         "ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value, "
                         "version = documents.version + 1, updated_at = now()", (user, Jsonb({"ids": kept})))
    row = one("SELECT value FROM documents WHERE user_id = %s AND key = 'heard'", user)
    return jsonify(ids=(row[0] if row else {}).get("ids") or {})


def update_shifts(user, change):
    """Saves what change(shifts, routine) makes of the user's "shifts" document, the minutes
    deferred and when alarms were heard, if it makes something different. Returns it, or None."""
    with db().transaction():
        rows = {k: (v, ver) for k, v, ver in db().execute(
            "SELECT key, value, version FROM documents WHERE user_id = %s AND key IN ('shifts', 'routine') FOR UPDATE", (user,)).fetchall()}
        shifts = rows["shifts"][0] if "shifts" in rows else {}
        made = change(shifts, rows["routine"][0] if "routine" in rows else None)
        if made is None or made == shifts:
            return made
        db().execute("INSERT INTO documents (user_id, key, value) VALUES (%s, 'shifts', %s) "
                     "ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value, "
                     "version = documents.version + 1, updated_at = now()", (user, Jsonb(made)))
        return made


@app.route("/api/defer", methods=["POST"])
def defer():
    """POST {kind: "wake" or "sleep", date, time}: puts off waking, or going to bed, by 30 minutes
    more, so the whole wake-up or sleep flow comes that much later. date and time are the user's own."""
    user = api_user()
    body = request.get_json(silent=True) if request.is_json else None
    if not isinstance(body, dict):
        abort(400)
    made = update_shifts(user, lambda shifts, routine: alarms.defer(shifts, body.get("kind"), body.get("date"), body.get("time"), routine))
    if made is None:
        abort(400)
    return jsonify(shifts=made)


@app.route("/api/delay-goal", methods=["POST"])
def delay_goal():
    """POST {date, time, start?}: starts the next goal of today (or the one that starts at minute "start") (the user's own date and "HH:MM") 30 minutes
    later, and lets what was under way go on, by painting the Plan page's hours (alarms.delay_next_goal).
    409 if no goal starts later today."""
    user = api_user()
    body = request.get_json(silent=True) if request.is_json else None
    if not isinstance(body, dict):
        abort(400)
    with db().transaction():
        rows = dict(db().execute("SELECT key, value FROM documents WHERE user_id = %s AND key IN ('goals', 'nextweek', 'actuals') FOR UPDATE", (user,)).fetchall())
        made = alarms.delay_next_goal(rows.get("actuals"), rows.get("goals"), rows.get("nextweek"), body.get("date"), body.get("time"), int(time.time() * 1000), start=body.get("start"))
        if made is None:
            abort(409)
        db().execute("INSERT INTO documents (user_id, key, value) VALUES (%s, 'actuals', %s) "
                     "ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value, "
                     "version = documents.version + 1, updated_at = now()", (user, Jsonb(made)))
    return jsonify(ok=True)


GOAL_STATES = {None, "inactive", "active", "completed", "deleted"}
GOAL_EVENTS_KEEP = 10000


def goal_event(raw):
    """One change of a goal's state, {id, name, from, to, at, offset}, as the Goals page tells it, or None if it
    isn't one."""
    if not isinstance(raw, dict):
        return None
    id_, name, old, new, at, offset = (raw.get(k) for k in ("id", "name", "from", "to", "at", "offset"))
    try:
        datetime.fromisoformat(at.replace("Z", "+00:00"))
    except (AttributeError, ValueError):
        return None
    if not (isinstance(id_, str) and 0 < len(id_) <= 64 and isinstance(name, str) and old in GOAL_STATES and new in GOAL_STATES
            and new is not None and old != new and len(at) <= 40 and type(offset) is int and -900 <= offset <= 900):
        return None
    return {"id": id_, "name": name[:200], "from": old, "to": new, "at": at, "offset": offset}


@app.route("/api/goal-events", methods=["POST"])
def goal_events():
    """POST {events: [...]} adds changes of goals' states (made, activated, completed, made inactive,
    deleted) to the user's log, so that they can be analysed later. The newest are kept."""
    user = api_user()
    body = request.get_json(silent=True) if request.is_json else None
    raw = body.get("events") if isinstance(body, dict) else None
    events = [goal_event(e) for e in raw] if isinstance(raw, list) and len(raw) <= 100 else None
    if not events or None in events:
        abort(400)
    with db().transaction():
        row = one("SELECT value FROM documents WHERE user_id = %s AND key = 'goal-events' FOR UPDATE", user)
        kept = ((row[0] if row else None) or {}).get("events") or []
        db().execute("INSERT INTO documents (user_id, key, value) VALUES (%s, 'goal-events', %s) "
                     "ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value, "
                     "version = documents.version + 1, updated_at = now()",
                     (user, Jsonb({"events": [*kept, *events][-GOAL_EVENTS_KEEP:]})))
    return jsonify(ok=True)


@app.cli.command("init-db")
def init_db():
    """Creates any missing tables."""
    db().execute((HERE / "schema.sql").read_text())
    click.echo("Database ready.")


@app.cli.command("backfill-previews")
@click.option("--limit", default=0, help="Stop after this many pages (0 for all).")
def backfill_previews(limit):
    """Finds the title and image of every web page that goals and saved Content already link to."""
    urls = {}
    for key, value in db().execute("SELECT key, value FROM documents WHERE key IN ('goals', 'queue')").fetchall():
        for item in value if isinstance(value, list) else []:
            if not isinstance(item, dict):
                continue
            found = [item.get("url")] if key == "queue" else item.get("videos") or []
            for url in found:
                if isinstance(url, str) and re.match(r"https?://", url) and len(url) <= 2000:
                    urls[url] = True
    todo = [u for u in urls if not one("SELECT 1 FROM page_previews WHERE url = %s AND fetched_at > now() - interval '30 days'", u)]
    if limit:
        todo = todo[:limit]
    click.echo(f"{len(urls)} addresses, {len(todo)} to look up.")
    done = 0
    for url in todo:
        try:
            got = stored_preview(url)
            done += 1
            click.echo(f"{'ok  ' if got['title'] or got['image'] else 'none'} {url}")
        except Exception as error:  # one bad page must not stop the rest
            click.echo(f"fail {url}: {error}")
        time.sleep(0.5)
    click.echo(f"Looked up {done}.")


@app.cli.command("alerter-token")
@click.argument("email")
def alerter_token(email):
    """Prints a token that lets alerter.py read this account's alarms."""
    row = one("SELECT id FROM users WHERE lower(email) = %s", auth.normalize_email(email))
    if not row:
        raise click.ClickException("No such account.")
    click.echo(auth.create_session(row[0], auth.EXTENSION_LIFETIME))


@app.cli.command("set-admin")
@click.argument("email")
@click.option("--off", is_flag=True, help="Take the access away instead.")
def set_admin(email, off):
    """Marks an account as an administrator, or not."""
    if not one("UPDATE users SET is_admin = %s WHERE lower(email) = %s RETURNING id", not off, auth.normalize_email(email)):
        raise click.ClickException("No such account.")
    click.echo("No longer an administrator." if off else "Now an administrator.")


@app.cli.command("set-password")
@click.argument("email")
@click.password_option()
def set_password(email, password):
    """Resets a forgotten password and signs the account out everywhere."""
    if not auth.PASSWORD_MIN_CHARS <= len(password) <= auth.PASSWORD_MAX_CHARS:
        raise click.ClickException(f"Use {auth.PASSWORD_MIN_CHARS} to {auth.PASSWORD_MAX_CHARS} characters.")
    row = one("SELECT id FROM users WHERE lower(email) = %s", auth.normalize_email(email))
    if not row:
        raise click.ClickException("No such account.")
    auth.set_password(row[0], password)
    click.echo("Password changed.")


if __name__ == "__main__":
    # Port 8000 because macOS uses 5000 for AirPlay.
    app.run(port=8000)
