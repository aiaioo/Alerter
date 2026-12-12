"""Run with: python3 test_sitealarms.py  (mirrors web/test_routine.js)"""
import json
import tempfile
from datetime import datetime
from pathlib import Path

import sitealarms as s

routine = {"enabled": True, "wake": "06:00", "bed": "22:00", "warnMinutes": 10, "warnAgain": 0, "eventAheadMinutes": [],
           "stages": [{"name": "Wash", "minutes": 15, "sound": "voice"}, {"name": "Dress", "minutes": 5, "sound": "chime"}]}
goal = {"id": "g", "name": "Study", "slots": [{"day": 1, "start": 600, "end": 660}], "travelBefore": 30}
ids = lambda alarms: [a["id"] for a in alarms]

assert s.alarms_for("2026-12-14", {**routine, "enabled": False}, [], []) == []
plain = s.alarms_for("2026-12-14", routine, [goal], [])  # a Monday
assert [(a["id"], a["at"]) for a in plain] == [("wake", 360), ("stage0", 360), ("stage1", 375), ("g 0@600 warn", 560),
                                                ("g 0@600 leave", 570), ("g 0@600 start", 600), ("sleepBefore0", 1305), ("bed", 1320), ("sleepAfter0", 1325)], plain
assert not any(a["id"].startswith("g ") for a in s.alarms_for("2026-12-15", routine, [goal], []))
assert not any(a["id"].startswith("g ") for a in s.alarms_for("2026-12-14", routine, [{**goal, "inactive": True}], []))

meeting = {"title": "Team meeting", "repeat": "once", "length": 60, "done": False,
           "places": [{"id": "p", "date": "2026-12-14", "time": "09:00", "length": 60, "moved": {}, "done": {}}]}
# (the warning before the meeting itself comes just ahead of it, so it stays)
meeting["id"] = "m"
assert ids(s.alarms_for("2026-12-14", routine, [goal], [meeting])) == ["wake", "stage0", "stage1", "event m 09:00", "event m 09:00 again", "g 0@600 start", "sleepBefore0", "bed", "sleepAfter0"]
# An ordinary event does not silence anything, and has its own warning.
milk = {**meeting, "title": "Buy milk\nfrom the shop"}
assert len(s.alarms_for("2026-12-14", routine, [goal], [milk])) == len(plain) + 2
warned = [a for a in s.alarms_for("2026-12-14", routine, [], [milk]) if a["id"] == "event m 09:00"][0]
assert (warned["at"], warned["text"], warned["sound"]) == (530, "Buy milk starts in 10 minutes", "voice")
# The sleep routine: get ready (repeats until heard, then says the rest need no answer), go to
# bed, then soft music for 15 minutes; everything after the first step is quiet.
sl = [x for x in s.alarms_for("2026-12-14", routine, [], []) if x["id"].startswith(("sleep", "bed"))]
assert [(x["id"], x["at"], x["sound"], x["repeat"], bool(x.get("quiet"))) for x in sl] == \
    [("sleepBefore0", 1305, "voice", True, False), ("bed", 1320, "voice", False, True), ("sleepAfter0", 1325, "lullaby", False, True)]
assert sl[0]["afterHeard"] == "You don't have to respond to the rest."
assert sl[1]["text"] == "Time for bed. Pull the covers over you, and turn off the lights." and sl[2]["minutes"] == 15
more = {**routine, "sleepBefore": [{"name": "Tidy", "minutes": 10, "sound": "voice", "repeat": True}, {"name": "Wash", "minutes": 5, "sound": "voice", "repeat": True}]}
assert [(x["at"], x["repeat"], bool(x.get("quiet"))) for x in s.alarms_for("2026-12-14", more, [], []) if x["id"].startswith("sleepBefore")] == [(1305, True, False), (1315, False, True)]
assert [x["id"] for x in s.alarms_for("2026-12-14", {**routine, "sleepBefore": [], "sleepAfter": []}, [], []) if x["id"].startswith(("sleep", "bed"))] == ["bed"]
# Only the first step can ask for an answer, whatever has been saved for the others.
pushy = {**routine, "bedRepeat": True, "sleepAfter": [{"name": "Music", "minutes": 15, "sound": "lullaby", "repeat": True, "afterHeard": "Hello"}],
         "sleepBefore": [{"name": "A", "minutes": 5, "sound": "voice", "repeat": True}, {"name": "B", "minutes": 5, "sound": "voice", "repeat": True, "afterHeard": "Hi"}]}
assert [(x["id"], x["repeat"], bool(x.get("quiet")), x.get("afterHeard")) for x in s.alarms_for("2026-12-14", pushy, [], []) if x["id"].startswith(("sleep", "bed"))] == \
    [("sleepBefore0", True, False, None), ("sleepBefore1", False, True, None), ("bed", False, True, None), ("sleepAfter0", False, True, None)]
