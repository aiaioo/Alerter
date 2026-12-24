"""Run with a throwaway database: createdb minclutter_test && python3 test_app.py"""

import os
import re
import time

os.environ["DATABASE_URL"] = os.environ.get("TEST_DATABASE_URL", "dbname=minclutter_test")

from app import app, db

with app.app_context():
    db().execute("DROP TABLE IF EXISTS mail_optouts, meeting_invitees, meetings, terminal_tokens, terminal_spans, devices, signup_captchas, documents, email_tokens, user_sessions, users")
assert app.test_cli_runner().invoke(args=["init-db"]).exit_code == 0


def csrf(client, path):
    return re.search(r'name="csrf" value="(\w+)"', client.get(path).get_data(as_text=True))[1]


def solved(client):
    """The form token and the answer to a fresh sign-up page's captcha."""
    page = client.get("/signup").get_data(as_text=True)
    captcha_id = re.search(r'name="captcha_id" value="([\w-]+)"', page)[1]
    with app.app_context():
        answer = db().execute("SELECT answer FROM signup_captchas WHERE id = %s", (captcha_id,)).fetchone()[0]
    return {"csrf": re.search(r'name="csrf" value="(\w+)"', page)[1],
            "captcha_id": captcha_id, "captcha_answer": answer.lower()}


def account_captcha(client, which):
    """The form token and the answer for one of the account page's two forms."""
    page = client.get("/account/").get_data(as_text=True)
    captcha_id = re.findall(r'name="captcha_id" value="([\w-]+)"', page)[which]
    with app.app_context():
        answer = db().execute("SELECT answer FROM signup_captchas WHERE id = %s", (captcha_id,)).fetchone()[0]
    return {"csrf": re.search(r'name="csrf" value="(\w+)"', page)[1],
            "captcha_id": captcha_id, "captcha_answer": answer}


def signed_up(email):
    client = app.test_client()
    form = {"email": email, "accept_terms": "1", "password": "long enough", "confirm": "long enough", **solved(client)}
    assert client.post("/signup", data=form).status_code == 302
    return client


anonymous = app.test_client()
assert anonymous.get("/").location == "/plan/"
assert anonymous.get("/shepherd/").location == "/shepherds/"
assert anonymous.get("/limits/").location == "/shields/"
for path in ("/home/", "/plan/", "/goals/"):
    welcome = anonymous.get(path).get_data(as_text=True)
    assert 'action="/signin"' in welcome and "A distraction shield" in welcome and 'class="areas"' in welcome
assert anonymous.get("/api/data").status_code == 401
assert anonymous.post("/signin", data={}).status_code == 400  # No form token.

assert anonymous.get("/terms/").status_code == 200
assert anonymous.get("/privacy/").status_code == 200
form = {"email": "no@example.com", "password": "long enough", "confirm": "long enough", **solved(anonymous)}
refused = anonymous.post("/signup", data=form)
assert refused.status_code == 400 and "accept the terms" in refused.get_data(as_text=True)
assert "accept_terms" not in anonymous.get("/signin").get_data(as_text=True)

# A wrong answer is refused, and uses up the challenge.
form = {**form, "accept_terms": "1", **solved(anonymous)}
for answer in ("wrong", form["captcha_answer"]):
    refused = anonymous.post("/signup", data={**form, "captcha_answer": answer})
    assert refused.status_code == 400 and "match the image" in refused.get_data(as_text=True)

