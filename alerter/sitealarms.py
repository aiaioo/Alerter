"""Alarms configured on the website (the Waker Shepherd's daily routine): waking,
getting ready, bed time, and warnings before a goal's hours, never during a
meeting. The logic mirrors web/static/routine-core.js and the recurrence rules
of web/static/plan-core.js, so keep them in step.

The browser extension writes the day's alarms to a file, Downloads/Alerter/
instructions.json (or the folder in ALERTER_FOLDER); that is read first, and
needs no account. Without it (no file, or one that doesn't reach today), the
website is asked instead, using an account:

The account is read from site_account.json next to this file, or from the
ALERTER_SITE and ALERTER_TOKEN environment variables:
    {"base": "https://your-site.example", "token": "..."}
The token comes from `flask --app app alerter-token EMAIL` in web/. What the
site last said is cached in site_cache.json, so alarms still work offline.
"""

import calendar
import json
import math
import os
import re
import urllib.request
from datetime import date, datetime, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
ACCOUNT_FILE = HERE / "site_account.json"
CACHE_FILE = HERE / "site_cache.json"
STATE_FILE = HERE / "site_alarm_state.json"
INSTRUCTIONS_NAME = "instructions.json"
KEYS = ("routine", "goals", "tasks")
# An alarm is still due this long after its time, covering the gap between runs.
GRACE = timedelta(minutes=3)
STATE_RETENTION = timedelta(days=2)


# ---- Shared with web/alarms.py, which the website uses to work out alarms for the browser
# extension: keep the two the same (web/test_alarms.py checks), down to the end marker. ----

