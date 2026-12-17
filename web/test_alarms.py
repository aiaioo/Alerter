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
late = {"id": "n", "name": "Night shift", "slots": [{"day": 1, "start": 1410, "end": 1439}, {"day": 2, "start": 90, "end": 150}, {"day": 0, "start": 1200, "end": 1300}]}
other = {"id": "h", "name": "Run", "slots": [{"day": 2, "start": 360, "end": 420}], "met": False, "inactive": False}
place = lambda date, time, length=60, **more: {"id": "p", "date": date, "time": time, "length": length, "moved": {}, "done": {}, **more}
task = lambda id, title, repeat, *places, **more: {"id": id, "title": title, "repeat": repeat, "done": False, "due": None, "dueTime": None, "places": list(places), **more}
tasks = [
    task("m", "Team meeting", "once", place("2026-12-14", "09:00")),
    task("w", "Weekly review", "weekly", place("2026-12-15", "10:30", 45)),
    task("milk", "Buy milk\nfrom the shop", "once", place("2026-12-16", "17:00", 30)),
    task("early", "Dentist", "once", place("2026-12-15", "08:15", 30), place("2026-12-18", "10:30", 30)),
    task("late", "Late call", "once", place("2026-12-15", "23:15", 30), place("2026-12-18", "00:45", 30)),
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
    {"enabled": True, "wake": "06:00", "bed": "22:00", "warnMinutes": 10, "warnAgain": 0,
     "stages": [{"name": "Wash", "minutes": 15, "sound": "voice"}, {"name": "Dress", "minutes": 5, "sound": "chime"}]},
    {"enabled": True, "stages": [], "off": {"wake": "08:15", "stages": []}, "wakeSay": "Rise and shine.", "voice": "Daniel",
     "wakeMusic": "https://youtu.be/dQw4w9WgXcQ?t=1",
     "bed": "23:10", "bedMinutes": 10, "bedName": "Settle", "bedSay": "Lie down.", "bedRepeat": True,
     "sleepBefore": [{"name": "A", "minutes": 10, "sound": "voice", "repeat": True, "afterHeard": "Done."},
                     {"name": "B", "minutes": 5, "sound": "chime", "repeat": True}],
     "sleepAfter": [{"name": "Music", "minutes": 20, "sound": "lullaby", "repeat": True}, {"name": "Hush", "minutes": 5, "sound": "none"}]},
    {"enabled": True, "eventWarnMinutes": 0, "eventWarnAgain": 15, "warnMinutes": 0, "wakeSound": "none", "bedSound": "none",
     "offDays": [1, 2], "off": {"wake": "07:30", "wakeRepeat": False, "stages": [{"name": "Only", "minutes": 30, "sound": "bell", "say": "Go."}]}},
    {"enabled": True, "eventWarnMinutes": 5, "eventWarnAgain": 5, "warnMinutes": 20, "warnAgain": 5, "warnRepeat": True, "lockUntilReady": True},
    {"enabled": False},
    {"wakeMusic": "youtube.com/watch?list=x&v=dQw4w9WgXcQ", "off": {"wakeMusic": "https://example.com/song"}},
]
dates = ["2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-21", "2026-12-22", "2027-01-31"]


def timed(id, time, length=60, **more):
    return {"id": id, "title": id, "repeat": "daily", "done": False, "due": None, "dueTime": None,
            "places": [{"id": id, "date": "2026-12-01", "time": time, "length": length, "moved": {}, "done": {}}], **more}


# Gaps of exactly and just over an hour and two, an overlap, a meeting over 1 pm, and evening events.
gappy = [timed("a", "08:00"), timed("b", "10:00"), timed("c", "12:01", 30), timed("m", "12:45", 45, title="Meeting"),
         timed("d", "15:31"), timed("e", "17:00"), timed("f", "17:00"), timed("g", "19:30", None)]

SHIFTS = [None, {"wake": 30, "sleep": 0}, {"wake": 0, "sleep": 60}, {"wake": 90, "sleep": 30}]


def python_alarms(routine, goals, today_tasks, day, shift=None):
    return json.loads(json.dumps(alarms.alarms_for(day, routine, goals, [alarms.upgrade(t) for t in today_tasks], shift)))