ann, bob = signed_up("ann@example.com"), signed_up("bob@example.com")
put = lambda client, value, version, **kw: client.put("/api/data/tasks", json={"value": value, "version": version}, **kw)
assert put(ann, ["</script>"], 0).json == {"version": 1}
assert put(ann, ["two"], 1).json == {"version": 2}
stale = put(ann, ["old"], 1)
assert stale.status_code == 409 and stale.json == {"value": ["two"], "version": 2}
assert put(ann, ["again"], 0).status_code == 409
assert bob.get("/api/data").json == {}
# Alarms heard: saying so anywhere is seen everywhere, by that user only.
assert anonymous.get("/api/heard").status_code == 401
assert anonymous.post("/api/devices/heartbeat", json={"id": "laptop-0001"}).status_code == 401
assert ann.post("/api/devices/heartbeat", json={"id": "x"}).status_code == 400
assert ann.post("/api/devices/heartbeat", data="x").status_code == 400
assert ann.post("/api/devices/heartbeat", json={"id": "laptop-0001", "label": "Chrome"}).json == {"alerter": True, "devices": 1, "every": 15}
assert ann.post("/api/devices/heartbeat", json={"id": "phone-00002"}).json == {"alerter": False, "devices": 2, "every": 30}
assert ann.post("/api/devices/heartbeat", json={"id": "laptop-0001"}).json["alerter"] is True
assert bob.post("/api/devices/heartbeat", json={"id": "phone-00002"}).json == {"alerter": True, "devices": 1, "every": 15}  # per user
with app.app_context():  # the laptop goes quiet: the phone takes over
    db().execute("UPDATE devices SET last_seen = now() - interval '3 hours' WHERE device_id = 'laptop-0001'")
assert ann.post("/api/devices/heartbeat", json={"id": "phone-00002"}).json == {"alerter": True, "devices": 1, "every": 15}
assert ann.post("/api/devices/heartbeat", json={"id": "laptop-0001"}).json == {"alerter": True, "devices": 2, "every": 15}  # back: the lowest id again
# The one that sounds the alarms checks in every 15 minutes, so 40 minutes of silence is enough to lose its place; the others are given 75.
with app.app_context():
    db().execute("UPDATE devices SET last_seen = now() - interval '40 minutes' WHERE device_id = 'laptop-0001'")
assert ann.post("/api/devices/heartbeat", json={"id": "phone-00002"}).json == {"alerter": True, "devices": 1, "every": 15}
assert ann.post("/api/devices/heartbeat", json={"id": "laptop-0001"}).json == {"alerter": True, "devices": 2, "every": 15}  # back
assert ann.post("/api/devices/heartbeat", json={"id": "phone-00002"}).json == {"alerter": False, "devices": 2, "every": 30}
page = ann.get("/account/").get_data(as_text=True)
assert "Chrome: seen just now, sounds the alarms" in page and "Unnamed device: seen just now</li>" in page
assert "phone" not in page and "Chrome" not in bob.get("/account/").get_data(as_text=True)
assert anonymous.post("/api/heard", json={"ids": ["x"]}).status_code == 401
assert ann.get("/api/heard").json == {"ids": {}}
assert ann.post("/api/heard", json={"ids": ["2026-12-10|wake"]}).status_code == 200
assert ann.post("/api/heard", json={"ids": ["2026-12-10|stage0", "2026-12-10|wake"]}).status_code == 200
assert sorted(ann.get("/api/heard").json["ids"]) == ["2026-12-10|stage0", "2026-12-10|wake"]
assert bob.get("/api/heard").json == {"ids": {}}
assert ann.post("/api/heard", data="x").status_code == 400  # JSON only
assert ann.post("/api/heard", json={"ids": "wake"}).status_code == 400
assert ann.post("/api/heard", json={"ids": [1]}).status_code == 400
with app.app_context():  # Old ones are forgotten.
    db().execute("UPDATE documents SET value = '{\"ids\": {\"old\": 1}}' WHERE key = 'heard' AND user_id = (SELECT id FROM users WHERE email = 'ann@example.com')")
assert ann.post("/api/heard", json={"ids": ["new"]}).status_code == 200
assert list(ann.get("/api/heard").json["ids"]) == ["new"]
# What the extension plays is worked out here, from the user's own data, for their own date.
cy = signed_up("cy@example.com")
assert anonymous.get("/api/alarms?date=2026-12-14").status_code == 401
for bad in ("", "?date=", "?date=abc", "?date=2026-13-01", "?date=2026-1-1", "?date=20261214"):
    assert cy.get("/api/alarms" + bad).status_code == 400, bad