SPREAD = {"twice", "thrice", "four", "five", "six"}
# The morning routine alerter.py has always run: up at 5:30, then a stage every 15 minutes.
DEFAULT_STAGES = [
    {"name": "Brush", "minutes": 15, "sound": "voice", "say": "It's time to go to work. Brush your teeth."},
    {"name": "Breakfast", "minutes": 15, "sound": "voice", "say": "Stop brushing your teeth now. Heat some water for your bath."},
    {"name": "Bathe", "minutes": 15, "sound": "voice", "say": "Finish your breakfast. Time to bathe."},
    {"name": "Dress", "minutes": 15, "sound": "voice", "say": "Time to get dressed and pack your bag for work."},
    {"name": "Leave", "minutes": 15, "sound": "voice", "say": "Time to leave for work!"},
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

# How soon after waking an event is warned of at night: the user has to be ready for it (see alarms_for).
READY_AFTER_WAKING = 180  # minutes

# What wakes the user, unless they have their own words (wakeSay); as in routine-core.js.
WAKE_TEXT = "Good morning. It's {time}. Time to wake up, gently. There's no rush, but the day is waiting for you."
DEFAULTS = {"enabled": True, "lockUntilReady": True, "offDays": [0, 6], "wakeRepeat": True, "wake": "05:30", "bed": "22:30", "wakeSound": "voice", "bedSound": "voice",
            "warnSound": "voice", "warnMinutes": 30, "warnAgain": 5, "nightWarnMinutes": 60, "eventWarnSound": "voice", "eventWarnMinutes": 30, "eventWarnAgain": 5, "bedName": "Get into bed",
            "eventEarlyMinutes": [480, 240, 120, 60], "eveningFrom": "17:00", "eveningNoticeAt": "13:00"}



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


# An early warning this many minutes before an event, or longer, is a far one.
FAR_AHEAD = 240


def far_warned(routine, task, key, time):
    """Whether an event gets the warnings far ahead: any but a meeting does, and a meeting only
    at an unusual time: before 9:00, from 18:00, or on a day off (as farWarned in routine-core.js)."""
    return (not is_meeting(task) or _js_weekday(key) in routine["offDays"]
            or not 9 * 60 <= _minutes(time) < 18 * 60)


def _minutes(text):
    return int(text[:2]) * 60 + int(text[3:5])


def meeting_times(tasks, key):
    return [(_minutes(o["time"]), _minutes(o["time"]) + (o["length"] or 60))
            for task in tasks if is_meeting(task)
            for o in _occurrences(task, key) if o["time"] and not o["done"]]


# ---- Alarms, as in routine-core.js ----

# The video of a YouTube link, as youtubeVideo in routine-core.js.
YOUTUBE_VIDEO = re.compile(r"(?:https?://)?(?:(?:www|m|music)\.)?(?:youtu\.be/|youtube\.com/(?:watch\?(?:[^#\s]*&)?v=|shorts/|embed/|live/))([\w-]{11})(?![\w-])",
                           re.IGNORECASE | re.ASCII)


def alarms_for(key, routine, goals, tasks, shift=None, next_goals=None):
    """Every alarm of one day, in order, as dicts with id, at (minutes), text and
    sound. Nothing is left that falls inside a meeting. "shift" is how many minutes the
    user deferred waking ("wake") and going to bed ("sleep") that day: the wake-up and its
    steps, or the bed time and its steps, come that much later, and their ids end "+30" so
    that they sound afresh. The first alarm of each says that it can be deferred ("defer"). "next_goals" are the goals as they stand the next day (goals_for_alarms),
    for what that morning holds."""
    routine = {**DEFAULTS, **(routine or {})}
    if not routine["enabled"]:
        return []
    day = _js_weekday(key)
    routine = _with_moved(routine, day, (shift or {}).get("moved"))
    # A holiday has its own wake time and steps; a working day uses the routine's own.
    morning = {**DEFAULT_OFF, **(routine.get("off") or {})} if day in routine["offDays"] else routine
    stages = morning["stages"] if morning.get("stages") is not None else DEFAULT_STAGES
    alarms = []

    def add(id, at, text, sound, repeat=False, style=None, extra=None):
        if 0 <= at < 1440 and sound != "none":
            alarms.append({"id": id, "at": at, "text": text, "sound": sound, "repeat": bool(repeat),
                           **({"style": style} if style else {}), **(extra or {})})

    shift = shift or {}
    later_wake, later_bed = int(shift.get("wake") or 0), int(shift.get("sleep") or 0)
    wake_tag = f"+{later_wake}" if later_wake else ""
    bed_tag = f"+{later_bed}" if later_bed else ""
    wake = _minutes(morning["wake"]) + later_wake
    spoken = f"{wake // 60 % 12 or 12}:{wake % 60:02d}"
    # Once the wake-up is heard (and not deferred), it tells the day's events: all the timed ones not done.
    todays = sorted(((o["time"], ((task.get("title") or "An event").split("\n")[0])[:60]) for task in tasks or []
                     for o in _occurrences(task, key) if o["time"] and not o["done"]), key=lambda e: e[0])
    n = len(todays)
    events_today = {"afterHeard": f"Today you have {'one event' if n == 1 else f'{n} events'}: " + ", ".join(f"{title} at {time}" for time, title in todays) + "."} if n else {}
    # With music, the wake-up (and what else of the morning is due with it) sounds once the song has played.
    video = YOUTUBE_VIDEO.match(str(morning.get("wakeMusic") or "").strip())
    add(f"wake{wake_tag}", wake, morning.get("wakeSay") or WAKE_TEXT.format(time=spoken),
        morning["wakeSound"], morning.get("wakeRepeat"), "gentle",
        {"defer": "wake", **events_today, **({"prelude": f"/player?v={video[1]}"} if video else {})})
    at = wake
    for i, stage in enumerate(stages):
        add(f"stage{i}{wake_tag}", at, stage.get("say") or f"{stage['name']}. {stage['minutes']} minutes.", stage.get("sound", "voice"), stage.get("repeat"))
        at += int(stage.get("minutes") or 0)
    # The sleep routine: only the first step asks for an answer; the rest are quiet.
    bed = _minutes(routine["bed"]) + later_bed
    before = routine.get("sleepBefore") if routine.get("sleepBefore") is not None else DEFAULT_SLEEP_BEFORE
    after = routine.get("sleepAfter") if routine.get("sleepAfter") is not None else DEFAULT_SLEEP_AFTER
    sleep_text = lambda st: st.get("say") or f"{st['name']}. {st['minutes']} minutes."
    at = bed - sum(int(st.get("minutes") or 0) for st in before)
    for i, st in enumerate(before):
        add(f"sleepBefore{i}{bed_tag}", at, sleep_text(st), st.get("sound", "voice"), i == 0 and st.get("repeat"), None,
            {"defer": "sleep", **({"afterHeard": st["afterHeard"]} if st.get("afterHeard") else {})} if i == 0 else {"quiet": True})
        at += int(st.get("minutes") or 0)
    add(f"bed{bed_tag}", bed, routine.get("bedSay") or BED_SAY, routine["bedSound"], False, None, {"quiet": True})
    at = bed + int(routine.get("bedMinutes") if routine.get("bedMinutes") is not None else 5)
    for i, st in enumerate(after):
        add(f"sleepAfter{i}{bed_tag}", at, sleep_text(st), st.get("sound", "voice"), False, None,
            {"quiet": True, **({"minutes": int(st.get("minutes") or 0)} if st.get("sound") == "lullaby" else {})})
        at += int(st.get("minutes") or 0)
    warn, warn_again = int(routine["warnMinutes"] or 0), int(routine.get("warnAgain") or 0)
    for goal in goals or []:
        if goal.get("met") or goal.get("inactive"):
            continue
        todays = [s for s in goal.get("slots", []) if s["day"] == day]
        first_start = min((s["start"] for s in todays), default=0)
        for i, slot in enumerate(todays):
            # "Once a day" (the default): only the first stretch of the day needs leaving for.
            before = 0 if goal.get("travelOnce") is not False and slot["start"] != first_start else int(goal.get("travelBefore") or 0)
            # The start is in the id, so that a goal moved to another time sounds afresh and isn't taken
            # for one already heard at its old time.
            id = f"{goal['id']} {i}@{slot['start']}"
            # "delay" names the goal's start: the popups' "Delay next goal" puts back that goal, which the goal under way then goes on for.
            DELAYABLE = {"delay": f"goal@{slot['start']}"}
            name = goal["name"]
            if warn:
                add(f"{id} warn", slot["start"] - before - warn,
                    f"{name} {'needs you to leave' if before else 'starts'} in {warn} minutes", routine["warnSound"], routine.get("warnRepeat"), None, DELAYABLE)
            if warn_again and warn_again != warn:
                add(f"{id} again", slot["start"] - before - warn_again,
                    f"{name} {'needs you to leave' if before else 'starts'} in {warn_again} minutes", routine["warnSound"], routine.get("warnRepeat"), None, DELAYABLE)
            if before:
                add(f"{id} leave", slot["start"] - before, f"Leave now for {name}. Travel takes {before} minutes.", routine["warnSound"], routine.get("warnRepeat"), None, DELAYABLE)
            add(f"{id} start", slot["start"], f"Time to start {name}", routine["warnSound"], routine.get("warnRepeat"), None, DELAYABLE)
    # Every one of them is said. Something scheduled in the night, past bed time, or an event soon after waking (within READY_AFTER_WAKING,
    # for which the user has to be ready): an hour before bed (nightWarnMinutes), one alarm says what, so that
    # the user can set an alarm to wake up for it. Tonight's things from bed time to midnight, and tomorrow's
    # before the wake-up and the events just after it (a bed time after midnight has today's, from then until
    # waking and just after).
    night_warn = int(routine.get("nightWarnMinutes") or 0)
    if night_warn:
        bed_at, tomorrow = bed, _add_days(key, 1)

        def things_on(day_key, day_goals):
            weekday = _js_weekday(day_key)
            out = [{"at": s["start"], "title": g.get("name")} for g in day_goals or [] if not g.get("met") and not g.get("inactive")
                   for s in g.get("slots", []) if s["day"] == weekday]
            for task in tasks or []:
                for o in _occurrences(task, day_key):
                    if o["time"] and not o["done"]:
                        out.append({"at": _minutes(o["time"]), "event": True, "title": ((task.get("title") or "An event").split("\n")[0])[:60]})
            return out

        def asleep_or_soon(t, until):
            return t["at"] < until or (t.get("event") and t["at"] < until + READY_AFTER_WAKING)

        if bed_at >= 720:
            wake_tomorrow = _minutes(({**DEFAULT_OFF, **(routine.get("off") or {})} if _js_weekday(tomorrow) in routine["offDays"] else routine)["wake"])
            night = [{**t, "next": 0} for t in things_on(key, goals) if t["at"] >= bed_at] + \
                    [{**t, "next": 1, "soon": t["at"] >= wake_tomorrow} for t in things_on(tomorrow, goals if next_goals is None else next_goals)
                     if asleep_or_soon(t, wake_tomorrow)]
        else:
            night = [{**t, "next": 0, "soon": t["at"] >= wake} for t in things_on(key, goals) if t["at"] >= bed_at and asleep_or_soon(t, wake)]
        night.sort(key=lambda t: (t["next"], t["at"]))
        if night:
            clock = lambda m: f"{m // 60:02d}:{m % 60:02d}"
            said = ", ".join(f"{t['title']} at {clock(t['at'])}" + (" soon after you wake" if t.get("soon") else " after midnight" if t["next"] else "") for t in night)
            when = "" if any(t.get("soon") for t in night) else " scheduled in your sleeping hours"
            add("night " + ",".join(f"{t['next']}:{t['at']}" for t in night), bed_at - night_warn,
                f"You have {said}{when}. Set an alarm to wake up in time.", routine["bedSound"], False)
    # A warning before each timed event that is not done, from the calendar.
    # The first, and then a closer one ("eventWarnAgain"), unless it is the same time.
    event_warn, event_again = int(routine["eventWarnMinutes"] or 0), int(routine["eventWarnAgain"] or 0)
    # An event with a long free stretch before it is also warned of well ahead ("eventEarlyMinutes"): each of
    # these only if more than that long is free, since waking and since the end of every earlier event.
    day_events = [(_minutes(o["time"]), _minutes(o["time"]) + (o["length"] or 60)) for task in tasks or []
                  for o in _occurrences(task, key) if o["time"]]
    for task in tasks or []:
        for o in _occurrences(task, key):
            if not o["time"] or o["done"]:
                continue
            title = ((task.get("title") or "An event").split("\n")[0])[:60]
            start = _minutes(o["time"])
            gap = start - max([wake, *(end for begin, end in day_events if begin < start)])
            for ahead in routine["eventEarlyMinutes"] or []:
                if gap > ahead and ahead not in (event_warn, event_again) and (
                        ahead < FAR_AHEAD or far_warned(routine, task, key, o["time"])):
                    said = "1 hour" if ahead == 60 else f"{ahead // 60} hours" if ahead % 60 == 0 else f"{ahead} minutes"
                    add(f"event {task.get('id')} {o['time']} ahead{ahead}", start - ahead,
                        f"{title} starts in {said}", routine["eventWarnSound"], routine.get("eventWarnRepeat"))
            if event_warn:
                add(f"event {task.get('id')} {o['time']}", _minutes(o["time"]) - event_warn,
                    f"{title} starts in {event_warn} minutes", routine["eventWarnSound"], routine.get("eventWarnRepeat"))
            if event_again and event_again != event_warn:
                add(f"event {task.get('id')} {o['time']} again", _minutes(o["time"]) - event_again,
                    f"{title} starts in {event_again} minutes", routine["eventWarnSound"], routine.get("eventWarnRepeat"))
    busy = meeting_times(tasks or [], key)
    # Early in the afternoon ("eveningNoticeAt"), one alarm tells of the evening's events (from "eveningFrom").
    # A meeting then only puts it off until the meeting is over.
    if routine["eveningNoticeAt"] and routine["eveningFrom"]:
        notice = _minutes(routine["eveningNoticeAt"])
        for s, e in sorted(busy):
            if s <= notice < e:
                notice = e
        evening = sorted(((o["time"], ((task.get("title") or "An event").split("\n")[0])[:60]) for task in tasks or []
                          for o in _occurrences(task, key) if o["time"] and not o["done"]
                          and _minutes(o["time"]) >= _minutes(routine["eveningFrom"]) and _minutes(o["time"]) > notice), key=lambda e: e[0])
        if evening:
            add("evening " + ",".join(time for time, _ in evening), notice,
                "This evening you have " + ", ".join(f"{title} at {time}" for time, title in evening) + ".", routine["eventWarnSound"])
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


def _monday(key):
    return (_day(key) - timedelta(days=(_js_weekday(key) + 6) % 7)).isoformat()


def goals_for(goals, nextweek, key, today):
    """The goals as they stand in the week of day "key": a week runs Monday to Sunday. Next week has a
    calendar of its own once it was painted over (the "nextweek" document, { week: its Monday, slots:
    { goal id: [slots] } }); until then it, and the weeks after, are this week's. When its week has
    begun, it is this week's. As goalsFor in weeks-core.js."""
    has = isinstance(nextweek, dict) and isinstance(nextweek.get("week"), str) and isinstance(nextweek.get("slots"), dict)
    def with_next(gs):
        return [{**g, "slots": [dict(s) for s in (nextweek["slots"].get(g.get("id")) or []) if isinstance(s, dict)]} for g in gs]
    if has and nextweek["week"] <= _monday(today):
        return with_next(goals)  # its week has begun: this week's calendar, and so the later weeks'
    if has and nextweek["week"] == _monday(key) and _monday(key) > _monday(today):
        return with_next(goals)
    return goals


def goals_for_alarms(goals, nextweek, actuals, key, today):
    """The goals as the Plan page shows the hours of day "key": goals_for, and where that week was painted
    over (the "actuals" document, { week's Monday: { slots: [[goal id, day, start, end]] } }) the painted
    hours, for today and for a later day painted differently from what the Goals page intends.
    As goalsForAlarms in routine-core.js."""
    intended = goals_for(goals, nextweek, key, today)
    kept = actuals.get(_monday(key)) if isinstance(actuals, dict) else None
    if not isinstance(kept, dict) or not isinstance(kept.get("slots"), list) or key < today:
        return intended
    day = _js_weekday(key)
    painted = [s for s in kept["slots"] if isinstance(s, list) and len(s) == 4 and s[1] == day]
    mine = sorted([g.get("id"), s["start"], s["end"]] for g in intended if not g.get("met") and not g.get("inactive")
                  for s in g.get("slots", []) if s.get("day") == day)
    if key > today and sorted([s[0], s[2], s[3]] for s in painted) == mine:
        return intended
    ids = {s[0] for s in painted}
    return [{**g, "slots": [{"day": d, "start": a, "end": b} for i, d, a, b in painted if i == g.get("id")] if g.get("id") in ids
             else [s for s in g.get("slots", []) if s.get("day") != day]} for g in intended]


def shift_of(shifts, key):
    """The minutes deferred on a day, {"wake": n, "sleep": n}, from the "shifts" document
    ({ "2026-12-10": { "wake": { "by": 30, ... }, "sleep": { ... } } }), as shiftOf in routine-core.js."""
    day = shifts.get(key) if isinstance(shifts, dict) else None
    day = day if isinstance(day, dict) else {}
    def by(kind):
        n = (day.get(kind) or {}).get("by") if isinstance(day.get(kind), dict) else 0
        return n if type(n) is int and 0 <= n <= 1440 else 0
    moved = day.get("moved") if isinstance(day.get("moved"), dict) else {}
    moved = {k: moved[k] for k in ("wake", "sleep") if isinstance(moved.get(k), str) and MOVED.fullmatch(moved[k])}
    return {"wake": by("wake"), "sleep": by("sleep"), **({"moved": moved} if moved else {})}


def _with_moved(routine, weekday, moved):
    """The routine with the wake time of that weekday and the bed time as the day's own "moved" times
    (see shiftOf in routine-core.js) have them."""
    if not moved:
        return routine
    if moved.get("sleep"):
        routine = {**routine, "bed": moved["sleep"]}
    if moved.get("wake"):
        if weekday in routine["offDays"]:
            routine = {**routine, "off": {**DEFAULT_OFF, **(routine.get("off") or {}), "wake": moved["wake"]}}
        else:
            routine = {**routine, "wake": moved["wake"]}
    return routine


def lock_window(routine, weekday):
    """The stretch of a working day when only the site is allowed, as {"from", "until"} in
    minutes, or None (as lockWindow in routine-core.js)."""
    routine = {**DEFAULTS, **(routine or {})}
    if not routine["enabled"] or not routine.get("lockUntilReady") or weekday in routine["offDays"]:
        return None
    stages = routine.get("stages") if routine.get("stages") is not None else DEFAULT_STAGES
    wake = _minutes(routine["wake"])
    return {"from": wake, "until": wake + sum(int(s.get("minutes") or 0) for s in stages)}


def _volume(value):
    """How loud the tones are, 10 to 100; 60 if the saved value isn't a number."""
    try:
        return min(100, max(10, round(float(value))))
    except (TypeError, ValueError):
        return 60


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
    shifts = docs.get("shifts") if isinstance(docs.get("shifts"), dict) else {}
    nextweek = docs.get("nextweek") if isinstance(docs.get("nextweek"), dict) else {}
    actuals = docs.get("actuals") if isinstance(docs.get("actuals"), dict) else {}
    locks = []
    for day in days:
        window = lock_window(routine, _js_weekday(day))
        if window:
            shift = shift_of(shifts, day)
            later = shift["wake"]  # a deferred wake-up moves the lock too
            start = _minutes(shift["moved"]["wake"]) if shift.get("moved", {}).get("wake") else window["from"]
            locks.append({"date": day, "from": start + later, "until": start + later + window["until"] - window["from"]})
    return {"version": 1, "through": days[1],
            "alarms": [{"date": day, **alarm} for day in days for alarm in alarms_for(day, saved, goals_for_alarms(goals, nextweek, actuals, day, today), tasks, shift_of(shifts, day), goals_for_alarms(goals, nextweek, actuals, _add_days(day, 1), today))],
            "locks": locks, "voice": routine.get("voice") or "", "volume": _volume(routine.get("volume"))}


# ---- End of the shared part ----


def _account():
    base, token = os.environ.get("ALERTER_SITE"), os.environ.get("ALERTER_TOKEN")
    if not (base and token) and ACCOUNT_FILE.exists():
        try:
            saved = json.loads(ACCOUNT_FILE.read_text())
            base, token = saved.get("base"), saved.get("token")
        except (json.JSONDecodeError, OSError):
            pass
    return (base.rstrip("/"), token) if base and token else None


def fetch(account=None, cache_file=CACHE_FILE):
    """The site's routine, goals and tasks as {key: value}, or None if no
    account is set up. Falls back to the last copy when the site can't be reached."""
    account = account or _account()
    if not account:
        return None
    base, token = account
    try:
        request = urllib.request.Request(f"{base}/api/data", headers={"Authorization": f"Bearer {token}"})
        with urllib.request.urlopen(request, timeout=10) as response:
            docs = json.load(response)
        data = {key: (docs.get(key) or {}).get("value") for key in KEYS}
        cache_file.write_text(json.dumps(data))
        return data
    except Exception as e:  # network, bad token, bad JSON: use what we had
        print(f"Note: couldn't read the website's alarms ({e}); using the last copy.")
        try:
            return json.loads(cache_file.read_text())
        except (OSError, json.JSONDecodeError):
            return None



def instructions_file():
    folder = os.environ.get("ALERTER_FOLDER")
    return (Path(folder).expanduser() if folder else Path.home() / "Downloads" / "Alerter") / INSTRUCTIONS_NAME


def from_file(now, path=None):
    """Today's alarms as the extension wrote them, or None if there is no such
    file or it doesn't cover today."""
    try:
        data = json.loads((path or instructions_file()).read_text())
        today = now.date().isoformat()
        if data["through"] < today:
            return None
        if data.get("browserSounds"):
            return []  # the browser sounds them itself
        return [a for a in data["alarms"] if a["date"] == today]
    except (OSError, ValueError, KeyError, TypeError):
        return None


def todays_alarms(now=None, path=None):
    """Today's alarms, from the extension's file or else the website, or None
    if neither is set up (so that the old wake-up routine can be used)."""
    now = now or datetime.now()
    alarms = from_file(now, path)
    if alarms is not None:
        return alarms
    data = fetch()
    if data is None:
        return None
    return alarms_for(now.date().isoformat(), data.get("routine"), data.get("goals"), data.get("tasks"))


def due(alarms, now=None, state_file=STATE_FILE):
    """Of today's alarms, those due now that haven't sounded yet; records them as sounded."""
    now = now or datetime.now()
    key = now.date().isoformat()
    try:
        state = json.loads(state_file.read_text())
    except (OSError, json.JSONDecodeError):
        state = {}
    minutes = now.hour * 60 + now.minute
    fresh = [a for a in alarms
             if a["at"] <= minutes < a["at"] + GRACE.seconds // 60 and f"{key}|{a['id']}" not in state]
    if fresh:
        state.update({f"{key}|{a['id']}": now.isoformat() for a in fresh})
        cutoff = (now - STATE_RETENTION).isoformat()
        state = {k: v for k, v in state.items() if v >= cutoff}
        try:
            state_file.write_text(json.dumps(state))
        except OSError as e:
            print(f"Warning: could not save alarm state: {e}")
    return fresh