# ---- It makes the same alarms as routine-core.js ----
if shutil.which("node"):
    script = """
const fs = require("fs");
Object.assign(globalThis, require("./static/plan-core.js"));
const r = require("./static/routine-core.js");
const { cases } = JSON.parse(fs.readFileSync(0, "utf8"));
console.log(JSON.stringify(cases.map(c => c.dates.map(d =>
  r.alarmsFor(d, r.routineOf(c.routine), c.goals, c.tasks.map(t => upgrade(t, () => "x")), c.shift || undefined)))));
"""
    cases = [{"routine": r, "goals": g, "tasks": tasks, "dates": dates, "shift": s}
             for r in routines for g in ([], [goal], [goal, other], [late, goal]) for s in SHIFTS]
    cases += [{"routine": r, "goals": [goal], "tasks": gappy, "dates": dates, "shift": s} for r in routines for s in SHIFTS]
    done = subprocess.run(["node", "-e", script], input=json.dumps({"cases": cases}), cwd=HERE, capture_output=True, text=True)
    assert done.returncode == 0, done.stderr
    expected = json.loads(done.stdout)
    count = 0
    for case, per_day in zip(cases, expected):
        for day, js in zip(case["dates"], per_day):
            py = python_alarms(case["routine"], case["goals"], case["tasks"], day, case["shift"])
            assert py == js, f"{day} {json.dumps(case['routine'])[:80]} goals={len(case['goals'])}:\n python {py}\n js     {js}"
            count += 1
    assert count == len(routines) * 5 * len(SHIFTS) * len(dates)
else:
    print("(node not found: not comparing with routine-core.js)")

# ---- Well ahead of an event with free time before it, and the evening's events early in the afternoon ----
made = alarms.alarms_for("2026-12-14", {"enabled": True}, [], gappy)
ahead = {(a["id"].split()[1], a["at"]) for a in made if " ahead" in a["id"]}
# "a" has 2½ hours since waking (05:30); "b" only 1 hour since "a"; "c" 1 hour 1 minute; "d" 2 hours 1 minute since the meeting.
assert ahead == {("a", 360), ("a", 420), ("c", 661), ("d", 811), ("d", 871), ("g", 1110)}, ahead
told = [a for a in made if a["id"].startswith("evening ")]
# The meeting from 12:45 to 13:30 puts the 1 pm word off until it is over.
assert [(a["at"], a["text"]) for a in told] == [(810, "This evening you have e at 17:00, f at 17:00, g at 19:30.")], told
assert [a["at"] for a in alarms.alarms_for("2026-12-14", {"enabled": True}, [], [timed("x", "18:00")]) if a["id"].startswith("evening ")] == [780]
for none in ([timed("x", "16:59")], [timed("x", "18:00", done=True, repeat="once")]):
    assert not any(a["id"].startswith("evening ") for a in alarms.alarms_for("2026-12-01", {"enabled": True}, [], none))