assert [x["id"] for x in cy.get("/api/alarms?date=2026-12-14").json["instructions"]["alarms"]][:2] == ["wake", "stage0"]  # on unless switched off
assert cy.put("/api/data/routine", json={"value": {"enabled": True, "wake": "06:00", "voice": "Daniel", "lockUntilReady": True,
                                                   "stages": [{"name": "A", "minutes": 30}]}, "version": 0}).status_code == 200
event = {"id": "t", "title": "Dentist", "repeat": "once", "done": False, "due": None, "dueTime": None,
         "places": [{"id": "p", "date": "2026-12-14", "time": "09:00", "length": 30, "moved": {}, "done": {}}]}
assert cy.put("/api/data/tasks", json={"value": [event], "version": 0}).status_code == 200
made = cy.get("/api/alarms?date=2026-12-14").json["instructions"]
assert made["voice"] == "Daniel" and made["locks"][0] == {"date": "2026-12-14", "from": 360, "until": 390}
assert [(x["id"], x["at"]) for x in made["alarms"] if x["date"] == "2026-12-14" and x["id"].startswith("event ")] == \
    [("event t 09:00 ahead120", 420), ("event t 09:00 ahead60", 480), ("event t 09:00", 510), ("event t 09:00 again", 535)]
# Junk in saved data (not the right shape) is skipped, not an error.
assert ann.get("/api/alarms?date=2026-12-14").status_code == 200 and bob.get("/api/alarms?date=2026-12-14").status_code == 200
assert "Dentist" not in str(ann.get("/api/alarms?date=2026-12-14").json) + str(bob.get("/api/alarms?date=2026-12-14").json)  # only the user's own data
# Deferring waking up by 30 minutes: the flow comes later, and the deferrals and the time up are kept.
assert anonymous.post("/api/defer", json={"kind": "wake", "date": "2026-12-14", "time": "06:00"}).status_code == 401
for bad in ({}, {"kind": "nap", "date": "2026-12-14", "time": "06:00"}, {"kind": "wake", "date": "2026-12-14", "time": "6:00"}, {"kind": "wake", "date": "x", "time": "06:00"}):
    assert cy.post("/api/defer", json=bad).status_code == 400, bad
assert cy.post("/api/defer", json={"kind": "wake", "date": "2026-12-14", "time": "06:00"}).json["shifts"]["2026-12-14"]["wake"]["by"] == 30
assert cy.post("/api/defer", json={"kind": "wake", "date": "2026-12-14", "time": "06:30"}).json["shifts"]["2026-12-14"]["wake"]["by"] == 60
later = cy.get("/api/alarms?date=2026-12-14").json["instructions"]
assert [(x["id"], x["at"]) for x in later["alarms"] if x["date"] == "2026-12-14"][:2] == [("wake+60", 420), ("stage0+60", 420)]
assert later["locks"][0] == {"date": "2026-12-14", "from": 420, "until": 450}
assert cy.post("/api/heard", json={"ids": ["2026-12-14 wake+60"], "time": "07:02"}).status_code == 200
kept = cy.get("/api/data/shifts").json
assert kept["value"]["2026-12-14"]["wake"] == {"by": 60, "heard": "07:02", "deferrals": [{"at": "06:00", "by": 30}, {"at": "06:30", "by": 30}]}
assert ann.get("/api/data/shifts").status_code == 404  # only the user's own
assert cy.put("/api/data/routine", json={"value": {"enabled": False}, "version": 1}).status_code == 200
assert cy.get("/api/alarms?date=2026-12-14").json == {"instructions": None}
# A spell with restrictions switched off is counted as a break once they are on again.
dee = signed_up("dee@example.com")
def switch(on, version):
    assert dee.put("/api/data/settings", json={"value": {"enabled": on}, "version": version}).status_code == 200
