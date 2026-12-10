"""Works out the alarms for the browser extension, so that it only has to play them.

The extension keeps no copy of the routine, goals or calendar logic: GET /api/alarms (app.py) gives it
what instructions_for makes, from the user's saved data, and a new Shepherd's alarms are added here and
in web/static/routine-core.js (for the website's own alarms) without the extension changing.

Everything between the markers below is the same as in alerter/sitealarms.py, which sounds the same
alarms for alerter.py; keep the two the same (test_alarms.py checks, and cross-checks the alarms with
routine-core.js).
"""

import calendar
import math
import re
from datetime import date, timedelta

# ---- Shared with web/alarms.py, which the website uses to work out alarms for the browser
# extension: keep the two the same (web/test_alarms.py checks), down to the end marker. ----

SPREAD = {"twice", "thrice", "four", "five", "six"}
# The morning routine alerter.py has always run: up at 5:30, then a stage every 15 minutes.
DEFAULT_STAGES = [
    {"name": "Brush your teeth", "minutes": 15, "sound": "voice", "say": "It's time to go to work. Brush your teeth."},
    {"name": "Breakfast", "minutes": 15, "sound": "voice",
     "say": "Stop brushing your teeth now. Time for breakfast! Put the water on to heat for your bath."},
    {"name": "Bathe and shave", "minutes": 15, "sound": "voice",
     "say": "Finish your breakfast now. The water should be hot by now. Time to bathe and shave."},
    {"name": "Dress and pack", "minutes": 15, "sound": "voice", "say": "Time to get dressed and pack your bag for work."},
    {"name": "Leave", "minutes": 15, "sound": "voice", "say": "Time to leave the house and go to work!"},
]
# The same for a holiday, one of the weekdays in offDays (0 is Sunday).
DEFAULT_OFF = {"wake": "07:00", "wakeSound": "voice", "wakeRepeat": True, "stages": [
    {"name": "Brush your teeth", "minutes": 10, "sound": "voice", "say": "Good morning. Brush your teeth."},
    {"name": "Bathe", "minutes": 20, "sound": "voice", "say": "Time to bathe."},
    {"name": "Breakfast", "minutes": 30, "sound": "voice", "say": "Time for a relaxed breakfast."},
]}
# The sleep routine, as in routine-core.js: getting ready for bed ends at the bed time, then going
# to bed (bedMinutes, saying bedSay), then the steps after. Only the first step asks for an answer.
DEFAULT_SLEEP_BEFORE = [
    {"name": "Get ready for bed", "minutes": 15, "sound": "voice", "repeat": True,
     "say": "Time to get ready for bed. Put any devices that need charging on their chargers.",
     "afterHeard": "You don't have to respond to the rest."},
]
DEFAULT_SLEEP_AFTER = [{"name": "Music", "minutes": 15, "sound": "lullaby", "say": "Soft music to help you sleep."}]
BED_SAY = "Time for bed. Pull the covers over you, and turn off the lights."

# What wakes the user, unless they have their own words (wakeSay); as in routine-core.js.
WAKE_TEXT = "Good morning. It's {time}. Time to wake up, gently. There's no rush, but the day is waiting for you."
DEFAULTS = {"enabled": True, "offDays": [0, 6], "wakeRepeat": True, "wake": "05:30", "bed": "22:30", "wakeSound": "voice", "bedSound": "voice",
            "warnSound": "voice", "warnMinutes": 10, "eventWarnSound": "voice", "eventWarnMinutes": 10, "eventWarnAgain": 5, "bedName": "Get into bed"}



# ---- Recurrence, as in plan-core.js ----

def _day(key):
    return date.fromisoformat(key)


def _add_months(key, n):
    d = _day(key)
    month = d.year * 12 + d.month - 1 + n
    year, month = divmod(month, 12)
    return date(year, month + 1, min(d.day, calendar.monthrange(year, month + 1)[1])).isoformat()


def _js_weekday(key):
    return (_day(key).weekday() + 1) % 7  # Sunday is 0


def _falls_on(repeat, place, key):
    if key < place["date"]:
        return False
    if repeat == "once":
        return key == place["date"]
    if repeat == "daily":
        return True
    if repeat == "weekdays":
        return _js_weekday(key) % 6 != 0
    if repeat == "weekends":
        return _js_weekday(key) % 6 == 0
    if repeat == "weekly" or repeat in SPREAD:
        return _js_weekday(key) == _js_weekday(place["date"])
    if repeat == "nthweekday":
        week = lambda k: math.ceil(_day(k).day / 7)
        return _js_weekday(key) == _js_weekday(place["date"]) and week(key) == week(place["date"])
    every = {"monthly": 1, "quarterly": 3, "yearly": 12}.get(repeat)
    if not every:
        return False
    a, b = _day(place["date"]), _day(key)
    months = (b.year - a.year) * 12 + b.month - a.month
    return months % every == 0 and _add_months(place["date"], months) == key