# ---- Deferring waking up and going to bed ----
base = {"enabled": True, "wake": "05:30", "bed": "22:30", "stages": [{"name": "A", "minutes": 15}]}
plain = {a["id"]: a for a in alarms.alarms_for("2026-12-14", base, [], [])}
late = {a["id"]: a for a in alarms.alarms_for("2026-12-14", base, [], [], {"wake": 30, "sleep": 30})}
assert plain["wake"]["defer"] == "wake" and plain["sleepBefore0"]["defer"] == "sleep" and "defer" not in plain["stage0"]
# The whole flow comes 30 minutes later, under new names, so that each sounds afresh.
assert [(i, a["at"]) for i, a in late.items() if i.startswith(("wake", "stage"))] == [("wake+30", 360), ("stage0+30", 360)]
assert late["sleepBefore0+30"]["at"] == plain["sleepBefore0"]["at"] + 30 and late["bed+30"]["at"] == 22 * 60 + 60 and late["sleepAfter0+30"]["at"] == plain["sleepAfter0"]["at"] + 30
assert "6:00" in late["wake+30"]["text"] and "5:30" in plain["wake"]["text"]
# What the extension is given follows the deferral, the lock too.
deferred = alarms.instructions_for({"routine": {**base, "lockUntilReady": True}, "shifts": {"2026-12-14": {"wake": {"by": 30}}}}, "2026-12-14")
assert {a["id"] for a in deferred["alarms"] if a["date"] == "2026-12-14"} >= {"wake+30", "stage0+30", "sleepBefore0"}
assert {a["id"] for a in deferred["alarms"] if a["date"] == "2026-12-15"} >= {"wake", "stage0"}
assert deferred["locks"][0] == {"date": "2026-12-14", "from": 360, "until": 375} and deferred["locks"][1]["from"] == 330
assert alarms.shift_of({"2026-12-14": {"wake": {"by": "x"}, "sleep": {"by": 60}}}, "2026-12-14") == {"wake": 0, "sleep": 60}
assert alarms.shift_of(None, "2026-12-14") == {"wake": 0, "sleep": 0}
# A time moved for one day only: the alarms of that day follow it, and no other day's.
moved = {"2026-12-14": {"moved": {"wake": "06:15", "sleep": "23:15", "junk": "x"}}}
assert alarms.shift_of(moved, "2026-12-14") == {"wake": 0, "sleep": 0, "moved": {"wake": "06:15", "sleep": "23:15"}}
on = {a["id"]: a["at"] for a in alarms.instructions_for({"routine": base, "shifts": moved}, "2026-12-14")["alarms"] if a["date"] == "2026-12-14"}
assert on["wake"] == 375 and on["bed"] == 23 * 60 + 15
# Each deferral is kept with the time it was asked for; hearing the alarm that finally sounds is when the user was up.
one = alarms.defer({}, "wake", "2026-12-14", "05:31")
two = alarms.defer(one, "wake", "2026-12-14", "06:01")
assert two["2026-12-14"]["wake"] == {"by": 60, "deferrals": [{"at": "05:31", "by": 30}, {"at": "06:01", "by": 30}]}
assert alarms.note_heard(two, ["2026-12-14 wake"], "06:02") == two  # the first alarm was not the last
heard = alarms.note_heard(two, ["2026-12-14 wake+60"], "06:33")
assert heard["2026-12-14"]["wake"]["heard"] == "06:33"
assert alarms.note_heard(heard, ["2026-12-14 wake+60"], "07:00")["2026-12-14"]["wake"]["heard"] == "06:33"  # the first time counts
assert alarms.note_heard({}, ["2026-12-14 wake"], "05:31")["2026-12-14"]["wake"] == {"heard": "05:31", "by": 0, "deferrals": []}
assert alarms.note_heard({}, ["2026-12-14 stage0"], "05:31") == {} and alarms.note_heard({}, ["2026-12-14 wake"], "late") == {}
# A deferral can be done again, which clears a time heard; going to bed cannot be put off past midnight.
assert "heard" not in alarms.defer(heard, "wake", "2026-12-14", "07:00")["2026-12-14"]["wake"]
assert alarms.defer({}, "wake", "tomorrow", "05:31") is None and alarms.defer({}, "nap", "2026-12-14", "05:31") is None
assert alarms.defer({}, "sleep", "2026-12-14", "22:40", {"bed": "23:15"}) is not None
assert alarms.defer({"2026-12-14": {"sleep": {"by": 30}}}, "sleep", "2026-12-14", "22:40", {"bed": "23:15"}) is None

# ---- What the extension is given ----
docs = {"routine": {"enabled": True, "wake": "06:00", "lockUntilReady": True, "voice": "Daniel", "stages": [{"name": "A", "minutes": 20}, {"name": "B", "minutes": 10}]},
        "goals": [goal], "tasks": tasks}
made = alarms.instructions_for(docs, "2026-12-14")  # a Monday
assert (made["version"], made["through"], made["voice"]) == (1, "2026-12-15", "Daniel")
assert sorted({a["date"] for a in made["alarms"]}) == ["2026-12-14", "2026-12-15"]
assert made["locks"] == [{"date": "2026-12-14", "from": 360, "until": 390}, {"date": "2026-12-15", "from": 360, "until": 390}]
assert alarms.instructions_for({**docs, "routine": {**docs["routine"], "enabled": False}}, "2026-12-14") is None
assert alarms.instructions_for({}, "2026-12-14")["volume"] == 60
for saved, want in [(80, 80), (500, 100), (2, 10), ("loud", 60), (None, 60)]:
    assert alarms.instructions_for({"routine": {"enabled": True, "volume": saved}}, "2026-12-14")["volume"] == want, saved
assert alarms.instructions_for({}, "2026-12-14")["voice"] == "" and alarms.instructions_for({"routine": {"lockUntilReady": False}}, "2026-12-14")["locks"] == []  # on unless switched off
# A holiday has no lock (Saturday, then Sunday), and a lock needs the setting.
assert alarms.instructions_for(docs, "2026-12-19")["locks"] == []
assert alarms.instructions_for({"routine": {"lockUntilReady": False}}, "2026-12-14")["locks"] == []
# Tasks in the older form still give their warnings.
old = alarms.instructions_for({"tasks": [tasks[-2]]}, "2026-12-14")
assert [a["id"] for a in old["alarms"] if a["date"] == "2026-12-14" and a["id"].startswith("event")] == ["event old 11:00 ahead240", "event old 11:00 ahead120", "event old 11:00 ahead60", "event old 11:00", "event old 11:00 again"]
assert alarms.upgrade(task("x", "T", "once", place("2026-12-14", "09:00"))) == task("x", "T", "once", place("2026-12-14", "09:00"))  # newer form unchanged
# Far-ahead warnings: not for a meeting, unless it is at an unusual time.
def aheads(title, date, time):
    made = alarms.alarms_for(date, {"wake": "05:30"}, [], [task("x", title, "once", place(date, time))])
    return [int(a["id"].split("ahead")[1]) for a in made if "ahead" in a["id"]]
