"""Coordinating a meeting: the sender proposes times on a calendar, the people invited get an
email showing them, and each answers on a page of their own, reached by a signed link that says
who they are (no account needed).

Whoever answers may choose another length than the one asked for. A meeting is booked at the
shortest length any group chose.

Reminders go to the person in charge of a group, at a time of day the sender chooses (6:00 if
none), once or twice a week for each meeting. Someone who stops a sender's emails can be asked, once, to allow
them again.

Until someone answers, the sender may change everything but who is invited. Nobody is emailed
about a change: each person's page, and any later reminder, shows the invitation as it now is.

The sender is emailed a copy of each invitation sent. Its link shows the invitation as those
invited see it, but answers for nobody: opening it counts only as the sender's own view.

The people invited are in confirmation groups. Any one of a group answers for all of it, and the
latest answer counts. When every group has picked proposed times, the meeting is at the earliest
time, long enough, that all of them picked. A group may instead propose other times, which the
sender can accept (with one group) or send round as a new invitation.

Times are whole minutes since 1970; slots are [[start, end], ...], on quarter hours."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
from datetime import datetime, timedelta, timezone
from html import escape
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

import click
from flask import Blueprint, abort, current_app, jsonify, render_template, request, url_for
from psycopg.types.json import Jsonb

import alarms
import auth
import mailer
from db import db, one

bp = Blueprint("invites", __name__, cli_group=None)

QUARTER = 15
MODES = {"in-person": "in person", "video": "video call", "phone": "phone call"}
MAX_PEOPLE = 200  # In one meeting, and in all of one account's in a day, so the site can't be used to spam.
MAX_SLOTS = 500
MAX_BUSY = 3000
MAX_MESSAGE = 5000
MAX_SUBJECT = 200
HORIZON = 366 * 24 * 60
EMAIL_WEEKS = 4  # Of the calendar drawn in an email; later times are only listed.
REMIND_AT = 6 * 60  # The time of day reminders go out, unless the sender chooses another.
# The sender chooses how many reminders a week to answer, and with that the days between them.
REMIND_GAPS = {1: 7, 2: 3}
STOP_WORDS = "I do not wish to receive any further emails from this person."
VERIFY_LIFETIME = timedelta(hours=24)


def now_minutes() -> int:
    return int(time.time() // 60)


# ---- Slots ----

def merge(slots):
    out = []
    for start, end in sorted(slots):
        if out and start <= out[-1][1]:
            out[-1][1] = max(out[-1][1], end)
        elif end > start:
            out.append([start, end])
    return out


def intersect(a, b):
    return merge([max(s, t), min(e, f)] for s, e in a for t, f in b if max(s, t) < min(e, f))


def subtract(a, b):
    out = []
    for start, end in merge(a):
        for t, f in merge(b):
            if f <= start or t >= end:
                continue
            if t > start:
                out.append([start, t])
            start = f
        if start < end:
            out.append([start, end])
    return out


def future(slots):
    soonest = -(-now_minutes() // QUARTER) * QUARTER
    return intersect(slots, [[soonest, soonest + HORIZON]])


def first_start(slots, duration):
    return next((start for start, end in merge(slots) if end - start >= duration), None)


def parse_slots(raw, most=MAX_SLOTS):
    """raw as merged slots, or None if it isn't a list of them."""
    if not isinstance(raw, list) or len(raw) > most:
        return None
    for slot in raw:
        if not (isinstance(slot, list) and len(slot) == 2 and all(type(m) is int and m % QUARTER == 0 for m in slot)
                and 0 < slot[0] < slot[1] <= now_minutes() + 2 * HORIZON):
            return None
    return merge(raw)


# ---- Words ----

def when(minute, zone):
    at = datetime.fromtimestamp(minute * 60, ZoneInfo(zone))
    return f"{at:%a} {at.day} {at:%b %Y}, {at:%H:%M}"


def zone_name(zone, minute):
    """"Asia/Kolkata (UTC+05:30)", with the offset as it is at that time."""
    offset = f"{datetime.fromtimestamp(minute * 60, ZoneInfo(zone)):%z}"
    return f"{zone} (UTC{offset[:3]}:{offset[3:5]})"


def span(slot, zone):
    end = datetime.fromtimestamp(slot[1] * 60, ZoneInfo(zone))
    return f"{when(slot[0], zone)} to {end:%H:%M}"


def lasting(minutes):
    hours, rest = divmod(minutes, 60)
    return " ".join(p for p in (f"{hours} hour{'s' * (hours != 1)}" if hours else "", f"{rest} minutes" if rest else "") if p)


# ---- Who's who ----

def token_for(invitee_id):
    digest = hmac.new(current_app.config["SECRET_KEY"].encode(), f"invite:{invitee_id}".encode(), hashlib.sha256).digest()
    return f"{invitee_id}.{base64.urlsafe_b64encode(digest[:18]).decode()}"


def rows(sql, *args):
    cursor = db().execute(sql, args)
    names = [c.name for c in cursor.description]
    return [dict(zip(names, row)) for row in cursor.fetchall()]


def meeting_by(meeting_id, lock=False):
    found = rows("SELECT m.*, u.email AS sender FROM meetings m JOIN users u ON u.id = m.user_id WHERE m.id = %s"
                 + (" FOR UPDATE OF m" if lock else ""), meeting_id)
    return found[0] if found else None


def invitees_of(meeting_id):
    return rows("SELECT * FROM meeting_invitees WHERE meeting_id = %s ORDER BY grp, id", meeting_id)


def group_answers(people):
    """{group: the latest answerer of it, or None}."""
    groups = {}
    for person in people:
        latest = groups.setdefault(person["grp"], None)
        if person["answer"] and (not latest or person["answered_at"] > latest["answered_at"]):
            groups[person["grp"]] = person
    return groups


def length_of(answer, meeting):
    """The length of meeting a person answered with; the one asked for, if they gave none."""
    return answer["duration"] or meeting["duration"]


def opted_out(email, user_id):
    return bool(one("SELECT 1 FROM mail_optouts WHERE lower(email) = lower(%s) AND (user_id IS NULL OR user_id = %s)", email, user_id))


def may_ask(email, user_id):
    """For someone who stopped this sender's emails: "can" if the one request to be allowed again
    is still to be used, "asked" if it has been. None if there is nothing to ask: they haven't
    stopped, or have stopped everybody's invitations."""
    if one("SELECT 1 FROM mail_optouts WHERE lower(email) = lower(%s) AND user_id IS NULL", email):
        return None
    row = one("SELECT requested_at FROM mail_optouts WHERE lower(email) = lower(%s) AND user_id = %s", email, user_id)
    return ("asked" if row[0] else "can") if row else None