# Waking up is kind and gentle, and can be put in the user's own words.
wake = [x for x in s.alarms_for("2026-12-14", routine, [], []) if x["id"] == "wake"][0]
assert wake["text"] == "Good morning. It's 6:00. Time to wake up, gently. There's no rush, but the day is waiting for you."
assert wake["style"] == "gentle"
assert "style" not in [x for x in s.alarms_for("2026-12-14", routine, [], []) if x["id"] == "stage0"][0]
assert [x for x in s.alarms_for("2026-12-14", {**routine, "wakeSay": "Rise and shine."}, [], []) if x["id"] == "wake"][0]["text"] == "Rise and shine."
# A second, closer warning, 5 minutes before by default; not twice at the same time.
assert [(a["id"], a["at"], a["text"]) for a in s.alarms_for("2026-12-14", routine, [], [milk]) if a["id"].startswith("event ")] == \
    [("event m 09:00", 530, "Buy milk starts in 10 minutes"), ("event m 09:00 again", 535, "Buy milk starts in 5 minutes")]
assert len([a for a in s.alarms_for("2026-12-14", {**routine, "eventWarnAgain": 10}, [], [milk]) if a["id"].startswith("event ")]) == 1
assert [a["id"] for a in s.alarms_for("2026-12-14", {**routine, "eventWarnMinutes": 0}, [], [milk]) if a["id"].startswith("event ")] == ["event m 09:00 again"]
no_event = lambda r, t: not any(a["id"].startswith("event ") for a in s.alarms_for("2026-12-14", r, [], t))
assert no_event({**routine, "eventWarnMinutes": 0, "eventWarnAgain": 0}, [milk])
assert no_event(routine, [{**milk, "done": True}])
assert no_event(routine, [{**milk, "places": [{**milk["places"][0], "time": None}]}])
assert [a["repeat"] for a in s.alarms_for("2026-12-14", {**routine, "eventWarnMinutes": 15, "eventWarnRepeat": True}, [], [milk])
        if a["id"].startswith("event ")] == [True, True]
# A weekly meeting on the following Monday, and a moved one.
weekly = {**meeting, "repeat": "weekly"}
assert "g 0@600 warn" not in ids(s.alarms_for("2026-12-21", routine, [goal], [weekly]))
assert s._falls_on("monthly", {"date": "2026-01-31"}, "2026-02-28")

# A Saturday is a holiday: its own wake time and steps (the default 07:00, three steps).
sat = s.alarms_for("2026-12-19", {"enabled": True}, [], [])
assert [(x["id"], x["at"]) for x in sat if x["id"] in ("wake", "stage0", "stage1", "stage2", "stage3")] == \
    [("wake", 420), ("stage0", 420), ("stage1", 430), ("stage2", 450)], sat
mon = s.alarms_for("2026-12-14", {"enabled": True}, [], [])
assert [x["at"] for x in mon[:2]] == [330, 330] and mon[0]["repeat"] is True
assert s.alarms_for("2026-12-14", {}, [], []) != []  # on unless switched off
assert [x["at"] for x in s.alarms_for("2026-12-16", {"offDays": [3]}, [], [])[:1]] == [420]

# Each alarm sounds once, within a few minutes of its time.
with tempfile.TemporaryDirectory() as d:
    f = Path(d) / "state.json"
    today = s.alarms_for("2026-12-14", routine, [goal], [])
    assert ids(s.due(today, datetime(2026, 12, 14, 6, 0), f)) == ["wake", "stage0"]
    assert s.due(today, datetime(2026, 12, 14, 6, 1), f) == []
    assert ids(s.due(today, datetime(2026, 12, 14, 6, 17), f)) == ["stage1"]

    # The extension's file: today's alarms only, and only while it reaches today.
    path = Path(d) / "instructions.json"
    assert s.from_file(datetime(2026, 12, 14, 7), path) is None  # no file
    path.write_text(json.dumps({"through": "2026-12-15", "alarms": [{"date": "2026-12-14", "id": "a", "at": 400, "text": "x", "sound": "voice"},
                                                                      {"date": "2026-12-15", "id": "b", "at": 400, "text": "y", "sound": "voice"}]}))
    assert ids(s.from_file(datetime(2026, 12, 14, 7), path)) == ["a"]
    assert ids(s.from_file(datetime(2026, 12, 15, 7), path)) == ["b"]
    assert s.from_file(datetime(2026, 12, 16, 7), path) is None  # out of date
    path.write_text(json.dumps({"through": "2026-12-15", "browserSounds": True, "alarms": [{"date": "2026-12-14", "id": "a", "at": 400}]}))
    assert s.from_file(datetime(2026, 12, 14, 7), path) == []  # the browser sounds them
    path.write_text("not json")
    assert s.from_file(datetime(2026, 12, 14, 7), path) is None
# The old WakeUpAlert says what the site's default morning says, at the same times.
import alerter
stages = alerter.WakeUpAlert.DEFAULT_STAGES
assert [st.message for st in stages[1:]] == [x["say"] for x in s.DEFAULT_STAGES]
assert stages[0].offset.total_seconds() == 75 * 60 and stages[-1].centered
print("site alarm tests passed")
