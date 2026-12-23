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
    {"enabled": True, "goalLeaveOn": False, "goalStartOn": False, "wakeEventsOn": False},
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

# ---- The Goal Shepherd: check-ins on goals, and a nudge to start ----
active = lambda day: [{"from": day}]
g_due = {"id": "d", "name": "Report", "slots": [{"day": 3, "start": 600, "end": 720}], "due": "2026-12-17", "estimate": 10,
         "activity": active("2026-12-01"), "worked": [{"day": "2026-12-10", "minutes": 150}]}
g_empty = {"id": "e", "name": "Garden", "slots": [{"day": 2, "start": 600, "end": 660}], "activity": active("2026-12-10")}
g_none = {"id": "z", "name": "Read", "slots": [], "activity": active("2026-12-01"), "worked": [{"day": "2026-12-13", "minutes": 20}]}
g_stuck = {"id": "s", "name": "Piano", "slots": [{"day": 3, "start": 900, "end": 960}], "activity": active("2026-11-01"), "worked": [{"day": "2026-12-05", "minutes": 30}]}
g_work = {"id": "t", "name": "Thesis", "slots": [{"day": 1, "start": 600, "end": 720}, {"day": 1, "start": 900, "end": 930}], "activity": active("2026-12-01"), "due": "2026-12-14", "dueTime": "17:00"}
g_new = {"id": "f", "name": "Fresh", "slots": []}
g_off = {"id": "o", "name": "Paused", "slots": [], "inactive": True, "activity": active("2026-11-01")}
watched = [g_due, g_empty, g_none, g_stuck, g_work, g_new, g_off]
linked = [
    task("t1", "Draft chapter 1\nwith notes", "once", place("2026-12-20", None), goal="t", due="2026-12-19"),
    task("t2", "Collect sources", "once", goal="t", done=True, doneOn="2026-12-10"),
    task("t3", "Outline", "once", goal="t", due="2026-12-15"),
    task("t4", "Gym", "weekly", place("2026-12-07", "07:00", 30, done={"2026-12-07": True, "2026-12-14": True}), goal="s"),
    task("t5", "Other", "once", goal="nobody"),
]
g_slip = {**g_due, "id": "u", "name": "Tax", "slips": [{"on": "2026-12-08", "due": "2026-12-16", "was": "2026-12-10"}, {"on": "2026-12-12", "due": "2026-12-17", "was": "2026-12-16"}]}
g_rest = {**g_due, "id": "r", "name": "Rest", "pausedUntil": "2026-12-16", "slips": [{"on": "2026-12-13", "due": "2026-12-20"}]}
tgt = lambda id, amount, unit, per, *slots: {"id": id, "name": id.upper(), "type": "Habit-forming", "slots": [{"day": d, "start": a, "end": b} for d, a, b in slots], "activity": active("2026-12-01"),
                                              "worked": [{"day": "2026-12-13", "minutes": 30}], "target": {"amount": amount, "unit": unit, "per": per}}
g_targets = [tgt("tw", 3, "times", "week", (2, 0, 60)), tgt("hw", 2.5, "hours", "week", (1, 0, 60)), tgt("hd", 3, "hours", "day", (1, 0, 180), (2, 0, 120)),
             tgt("td", 2, "times", "day", (1, 0, 60), (1, 100, 160)), tgt("full", 1, "times", "week", (3, 0, 60)), tgt("odd", 1.5, "times", "week"),
             {**tgt("none", 1, "times", "week"), "activity": active("2026-12-14")}]
# Risk of slipping a day to finish by: estimate 10 hours, 5 done; due on the 30th, so the work counts through the 28th (15 days from the 14th).
def risky(id, slots, worked, **more):
    return {"id": id, "name": id.upper(), "slots": [{"day": d, "start": a, "end": b} for d, a, b in slots], "activity": active("2026-12-01"), "due": "2026-12-30", "estimate": 10,
            "worked": [{"day": "2026-12-05", "minutes": worked}] if worked else [], **more}