switch(True, 0)
switch(False, 1)
switch(False, 2)  # another setting saved while off: the spell goes on
assert dee.get("/api/data/breaks").status_code == 404
with app.app_context():
    db().execute("UPDATE documents SET value = '{\"at\": 1000}' WHERE key = 'off-since'")
switch(True, 3)
switch(True, 4)
assert dee.get("/api/data/breaks").json == {"value": [1000], "version": 1}
switch(False, 5)
assert dee.put("/api/data/settings", json={"value": {"enabled": True}, "version": 1}).status_code == 409  # not saved, so still off
assert dee.get("/api/data/breaks").json["value"] == [1000]
switch(True, 6)
kept = dee.get("/api/data/breaks").json
assert kept["version"] == 2 and kept["value"][0] == 1000
assert time.time() * 1000 - kept["value"][1] >= 5 * 60 * 1000  # already over
# The calendar saved for a week that is over is never changed; weeks can only be added.
week1 = {"week": "2026-12-07", "savedOn": "2026-12-13", "goals": []}
assert cy.put("/api/data/goal-history", json={"value": {"weeks": [week1], "draft": None}, "version": 0}).status_code == 200
assert cy.put("/api/data/goal-history", json={"value": {"weeks": [{**week1, "savedOn": "2026-12-12"}], "draft": None}, "version": 1}).status_code == 409
assert cy.put("/api/data/goal-history", json={"value": {"weeks": [], "draft": None}, "version": 1}).status_code == 409
assert cy.put("/api/data/goal-history", json={"value": {"nope": 1}, "version": 1}).status_code == 409
assert cy.get("/api/data/goal-history").json["value"]["weeks"] == [week1]
assert cy.put("/api/data/goal-history", json={"value": {"weeks": [week1, {**week1, "week": "2026-12-14"}], "draft": {"week": "2026-12-21", "goals": []}}, "version": 1}).status_code == 200
# Changes of goals' states are kept with the time they happened, only ever added to.
ev = {"id": "g1", "name": "Write", "from": None, "to": "inactive", "at": "2026-12-10T09:30:00.000Z", "offset": -330}
assert anonymous.post("/api/goal-events", json={"events": [ev]}).status_code == 401
for bad in ({}, {"events": []}, {"events": [{**ev, "to": "weird"}]}, {"events": [{**ev, "at": "yesterday"}]}, {"events": [{**ev, "from": "active", "to": "active"}]},
            {"events": [{**ev, "offset": "x"}]}, {"events": [{**ev, "to": None}]}, {"events": ["x"]}, {"events": [ev, 5]}):
    assert cy.post("/api/goal-events", json=bad).status_code == 400, bad
assert cy.post("/api/goal-events", data="x").status_code == 400
assert cy.post("/api/goal-events", json={"events": [ev]}).status_code == 200
assert cy.post("/api/goal-events", json={"events": [{**ev, "from": "inactive", "to": "active", "at": "2026-12-11T10:00:00.000Z"}]}).status_code == 200
assert [e["to"] for e in cy.get("/api/data/goal-events").json["value"]["events"]] == ["inactive", "active"]
assert cy.put("/api/data/goal-events", json={"value": {"events": []}, "version": 2}).status_code == 405  # no rewriting
assert ann.get("/api/data/goal-events").status_code == 404
assert ann.put("/api/data/other", json={"value": 1, "version": 0}).status_code == 404
assert ann.put("/api/data/tasks", data="x").status_code == 415

put(bob, ["</script><b>"], 0)
assert "</script><b>" not in bob.get("/plan/").get_data(as_text=True)

token = ann.post("/api/token", json={}).json["token"]
bearer = {"Authorization": f"Bearer {token}"}
assert anonymous.get("/api/data", headers=bearer).json["tasks"]["value"] == ["two"]

# "Delay next goal" paints today's hours: the goal under way goes on, the next one starts 30 minutes later.
goals_doc = [{"id": "ga", "name": "A", "colour": "#111", "met": False, "slots": [{"day": 1, "start": 540, "end": 600}]},
             {"id": "gb", "name": "B", "colour": "#222", "met": False, "slots": [{"day": 1, "start": 600, "end": 720}]}]