def _occurrences(task, key):
    found = []
    for place in task.get("places") or []:
        moved = place.get("moved") or {}
        if _falls_on(task.get("repeat", "once"), place, key) and key not in moved:
            found.append({"orig": key, "time": place.get("time"), "length": place.get("length"), "place": place})
        for orig, to in moved.items():
            if to.get("date") == key:
                found.append({"orig": orig, "time": to.get("time"), "length": to.get("length") or place.get("length"), "place": place})
    for o in found:
        o["done"] = bool(task.get("done")) if task.get("repeat", "once") == "once" else bool((o["place"].get("done") or {}).get(o["orig"]))
    return found


def is_meeting(task):
    return bool(task.get("link") or task.get("how") or task.get("people")
                or re.search(r"\bmeeting\b", task.get("title") or "", re.I))


def _minutes(text):
    return int(text[:2]) * 60 + int(text[3:5])


def meeting_times(tasks, key):
    return [(_minutes(o["time"]), _minutes(o["time"]) + (o["length"] or 60))
            for task in tasks if is_meeting(task)
            for o in _occurrences(task, key) if o["time"] and not o["done"]]


# ---- Alarms, as in routine-core.js ----

def alarms_for(key, routine, goals, tasks):
    """Every alarm of one day, in order, as dicts with id, at (minutes), text and
    sound. Nothing is left that falls inside a meeting."""
    routine = {**DEFAULTS, **(routine or {})}
    if not routine["enabled"]:
        return []
    day = _js_weekday(key)
    # A holiday has its own wake time and steps; a working day uses the routine's own.
    morning = {**DEFAULT_OFF, **(routine.get("off") or {})} if day in routine["offDays"] else routine
    stages = morning["stages"] if morning.get("stages") is not None else DEFAULT_STAGES
    alarms = []

    def add(id, at, text, sound, repeat=False, style=None, extra=None):
        if 0 <= at < 1440 and sound != "none":
            alarms.append({"id": id, "at": at, "text": text, "sound": sound, "repeat": bool(repeat),
                           **({"style": style} if style else {}), **(extra or {})})

    wake = _minutes(morning["wake"])
    spoken = f"{int(morning['wake'][:2]) % 12 or 12}:{morning['wake'][3:5]}"
    add("wake", wake, morning.get("wakeSay") or WAKE_TEXT.format(time=spoken),
        morning["wakeSound"], morning.get("wakeRepeat"), "gentle")
    at = wake
    for i, stage in enumerate(stages):
        add(f"stage{i}", at, stage.get("say") or f"{stage['name']}. {stage['minutes']} minutes.", stage.get("sound", "voice"), stage.get("repeat"))
        at += int(stage.get("minutes") or 0)
    # The sleep routine: only the first step asks for an answer; the rest are quiet.
    bed = _minutes(routine["bed"])
    before = routine.get("sleepBefore") if routine.get("sleepBefore") is not None else DEFAULT_SLEEP_BEFORE
    after = routine.get("sleepAfter") if routine.get("sleepAfter") is not None else DEFAULT_SLEEP_AFTER
    sleep_text = lambda st: st.get("say") or f"{st['name']}. {st['minutes']} minutes."
    at = bed - sum(int(st.get("minutes") or 0) for st in before)
    for i, st in enumerate(before):
        add(f"sleepBefore{i}", at, sleep_text(st), st.get("sound", "voice"), i == 0 and st.get("repeat"), None,
            {"afterHeard": st["afterHeard"]} if i == 0 and st.get("afterHeard") else ({} if i == 0 else {"quiet": True}))
        at += int(st.get("minutes") or 0)
    add("bed", bed, routine.get("bedSay") or BED_SAY, routine["bedSound"], False, None, {"quiet": True})
    at = bed + int(routine.get("bedMinutes") if routine.get("bedMinutes") is not None else 5)
    for i, st in enumerate(after):
        add(f"sleepAfter{i}", at, sleep_text(st), st.get("sound", "voice"), False, None,
            {"quiet": True, **({"minutes": int(st.get("minutes") or 0)} if st.get("sound") == "lullaby" else {})})
        at += int(st.get("minutes") or 0)
    warn = int(routine["warnMinutes"] or 0)
    for goal in goals or []:
        if goal.get("met") or goal.get("inactive"):
            continue
        before = int(goal.get("travelBefore") or 0)
        for i, slot in enumerate(s for s in goal.get("slots", []) if s["day"] == day):
            id = f"{goal['id']} {i}"
            name = goal["name"]
            if warn:
                add(f"{id} warn", slot["start"] - before - warn,
                    f"{name} {'needs you to leave' if before else 'starts'} in {warn} minutes", routine["warnSound"], routine.get("warnRepeat"))
            if before:
                add(f"{id} leave", slot["start"] - before, f"Leave now for {name}. Travel takes {before} minutes.", routine["warnSound"], routine.get("warnRepeat"))
            add(f"{id} start", slot["start"], f"Time to start {name}", routine["warnSound"], routine.get("warnRepeat"))
    # A warning before each timed event that is not done, from the calendar.
    # The first, and then a closer one ("eventWarnAgain"), unless it is the same time.
    event_warn, event_again = int(routine["eventWarnMinutes"] or 0), int(routine["eventWarnAgain"] or 0)
    for task in tasks or []:
        for o in _occurrences(task, key):
            if not o["time"] or o["done"]:
                continue
            title = ((task.get("title") or "An event").split("\n")[0])[:60]
            if event_warn:
                add(f"event {task.get('id')} {o['time']}", _minutes(o["time"]) - event_warn,
                    f"{title} starts in {event_warn} minutes", routine["eventWarnSound"], routine.get("eventWarnRepeat"))
            if event_again and event_again != event_warn:
                add(f"event {task.get('id')} {o['time']} again", _minutes(o["time"]) - event_again,
                    f"{title} starts in {event_again} minutes", routine["eventWarnSound"], routine.get("eventWarnRepeat"))
    busy = meeting_times(tasks or [], key)
    return sorted((a for a in alarms if not any(s <= a["at"] < e for s, e in busy)), key=lambda a: a["at"])