g_risks = [risky("okay", [(1, 0, 180), (3, 0, 180)], 300), risky("few", [(1, 0, 60)], 300), risky("slow", [(1, 0, 180), (3, 0, 180)], 30),
           risky("late", [(1, 0, 180)], 0, due="2026-12-15"), risky("noest", [(1, 0, 60)], 0, estimate=None), risky("far", [(1, 0, 60)], 0, due="2028-01-01"),
           risky("jam", [(1, 0, 180), (3, 0, 180)], 300), {"id": "hog", "name": "HOG", "slots": [{"day": d, "start": 400, "end": 1380} for d in range(7)], "activity": active("2026-12-01"), "worked": [{"day": "2026-12-13", "minutes": 20}]}]
watched_x = watched + [g_slip, g_rest] + g_targets + g_risks
nudge_routines = [{"enabled": True}, {"enabled": True, "goalCheckAt": "12:30", "goalCheckSound": "chime", "goalDueDays": 2, "goalStallDays": 3, "goalStartMinutes": 20},
                  {"enabled": True, "goalCheckAt": ""}, {"enabled": True, "goalStartMinutes": 0, "goalDueDays": 0, "goalStallDays": 0},
                  {"enabled": True, "goalCheckSound": "none"}, {"enabled": True, "goalCheckAt": "09:30", "goalStartMinutes": 70}]
nudge_dates = ["2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-20", "2026-12-31"]
nudge_tasks = linked + [tasks[0]]
meeting = timed("mtg", "10:00", 60, title="Meeting")
if shutil.which("node"):
    script = """
const fs = require("fs");
Object.assign(globalThis, require("./static/plan-core.js"));
const r = require("./static/routine-core.js");
const { routines, goals, tasks, dates } = JSON.parse(fs.readFileSync(0, "utf8"));
console.log(JSON.stringify(routines.map(rt => dates.map(d => r.alarmsFor(d, r.routineOf(rt), goals, tasks.map(t => upgrade(t, () => "x"))).filter(a => /^(goal |\\S+ \\d+@\\d+ begin)/.test(a.id))))));
"""
    nudge_routines = [{"goalCheckOn": True, **r} for r in nudge_routines] + [{"enabled": True}]
    done = subprocess.run(["node", "-e", script], input=json.dumps({"routines": nudge_routines, "goals": watched_x, "tasks": nudge_tasks + [meeting], "dates": nudge_dates}), cwd=HERE, capture_output=True, text=True)
    assert done.returncode == 0, done.stderr
    expected, spoken = json.loads(done.stdout), 0
    for rt, per_day in zip(nudge_routines, expected):
        for day, js in zip(nudge_dates, per_day):
            py = [a for a in python_alarms(rt, watched_x, nudge_tasks + [meeting], day) if a["id"].startswith("goal ") or a["id"].endswith(" begin")]
            assert py == js, f"{day} {rt}:\n python {py}\n js     {js}"
            spoken += len(py)
    assert spoken > 40, spoken  # the cases do say things

def check(day, routine=None, goals=watched, with_tasks=nudge_tasks):
    return [(a["id"], a["at"], a["text"]) for a in python_alarms({"enabled": True, "goalCheckOn": True, **(routine or {})}, goals, with_tasks, day) if a["id"].startswith("goal ")]