def allow_token(user_id, email):
    """For the link in a request to be allowed again. Unlike an invitation link, the sender is
    never shown it."""
    said = f"{user_id}:{email.lower()}"
    digest = hmac.new(current_app.config["SECRET_KEY"].encode(), f"allow:{said}".encode(), hashlib.sha256).digest()
    return f"{base64.urlsafe_b64encode(said.encode()).decode()}.{base64.urlsafe_b64encode(digest[:18]).decode()}"


def copy_token(meeting_id):
    """For the link in the sender's own copy of an invitation."""
    digest = hmac.new(current_app.config["SECRET_KEY"].encode(), f"copy:{meeting_id}".encode(), hashlib.sha256).digest()
    return f"{meeting_id}.{base64.urlsafe_b64encode(digest[:18]).decode()}"


def copy_link(meeting, **query):
    return meeting["base_url"] + url_for("invites.own_copy", token=copy_token(meeting["id"]), **query)


def link(meeting, person, endpoint="invites.meet", **query):
    return meeting["base_url"] + url_for(endpoint, token=token_for(person["id"]), **query)


# ---- Email ----

def button_html(href, text, colour="#3f5bd9"):
    return (f'<a href="{escape(href)}" style="display:inline-block;margin:4px 8px 4px 0;padding:10px 20px;border-radius:999px;'
            f'background:{colour};color:#ffffff;font-weight:bold;text-decoration:none">{escape(text)}</a>')