def _add_days(key, n):
    return (_day(key) + timedelta(days=n)).isoformat()


def upgrade(task):
    """A task saved in the older form (one date, optional weekdays) as the newer form, with
    places, as plan-core.js does. Place ids are made up, as nothing here needs them."""
    if task.get("places") is not None:
        return task
    moved, done, days = task.get("moved") or {}, task.get("done") or {}, task.get("days")
    rest = {k: v for k, v in task.items() if k not in ("date", "time", "days", "moved", "done")}
    upgraded = {**rest, "due": None, "dueTime": None, "done": task.get("repeat") == "once" and len(done) > 0, "places": []}
    when = task.get("date")
    if not when:
        return upgraded
    paired = task.get("repeat") in ("weekly", "twice")
    for i, day in enumerate(days if paired and days else [None]):
        start = when if day is None else _add_days(when, (day - _js_weekday(when) + 7) % 7)
        # Moves and ticks go with the weekday they belonged to.
        mine = lambda obj: {orig: v for orig, v in obj.items()
                            if day is None or _js_weekday(orig) == day or (i == 0 and _js_weekday(orig) not in (days or []))}
        upgraded["places"].append({"id": f"{task.get('id')}-{i}", "date": start, "time": task.get("time"), "length": task.get("length"),
                                   "moved": mine(moved), "done": {} if task.get("repeat") == "once" else mine(done)})
    return upgraded


def lock_window(routine, weekday):
    """The stretch of a working day when only the site is allowed, as {"from", "until"} in
    minutes, or None (as lockWindow in routine-core.js)."""
    routine = {**DEFAULTS, **(routine or {})}
    if not routine["enabled"] or not routine.get("lockUntilReady") or weekday in routine["offDays"]:
        return None
    stages = routine.get("stages") if routine.get("stages") is not None else DEFAULT_STAGES
    wake = _minutes(routine["wake"])
    return {"from": wake, "until": wake + sum(int(s.get("minutes") or 0) for s in stages)}


def instructions_for(docs, today):
    """What the browser extension plays, for the day "today" ("YYYY-MM-DD", the user's own date)
    and the next: every alarm, the stretches when only the site is allowed, and the voice chosen.
    None if alarms are switched off. docs is {"routine": ..., "goals": ..., "tasks": ...}.
    The extension knows nothing of the routine, goals or calendar; it plays this."""
    # Saved data is whatever the user's browsers saved, so anything that isn't the right shape is skipped.
    saved = docs.get("routine") if isinstance(docs.get("routine"), dict) else {}
    routine = {**DEFAULTS, **saved}
    if not routine["enabled"]:
        return None
    goals = [g for g in docs.get("goals") or [] if isinstance(g, dict) and isinstance(g.get("slots", []), list)]
    tasks = [upgrade(t) for t in docs.get("tasks") or [] if isinstance(t, dict)]
    days = [today, _add_days(today, 1)]
    locks = []
    for day in days:
        window = lock_window(routine, _js_weekday(day))
        if window:
            locks.append({"date": day, **window})
    return {"version": 1, "through": days[1],
            "alarms": [{"date": day, **alarm} for day in days for alarm in alarms_for(day, saved, goals, tasks)],
            "locks": locks, "voice": routine.get("voice") or ""}


# ---- End of the shared part ----