# A Monday: the goal due soonest first (Thesis is due today, with one of three tasks done and no time left over), then those with nothing listed.
monday = check("2026-12-14")
assert [i for i, _, _ in monday] == ["goal t due", "goal d due", "goal e empty"], monday
assert monday[0][1:] == (600, "Thesis is due today. 1 of 3 tasks done."), monday[0]
assert monday[1][1:] == (603, "Report is due in 3 days. 2.5 of 10 hours logged. It is at risk of missing its deadline."), monday[1]
assert monday[2][1:] == (606, "I can't see anything you're doing to meet Garden. List the tasks that would meet it, one at a time. What is the first one?"), monday[2]
# Not past three a day; the rest wait their turn, and the turn moves on each day.
assert len(monday) == 3
later = check("2026-12-15")
assert [i for i, _, _ in later] == ["goal t due", "goal d due", "goal e empty"]
assert later[0][2].startswith("Thesis was due yesterday.") and later[1][2] == "Report is due in 2 days. 2.5 of 10 hours logged. It is at risk of missing its deadline."
assert dict((i, t) for i, _, t in check("2026-12-18"))["goal d due"].startswith("Report was due yesterday.")
assert dict((i, t) for i, _, t in check("2026-12-20"))["goal d due"].startswith("Report was due 3 days ago.")
assert not any(i.endswith(" due") for i, _, _ in check("2027-01-05"))  # long past: left alone
# The ones without a day near: no hours at all, and no progress for days, and (with only those) every goal has its turn.
rest = [g for g in watched if g["id"] in "zse"]
kinds = dict((i, t) for i, _, t in check("2026-12-14", goals=rest, with_tasks=[]))
assert list(kinds) == ["goal e empty", "goal z notime", "goal s stalled"]  # nothing listed, then no hours, then no progress
assert kinds["goal z notime"] == "You haven't set aside any time for Read. Please allocate time for it."
# Of more than three alike, a different three have their turn each day, and every goal gets one.
many = [{**g_empty, "id": f"e{n}", "name": f"G{n}"} for n in range(5)]
turns = [[i for i, _, _ in check(f"2026-12-{day}", goals=many, with_tasks=[])] for day in range(14, 19)]
assert all(len(t) == 3 for t in turns) and len({tuple(t) for t in turns}) == 5 and {i for t in turns for i in t} == {f"goal e{n} empty" for n in range(5)}
stalled = dict((i, t) for i, _, t in check("2026-12-14", goals=[g_stuck], with_tasks=[]))
assert stalled == {"goal s stalled": "You haven't made progress on Piano for 9 days. Please allocate time for it today."}, stalled
assert dict((i, t) for i, _, t in check("2026-12-14", goals=[{**g_stuck, "worked": []}], with_tasks=[]))["goal s empty"].startswith("I can't see anything")
assert dict((i, t) for i, _, t in check("2026-12-14", goals=[{**g_stuck, "worked": []}], with_tasks=[task("x", "T", "once", goal="s")]))["goal s stalled"] == \
    "You haven't made any progress on Piano yet. Please allocate time for it today."
# A goal made today, or paused or met, is left alone; so is a goal with a day too far off.
assert check("2026-12-14", goals=[g_new, g_off, {**g_empty, "met": True}], with_tasks=[]) == []
assert check("2026-12-14", goals=[{**g_empty, "due": "2026-12-30"}], with_tasks=[])[0][0] == "goal e empty"
# All the tasks done says so; nothing done says so, and asks for hours where there are none.
done_all = [task("a", "A", "once", goal="d", done=True), task("b", "B", "once", goal="d", done=True)]
assert check("2026-12-14", goals=[g_due], with_tasks=done_all)[0][2] == "Report is due in 3 days. 2 of 2 tasks done. It is at risk of missing its deadline. Everything listed is done. Mark the goal as met if it is finished."
nothing = {"id": "q", "name": "Q", "slots": [], "due": "2026-12-15", "activity": active("2026-12-13")}
assert check("2026-12-14", goals=[nothing], with_tasks=[])[0][2] == "Q is due tomorrow. No progress is recorded yet. Set aside time for it now."
assert check("2026-12-14", goals=[{**nothing, "slots": [{"day": 1, "start": 0, "end": 60}], "activity": active("2026-12-01")}], with_tasks=[])[0][2] == \
    "Q is due tomorrow. No progress is recorded yet. List the tasks still to do, one at a time."
