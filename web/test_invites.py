"""Run with a throwaway database: createdb minclutter_test && python3 test_invites.py"""

import json
import re
from datetime import datetime, timedelta
import time
import zoneinfo

from test_app import app, csrf, db, signed_up  # sets the database up afresh

import invites
import mailer

sent = []
mailer.send_email = lambda to, subject, text, html=None, reply_to=None, wait=False: sent.append(
    {"to": to, "subject": subject, "text": text, "html": html, "reply_to": reply_to})

assert invites.merge([[30, 45], [0, 15], [15, 30]]) == [[0, 45]]
assert invites.intersect([[0, 60]], [[30, 90]]) == [[30, 60]]
assert invites.subtract([[0, 90]], [[30, 45]]) == [[0, 30], [45, 90]]

ann = signed_up("ann@host.example")
base = (int(time.time()) // 60 // 1440 + 3) * 1440  # midnight UTC, three days on
at = lambda hour, minutes=0: base + hour * 60 + minutes
meeting = {"people": [{"email": "Bo@x.example", "group": 1, "in_charge": True}, {"email": "cy@x.example", "group": 1, "in_charge": False},
                      {"email": "di@y.example", "group": 2, "in_charge": True}],
           "slots": [[at(9), at(12)]], "busy": [[at(10), at(10, 30)]], "duration": 60, "mode": "video", "url": "https://meet.example/abc",
           "message": "<script>alert(1)</script>", "timezone": "Asia/Kolkata", "reply_to": "someone.else@z.example", "remind_most": 1}
assert app.test_client().post("/api/invites", json=meeting).status_code == 401
assert "Confirm your email" in ann.post("/api/invites", json=meeting).json["error"]
assert ann.get("/api/verify-email").json == {"verified": False}
assert 'id="form" inert' in ann.get("/invite/?embed=1").get_data(as_text=True)  # nothing to lose before confirming

# Confirming the address: opening the link does nothing, pressing the button does.
assert ann.post("/api/verify-email", json={}).status_code == 200
path = re.search(r"/confirm-email/[\w-]+", sent.pop()["text"])[0]
token = csrf(ann, path)
assert "Confirm your email" in ann.post("/api/invites", json=meeting).json["error"]
assert ann.post(path, data={"csrf": token}).status_code == 200
assert ann.get("/api/verify-email").json == {"verified": True}
assert " inert" not in ann.get("/invite/?embed=1").get_data(as_text=True)

assert "person in charge" in ann.post("/api/invites", json={**meeting, "people": [{"email": "a@b.co", "group": 1}]}).json["error"]
assert "https" in ann.post("/api/invites", json={**meeting, "url": "javascript:alert(1)"}).json["error"]
assert "stretch" in ann.post("/api/invites", json={**meeting, "duration": 120}).json["error"]
made = ann.post("/api/invites", json=meeting)
assert made.status_code == 200, made.json
copy = sent.pop()  # The sender's own.
assert copy["to"] == "ann@host.example" and copy["subject"] == "Your copy: ann@host.example checking when you're free"
own = re.search(r"/meet/copy/[\w.=-]+", copy["text"])[0]
assert not re.search(r"/meet/\d", copy["text"] + copy["html"]) and "<table" in copy["html"]  # no invitee's link
assert [m["to"] for m in sent] == ["bo@x.example", "cy@x.example", "di@y.example"]
assert all(m["reply_to"] == "ann@host.example" for m in sent)
assert sent[0]["subject"] == "ann@host.example checking when you're free"
assert all("Asia/Kolkata (UTC+05:30)" in m["text"] and "Asia/Kolkata (UTC+05:30)" in m["html"] for m in sent)
assert "video call" in sent[0]["text"] and "<script>" not in sent[0]["html"] and "<table" in sent[0]["html"]
links = {m["to"].split("@")[0]: re.search(r"/meet/[\w.=-]+", m["text"])[0] for m in sent}
assert len(set(links.values())) == 3
# The sender is given each person's own link to share, the one in their email.
assert [p["link"] for p in ann.get("/api/invites").json["meetings"][0]["people"]] == [f"http://localhost{links[w]}" for w in ("bo", "cy", "di")]

guest = app.test_client()
# A view is noted by the page's script, not by fetching the link, nor when the sender looks.
views = lambda: [bool(p["viewed"]) for p in ann.get("/api/invites").json["meetings"][0]["people"]]
guest.get(links["bo"])
assert ann.post(f"/api{links['cy']}/seen", json={}).status_code == 200
assert views() == [False, False, False]
assert guest.post(f"/api{links['bo']}/seen", json={}).status_code == 200
assert guest.post("/api/meet/1.wrong/seen", json={}).status_code == 404
assert views() == [True, False, False]
# The sender's copy shows the invitation, and opening it counts only as the sender's view.
shown = guest.get(own)
assert shown.status_code == 200 and "Your copy" in shown.get_data(as_text=True) and 'id="answer"' not in shown.get_data(as_text=True)
assert shown.headers["Referrer-Policy"] == "no-referrer" and guest.get(own[:-2] + "zz").status_code == 404
assert ann.get("/api/invites").json["meetings"][0]["copy_viewed"] is None
assert guest.post(f"/api{own}/seen", json={}).status_code == 200
assert ann.get("/api/invites").json["meetings"][0]["copy_viewed"] and views() == [True, False, False]
page = guest.get(links["bo"])
assert page.status_code == 200 and "bo@x.example" in page.get_data(as_text=True) and page.headers["Referrer-Policy"] == "no-referrer"
assert guest.get(links["bo"][:-2] + "zz").status_code == 404
assert guest.get("/meet/999.abc").status_code == 404


def answer(who, action, slots=None, length=None):
    return guest.post(links[who], data={"csrf": csrf(guest, "/signin"), "action": action, "slots": str(slots or []),
                                        **({"duration": length} if length else {})})


def latest():
    return ann.get("/api/invites").json["meetings"][0]


# Until someone answers, all but the people can be changed, and nobody is emailed about it.
def change(who=None, **changes):
    return (who or ann).post(f"/api/invites/{latest()['id']}/edit", json={**meeting, **changes})


sent.clear()
assert latest()["editable"]
assert change(remind_at=600, remind_most=2).status_code == 200
assert (latest()["remind_at"], latest()["remind_most"]) == (600, 2)
assert 'name="revision" value="0"' in guest.get(links["bo"]).get_data(as_text=True)  # nothing they see changed
assert change(message="Later?", slots=[[at(9), at(13)]], people=[]).status_code == 200 and not sent
assert latest()["message"] == "Later?" and latest()["proposed"] == [[at(9), at(10)], [at(10, 30), at(13)]]
assert len(latest()["people"]) == 3 and "Later?" in guest.get(links["bo"]).get_data(as_text=True)
stale = guest.post(links["bo"], data={"csrf": csrf(guest, "/signin"), "action": "no", "revision": "0"})
assert stale.status_code == 409 and latest()["editable"]
signed = signed_up("eve@host.example")
assert signed.post(f"/api/invites/{latest()['id']}/edit", json=meeting).status_code in (400, 404)
assert change().status_code == 200 and not sent  # back as it was

# The person in charge alone is reminded, a day later, and only while their group is silent.
sent.clear()
india = zoneinfo.ZoneInfo("Asia/Kolkata")


def day(number, hour, minute=0):
    """That time of day in India, so many days from today."""
    return (datetime.now(india) + timedelta(days=number)).replace(hour=hour, minute=minute, second=0, microsecond=0)


with app.test_request_context():
    proposed = db().execute("SELECT proposed FROM meetings").fetchone()[0]
    # The proposed times are put far off, or near, to suit what is being tried.
    ends_in = lambda days: db().execute("UPDATE meetings SET proposed = %s", (json.dumps(
        [[(invites.now_minutes() // 15 + days * 96) * 15 - 60, (invites.now_minutes() // 15 + days * 96) * 15]]),))
    ends_in(30)
    assert invites.send_reminders(day(6, 6)) == 0  # one a week, as chosen
    assert invites.send_reminders(day(7, 5, 45)) == 0  # and not before 6:00
    assert invites.send_reminders(day(7, 6)) == 2 and [m["to"] for m in sent] == ["bo@x.example", "di@y.example"]
    assert invites.send_reminders(day(13, 6)) == 0
    assert invites.send_reminders(day(14, 6)) == 2  # and again, while there is no answer
    # Two a week, at 17:00: at least 3 days apart.
    db().execute("UPDATE meetings SET remind_most = 2, remind_at = 1020")
    assert invites.send_reminders(day(16, 17)) == 0 and invites.send_reminders(day(17, 16)) == 0
    assert invites.send_reminders(day(17, 17)) == 2
    # The first comes before a quarter of the way through the proposed period, however long the gap.
    minute = lambda moment: int(moment.timestamp()) // 60
    db().execute("UPDATE meetings SET remind_most = 1, remind_at = 360")
    for slots, due in (([[minute(day(2, 0)), minute(day(2, 1))], [minute(day(9, 23)), minute(day(10, 0))]], 3),
                       ([[minute(day(3, 9)), minute(day(3, 10))]], 3)):
        db().execute("UPDATE meeting_invitees SET reminders = 0, reminded_at = NULL, reminder_times = '[]'")
        db().execute("UPDATE meetings SET proposed = %s", (json.dumps(slots),))
        assert invites.send_reminders(day(due - 1, 6)) == 0
        assert invites.send_reminders(day(due, 6)) == 2
        assert invites.send_reminders(day(due + 1, 6)) == 0
    db().execute("UPDATE meetings SET proposed = %s, remind_most = 1, remind_at = 360", (json.dumps(proposed),))
assert [len(p["reminded"]) for p in latest()["people"]] == [1, 0, 1]
assert guest.post(f"/api{links['bo']}/seen", json={}).status_code == 200
assert latest()["people"][0]["seen"] >= latest()["people"][0]["viewed"]

sent.clear()
assert answer("bo", "yes", [[at(10), at(10, 30)]]).status_code == 400  # not long enough
assert answer("bo", "counter", [[at(9), at(12)]]).status_code == 400  # overlaps what was proposed
assert answer("cy", "yes", [[at(9), at(12)]]).status_code == 200
assert latest()["status"] == "open" and latest()["groups"][0]["by"] == "cy@x.example"
assert [(p["answer"], bool(p["viewed"])) for p in latest()["people"]] == [(None, True), ("yes", True), (None, False)]
assert answer("di", "yes", [[at(10, 30), at(11, 30)]]).status_code == 200
done = latest()
assert done["status"] == "confirmed" and done["start"] == at(10, 30), done
assert {m["to"] for m in sent if m["subject"].startswith("Meeting confirmed")} == {"ann@host.example", "bo@x.example", "cy@x.example", "di@y.example"}
assert answer("bo", "no").status_code == 409
assert not latest()["editable"] and "error" in ann.post(f"/api/invites/{done['id']}/edit", json=meeting).get_data(as_text=True)
# The confirmed meeting is on the sender's calendar, in the sender's time zone (+05:30).
def plan():
    return ann.get("/api/data/tasks").json["value"]


[event] = plan()
local = time.gmtime((at(10, 30) + 330) * 60)
assert event["id"] == f"meet-{done['id']}" and event["type"] == "meeting" and event["link"] == "https://meet.example/abc"
assert (event["places"][0]["date"], event["places"][0]["time"], event["length"]) == (time.strftime("%Y-%m-%d", local), time.strftime("%H:%M", local), 60)
assert [p["email"] for p in event["people"]] == ["bo@x.example", "cy@x.example", "di@y.example"]
sent.clear()
with app.test_request_context():
    db().execute("UPDATE meetings SET reminded = FALSE")
    db().execute("UPDATE meeting_invitees SET reminder_times = '[]'")
    morning = datetime.fromtimestamp(at(10, 30) * 60, india).replace(hour=6, minute=0)
    assert invites.send_reminders(morning - timedelta(minutes=15)) == 0
    assert invites.send_reminders(morning) == 2 and invites.send_reminders(morning) == 0
assert ann.post(f"/api/invites/{done['id']}/cancel", json={}).status_code == 200
assert plan() == []

# One group proposing other times, which the sender accepts.
solo = {**meeting, "people": meeting["people"][:2], "mode": "phone"}
sent.clear()
assert ann.post("/api/invites", json={**solo, "subject": " Next\r\nsteps "}).status_code == 200
assert sent[0]["subject"] == "Next steps"
links["bo"] = re.search(r"/meet/[\w.=-]+", sent[0]["text"])[0]
assert answer("bo", "counter", [[at(14), at(15)]]).status_code == 200
assert "title under" in ann.post("/api/invites", json={**solo, "subject": "x" * 201}).json["error"]
made = latest()
assert made["url"] == "" and made["groups"][0]["slots"] == [[at(14), at(15)]]
assert ann.post(f"/api/invites/{made['id']}/accept", json={"start": at(9)}).status_code == 400
bea = signed_up("bea@host.example")
assert bea.post(f"/api/invites/{made['id']}/accept", json={"start": at(14)}).status_code == 404
assert ann.post(f"/api/invites/{made['id']}/accept", json={"start": at(14)}).status_code == 200
assert latest()["start"] == at(14)
assert [(e["id"], e["how"]) for e in plan()] == [(f"meet-{made['id']}", "Phone")]

# Asking for no more: looking at the page does nothing.
stop = links["bo"] + "/stop"
token = csrf(guest, stop)
assert latest()["people"][0]["stopped"] is False
assert "from this person." in guest.get(links["bo"]).get_data(as_text=True)
sent.clear()
assert guest.post(stop, data={"csrf": token, "choice": "sender"}).status_code == 200
assert [m["to"] for m in sent] == ["ann@host.example"] and "bo@x.example has stopped" in sent[0]["subject"]
refused = ann.post("/api/invites", json=solo).json
assert "no more emails" in refused["error"] and refused["ask"] == ["bo@x.example"]
# One request to be allowed again, with a link the sender never sees.
sent.clear()
assert bea.post("/api/invites/ask", json={"email": "bo@x.example"}).status_code == 400
assert ann.post("/api/invites/ask", json={"email": "bo@x.example"}).status_code == 200
assert ann.post("/api/invites/ask", json={"email": "bo@x.example"}).status_code == 400
assert [m["to"] for m in sent] == ["bo@x.example"] and latest()["people"][0]["ask"] == "asked"
allow = re.search(r"/allow/[\w.=-]+", sent[0]["text"])[0]
assert guest.get(allow).status_code == 200 and latest()["people"][0]["stopped"] is True  # looking allows nothing
assert guest.get(allow[:-2] + "zz").status_code == 404
assert guest.post(allow, data={"csrf": csrf(guest, allow)}).status_code == 200
assert latest()["people"][0]["stopped"] is False
assert guest.post(stop, data={"csrf": csrf(guest, stop), "choice": "sender"}).status_code == 200
sent.clear()
assert ann.post(f"/api/invites/{latest()['id']}/cancel", json={}).status_code == 200
assert [m["to"] for m in sent] == ["cy@x.example"]
assert guest.post(stop, data={"choice": "all"}).status_code == 400  # no form token

# A time that another of the sender's meetings has taken since is not confirmed.
one_to_one = {**meeting, "people": [{"email": "ed@x.example", "group": 1, "in_charge": True}], "busy": [], "slots": [[at(9), at(12)]]}
two = {**one_to_one, "people": [{"email": "fy@x.example", "group": 1, "in_charge": True}]}
assert ann.put("/api/data/tasks", json={"value": [], "version": ann.get("/api/data/tasks").json["version"]}).status_code == 200
for who, body in (("ed", one_to_one), ("fy", two)):
    sent.clear()
    assert ann.post("/api/invites", json=body).status_code == 200
    links[who] = re.search(r"/meet/[\w.=-]+", sent[0]["text"])[0]
assert answer("ed", "yes", [[at(9), at(10)]]).status_code == 200 and latest()["status"] == "open"  # fy's, the newer
assert [e["places"][0]["time"] for e in plan()] == ["14:30"]  # 09:00 UTC, in India
refused = answer("fy", "yes", [[at(9), at(10)]])
assert refused.status_code == 409 and "since been taken" in refused.get_data(as_text=True)
assert answer("fy", "yes", [[at(9), at(12)]]).status_code == 200
assert latest()["start"] == at(10) and len(plan()) == 2  # the earliest time still free

# So is one put on the plan by hand: the page shows it, and nothing is left to propose over it.
sent.clear()
assert ann.post("/api/invites", json={**two, "slots": [[at(13), at(14)]]}).status_code == 200
links["fy"] = re.search(r"/meet/[\w.=-]+", sent[0]["text"])[0]
local = time.gmtime((at(13) + 330) * 60)
by_hand = {"id": "h", "title": "Review", "type": "meeting", "repeat": "once", "length": 60, "done": False, "places": [
    {"id": "h0", "date": time.strftime("%Y-%m-%d", local), "time": time.strftime("%H:%M", local), "length": 60, "moved": {}, "done": {}}]}
version = ann.get("/api/data/tasks").json["version"]
assert ann.put("/api/data/tasks", json={"value": [by_hand], "version": version}).status_code == 200
assert "since been taken" in guest.get(links["fy"]).get_data(as_text=True)
assert answer("fy", "yes", [[at(13), at(14)]]).status_code == 409
assert "stretch" in ann.post("/api/invites", json={**two, "slots": [[at(13), at(14)]]}).json["error"]

sent.clear()
assert ann.post("/api/invites", json={**meeting, "url": "", "slots": [[at(16), at(17)]], "people": [{"email": "hu@x.example", "group": 1, "in_charge": True}]}).status_code == 200  # a video call needs no link
assert ann.post(f"/api/invites/{latest()['id']}/cancel", json={}).status_code == 200
assert ann.post(f"/api/invites/{latest()['id']}/remove", json={}).status_code == 200  # out of the way of what follows

# With a name on the account, its first word is in the title, and nothing can add a header line.
assert ann.post("/account/name", data={"csrf": csrf(ann, "/account/"), "name": " Ann\r\nLee "}).status_code == 302
assert 'value="Ann Lee"' in ann.get("/account/").get_data(as_text=True)
assert 'value="Ann checking when you&#39;re free"' in ann.get("/invite/?embed=1").get_data(as_text=True)
sent.clear()
assert ann.post("/api/invites", json={**two, "people": [{"email": "gu@x.example", "group": 1, "in_charge": True}], "slots": [[at(15), at(16)]]}).status_code == 200
assert sent[0]["subject"] == "Ann checking when you're free"

# Only a finished invitation can be removed, and only by its sender.
def card(number):
    return next((m for m in ann.get("/api/invites").json["meetings"] if m["id"] == number), None)


remove = lambda who, number: who.post(f"/api/invites/{number}/remove", json={}).status_code
live = latest()["id"]
assert not card(live)["finished"] and not card(live)["expired"] and remove(ann, live) == 409
with app.app_context():
    db().execute("UPDATE meetings SET proposed = '[[15, 75]]' WHERE id = %s", (live,))
assert card(live)["expired"] and card(live)["finished"]
assert remove(bea, live) == 404 and remove(ann, live) == 200 and card(live) is None
booked = latest()["id"]
assert ann.post(f"/api/invites/{booked}/cancel", json={}).status_code == 200
assert card(booked)["finished"] and not card(booked)["expired"] and remove(ann, booked) == 200
past = next(m for m in ann.get("/api/invites").json["meetings"] if m["status"] == "confirmed")
assert not past["finished"] and remove(ann, past["id"]) == 409
with app.app_context():
    db().execute("UPDATE meetings SET start_at = 15 WHERE id = %s", (past["id"],))
before = plan()
assert remove(ann, past["id"]) == 200 and card(past["id"]) is None and plan() == before

# Browsers send old zone names. They must work on a server whose own files leave them out, so
# they are tried with no system time zone files at all, only the tzdata package.
zoneinfo.reset_tzpath([])
zoneinfo.ZoneInfo.clear_cache()
for number, old_name in enumerate(("Asia/Calcutta", "US/Pacific", "Europe/Kiev", "Asia/Saigon")):
    body = {**two, "timezone": old_name, "slots": [[at(17 + number), at(18 + number)]], "people": [{"email": "iv@x.example", "group": 1, "in_charge": True}]}
    made = ann.post("/api/invites", json=body)
    assert made.status_code == 200, (old_name, made.json)
assert "time zone" in ann.post("/api/invites", json={**two, "timezone": "Mars/Olympus"}).json["error"]
zoneinfo.reset_tzpath()

# Those answering may choose another length. With several groups, the shortest is booked.
both = {**two, "slots": [[at(21), at(23)]], "people": [{"email": "jo@x.example", "group": 1, "in_charge": True}, {"email": "ka@x.example", "group": 2, "in_charge": True}]}
sent.clear()
assert ann.post("/api/invites", json=both).status_code == 200
links["jo"], links["ka"] = (re.search(r"/meet/[\w.=-]+", m["text"])[0] for m in sent if not m["subject"].startswith("Your copy"))
assert answer("jo", "yes", [[at(21), at(21, 15)]]).status_code == 400  # shorter than asked, and no length given
assert answer("jo", "yes", [[at(21), at(21, 15)]], 20).status_code == 400  # not quarters
sent.clear()
assert answer("jo", "yes", [[at(21), at(22, 30)]], 90).status_code == 200 and latest()["status"] == "open"
assert "you asked for 1 hour" in sent[-1]["text"] and latest()["groups"][0]["duration"] == 90
sent.clear()
assert answer("ka", "yes", [[at(21, 30), at(21, 45)]], 15).status_code == 200
assert (latest()["status"], latest()["start"], latest()["duration"]) == ("confirmed", at(21, 30), 15)
assert plan()[-1]["length"] == 15
assert any("You asked for 1 hour; it is booked for 15 minutes." in m["text"] for m in sent)

# The answer just given flashes: green for a time picked, red for no, amber for other times.
flashed = {**two, "slots": [[at(25), at(27)]], "people": [{"email": "lu@x.example", "group": 1, "in_charge": True}]}
for action, slots in (("counter", [[at(28), at(29)]]), ("no", None), ("yes", [[at(25), at(26)]])):
    sent.clear()
    assert ann.post("/api/invites", json=flashed).status_code == 200
    links["lu"] = re.search(r"/meet/[\w.=-]+", sent[0]["text"])[0]
    assert "sent-flash" not in guest.get(links["lu"]).get_data(as_text=True)
    assert f"sent-flash flash-{action}" in answer("lu", action, slots).get_data(as_text=True)

# A time confirmed for one meeting stops being on offer in the others that proposed it.
overlapping = {**two, "slots": [[at(31), at(33)]], "people": [{"email": "mo@x.example", "group": 1, "in_charge": True}]}
assert ann.post("/api/invites", json=overlapping).status_code == 200
sent.clear()
assert ann.post("/api/invites", json=overlapping).status_code == 200
links["mo"] = re.search(r"/meet/[\w.=-]+", sent[0]["text"])[0]
others = lambda: ann.get("/api/invites").json["meetings"][1]
assert others()["standing"] == [[at(31), at(33)]]
assert answer("mo", "yes", [[at(31), at(32)]]).status_code == 200 and latest()["status"] == "confirmed"
assert others()["standing"] == [[at(32), at(33)]] and others()["proposed"] == [[at(31), at(33)]]
assert ann.post(f"/api/invites/{latest()['id']}/cancel", json={}).status_code == 200
assert others()["standing"] == [[at(31), at(33)]]  # offered again

assert "at most" in ann.post("/api/invites", json={**meeting, "people": [
    {"email": f"p{i}@z.example", "group": 1, "in_charge": i == 0} for i in range(199)]}).json["error"].lower()
print("ok")