assert aheads("Dentist", "2026-12-14", "15:00") == [480, 240, 120, 60]
assert aheads("Team meeting", "2026-12-14", "15:00") == [120, 60]
assert aheads("Team meeting", "2026-12-14", "19:00") == [480, 240, 120, 60]
assert aheads("Team meeting", "2026-12-19", "16:00") == [480, 240, 120, 60]
print("alarm tests passed")

# ---- Next week's own calendar: a week runs Monday to Sunday ----
gs = [{"id": "a", "name": "A", "slots": [{"day": 1, "start": 540, "end": 600}]}, {"id": "b", "name": "B", "slots": []}]
nw = {"week": "2026-12-14", "slots": {"a": [{"day": 3, "start": 60, "end": 120}]}}
today = "2026-12-10"  # a Thursday
assert alarms.goals_for(gs, {}, "2026-12-15", today) is gs and alarms.goals_for(gs, None, "2026-12-15", today) is gs
assert alarms.goals_for(gs, nw, today, today) is gs and alarms.goals_for(gs, nw, "2026-12-13", today) is gs  # this week, up to its Sunday
assert alarms.goals_for(gs, nw, "2026-12-14", today)[0]["slots"][0]["day"] == 3 and alarms.goals_for(gs, nw, "2026-12-14", today)[1]["slots"] == []
assert alarms.goals_for(gs, nw, "2026-12-20", today)[0]["slots"][0]["day"] == 3  # the Sunday ends next week
assert alarms.goals_for(gs, nw, "2026-12-21", today) is gs  # later weeks follow this week's
assert alarms.goals_for(gs, nw, "2026-12-14", "2026-12-14")[0]["slots"][0]["day"] == 3  # its week has begun: it is this week's
assert alarms.goals_for(gs, nw, "2026-12-21", "2026-12-14")[0]["slots"][0]["day"] == 3  # and the weeks after follow it
assert gs[0]["slots"][0]["day"] == 1
sat_alarms = [a["id"] for a in alarms.instructions_for({"goals": [{**gs[0], "id": "a", "slots": [{"day": 0, "start": 540, "end": 600}]}], "nextweek": {"week": "2026-12-14", "slots": {}}}, "2026-12-13")["alarms"] if a["date"] == "2026-12-13"]
assert any(i.startswith("a ") for i in sat_alarms)  # Sunday the 13th is in this week: its hours (Sunday 09:00) stay

# Alarms follow hours painted on the Plan page (as goalsForAlarms in routine-core.js).
_g = [{"id": "g", "name": "AI", "slots": [{"day": 4, "start": 255, "end": 300}, {"day": 5, "start": 255, "end": 300}]}]
_a = {"2026-12-07": {"slots": [["g", 4, 360, 420], ["g", 5, 255, 300]]}}
assert alarms.goals_for_alarms(_g, None, _a, "2026-12-10", "2026-12-10")[0]["slots"] == [{"day": 4, "start": 360, "end": 420}, {"day": 5, "start": 255, "end": 300}][:1]
assert alarms.goals_for_alarms(_g, None, _a, "2026-12-11", "2026-12-10") is _g  # not painted differently
assert alarms.goals_for_alarms(_g, None, {}, "2026-12-10", "2026-12-10") is _g

# ---- Delaying the next goal: the same as actual-core.js ----
def goal_of(id, name, slots, **more):
    return {"id": id, "name": name, "colour": "#123", "met": False, "inactive": False, "slots": [{"day": d, "start": a, "end": b} for d, a, b in slots], **more}


delay_goals = [goal_of("a", "A", [(1, 540, 600)]), goal_of("b", "B", [(1, 600, 720), (2, 600, 660)]), goal_of("c", "C", [(1, 780, 800)]),
               goal_of("d", "D", [], ), goal_of("e", "E", [(1, 900, 960)], inactive=True)]
painted = {"2026-12-14": {"week": "2026-12-14", "slots": [["a", 1, 540, 630], ["b", 1, 660, 720]], "goals": {"a": {"name": "A", "colour": "#123"}, "b": {"name": "B", "colour": "#123"}},
                          "life": [], "undo": [{"at": 1, "slots": []}], "edits": [{"at": 1, "on": "2026-12-14", "dates": ["2026-12-14"]}]}}