# The settings: the time (empty: none), how near, and the sound.
assert [a for a in check("2026-12-14", {"goalCheckAt": ""})] == [] and check("2026-12-14", {"goalCheckSound": "none"}) == []
assert check("2026-12-14", {"goalCheckAt": "12:30", "goalDueDays": 2})[0][1] == 750 and [i for i, _, _ in check("2026-12-14", {"goalDueDays": 2})] == ["goal t due", "goal d risk", "goal e empty"]
assert check("2026-12-14", {"goalCheckAt": "garbage"}) == []
assert check("2026-12-14", {"goalCheckOn": False}) == []  # off unless asked for
# A meeting at the time puts the check-in off until it is over (10:00 to 11:00).
assert check("2026-12-14", {"goalCheckAt": "10:30"}, with_tasks=nudge_tasks + [meeting])[0][1] == 660 and check("2026-12-14", {"goalCheckAt": "10:30"}, with_tasks=nudge_tasks)[0][1] == 630
# Starting: ten minutes into the hours of a goal that is followed, if nothing was done for it that day; starting with its soonest task.
begins = lambda day, **r: [(a["id"], a["at"], a["text"]) for a in python_alarms({"enabled": True, **r}, watched, nudge_tasks, day) if a["id"].endswith(" begin")]
assert begins("2026-12-14") == [("t 0@600 begin", 610, "Have you started Thesis? Start with Outline."), ("t 1@900 begin", 910, "Have you started Thesis? Start with Outline.")], begins("2026-12-14")
assert begins("2026-12-14", goalStartMinutes=0) == [] and begins("2026-12-14", goalStartMinutes=20)[0][1] == 620
assert [a[0] for a in begins("2026-12-14", goalStartMinutes=15)] == ["t 0@600 begin"]  # the half hour is not long enough for it
# Done that day (a task ticked, hours logged), it says nothing.
did = [{**x, "doneOn": "2026-12-14"} if x["id"] == "t2" else x for x in nudge_tasks]
assert begins("2026-12-14") != [] and [a for a in python_alarms({"enabled": True}, watched, did, "2026-12-14") if a["id"].startswith("t ") and a["id"].endswith("begin")] == []
logged = [{**g_work, "worked": [{"day": "2026-12-14", "minutes": 25}]}]
assert [a for a in python_alarms({"enabled": True}, logged, [], "2026-12-14") if a["id"].endswith("begin")] == []
assert [a["text"] for a in python_alarms({"enabled": True}, [{**g_work, "worked": [{"day": "2026-12-13", "minutes": 25}]}], [], "2026-12-14") if a["id"].endswith("begin")][0] \
    == "Have you started Thesis? Begin with the first small step."