goals_version = (ann.get("/api/data/goals").json or {}).get("version", 0)
assert ann.put("/api/data/goals", json={"value": goals_doc, "version": goals_version}).status_code == 200
assert ann.post("/api/delay-goal", json={"date": "2026-12-14", "time": "13:00"}).status_code == 409  # nothing later
assert ann.post("/api/delay-goal", json={"date": "nonsense", "time": "09:30"}).status_code == 409
assert ann.post("/api/delay-goal", data="x").status_code == 400
assert anonymous.post("/api/delay-goal", json={"date": "2026-12-14", "time": "09:30"}).status_code == 401
assert ann.post("/api/delay-goal", json={"date": "2026-12-14", "time": "09:30"}).status_code == 200
week_doc = ann.get("/api/data/actuals").json["value"]["2026-12-14"]
assert week_doc["slots"] == [["ga", 1, 540, 630], ["gb", 1, 630, 720]] and len(week_doc["undo"]) == 1
assert ann.post("/api/delay-goal", json={"date": "2026-12-14", "time": "10:05"}).status_code == 200  # and again: 30 minutes more
assert ann.get("/api/data/actuals").json["value"]["2026-12-14"]["slots"] == [["ga", 1, 540, 660], ["gb", 1, 660, 720]]
assert ann.post("/api/delay-goal", json={"date": "2026-12-14", "time": "11:30", "start": 660}).status_code == 200  # b's own start, pressed late
assert ann.get("/api/data/actuals").json["value"]["2026-12-14"]["slots"] == [["ga", 1, 540, 690], ["gb", 1, 690, 720]]
assert ann.post("/api/delay-goal", json={"date": "2026-12-14", "time": "11:30", "start": 1}).status_code == 409
assert ann.post("/api/delay-goal", json={"date": "2026-12-14", "time": "11:30", "start": "x"}).status_code == 409
assert ann.put("/api/data/gcal", json={"value": {}, "version": 0}).status_code == 200
assert ann.put("/api/data/occasions", json={"value": [], "version": 0}).status_code == 200

# Saves are a document a month, left out unless asked for.
month = lambda m, value, version: ann.put(f"/api/data/saves-{m}", json={"value": value, "version": version})
assert month("2026-12", [{"time": 1}], 0).json == {"version": 1}
assert month("2026-13", [], 0).status_code == 404
assert "saves-2026-12" not in ann.get("/api/data").json
assert ann.get("/api/data?saves=versions").json["saves-2026-12"] == {"value": None, "version": 1}
assert ann.get("/api/data/saves-2026-12").json == {"value": [{"time": 1}], "version": 1}
assert ann.get("/api/data/saves-2026-11").status_code == 404
assert month("2026-12", [], 0).json == {"value": [{"time": 1}], "version": 1}
assert b"saves-2026-12" not in ann.get("/plan/").data and b"saves-2026-12" in ann.get("/metrics/").data

assert 'action="/signin"' not in ann.get("/home/").get_data(as_text=True)
for path in ("/home/", "/plan/", "/goals/", "/metrics/", "/account/"):
    assert ann.get(path).status_code == 200, path
# The calendar's grip bar is on the right unless the account says left.
assert "data-grip-side" not in ann.get("/plan/").get_data(as_text=True)
assert 'value="right" checked' in ann.get("/account/").get_data(as_text=True)
prefs = ann.get("/api/data").json.get("prefs", {"value": {}, "version": 0})
assert ann.put("/api/data/prefs", json={"value": {**prefs["value"], "gripSide": "left"}, "version": prefs["version"]}).status_code == 200
assert '<html lang="en" data-grip-side="left">' in ann.get("/plan/").get_data(as_text=True)
assert 'value="left" checked' in ann.get("/account/").get_data(as_text=True)
assert ann.get("/shields/").location == "/shepherds/#shields"
assert b'id="tab-shields"' in ann.get("/shepherds/").data
assert ann.get("/queue/").status_code == 404  # the saved content is a tab of the Plan page