def calendar_html(meeting, href, press="press a time to pick it"):
    """The weeks with proposed times, as a table (pictures are often not shown). A green time
    links to href(pick=that time), a page with it picked."""
    zone = ZoneInfo(meeting["timezone"])
    proposed, busy, duration = meeting["proposed"], meeting["busy"], meeting["duration"]
    days = {}  # date -> minutes of the day that have something proposed
    for start, end in proposed:
        for minute in range(start, end, QUARTER):
            at = datetime.fromtimestamp(minute * 60, zone)
            days.setdefault(at.date(), []).append(at.hour * 60 + at.minute)
    if not days:
        return ""
    first = min(min(m) for m in days.values()) // 30 * 30
    last = max(max(m) for m in days.values()) // 30 * 30 + 30
    weeks = sorted({d - timedelta(days=d.weekday()) for d in days})
    cell = "border:1px solid #d0d3da;padding:3px 0;text-align:center;font-size:11px;"
    tables = []
    for monday in weeks[:EMAIL_WEEKS]:
        dates = [monday + timedelta(days=i) for i in range(7)]
        head = "".join(f'<th style="{cell}background:#dfe4fa">{d:%a}<br>{d.day} {d:%b}</th>' for d in dates)
        body = []
        for row in range(first, last, 30):
            cells = []
            for day in dates:
                t = int(datetime(day.year, day.month, day.day, row // 60, row % 60, tzinfo=zone).timestamp() // 60)
                pick = next((s for s in (t, t + QUARTER) if any(a <= s and s + duration <= b for a, b in proposed)), None)
                if pick is not None:
                    at = datetime.fromtimestamp(pick * 60, zone)
                    cells.append(f'<td style="{cell}background:#bfe8cd"><a href="{escape(href(pick=pick))}" '
                                 f'style="display:block;color:#0b5a2a">{at:%H:%M}</a></td>')
                elif any(a < t + 30 and t < b for a, b in proposed):
                    cells.append(f'<td style="{cell}background:#e2f4e8">&nbsp;</td>')
                elif any(a < t + 30 and t < b for a, b in busy):
                    cells.append(f'<td style="{cell}background:#a9a9b1">&nbsp;</td>')
                else:
                    cells.append(f'<td style="{cell}">&nbsp;</td>')
            body.append(f'<tr><td style="{cell}color:#62626a">{row // 60:02}:{row % 60:02}</td>{"".join(cells)}</tr>')
        tables.append(f'<table cellspacing="0" style="border-collapse:collapse;width:100%;max-width:640px;margin:0 0 16px;table-layout:fixed">'
                      f'<tr><th style="{cell}"></th>{head}</tr>{"".join(body)}</table>')
    more = "<p>Later times are listed below and shown on your page.</p>" if len(weeks) > EMAIL_WEEKS else ""
    return (f'<p style="font-size:13px"><b>Green:</b> proposed ({press}). '
            f'<b>Grey:</b> not available.</p>{"".join(tables)}{more}')


def footer(meeting, person):
    stop = link(meeting, person, "invites.stop")
    return (f"\n{STOP_WORDS} {stop}\n",
            f'<p style="font-size:12px;color:#62626a">Sent by {mailer.SITE_NAME} for {escape(meeting["sender"])}. '
            f'<a href="{escape(stop)}">{STOP_WORDS}</a></p>')


def details(meeting):
    lines = [f"How: {MODES[meeting['mode']]}", f"How long: {lasting(meeting['duration'])}"]
    if meeting["url"]:
        lines.append(f"Video link: {meeting['url']}")
    return lines


def mail_person(meeting, person, subject, opening, extra_text="", extra_html="", wait=False):
    """One email to someone invited: the opening, the details and message, whatever is extra, and
    a button to their page. Nothing is sent to anyone who asked for no more."""
    if opted_out(person["email"], meeting["user_id"]):
        return
    mine = link(meeting, person)
    foot_text, foot_html = footer(meeting, person)
    message = meeting["message"].strip()
    text = "\n".join([opening, "", *details(meeting), *(["", message] if message else []), extra_text,
                      "", f"Open the calendar and answer: {mine}", foot_text])
    html = (f'<div style="font-family:Arial,sans-serif;color:#1d1d1f;max-width:660px"><p>{escape(opening)}</p>'
            f'<p>{"<br>".join(escape(line) for line in details(meeting))}</p>'
            + (f'<p style="white-space:pre-wrap;border-left:4px solid #3f5bd9;padding-left:12px">{escape(message)}</p>' if message else "")
            + f'<p>{button_html(mine, "Open the calendar and answer")}</p>{extra_html}{foot_html}</div>')
    mailer.send_email(person["email"], subject, text, html=html, reply_to=meeting["sender"], wait=wait)


def called(user_id):
    """What an invitation's title calls the sender: their first name, else their email address."""
    name, email = one("SELECT name, email FROM users WHERE id = %s", user_id)
    return name.split()[0] if name.split() else email


def default_subject(user_id):
    return f"{called(user_id)} checking when you're free"


def send_invitation(meeting, person, people, subject_prefix="", wait=False):
    taken = taken_by_meetings(meeting, meeting["proposed"])
    meeting = {**meeting, "proposed": subtract(meeting["proposed"], taken), "busy": merge(meeting["busy"] + taken)}
    mine = [p for p in people if p["grp"] == person["grp"]]
    group = ""
    if len(mine) > 1:
        charge = next(p["email"] for p in mine if p["in_charge"])
        group = (f"\n\nAny one of you can answer for all of: {', '.join(p['email'] for p in mine)}. "
                 f"{charge} is in charge of arranging it.")
    listed = "\n".join(f"  {span(s, meeting['timezone'])}" for s in meeting["proposed"]) or "  All since taken: please propose others."
    decline = link(meeting, person) + "#decline"
    zone = zone_name(meeting["timezone"], meeting["proposed"][0][0] if meeting["proposed"] else now_minutes())
    in_zone = f"Times are in {meeting['sender']}'s time zone, {zone}. Your page can show them in another."
    mail_person(meeting, person, subject_prefix + (meeting["subject"] or default_subject(meeting["user_id"])),
                f"{meeting['sender']} is checking when you're free ({MODES[meeting['mode']]}).{group}",
                extra_text=f"\n{in_zone}\n\nProposed times:\n{listed}\n\nNone of these? Propose others, or decline, on your page.",
                extra_html=f'<p style="font-size:15px"><b>{escape(in_zone)}</b></p>' + calendar_html(meeting, lambda **query: link(meeting, person, **query))
                + f'<p><b>Proposed times</b><br>{"<br>".join(escape(span(s, meeting["timezone"])) for s in meeting["proposed"])}</p>'
                + (f'<p style="white-space:pre-wrap">{escape(group.strip())}</p>' if group else "")
                + f'<p>{button_html(link(meeting, person), "Propose other times")}{button_html(decline, "Decline", "#b3261e")}</p>',
                wait=wait)


def send_copy(meeting, people):
    """The sender's own copy of an invitation just sent."""
    mine = copy_link(meeting)
    subject = meeting["subject"] or default_subject(meeting["user_id"])
    invited = ", ".join(p["email"] for p in people)
    opening = f"A copy of the invitation you sent to {invited}."
    zone = zone_name(meeting["timezone"], meeting["proposed"][0][0])
    in_zone = f"Times are in your time zone, {zone}."
    note = "The link below is your own. Opening it counts only as you viewing the invitation, not anyone you invited."
    message = meeting["message"].strip()
    listed = [span(s, meeting["timezone"]) for s in meeting["proposed"]]
    text = "\n".join([opening, "", *details(meeting), *(["", message] if message else []), "", in_zone, "",
                      "Proposed times:", *(f"  {s}" for s in listed), "", note, f"View your copy: {mine}", ""])
    html = (f'<div style="font-family:Arial,sans-serif;color:#1d1d1f;max-width:660px"><p>{escape(opening)}</p>'
            f'<p>{"<br>".join(escape(line) for line in details(meeting))}</p>'
            + (f'<p style="white-space:pre-wrap;border-left:4px solid #3f5bd9;padding-left:12px">{escape(message)}</p>' if message else "")
            + f'<p style="font-size:15px"><b>{escape(in_zone)}</b></p>' + calendar_html(meeting, lambda **query: mine, "press one to view your copy")
            + f'<p><b>Proposed times</b><br>{"<br>".join(escape(s) for s in listed)}</p>'
            + f'<p>{escape(note)}</p><p>{button_html(mine, "View your copy")}</p></div>')
    mailer.send_email(meeting["sender"], f"Your copy: {subject}", text, html=html)


def mail_sender(meeting, subject, body, reply_to=None):
    mailer.send_email(meeting["sender"], subject, f"{body}\n\n{meeting['base_url']}{url_for('invite')}\n", reply_to=reply_to)


# ---- The sender's calendar ----

VIDEO_SITES = {"zoom.us": "Zoom", "meet.google.com": "Google Meet", "teams.microsoft.com": "Teams",
               "teams.live.com": "Teams", "webex.com": "Webex"}


def lock_calendar(user_id):
    """Held to the end of the transaction, so that two meetings confirmed at once can't both
    take the same time."""
    db().execute("SELECT pg_advisory_xact_lock(hashtext('calendar'), %s::int)", (user_id,))


def taken_by_meetings(meeting, slots):
    """The times, around those slots, of the sender's meetings as their plan has them now:
    confirmed invitations, and meetings put there any other way."""
    slots = merge(slots)
    row = one("SELECT value FROM documents WHERE user_id = %s AND key = 'tasks'", meeting["user_id"])
    if not slots or not row:
        return []
    tasks = [alarms.upgrade(t) for t in row[0]]
    # One typed as a meeting counts, whether or not anything else says it is one.
    tasks = [{**t, "title": "meeting"} if t.get("type") == "meeting" else t for t in tasks]
    zone = ZoneInfo(meeting["timezone"])
    day = datetime.fromtimestamp(slots[0][0] * 60, zone).date() - timedelta(days=1)
    last = datetime.fromtimestamp(slots[-1][1] * 60, zone).date()
    found = []
    while day <= last:
        midnight = datetime(day.year, day.month, day.day)
        for times in alarms.meeting_times(tasks, day.isoformat()):
            start, end = (int((midnight + timedelta(minutes=m)).replace(tzinfo=zone).timestamp() // 60) for m in times)
            found.append([start // QUARTER * QUARTER, -(-end // QUARTER) * QUARTER])
        day += timedelta(days=1)
    return merge(found)


def free(meeting, slots):
    """slots without the times the sender's meetings have taken."""
    return subtract(slots, taken_by_meetings(meeting, slots))


def change_tasks(user_id, change):
    """Saves what change(tasks) makes of the sender's plan. The version goes up, so that open
    pages take the new copy. Call inside a transaction."""
    lock_calendar(user_id)  # There may be no plan to lock yet.
    row = one("SELECT value FROM documents WHERE user_id = %s AND key = 'tasks' FOR UPDATE", user_id)
    tasks = row[0] if row else []
    changed = change(tasks)
    if changed != tasks:
        db().execute("INSERT INTO documents (user_id, key, value) VALUES (%s, 'tasks', %s) "
                     "ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value, "
                     "version = documents.version + 1, updated_at = now()", (user_id, Jsonb(changed)))


def calendar_task(meeting, people, start):
    """The meeting as an event of the Plan page (plan-core.js), at the sender's own day and time."""
    at = datetime.fromtimestamp(start * 60, ZoneInfo(meeting["timezone"]))
    host = urlsplit(meeting["url"]).hostname or ""
    how = {"phone": "Phone", "in-person": "In person"}.get(meeting["mode"]) or next(
        (name for site, name in VIDEO_SITES.items() if host == site or host.endswith(f".{site}")), "Other")
    ident = f"meet-{meeting['id']}"
    length = meeting["duration"]
    place = {"id": f"{ident}-0", "date": f"{at:%Y-%m-%d}", "time": f"{at:%H:%M}", "length": length,
             "moved": {}, "done": {}, "added": int(time.time() * 1000)}
    return {"id": ident, "title": f"Meeting with {', '.join(p['email'] for p in people)}", "type": "meeting",
            "repeat": "once", "length": length, "due": None, "dueTime": None, "done": False, "how": how,
            "link": meeting["url"], "people": [{"name": "", "email": p["email"]} for p in people],
            "details": {"description": meeting["message"]}, "places": [place]}


def day_before(meeting, start):
    """When a confirmed meeting's reminder is due: the last time the sender's chosen time of day
    comes round before it, which is that morning unless the meeting is earlier still."""
    begins = datetime.fromtimestamp(start * 60, ZoneInfo(meeting["timezone"]))
    due = begins.replace(hour=meeting["remind_at"] // 60, minute=meeting["remind_at"] % 60)
    return due if due < begins else due - timedelta(days=1)


def confirm(meeting, start, length):
    """Fixes the time and length, and tells everyone."""
    asked = meeting["duration"]
    meeting = {**meeting, "duration": length}
    db().execute("UPDATE meetings SET duration = %s WHERE id = %s", (length, meeting["id"]))
    # If the time for its reminder has passed already, this email serves as one.
    soon = day_before(meeting, start) <= datetime.now(timezone.utc)
    db().execute("UPDATE meetings SET status = 'confirmed', start_at = %s, reminded = %s WHERE id = %s", (start, soon, meeting["id"]))
    at = f"{when(start, meeting['timezone'])} {zone_name(meeting['timezone'], start)}"
    people = invitees_of(meeting["id"])
    task = calendar_task(meeting, people, start)
    change_tasks(meeting["user_id"], lambda tasks: [*(t for t in tasks if t.get("id") != task["id"]), task])
    for person in people:
        mail_person(meeting, person, f"Meeting confirmed: {at}", f"The meeting with {meeting['sender']} is confirmed for {at}.")
    mail_sender(meeting, f"Meeting confirmed: {at}", "\n".join([f"Your meeting is confirmed for {at}, and is on your Plan page.",
                                                             *([f"You asked for {lasting(asked)}; it is booked for {lasting(length)}."] if length != asked else []),
                                                             "", *details(meeting)]))


# ---- The sender's side ----

def api_user():
    user = auth.current_user()
    if not user:
        abort(401)
    return user


def json_body():
    body = request.get_json(silent=True) if request.is_json else None
    if not isinstance(body, dict):
        abort(400)
    return body


def refuse(problem):
    return jsonify(error=problem), 400


def verified(user_id):
    return bool(one("SELECT 1 FROM users WHERE id = %s AND email_verified_at IS NOT NULL", user_id))


@bp.route("/api/verify-email")
def verification():
    """Asked by the invite page, which may be open while the address is confirmed in another tab."""
    return jsonify(verified=verified(api_user().id))


@bp.route("/api/verify-email", methods=["POST"])
def send_verification():
    user = api_user()
    json_body()
    db().execute("DELETE FROM email_tokens WHERE expires_at <= now()")
    if one("SELECT count(*) FROM email_tokens WHERE user_id = %s AND purpose = 'verify'", user.id)[0] < 3:
        token = secrets.token_urlsafe(32)
        db().execute("INSERT INTO email_tokens (token_hash, user_id, purpose, expires_at) VALUES (%s, %s, 'verify', %s)",
                     (hashlib.sha256(token.encode()).hexdigest(), user.id, datetime.now(timezone.utc) + VERIFY_LIFETIME))
        address = mailer.base_url(request.host) + url_for("invites.confirm_email", token=token)
        mailer.send_email(user.email, f"Confirm your {mailer.SITE_NAME} email address",
                          f"Confirm that this address is yours, so that you can invite people to meetings: {address}\n\n"
                          "This link expires in 24 hours. If you didn't ask for it, ignore this email.\n")
    return jsonify(ok=True)


@bp.route("/confirm-email/<token>", methods=["GET", "POST"])
def confirm_email(token):
    # Only the button uses the link up, so that a mail scanner opening it confirms nothing.
    valid = "token_hash = %s AND purpose = 'verify' AND expires_at > now()"
    hashed = hashlib.sha256(token.encode()).hexdigest()
    found = one(f"SELECT user_id FROM email_tokens WHERE {valid}", hashed)
    if found and request.method == "POST":
        db().execute("UPDATE users SET email_verified_at = now() WHERE id = %s", (found[0],))
        db().execute("DELETE FROM email_tokens WHERE user_id = %s AND purpose = 'verify'", (found[0],))
        return render_template("meet_note.html", title="Address confirmed", text="You can now invite people to meetings.",
                               href=url_for("invite"), label="Coordinate a meeting")
    if not found:
        return render_template("meet_note.html", title="Link expired", text="Ask for a new link on the meeting page.",
                               href=url_for("invite"), label="Coordinate a meeting"), 400
    return render_template("meet_note.html", title="Confirm your address", text="Press the button to show that this address is yours.",
                           button="Confirm")


def parse_people(raw):
    """([{email, grp, in_charge}], "") or (None, what is wrong)."""
    if not isinstance(raw, list) or not raw or len(raw) > MAX_PEOPLE:
        return None, f"Add between 1 and {MAX_PEOPLE} people to invite."
    people, seen = [], set()
    for item in raw:
        item = item if isinstance(item, dict) else {}
        email, group = auth.normalize_email(str(item.get("email", ""))), item.get("group")
        if not auth.EMAIL_RE.match(email) or len(email) > auth.EMAIL_MAX_CHARS or any(c in email for c in ",;<>\""):
            return None, f"{email[:100] or 'A blank entry'} is not an email address."
        if email in seen:
            return None, f"{email} is listed twice."
        if type(group) is not int or not 1 <= group <= MAX_PEOPLE:
            abort(400)
        seen.add(email)
        people.append({"email": email, "grp": group, "in_charge": item.get("in_charge") is True})
    for group in {p["grp"] for p in people}:
        if sum(p["in_charge"] for p in people if p["grp"] == group) != 1:
            return None, "Each group needs one person in charge."
    return people, ""


def parse_meeting(body, user_id):
    """(everything about a meeting but who is invited, "") or (None, what is wrong)."""
    mode, url, duration, zone = body.get("mode"), str(body.get("url") or "").strip(), body.get("duration"), body.get("timezone")
    message = str(body.get("message") or "")
    subject = " ".join(str(body.get("subject") or "").split())  # One line.
    proposed, busy = parse_slots(body.get("slots")), parse_slots(body.get("busy"), MAX_BUSY)
    try:
        ZoneInfo(zone)
    except Exception:
        return None, f"The site doesn't know your browser's time zone, {str(zone)[:60]}."
    if mode not in MODES or type(duration) is not int or not QUARTER <= duration <= 480 or duration % QUARTER or proposed is None or busy is None:
        abort(400)
    url = url if mode == "video" else ""
    if url and (not url.startswith("https://") or len(url) > 500 or any(c.isspace() for c in url)):
        return None, "A video link must start with https://."
    if len(subject) > MAX_SUBJECT:
        return None, f"Keep the email title under {MAX_SUBJECT} characters."
    if len(message) > MAX_MESSAGE:
        return None, f"Keep the message under {MAX_MESSAGE} characters."
    remind_at = body.get("remind_at", REMIND_AT)
    remind_most = body.get("remind_most", 2)  # A week.
    if type(remind_at) is not int or not 0 <= remind_at < 24 * 60 or type(remind_most) is not int or remind_most not in REMIND_GAPS:
        abort(400)
    proposed = free({"user_id": user_id, "timezone": zone}, subtract(future(proposed), busy))
    if first_start(proposed, duration) is None:
        return None, f"Paint at least one free stretch of {lasting(duration)} in the future."
    return {"timezone": zone, "subject": subject, "message": message, "mode": mode, "url": url, "duration": duration,
            "proposed": proposed, "busy": busy, "remind_at": remind_at, "remind_most": remind_most}, ""


@bp.route("/api/invites", methods=["POST"])
def create():
    user = api_user()
    body = json_body()
    if not verified(user.id):
        return refuse("Confirm your email address first.")
    people, problem = parse_people(body.get("people"))
    if problem:
        return refuse(problem)
    fields, problem = parse_meeting(body, user.id)
    if problem:
        return refuse(problem)
    stopped = [p["email"] for p in people if opted_out(p["email"], user.id)]
    if stopped:
        return jsonify(error=f"These people have asked for no more emails from you: {', '.join(stopped)}. Remove them to send.",
                       ask=[email for email in stopped if may_ask(email, user.id) == "can"]), 400
    with db().transaction():
        # The account's row is locked, so that two sends at once can't both fit under the limit.
        one("SELECT id FROM users WHERE id = %s FOR NO KEY UPDATE", user.id)
        sent = one("SELECT count(*) FROM meeting_invitees i JOIN meetings m ON m.id = i.meeting_id "
                   "WHERE m.user_id = %s AND m.created_at > now() - interval '1 day'", user.id)[0]
        if sent + len(people) > MAX_PEOPLE:
            return refuse(f"At most {MAX_PEOPLE} people can be invited in a day. Try again tomorrow.")
        meeting_id = one("INSERT INTO meetings (user_id, base_url, timezone, reply_to, subject, message, mode, url, duration, proposed, busy, "
                         "remind_at, remind_most) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id",
                         user.id, mailer.base_url(request.host), fields["timezone"], user.email, fields["subject"],
                         fields["message"], fields["mode"], fields["url"], fields["duration"], Jsonb(fields["proposed"]),
                         Jsonb(fields["busy"]), fields["remind_at"], fields["remind_most"])[0]
        for person in people:
            db().execute("INSERT INTO meeting_invitees (meeting_id, email, grp, in_charge) VALUES (%s, %s, %s, %s)",
                         (meeting_id, person["email"], person["grp"], person["in_charge"]))
        if type(body.get("replaces")) is int:
            db().execute("UPDATE meetings SET status = 'replaced' WHERE id = %s AND user_id = %s AND status = 'open'",
                         (body["replaces"], user.id))
    meeting, everyone = meeting_by(meeting_id), invitees_of(meeting_id)
    for person in everyone:
        send_invitation(meeting, person, everyone)
    send_copy(meeting, everyone)
    return jsonify(id=meeting_id)


def editable(meeting, people):
    """Whether the sender may still change it: nobody has answered."""
    return meeting["status"] == "open" and not any(p["answer"] for p in people)


@bp.route("/api/invites/<int:meeting_id>/edit", methods=["POST"])
def edit(meeting_id):
    """Changes an invitation nobody has answered. Who is invited stays as it was."""
    user = api_user()
    body = json_body()
    fields, problem = parse_meeting(body, user.id)
    if problem:
        return refuse(problem)
    with db().transaction():
        meeting = own_open(meeting_id, user.id)  # Locked, so that no answer arrives meanwhile.
        if not editable(meeting, invitees_of(meeting_id)):
            return refuse("This invitation has been answered, so it can't be edited.")
        # The revision goes up when what those invited see changes, so that an answer from a page
        # opened before is not saved. Times that have passed or been taken don't count.
        changed = (any(fields[k] != meeting[k] for k in ("timezone", "subject", "message", "mode", "url", "duration"))
                   or fields["proposed"] != free(meeting, future(meeting["proposed"])))
        db().execute("UPDATE meetings SET timezone = %s, subject = %s, message = %s, mode = %s, url = %s, duration = %s, "
                     "proposed = %s, busy = %s, remind_at = %s, remind_most = %s, revision = revision + %s WHERE id = %s",
                     (*(fields[k] for k in ("timezone", "subject", "message", "mode", "url", "duration")),
                      Jsonb(fields["proposed"]), Jsonb(fields["busy"]), fields["remind_at"], fields["remind_most"],
                      int(changed), meeting_id))
    return jsonify(ok=True)


def ms(moment):
    return moment and int(moment.timestamp() * 1000)


def expired(meeting, people):
    """An invitation that can no longer be confirmed: still open, with every time passed, both
    those proposed and any proposed instead."""
    if meeting["status"] != "open":
        return False
    instead = [a for a in group_answers(people).values() if a and a["answer"] == "counter"]
    return not future(meeting["proposed"]) and all(first_start(future(a["slots"]), length_of(a, meeting)) is None for a in instead)


def finished(meeting, people):
    """Whether nothing more will come of it, so that it may be removed from the sender's list."""
    if meeting["status"] == "confirmed":
        return meeting["start_at"] + meeting["duration"] <= now_minutes()
    return meeting["status"] in ("cancelled", "replaced") or expired(meeting, people)


@bp.route("/api/invites")
def mine():
    """The sender's latest invitations and how they stand."""
    user = api_user()
    out = []
    for m in rows("SELECT * FROM meetings WHERE user_id = %s AND NOT hidden ORDER BY id DESC LIMIT 30", user.id):
        people = invitees_of(m["id"])
        answers = group_answers(people)
        common = m["proposed"]
        shortest = min((length_of(a, m) for a in answers.values() if a and a["answer"] == "yes"), default=m["duration"])
        for answer in answers.values():
            if answer and answer["answer"] == "yes":
                common = intersect(common, answer["slots"])
        if m["status"] == "open":
            common = free(m, future(common))
        out.append({
            "id": m["id"], "status": m["status"], "editable": editable(m, people), "expired": expired(m, people), "finished": finished(m, people), "start": m["start_at"], "mode": m["mode"], "url": m["url"],
            "duration": m["duration"], "subject": m["subject"], "message": m["message"], "proposed": m["proposed"],
            # What is still on offer: without the times other meetings have taken since.
            "standing": free(m, m["proposed"]) if m["status"] == "open" else m["proposed"],
            "clash": m["status"] == "open" and all(a and a["answer"] == "yes" for a in answers.values())
                     and first_start(common, shortest) is None,
            "created": ms(m["created_at"]), "copy_viewed": ms(m["sender_viewed_at"]), "remind_at": m["remind_at"], "remind_most": m["remind_most"],
            "people": [{"email": p["email"], "group": p["grp"], "in_charge": p["in_charge"],
                        "stopped": opted_out(p["email"], user.id), "ask": may_ask(p["email"], user.id), "link": link(m, p), "viewed": ms(p["viewed_at"]),
                        "answer": p["answer"], "answered": ms(p["answered_at"]), "slots": p["slots"],
                        "reminded": p["reminder_times"], "seen": ms(p["seen_at"]), "duration": length_of(p, m)} for p in people],
            "groups": [{"group": g, "by": a and a["email"], "answer": a and a["answer"], "slots": a["slots"] if a else [],
                        "duration": length_of(a, m) if a else m["duration"],
                        "free": free(m, future(a["slots"])) if a and a["answer"] == "counter" and m["status"] == "open" else []}
                       for g, a in sorted(answers.items())],
        })
    return jsonify(meetings=out)


def own_open(meeting_id, user_id):
    meeting = meeting_by(meeting_id, lock=True)
    if not meeting or meeting["user_id"] != user_id:
        abort(404)
    if meeting["status"] not in ("open", "confirmed"):
        abort(409)
    return meeting


@bp.route("/api/invites/<int:meeting_id>/cancel", methods=["POST"])
def cancel(meeting_id):
    user = api_user()
    json_body()
    with db().transaction():
        meeting = own_open(meeting_id, user.id)
        db().execute("UPDATE meetings SET status = 'cancelled' WHERE id = %s", (meeting_id,))
        change_tasks(user.id, lambda tasks: [t for t in tasks if t.get("id") != f"meet-{meeting_id}"])
    for person in invitees_of(meeting_id):
        mail_person(meeting, person, f"Cancelled: meeting with {meeting['sender']}",
                    f"{meeting['sender']} has cancelled the meeting.")
    return jsonify(ok=True)


@bp.route("/api/invites/<int:meeting_id>/remove", methods=["POST"])
def remove(meeting_id):
    """Takes a finished invitation off the sender's list. A live one must be cancelled first, so
    that nobody is left expecting a meeting."""
    user = api_user()
    json_body()
    with db().transaction():
        meeting = meeting_by(meeting_id, lock=True)
        if not meeting or meeting["user_id"] != user.id:
            abort(404)
        if not finished(meeting, invitees_of(meeting_id)):
            abort(409)
        db().execute("UPDATE meetings SET hidden = TRUE WHERE id = %s", (meeting_id,))
    return jsonify(ok=True)


@bp.route("/api/invites/<int:meeting_id>/accept", methods=["POST"])
def accept(meeting_id):
    """Takes a time that the one group proposed instead."""
    user = api_user()
    start = json_body().get("start")
    with db().transaction():
        meeting = own_open(meeting_id, user.id)
        lock_calendar(user.id)
        answers = group_answers(invitees_of(meeting_id))
        answer = next(iter(answers.values()))
        if meeting["status"] != "open" or len(answers) != 1 or not answer or answer["answer"] != "counter":
            abort(409)
        length = length_of(answer, meeting)
        if type(start) is not int or not any(a <= start and start + length <= b for a, b in future(answer["slots"])):
            abort(400)
        if not any(a <= start and start + length <= b for a, b in free(meeting, future(answer["slots"]))):
            return refuse("You have another meeting then.")
        confirm(meeting, start, length)
    return jsonify(ok=True)


@bp.route("/api/invites/ask", methods=["POST"])
def ask():
    """The one request to someone who stopped this sender's emails to allow them again. Its words
    are fixed, so that it can't carry anything else."""
    user = api_user()
    email = str(json_body().get("email") or "")
    if may_ask(email, user.id) != "can" or not one(
            "UPDATE mail_optouts SET requested_at = now() WHERE lower(email) = lower(%s) AND user_id = %s "
            "AND requested_at IS NULL RETURNING email", email, user.id):
        return refuse("No request can be sent to that address.")
    allow = mailer.base_url(request.host) + url_for("invites.allow", token=allow_token(user.id, email))
    mailer.send_email(email, f"{user.email} asks to send you meeting invitations again",
                      f"You asked {mailer.SITE_NAME} for no more emails from {user.email}. They ask you to allow them to "
                      f"write about meeting times again.\n\nTo allow it: {allow}\n\nTo keep it as it is, do nothing. "
                      "This is the only time you will be asked.\n")
    return jsonify(ok=True)


@bp.route("/allow/<token>", methods=["GET", "POST"])
def allow(token):
    try:
        user_id, email = base64.urlsafe_b64decode(token.split(".")[0]).decode().split(":", 1)
        user_id = int(user_id)
    except ValueError:
        abort(404)
    if not hmac.compare_digest(token.encode(), allow_token(user_id, email).encode()):
        abort(404)
    found = one("SELECT email FROM users WHERE id = %s", user_id)
    if not found:
        abort(404)
    sender = found[0]
    if request.method == "POST":
        db().execute("DELETE FROM mail_optouts WHERE lower(email) = lower(%s) AND user_id = %s", (email, user_id))
        mailer.send_email(sender, f"{email} allows your invitations again",
                          f"{email} has allowed you to send them meeting invitations again.\n")
        return render_template("meet_note.html", title="Done", text=f"{sender} can send invitations to {email} again.")
    return render_template("meet_note.html", title="Allow invitations again",
                           text=f"Press the button to let {sender} send meeting invitations to {email} again.", button="Allow")


# ---- The invited person's side ----

def invited(token):
    """(the meeting, the person) a link is for. 404 for a link that was not made here."""
    number = token.split(".")[0]
    if not (number.isascii() and number.isdigit() and len(number) < 16) or not hmac.compare_digest(token.encode(), token_for(int(number)).encode()):
        abort(404)
    found = rows("SELECT * FROM meeting_invitees WHERE id = %s", int(number))
    if not found:
        abort(404)
    return meeting_by(found[0]["meeting_id"]), found[0]


def meet_page(token, problem="", saved=False, status=200):
    meeting, person = invited(token)
    people = invitees_of(meeting["id"])
    answer = group_answers(people)[person["grp"]]
    proposed = future(meeting["proposed"])
    state = meeting["status"] if meeting["status"] != "open" or proposed else "over"
    taken = taken_by_meetings(meeting, [[now_minutes(), meeting["proposed"][-1][1] + 7 * 24 * 60]]) if state == "open" else []
    proposed = subtract(proposed, taken)
    gone = state == "open" and not proposed
    group = [p for p in people if p["grp"] == person["grp"]]
    data = {"zone": meeting["timezone"], "duration": meeting["duration"], "proposed": proposed, "busy": merge(meeting["busy"] + taken), "open": state == "open",
            "answer": answer and {"answer": answer["answer"], "slots": answer["slots"], "duration": length_of(answer, meeting)},
            "pick": request.args.get("pick", type=int), "start": meeting["start_at"]}
    data["seen"] = url_for("invites.seen", token=token)
    return render_template("meet.html", copy=False, meeting=meeting, person=person, group=group, answer=answer, state=state, data=data,
                           mode=MODES[meeting["mode"]], length=lasting(meeting["duration"]), problem=problem, saved=saved, gone=gone,
                           sender_zone=zone_name(meeting["timezone"], meeting["start_at"] or meeting["proposed"][0][0]),
                           stop=url_for("invites.stop", token=token),
                           # The colour the answer just given flashes in.
                           flash={"yes": "yes", "no": "no", "counter": "counter"}.get(saved)), status


@bp.route("/meet/<token>")
def meet(token):
    # Only looks: mail scanners open links, so nothing is answered without pressing a button.
    return meet_page(token, saved="saved" in request.args)


@bp.route("/api/meet/<token>/seen", methods=["POST"])
def seen(token):
    """Sent by the page's script once it is open in a browser, since mail scanners fetch links
    without running it. The sender looking through a share link doesn't count."""
    meeting, person = invited(token)
    json_body()
    user = auth.current_user()
    if not user or user.id != meeting["user_id"]:
        db().execute("UPDATE meeting_invitees SET viewed_at = coalesce(viewed_at, now()), seen_at = now() WHERE id = %s",
                     (person["id"],))
    return jsonify(ok=True)


def copied(token):
    """The meeting whose sender's copy a link is for. 404 for a link that was not made here."""
    number = token.split(".")[0]
    if not (number.isascii() and number.isdigit() and len(number) < 16) or not hmac.compare_digest(token.encode(), copy_token(int(number)).encode()):
        abort(404)
    meeting = meeting_by(int(number))
    if not meeting:
        abort(404)
    return meeting


@bp.route("/meet/copy/<token>")
def own_copy(token):
    """The invitation as those invited see it, only to be looked at."""
    meeting = copied(token)
    proposed = future(meeting["proposed"])
    state = meeting["status"] if meeting["status"] != "open" or proposed else "over"
    taken = taken_by_meetings(meeting, [[now_minutes(), meeting["proposed"][-1][1] + 7 * 24 * 60]]) if state == "open" else []
    data = {"zone": meeting["timezone"], "duration": meeting["duration"], "proposed": subtract(proposed, taken),
            "busy": merge(meeting["busy"] + taken), "open": False, "answer": None, "pick": None, "start": meeting["start_at"],
            "seen": url_for("invites.copy_seen", token=token)}
    return render_template("meet.html", copy=True, meeting=meeting, person=None, group=[], answer=None, state=state, data=data,
                           mode=MODES[meeting["mode"]], length=lasting(meeting["duration"]), problem="", saved=False, gone=False,
                           sender_zone=zone_name(meeting["timezone"], meeting["start_at"] or meeting["proposed"][0][0]), flash=None)


@bp.route("/api/meet/copy/<token>/seen", methods=["POST"])
def copy_seen(token):
    """Sent by the script of the sender's copy, as seen() is by an invited person's page."""
    meeting = copied(token)
    json_body()
    db().execute("UPDATE meetings SET sender_viewed_at = coalesce(sender_viewed_at, now()) WHERE id = %s", (meeting["id"],))
    return jsonify(ok=True)


@bp.route("/meet/<token>", methods=["POST"])
def answer_invitation(token):
    meeting, person = invited(token)
    action = request.form.get("action")
    if action not in ("yes", "no", "counter"):
        abort(400)
    try:
        slots = parse_slots(json.loads(request.form.get("slots") or "[]")) if action != "no" else []
    except ValueError:
        slots = None
    length = request.form.get("duration", type=int) if request.form.get("duration") else meeting["duration"]
    if slots is None or length is None or not QUARTER <= length <= 480 or length % QUARTER:
        abort(400)
    with db().transaction():
        meeting = meeting_by(meeting["id"], lock=True)  # One answer at a time.
        if meeting["status"] != "open" or not future(meeting["proposed"]):
            return meet_page(token, "This invitation is closed, so your answer wasn't saved.", status=409)
        if request.form.get("revision", meeting["revision"], type=int) != meeting["revision"]:
            return meet_page(token, "The invitation has just been changed, so your answer wasn't saved. Please look again.", status=409)
        lock_calendar(meeting["user_id"])
        if action == "yes":
            slots = intersect(future(slots), meeting["proposed"])
        elif action == "counter":
            slots = subtract(subtract(future(slots), meeting["proposed"]), meeting["busy"])
        picked, slots = slots, free(meeting, slots)
        if action != "no" and first_start(slots, length) is None:
            if first_start(picked, length) is not None:
                return meet_page(token, "Those times have since been taken. Please choose others.", status=409)
            return meet_page(token, f"Paint at least {lasting(length)} in one stretch.", status=400)
        before = group_answers(invitees_of(meeting["id"]))[person["grp"]]
        db().execute("UPDATE meeting_invitees SET answer = %s, slots = %s, duration = %s, answered_at = now(), "
                     "viewed_at = coalesce(viewed_at, now()) WHERE id = %s",
                     (action, Jsonb(slots), length, person["id"]))
        if before and before["answer"] == action and before["slots"] == slots and length_of(before, meeting) == length:
            return meet_page(token, saved=action)  # Nothing new to tell anyone.
        answers = group_answers(invitees_of(meeting["id"]))
        start = None
        if all(a and a["answer"] == "yes" for a in answers.values()):
            common = future(meeting["proposed"])
            for each in answers.values():
                common = intersect(common, each["slots"])
            common = free(meeting, common)
            shortest = min(length_of(a, meeting) for a in answers.values())
            start = first_start(common, shortest)
        if start is not None:
            confirm(meeting, start, shortest)
        else:
            said = {"yes": "picked times", "no": "declined", "counter": "proposed other times"}[action]
            clash = ("\n\nEvery group has picked times, but no time suits them all."
                     if all(a and a["answer"] == "yes" for a in answers.values()) else "")
            listed = "".join(f"\n  {span(s, meeting['timezone'])}" for s in slots)
            mail_sender(meeting, f"{person['email']} {said}", f"{person['email']} {said}.{listed}"
                        + (f"\nLength: {lasting(length)} (you asked for {lasting(meeting['duration'])})." if action != "no" and length != meeting["duration"] else "")
                        + clash, reply_to=person["email"])
    return meet_page(token, saved=action)


@bp.route("/meet/<token>/stop", methods=["GET", "POST"])
def stop(token):
    meeting, person = invited(token)
    if request.method == "POST":
        whom = None if request.form.get("choice") == "all" else meeting["user_id"]
        new = db().execute("INSERT INTO mail_optouts (email, user_id) VALUES (%s, %s) ON CONFLICT DO NOTHING", (person["email"], whom)).rowcount
        if new:
            email = person["email"]
            mail_sender(meeting, f"{email} has stopped your emails" if whom else f"{email} has stopped all invitations",
                        f"{email} has asked for no more emails from you. You can't send them further scheduling messages, "
                        "but you can send one last request to allow it, from the invitation's card:" if whom else
                        f"{email} has asked for no more invitations from anyone. You can't send them further scheduling messages.")
        return render_template("meet_note.html", title="Done",
                               text=f"No more invitations will be sent to {person['email']}." if whom is None else
                               f"No more emails will be sent to {person['email']} from {meeting['sender']}, who has been told "
                               "and may ask you just once to allow them again.")
    return render_template("meet_note.html", title="Stop these emails", text=f"Which emails should {person['email']} stop getting?",
                           choices=[("sender", f"Those from this person ({meeting['sender']})"), ("all", f"All invitations sent through {mailer.SITE_NAME}")])


# ---- Reminders ----

def may_remind(meeting, person, local):
    """Whether it is long enough since this person's last reminder about this meeting."""
    ages = [(local.date() - datetime.fromtimestamp(t / 1000, local.tzinfo).date()).days for t in person["reminder_times"]]
    return all(age >= REMIND_GAPS[meeting["remind_most"]] for age in ages)


def reminder_due(meeting, person, local):
    """Whether today is the day for a person's next reminder to answer. The first is a gap after
    sending, but no later than the last chosen time of day before a quarter of the way through the
    period the proposed times cover."""
    today = local.replace(hour=meeting["remind_at"] // 60, minute=meeting["remind_at"] % 60, second=0, microsecond=0)
    if today <= meeting["created_at"]:
        return False  # That time of day had gone by when the invitation was sent.
    since = (person["reminded_at"] or meeting["created_at"]).astimezone(local.tzinfo).date()
    due = since + timedelta(days=REMIND_GAPS[meeting["remind_most"]])
    if not person["reminder_times"]:
        first, last = meeting["proposed"][0][0], meeting["proposed"][-1][1]
        quarter = datetime.fromtimestamp((3 * first + last) * 15, local.tzinfo)
        latest = quarter.replace(hour=today.hour, minute=today.minute, second=0, microsecond=0)
        due = min(due, (latest if latest < quarter else latest - timedelta(days=1)).date())
    return local.date() >= due and may_remind(meeting, person, local)


def send_reminders(now=None):
    """Reminds only the person in charge of each group, at the time of day the sender chose: to
    answer, and on the day of a confirmed meeting. Nobody gets more than one a day from a sender,
    or more about one meeting than may_remind allows.
    Returns how many."""
    sent, now = 0, now or datetime.now(timezone.utc)
    for row in db().execute("SELECT id FROM meetings WHERE status IN ('open', 'confirmed')").fetchall():
        with db().transaction():
            meeting = meeting_by(row[0], lock=True)
            people = invitees_of(meeting["id"])
            local = now.astimezone(ZoneInfo(meeting["timezone"]))
            if meeting["status"] == "open" and future(meeting["proposed"]):
                if local.hour * 60 + local.minute < meeting["remind_at"]:
                    continue
                answers = group_answers(people)
                midnight = local.replace(hour=0, minute=0, second=0, microsecond=0)
                for person in people:
                    if (person["in_charge"] and not answers[person["grp"]] and reminder_due(meeting, person, local)
                            and not opted_out(person["email"], meeting["user_id"])
                            # Nor if another of this sender's meetings has reminded them today.
                            and not one("SELECT 1 FROM meeting_invitees i JOIN meetings m ON m.id = i.meeting_id "
                                        "WHERE m.user_id = %s AND lower(i.email) = lower(%s) AND i.reminded_at >= %s",
                                        meeting["user_id"], person["email"], midnight)):
                        send_invitation(meeting, person, people, subject_prefix="Reminder: ", wait=True)
                        db().execute("UPDATE meeting_invitees SET reminders = reminders + 1, reminded_at = %s, "
                                     "reminder_times = reminder_times || %s WHERE id = %s", (now, Jsonb([ms(now)]), person["id"]))
                        sent += 1
            elif (meeting["status"] == "confirmed" and not meeting["reminded"]
                    and day_before(meeting, meeting["start_at"]) <= now < datetime.fromtimestamp(meeting["start_at"] * 60, timezone.utc)):
                at = f"{when(meeting['start_at'], meeting['timezone'])} {zone_name(meeting['timezone'], meeting['start_at'])}"
                for person in people:
                    if person["in_charge"] and may_remind(meeting, person, local) and not opted_out(person["email"], meeting["user_id"]):
                        db().execute("UPDATE meeting_invitees SET reminded_at = %s, reminder_times = reminder_times || %s WHERE id = %s",
                                     (now, Jsonb([ms(now)]), person["id"]))
                        mail_person(meeting, person, f"Reminder: meeting {at}", f"Your meeting with {meeting['sender']} is at {at}.", wait=True)
                        sent += 1
                db().execute("UPDATE meetings SET reminded = TRUE WHERE id = %s", (meeting["id"],))
    return sent


@bp.cli.command("send-reminders")
def send_reminders_command():
    """Sends the meeting reminders that are due (run every quarter hour)."""
    with current_app.test_request_context():  # For url_for.
        click.echo(f"Sent {send_reminders()} reminders.")