# A goal that has been put off says so, and the days without progress count from the day it was put off. One resting says nothing until its day.
assert check("2026-12-14", goals=[g_slip], with_tasks=[])[0][2] == "Tax is due in 3 days. 2.5 of 10 hours logged. It has been put off 2 times. It is at risk of missing its deadline."
assert check("2026-12-14", goals=[{**g_slip, "slips": g_slip["slips"][:1]}], with_tasks=[])[0][2].endswith("It has been put off once. It is at risk of missing its deadline.")
assert check("2026-12-14", goals=[g_rest], with_tasks=[]) == [] and check("2026-12-15", goals=[g_rest], with_tasks=[]) == []
assert check("2026-12-16", goals=[g_rest], with_tasks=[])[0][2].endswith("It has been put off once. It is at risk of missing its deadline.")
assert [a for a in python_alarms({"enabled": True}, [{**g_work, "pausedUntil": "2026-12-20"}], [task("x", "T", "once", goal="t")], "2026-12-14") if a["id"].endswith("begin")] == []
stuck_slip = {**g_stuck, "slips": [{"on": "2026-12-12", "due": "2026-12-30"}]}
assert dict((i, t) for i, _, t in check("2026-12-14", goals=[stuck_slip], with_tasks=[])) == {}  # put off two days ago: not 9 days without progress
assert "for 5 days" in check("2026-12-17", goals=[stuck_slip], with_tasks=[])[0][2]
# Time on a goal's web resources is work done for it, as the days in "content-days".
content = {"days": {"2026-12-13": {"f": 12 * 60000}, "2026-12-12": {"f": 4 * 60000}, "junk": {"f": 9 ** 9}}}
assert alarms.with_content_time([g_new], None) == [g_new] and alarms.with_content_time([g_new], {"days": 5}) == [g_new]
made = alarms.with_content_time([g_new, g_empty], content)
assert made[0]["worked"] == [{"day": "2026-12-13", "minutes": 12}]
# Time in terminals adds to the same day, and counts on its own.
both = alarms.with_content_time([g_new], {"days": {"2026-12-13": {"f": 3 * 60000}}, "terminal": {"2026-12-13": {"f": 3 * 60000}, "2026-12-12": {"f": 6 * 60000}}})
assert sorted((w["day"], w["minutes"]) for w in both[0]["worked"]) == [("2026-12-12", 6), ("2026-12-13", 6)] and made[1] is g_empty and "worked" not in g_new
seen = alarms.instructions_for({"routine": {"enabled": True}, "goals": [{**g_empty, "id": "f"}], "content-days": content}, "2026-12-14")
assert not any(a["id"].startswith("goal f empty") for a in seen["alarms"])  # something is being done for it
assert any(a["id"].startswith("goal f empty") for a in alarms.instructions_for({"routine": {"enabled": True, "goalCheckOn": True}, "goals": [{**g_empty, "id": "f"}]}, "2026-12-14")["alarms"])
# A goal with a day to finish by (not yet near) is asked after in 2 days of no progress, one without in 5.
slow = {"id": "w", "name": "Slow", "slots": [{"day": 1, "start": 0, "end": 60}], "activity": active("2026-11-01"), "worked": [{"day": "2026-12-10", "minutes": 30}]}
assert check("2026-12-12", goals=[slow], with_tasks=[]) == [] and check("2026-12-15", goals=[slow], with_tasks=[])[0][0] == "goal w stalled"
timed_goal = {**slow, "due": "2027-03-01"}
assert check("2026-12-11", goals=[timed_goal], with_tasks=[]) == [] and "for 2 days" in check("2026-12-12", goals=[timed_goal], with_tasks=[])[0][2]
assert check("2026-12-14", {"goalStallDaysTimed": 0}, goals=[timed_goal], with_tasks=[]) == [] and check("2026-12-14", {"goalStallDays": 0}, goals=[timed_goal], with_tasks=[])[0][0] == "goal w stalled"
# The risk of a goal slipping its day to finish by (goal_risk): worked out in three ways, always with two days to spare.
routine_now = {**alarms.DEFAULTS}
risk = lambda g, others=(), with_tasks=(), day="2026-12-14": alarms.goal_risk(g, [g, *others], [alarms.upgrade(t) for t in with_tasks], day, routine_now)
ok = risk(risky("a", [(1, 0, 180), (3, 0, 180)], 300))
assert (ok["status"], ok["finish"], ok["todo"], ok["days"], ok["planned"], ok["pace"], ok["reasons"]) == ("ok", "2026-12-28", 300, 15, 900, 346, [])
assert ok["free"] > ok["todo"]
few = risk(risky("few", [(1, 0, 60)], 300))  # three Mondays of an hour is not enough for five hours
assert few["status"] == "risk" and few["planned"] == 180 and few["reasons"] == ["Only 3 hours are on your calendar before then, and 5 hours are still to do."]
slow = risk(risky("slow", [(1, 0, 180), (3, 0, 180)], 30))  # the calendar is enough, the pace so far is not: 30 minutes in 13 days
assert slow["status"] == "risk" and slow["planned"] == 900 and slow["pace"] == 34 and slow["reasons"] == [
    "At the pace you have worked so far (0 hours a day), you would do 0.6 hours by then, and 9.5 hours are still to do."]