result = app.test_cli_runner().invoke(args=["set-password", "ann@example.com"], input="another one\nanother one\n")
assert result.exit_code == 0, result.output
assert ann.get("/api/data").status_code == 401  # Signed out everywhere.
assert anonymous.get("/api/data", headers=bearer).status_code == 401

# Changing the password needs the old one and a captcha.
other = app.test_client()
form = {"email": "bob@example.com", "password": "long enough", "csrf": csrf(other, "/signin")}
assert other.post("/signin", data=form).status_code == 302
change = {"current": "long enough", "password": "much longer", "confirm": "much longer"}
for wrong in ({"captcha_answer": "nope"}, {"current": "wrong one"}, {"confirm": "different"}):
    assert bob.post("/account/password", data={**change, **account_captcha(bob, 0), **wrong}).status_code == 400
assert bob.post("/account/password", data={**change, **account_captcha(bob, 0)}).location == "/account/?changed=1"
assert bob.get("/api/data").status_code == 200 and other.get("/api/data").status_code == 401

delete = {"password": "much longer", "sure": "1"}
for wrong in ({"captcha_answer": "nope"}, {"password": "long enough"}, {"sure": ""}):
    assert bob.post("/account/", data={**delete, **account_captcha(bob, 1), **wrong}).status_code == 400
assert bob.post("/account/", data={**delete, **account_captcha(bob, 1)}).status_code == 302
with app.app_context():
    assert db().execute("SELECT count(*) FROM documents d JOIN users u ON u.id = d.user_id WHERE email = 'bob@example.com'").fetchone()[0] == 0
# Emails are matched however they are typed, and signing out ends the session.
eve = signed_up("  Eve@Example.COM ")
cookie = eve.get_cookie("mc_session").value
assert eve.post("/signout", data={"csrf": csrf(eve, "/account/")}).status_code == 302
eve.set_cookie("mc_session", cookie)
assert eve.get("/api/data").status_code == 401
form = {"email": "EVE@example.com", "password": "long enough", "csrf": csrf(eve, "/signin?next=//evil.example")}
assert eve.post("/signin?next=//evil.example", data=form).location == "/plan/"
# Forgotten password: a link by email that works once.
import mailer

assert mailer.base_url("www.goalshepherd.in") == "https://goalshepherd.in"
assert mailer.base_url("minclutter.com") == "https://minclutter.com"

sent = []
mailer.send_email = lambda to, subject, text: sent.append((to, text))
guest = app.test_client()


def forgot(email):
    forged = "http://evil.example"
    page = guest.get("/forgot-password", base_url=forged).get_data(as_text=True)
    form = {"email": email, "csrf": re.search(r'name="csrf" value="(\w+)"', page)[1]}
    return guest.post("/forgot-password", data=form, base_url=forged)


assert "/forgot-password" in guest.get("/signin").get_data(as_text=True)
forgot("nobody@example.com")
assert not sent
for _ in range(4):
    assert forgot("EVE@example.com").status_code == 200
assert len(sent) == 3 and sent[0][0] == "eve@example.com"
link = re.search(r"https://goalshepherd\.com(/reset-password/\S+)", sent[0][1])[1]  # Never the forged host.
other = re.search(r"/reset-password/\S+", sent[1][1])[0]
assert guest.get(link).status_code == 200 and guest.get(link).headers["Referrer-Policy"] == "no-referrer"
form = {"password": "brand new one", "confirm": "different", "csrf": csrf(guest, link)}
assert guest.post(link, data=form).status_code == 400
assert guest.post(link, data={**form, "confirm": "brand new one"}).status_code == 200
assert guest.get(link).status_code == 400 and guest.get(other).status_code == 400
assert eve.get("/api/data").status_code == 401
form = {"email": "eve@example.com", "password": "brand new one", "csrf": csrf(guest, "/signin")}
assert guest.post("/signin", data=form).status_code == 302
with app.app_context():
    assert db().execute("SELECT count(*) FROM users WHERE terms_accepted_at IS NULL").fetchone()[0] == 0

