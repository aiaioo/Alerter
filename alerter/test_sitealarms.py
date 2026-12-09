"""Run with: python3 test_sitealarms.py  (mirrors web/test_routine.js)"""
import json
import tempfile
from datetime import datetime
from pathlib import Path

import sitealarms as s

routine = {"enabled": True, "wake": "06:00", "bed": "22:00", "warnMinutes": 10,
           "stages": [{"name": "Wash", "minutes": 15, "sound": "voice"}, {"name": "Dress", "minutes": 5, "sound": "chime"}]}
goal = {"id": "g", "name": "Study", "slots": [{"day": 1, "start": 600, "end": 660}], "travelBefore": 30}
ids = lambda alarms: [a["id"] for a in alarms]

assert s.alarms_for("2026-12-14", {**routine, "enabled": False}, [], []) == []
plain = s.alarms_for("2026-12-14", routine, [goal], [])  # a Monday
assert [(a["id"], a["at"]) for a in plain] == [("wake", 360), ("stage0", 360), ("stage1", 375), ("g 0 warn", 560),
                                                ("g 0 leave", 570), ("g 0 start", 600), ("bed", 1320)], plain
assert not any(a["id"].startswith("g ") for a in s.alarms_for("2026-12-15", routine, [goal], []))
assert not any(a["id"].startswith("g ") for a in s.alarms_for("2026-12-14", routine, [{**goal, "inactive": True}], []))

meeting = {"title": "Team meeting", "repeat": "once", "length": 60, "done": False,
           "places": [{"id": "p", "date": "2026-12-14", "time": "09:00", "length": 60, "moved": {}, "done": {}}]}
assert ids(s.alarms_for("2026-12-14", routine, [goal], [meeting])) == ["wake", "stage0", "stage1", "g 0 start", "bed"]
assert len(s.alarms_for("2026-12-14", routine, [goal], [{**meeting, "title": "Buy milk"}])) == len(plain)
# A weekly meeting on the following Monday, and a moved one.
weekly = {**meeting, "repeat": "weekly"}
assert "g 0 warn" not in ids(s.alarms_for("2026-12-21", routine, [goal], [weekly]))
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