# Hours of the other goals and timed events use up the waking time, so that there may not be the time (free) however it is planned.
hog = {"id": "hog", "slots": [{"day": d, "start": 400, "end": 1380} for d in range(7)]}
jam = risk(risky("jam", [(1, 0, 180), (3, 0, 180)], 300), [hog])
assert jam["status"] == "risk" and jam["planned"] == 900 and jam["free"] < 300 and jam["reasons"][0].startswith("You have about")
assert risk(risky("jam", [(1, 0, 180)], 300, due="2026-12-17"), [hog])["status"] == "risk"
meetings = [timed("big", "08:00", 600)]  # a ten hour event every day from the 1st
assert risk(risky("a", [(1, 0, 180), (3, 0, 180)], 300), with_tasks=meetings)["free"] < ok["free"]
own = [{**timed("mine", "08:00", 600), "goal": "a"}]  # its own timed tasks are its work, not time taken from it
assert risk(risky("a", [(1, 0, 180), (3, 0, 180)], 300), with_tasks=own)["free"] == ok["free"]
# Always two days to spare: the work must be done by the 28th for the 30th, and it is late once that day has come.
assert risk(risky("a", [(1, 0, 180)], 300, due="2026-12-16"))["finish"] == "2026-12-14" and risk(risky("a", [(1, 0, 180)], 300, due="2026-12-16"))["days"] == 1
late = risk(risky("late", [(1, 0, 180)], 0, due="2026-12-15"))
assert late["status"] == "risk" and late["reasons"] == ["The day to finish it by, with 2 days to spare, has come, and 10 hours are still to do."]
assert risk(risky("late", [(1, 0, 180)], 0, due="2026-12-15", buffer=0))["status"] == "risk"  # the goal's own buffer is not used: always two days
# Nothing to do once the hours estimated are logged; no estimate, or no day, or a day too far off, or a goal not active: nothing to say.
assert risk(risky("done", [], 600))["status"] == "ok" and risk(risky("done", [], 700))["todo"] == 0
assert risk(risky("noest", [], 0, estimate=None)) == {"status": "unknown", "reasons": []} and risk(risky("noest", [], 0, estimate=0))["status"] == "unknown"
assert risk(risky("far", [], 0, due="2028-01-01")) is None and risk(risky("x", [], 0, due=None)) is None and risk(risky("x", [], 0, met=True)) is None and risk(risky("x", [], 0, inactive=True)) is None
# A goal at risk is spoken of by the check-in: with its day near it is said with that; otherwise on its own. It comes before the others.
text = dict((i, t) for i, _, t in check("2026-12-14", goals=[risky("few", [(1, 0, 60)], 300)], with_tasks=[]))
assert text == {"goal few risk": "FEW is at risk of missing its deadline. Only 3 hours are on your calendar before then, and 5 hours are still to do. Please put more time on the calendar, or move the deadline."}, text
assert dict((i, t) for i, _, t in check("2026-12-14", goals=[risky("few", [(1, 0, 60)], 300, due="2026-12-17")], with_tasks=[]))["goal few due"].endswith("It is at risk of missing its deadline.")
assert check("2026-12-14", {"goalStallDays": 0, "goalStallDaysTimed": 0}, goals=[risky("okay", [(1, 0, 180), (3, 0, 180)], 300)], with_tasks=[]) == []  # on track: nothing about risk
assert check("2026-12-14", {"goalCheckAt": ""}, goals=[risky("few", [(1, 0, 60)], 300)], with_tasks=[]) == []
# A goal's target (three times a week, three hours a day): the check-in asks for what the calendar lacks to be put there.
said = lambda g, day="2026-12-14": dict((i, t) for i, _, t in check(day, goals=[g], with_tasks=[]))
assert said(tgt("Study", 3, "times", "week", (2, 0, 60))) == {"goal Study plan": "STUDY: you want 3 times a week, but your calendar has 1 time this week. Please put the rest on the calendar."}
assert said(tgt("Study", 3, "times", "week")) == {"goal Study plan": "STUDY: you want 3 times a week, but your calendar has nothing this week. Please put it on the calendar."}
assert said(tgt("Study", 1, "times", "week", (2, 0, 60))) == {}  # it has what it wants
assert said(tgt("Study", 3, "times", "week", (1, 0, 60), (2, 0, 60), (4, 0, 60), (5, 0, 60))) == {}
assert said(tgt("Gym", 1, "times", "week")) ["goal Gym plan"].startswith("GYM: you want once a week, but")
assert said(tgt("Read", 2.5, "hours", "week", (1, 0, 60), (2, 0, 30)))["goal Read plan"] == "READ: you want 2.5 hours a week, but your calendar has 1.5 hours this week. Please put the rest on the calendar."
assert said(tgt("Read", 1, "hours", "week", (1, 0, 30)))["goal Read plan"].startswith("READ: you want 1 hour a week, but your calendar has 0.5 hours this week.")
assert said(tgt("Read", 2, "hours", "week", (1, 0, 60), (2, 0, 60))) == {}
every = [(d, 0, 180) for d in range(7)]
assert said(tgt("Study", 3, "hours", "day", *every)) == {}
assert said(tgt("Study", 3, "hours", "day", *every[:4]))["goal Study plan"] == "STUDY: you want 3 hours a day, but only 4 of 7 days have that on your calendar. Please fill in the other days."
assert said(tgt("Study", 3, "hours", "day", (1, 0, 60)))["goal Study plan"].startswith("STUDY: you want 3 hours a day, but none of the 7 days have that")
assert said(tgt("Study", 3, "hours", "day", (1, 0, 120), (1, 150, 240)))["goal Study plan"].startswith("STUDY: you want 3 hours a day, but only 1 of 7 days")  # the stretches of a day add up
assert "none of the 7 days" in said(tgt("Study", 3, "hours", "day"))["goal Study plan"]
assert said(tgt("Study", 2, "times", "day", *[(d, 0, 60) for d in range(7)] + [(d, 100, 160) for d in range(7)])) == {}
# A month is 52/12 weeks of the calendar: one weekly slot gives 4 times, or 4 hours of an hour, a month.
assert said(tgt("Gym", 4, "times", "month", (1, 0, 60))) == {}
assert said(tgt("Gym", 5, "times", "month", (1, 0, 60)))["goal Gym plan"] == "GYM: you want 5 times a month, but your calendar has 4 times a month. Please put the rest on the calendar."
assert said(tgt("Gym", 8, "times", "month", (1, 0, 60), (3, 0, 60))) == {}
assert said(tgt("Gym", 2, "times", "month"))["goal Gym plan"].startswith("GYM: you want 2 times a month, but your calendar has nothing a month.")
assert said(tgt("Read", 8, "hours", "month", (1, 0, 120))) == {}
assert said(tgt("Read", 9, "hours", "month", (1, 0, 120)))["goal Read plan"].startswith("READ: you want 9 hours a month, but your calendar has 8.7 hours a month.")
# A target that is not one is ignored; a goal made today waits a day; a goal resting is left alone.
for bad in ({"amount": 0, "unit": "times", "per": "week"}, {"amount": 25, "unit": "hours", "per": "day"}, {"amount": 1.5, "unit": "times", "per": "week"}, {"amount": True, "unit": "times", "per": "week"},
            {"amount": 2, "unit": "weeks", "per": "week"}, {"amount": 2, "unit": "times", "per": "year"}, {"amount": 745, "unit": "hours", "per": "month"}, "three", None):
    assert alarms.goal_target({"type": "Habit-forming", "target": bad}) is None and alarms.goal_gap({"type": "Habit-forming", "target": bad}) is None, bad