# Administrators: marked by hand, shown a link on the account page, and given the list of users.
boss = signed_up("boss@example.com")
assert "/admin/" not in boss.get("/account/").get_data(as_text=True)
assert boss.get("/admin/").status_code == 403
assert app.test_client().get("/admin/").location.startswith("/signin")
run = lambda *args: app.test_cli_runner().invoke(args=list(args)).exit_code
assert run("set-admin", "Boss@Example.com") == 0 and run("set-admin", "nobody@example.com") != 0
assert 'href="/admin/"' in boss.get("/account/").get_data(as_text=True)
with app.app_context():
    ids = dict(db().execute("SELECT email, id FROM users").fetchall())
    for n in range(30):
        db().execute("INSERT INTO users (email, password_hash, created_at) VALUES (%s, '-', now() - interval '1 year' - %s * interval '1 day')",
                     (f"old{n:02}@example.com", n))
first, second = (boss.get(f"/admin/?page={n}").get_data(as_text=True) for n in (1, 2))
assert "Page 1 of 2" in first and "boss@example.com" in first and "old29@" not in first
assert "old29@" in second and "boss@example.com" not in second and "not recorded" in second
assert "Page 2 of 2" in boss.get("/admin/?page=99").get_data(as_text=True)

# Marking another user, and not oneself.
amy = signed_up("amy@example.com")
with app.app_context():
    ids = dict(db().execute("SELECT email, id FROM users").fetchall())
token = csrf(boss, "/admin/")
mark = lambda who, on, **kw: boss.post(f"/admin/users/{ids[who]}", data={"csrf": token, "admin": on, **kw})
assert mark("amy@example.com", "1", page="2").location == "/admin/?page=2"
assert amy.get("/admin/").status_code == 200
assert mark("amy@example.com", "0").status_code == 302 and amy.get("/admin/").status_code == 403
assert mark("boss@example.com", "0").status_code == 400
assert boss.post(f"/admin/users/{ids['amy@example.com']}", data={"admin": "1"}).status_code == 400  # No form token.
assert amy.post(f"/admin/users/{ids['amy@example.com']}", data={"csrf": csrf(amy, "/account/"), "admin": "1"}).status_code == 403


# Last active: what a person does on the website, not the extension or background reads.
def active(email):
    with app.app_context():
        return db().execute("SELECT last_active_at > now() - interval '1 minute' FROM users WHERE email = %s", (email,)).fetchone()[0]


quiet = signed_up("quiet@example.com")
assert not active("quiet@example.com")
bearer = quiet.post("/api/token", json={}).json["token"]
with app.app_context():
    db().execute("UPDATE users SET last_active_at = NULL WHERE email = 'quiet@example.com'")
app.test_client().get("/account/", headers={"Authorization": f"Bearer {bearer}"})
quiet.get("/api/data")
assert not active("quiet@example.com")
quiet.get("/account/")
assert active("quiet@example.com")

# Running the schema again keeps what was set, the first administrator's removal included.
with app.app_context():
    db().execute("INSERT INTO users (email, password_hash) VALUES ('cohan.sujay@gmail.com', '-')")
assert run("init-db") == 0
with app.app_context():
    assert [r[0] for r in db().execute("SELECT email FROM users WHERE is_admin")] == ["boss@example.com"]
    # When the column is first made, the named administrator gets it.
    db().execute("ALTER TABLE users DROP COLUMN is_admin")
assert run("init-db") == 0
with app.app_context():
    assert [r[0] for r in db().execute("SELECT email FROM users WHERE is_admin")] == ["cohan.sujay@gmail.com"]
print("ok")


# The instruction at the top of Plan shows for the first 10 times it is opened.
tip = signed_up("tip@example.com")
for path in ("/plan/",):
    for _ in range(10):
        assert b'id="instruction"' in tip.get(path).data
    assert b'id="instruction"' not in tip.get(path).data