delay_cases = [(None, "2026-12-14", "09:30"), (None, "2026-12-14", "10:15"), (None, "2026-12-14", "12:50"), (None, "2026-12-14", "13:30"),
               (painted, "2026-12-14", "09:45"), (painted, "2026-12-14", "10:30"), (None, "2026-12-15", "09:00"), (None, "2026-12-16", "09:00"),
               # By the goal's own start, pressed at the time or late: b starts at 10:00, c at 13:00.
               (None, "2026-12-14", "10:00", 600), (None, "2026-12-14", "10:20", 600), (None, "2026-12-14", "09:00", 780), (None, "2026-12-14", "10:00", 601)]
# Mondays: the week of 2026-12-14 is the one that "painted" is kept for.
delayed = [alarms.delay_next_goal(a, delay_goals, None, key, clock, 1000, start=(more or [None])[0]) for a, key, clock, *more in delay_cases]
assert delayed[0]["2026-12-14"]["slots"] == [["a", 1, 540, 630], ["b", 1, 630, 720], ["c", 1, 780, 800], ["b", 2, 600, 660]]  # a goes on, b starts later
assert delayed[0]["2026-12-14"]["undo"] == [{"at": 1000, "slots": [["a", 1, 540, 600], ["b", 1, 600, 720], ["b", 2, 600, 660], ["c", 1, 780, 800]]}]
assert delayed[8]["2026-12-14"]["slots"][:2] == [["a", 1, 540, 630], ["b", 1, 630, 720]]  # at its own start, a goes on
assert delayed[3] is None and delayed[7] is None and delayed[11] is None and alarms.delay_next_goal(None, delay_goals, None, "nonsense", "09:00", 1) is None
if shutil.which("node"):
    script = """
const fs = require("fs");
Object.assign(globalThis, require("./static/plan-core.js"), require("./static/routine-core.js"), require("./static/weeks-core.js"));
const a = require("./static/actual-core.js");
const { goals, cases } = JSON.parse(fs.readFileSync(0, "utf8"));
console.log(JSON.stringify(cases.map(([actuals, key, clock, start = null]) => {
  const week = mondayOf(key), minutes = Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
  const intended = a.intendedNow(null, goalsFor(goals, {}, key, key), week, key);
  const found = a.delayNext(a.actualOf(actuals || {}, week, intended).slots, weekdayOf(key), minutes, 30, start);
  if (!found) return null;
  const names = Object.fromEntries(goals.map(g => [g.id, { name: g.name, colour: g.colour }]));
  return a.paintWeek(actuals || {}, week, intended, found.changes, names, undefined, 1000);
})));
"""
    done = subprocess.run(["node", "-e", script], input=json.dumps({"goals": delay_goals, "cases": delay_cases}), cwd=HERE, capture_output=True, text=True)
    assert done.returncode == 0, done.stderr
    for case, js, py in zip(delay_cases, json.loads(done.stdout), delayed):
        if js is None or py is None:
            assert js is None and py is None, case
            continue
        week = alarms._monday(case[1])
        for part in ("slots", "undo", "week"):
            assert js[week][part] == py[week][part], (case, part, js[week][part], py[week][part])
        # "on" is the date of the time it was made: the JS reads it from the timestamp, here the user's own date.
        strip = lambda edits: [{k: v for k, v in e.items() if k != "on"} for e in edits]
        assert strip(js[week]["edits"]) == strip(py[week]["edits"]), case
        assert js[week]["goals"] == py[week]["goals"], (case, js[week]["goals"], py[week]["goals"])
# Every alarm about a goal, its start too, can delay it, and names the start of the goal.
flags = {a["id"].split(" ", 2)[2]: a.get("delay") for a in alarms.alarms_for("2026-12-14", {"enabled": True, "warnMinutes": 15, "warnAgain": 5},
                                                                          [goal_of("g", "G", [(1, 700, 760)])], []) if a["id"].startswith("g ")}
assert flags == {"warn": "goal@700", "again": "goal@700", "start": "goal@700"}, flags
# "Adv" and "Adv." are written out for the voice; words that only contain them are not.
made = alarms.written_out({"alarms": [{"text": "Call Adv. Rao and adv Sen about Advait's advice"}]})
assert made["alarms"][0]["text"] == "Call Advocate Rao and Advocate Sen about Advait's advice", made
assert alarms.written_out(None) is None
print("delay tests passed")