assert alarms.goal_target({**tgt("w", 3, "times", "week"), "type": "Work"}) is None
assert alarms.goal_target({**tgt("h", 3, "times", "week"), "type": "Health"})
touch = lambda unit, per: alarms.goal_target({**tgt("k", 2, unit, per), "type": "Keeping-in-touch"})
assert touch("times", "week") and touch("times", "month") and not touch("times", "day") and not touch("hours", "week")
assert alarms.goal_target({**tgt("r", 2, "times", "month"), "type": "Work", "recurrent": True})
assert not alarms.goal_target({**tgt("r", 2, "hours", "week"), "type": "Work", "recurrent": True})
assert said({**tgt("Study", 3, "times", "week"), "activity": active("2026-12-14")}) == {}
assert said({**tgt("Study", 3, "times", "week"), "pausedUntil": "2026-12-20"}) == {}
# The target comes before nothing listed or no hours, and after a day to finish by that is near.
both = {**tgt("Study", 3, "times", "week"), "due": "2026-12-16", "slots": []}
assert list(said(both)) == ["goal Study due"]
assert list(said({**both, "due": None})) == ["goal Study plan"]
# Goals nobody follows get no such nudge; and bad data is skipped, not fatal.
assert [a for a in python_alarms({"enabled": True}, [g_empty], [], "2026-12-15") if a["id"].endswith("begin")] == []
junk = {"id": "j", "name": "Junk", "slots": [], "worked": ["x", {"day": 5}, {"day": "2026-13-45", "minutes": 4}, {"day": "2026-12-13", "minutes": "many"}], "activity": ["x"], "due": "soon", "estimate": "lots"}
assert check("2026-12-14", goals=[junk], with_tasks=[{"id": "w", "goal": "j", "repeat": "once", "places": [], "doneOn": 3, "done": True}]) == []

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
assert alarms.goals_for(gs, {}, today, today) is gs and all(g["slots"] == [] for g in alarms.goals_for(gs, None, "2026-12-15", today))  # unplanned: empty
assert alarms.goals_for(gs, nw, today, today) is gs and alarms.goals_for(gs, nw, "2026-12-13", today) is gs  # this week, up to its Sunday
assert alarms.goals_for(gs, nw, "2026-12-14", today)[0]["slots"][0]["day"] == 3 and alarms.goals_for(gs, nw, "2026-12-14", today)[1]["slots"] == []
assert alarms.goals_for(gs, nw, "2026-12-20", today)[0]["slots"][0]["day"] == 3  # the Sunday ends next week
assert alarms.goals_for(gs, nw, "2026-12-21", today)[0]["slots"] == []  # later weeks are empty
assert alarms.goals_for(gs, nw, "2026-12-14", "2026-12-14")[0]["slots"][0]["day"] == 3  # its week has begun: it is this week's
assert alarms.goals_for(gs, nw, "2026-12-21", "2026-12-14")[0]["slots"] == []  # nothing is carried over
assert alarms.goals_for(gs, nw, "2026-12-21", "2026-12-21")[0]["slots"] == []  # nor once that week has begun
assert gs[0]["slots"][0]["day"] == 1
sat_alarms = [a["id"] for a in alarms.instructions_for({"goals": [{**gs[0], "id": "a", "slots": [{"day": 0, "start": 540, "end": 600}]}], "nextweek": {"week": "2026-12-14", "slots": {}}}, "2026-12-13")["alarms"] if a["date"] == "2026-12-13"]
assert any(i.startswith("a ") for i in sat_alarms)  # Sunday the 13th is in this week: its hours (Sunday 09:00) stay

# A Shepherd that is switched off raises no alarms.
every = [a["id"] for a in python_alarms({"enabled": True}, [g_work], [], "2026-12-14")]
for key, starts in (("wakerShepherdOn", ("wake", "stage")), ("sleepShepherdOn", ("sleep", "bed")), ("goalShepherdOn", (g_work["id"] + " ",))):
    assert [a["id"] for a in python_alarms({"enabled": True, key: False}, [g_work], [], "2026-12-14")] == [i for i in every if not i.startswith(starts)], key
assert alarms.lock_window({"wakerShepherdOn": False}, 1) is None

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
