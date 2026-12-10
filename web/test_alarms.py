"""Run with: python3 web/test_alarms.py

Checks alarms.py, which works out the alarms the browser extension plays: that its shared part is the
same as in alerter/sitealarms.py, that it makes the same alarms as routine-core.js (which sounds them on
the website), and what it says about locks, voices and older tasks."""

import json
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import alarms  # noqa: E402

BEGIN, END = "# ---- Shared with web/alarms.py", "# ---- End of the shared part ----"


def shared(path):
    text = path.read_text()
    return text[text.index(BEGIN):text.index(END) + len(END)]


# ---- The shared part is the same in both ----
assert shared(HERE / "alarms.py") == shared(HERE.parent / "alerter" / "sitealarms.py"), \
    "alarms.py and alerter/sitealarms.py have different shared parts: copy one over the other"

# ---- Fixtures: routines, goals and tasks that exercise the rules ----
goal = {"id": "g", "name": "Study", "slots": [{"day": 1, "start": 600, "end": 660}, {"day": 4, "start": 420, "end": 540}],
        "travelBefore": 30, "travelAfter": 20}
other = {"id": "h", "name": "Run", "slots": [{"day": 2, "start": 360, "end": 420}], "met": False, "inactive": False}
place = lambda date, time, length=60, **more: {"id": "p", "date": date, "time": time, "length": length, "moved": {}, "done": {}, **more}
task = lambda id, title, repeat, *places, **more: {"id": id, "title": title, "repeat": repeat, "done": False, "due": None, "dueTime": None, "places": list(places), **more}
tasks = [
    task("m", "Team meeting", "once", place("2026-12-14", "09:00")),
    task("w", "Weekly review", "weekly", place("2026-12-15", "10:30", 45)),
    task("milk", "Buy milk\nfrom the shop", "once", place("2026-12-16", "17:00", 30)),
    task("done", "Done thing", "once", place("2026-12-16", "12:00"), done=True),
    task("any", "No time", "once", place("2026-12-16", None)),
    task("moved", "Moved one", "weekly", place("2026-12-14", "08:00", 30, moved={"2026-12-21": {"date": "2026-12-22", "time": "13:00", "length": 30}})),
    task("link", "Call", "daily", place("2026-12-14", "14:00", 30), link="https://zoom.us/j/1"),
    # Saved in the older form, with one date and weekdays
    {"id": "old", "title": "Old form", "repeat": "weekly", "date": "2026-12-14", "time": "11:00", "length": 30, "days": [1, 3], "done": {}, "moved": {}},
    {"id": "old2", "title": "Older once", "repeat": "once", "date": "2026-12-17", "time": "15:00", "length": 60},
]
routines = [
    None,
    {},
    {"enabled": True, "wake": "06:00", "bed": "22:00", "warnMinutes": 10,
     "stages": [{"name": "Wash", "minutes": 15, "sound": "voice"}, {"name": "Dress", "minutes": 5, "sound": "chime"}]},
    {"enabled": True, "stages": [], "off": {"wake": "08:15", "stages": []}, "wakeSay": "Rise and shine.", "voice": "Daniel",
     "bed": "23:10", "bedMinutes": 10, "bedName": "Settle", "bedSay": "Lie down.", "bedRepeat": True,
     "sleepBefore": [{"name": "A", "minutes": 10, "sound": "voice", "repeat": True, "afterHeard": "Done."},
                     {"name": "B", "minutes": 5, "sound": "chime", "repeat": True}],
     "sleepAfter": [{"name": "Music", "minutes": 20, "sound": "lullaby", "repeat": True}, {"name": "Hush", "minutes": 5, "sound": "none"}]},
    {"enabled": True, "eventWarnMinutes": 0, "eventWarnAgain": 15, "warnMinutes": 0, "wakeSound": "none", "bedSound": "none",
     "offDays": [1, 2], "off": {"wake": "07:30", "wakeRepeat": False, "stages": [{"name": "Only", "minutes": 30, "sound": "bell", "say": "Go."}]}},
    {"enabled": True, "eventWarnMinutes": 5, "eventWarnAgain": 5, "warnMinutes": 20, "warnRepeat": True, "lockUntilReady": True},
    {"enabled": False},
]
dates = ["2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-21", "2026-12-22", "2027-01-31"]


def python_alarms(routine, goals, today_tasks, day):
    return json.loads(json.dumps(alarms.alarms_for(day, routine, goals, [alarms.upgrade(t) for t in today_tasks])))


# ---- It makes the same alarms as routine-core.js ----
if shutil.which("node"):
    script = """
const fs = require("fs");
Object.assign(globalThis, require("./static/plan-core.js"));
const r = require("./static/routine-core.js");
const { cases } = JSON.parse(fs.readFileSync(0, "utf8"));
console.log(JSON.stringify(cases.map(c => c.dates.map(d =>
  r.alarmsFor(d, r.routineOf(c.routine), c.goals, c.tasks.map(t => upgrade(t, () => "x")))))));
"""
    cases = [{"routine": r, "goals": g, "tasks": tasks, "dates": dates} for r in routines for g in ([], [goal], [goal, other])]
    done = subprocess.run(["node", "-e", script], input=json.dumps({"cases": cases}), cwd=HERE, capture_output=True, text=True)
    assert done.returncode == 0, done.stderr
    expected = json.loads(done.stdout)
    count = 0
    for case, per_day in zip(cases, expected):
        for day, js in zip(case["dates"], per_day):
            py = python_alarms(case["routine"], case["goals"], case["tasks"], day)
            assert py == js, f"{day} {json.dumps(case['routine'])[:80]} goals={len(case['goals'])}:\n python {py}\n js     {js}"
            count += 1
    assert count == len(routines) * 3 * len(dates)
else:
    print("(node not found: not comparing with routine-core.js)")

# ---- What the extension is given ----
docs = {"routine": {"enabled": True, "wake": "06:00", "lockUntilReady": True, "voice": "Daniel", "stages": [{"name": "A", "minutes": 20}, {"name": "B", "minutes": 10}]},
        "goals": [goal], "tasks": tasks}
made = alarms.instructions_for(docs, "2026-12-14")  # a Monday
assert (made["version"], made["through"], made["voice"]) == (1, "2026-12-15", "Daniel")
assert sorted({a["date"] for a in made["alarms"]}) == ["2026-12-14", "2026-12-15"]
assert made["locks"] == [{"date": "2026-12-14", "from": 360, "until": 390}, {"date": "2026-12-15", "from": 360, "until": 390}]
assert alarms.instructions_for({**docs, "routine": {**docs["routine"], "enabled": False}}, "2026-12-14") is None
assert alarms.instructions_for({}, "2026-12-14")["voice"] == "" and alarms.instructions_for({}, "2026-12-14")["locks"] == []  # on unless switched off
# A holiday has no lock (Saturday, then Sunday), and a lock needs the setting.
assert alarms.instructions_for(docs, "2026-12-19")["locks"] == []
assert alarms.instructions_for({"routine": {"lockUntilReady": False}}, "2026-12-14")["locks"] == []
# Tasks in the older form still give their warnings.
old = alarms.instructions_for({"tasks": [tasks[-2]]}, "2026-12-14")
assert [a["id"] for a in old["alarms"] if a["date"] == "2026-12-14" and a["id"].startswith("event")] == ["event old 11:00", "event old 11:00 again"]
assert alarms.upgrade(task("x", "T", "once", place("2026-12-14", "09:00"))) == task("x", "T", "once", place("2026-12-14", "09:00"))  # newer form unchanged
print("alarm tests passed")
