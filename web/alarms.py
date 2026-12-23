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
            "eventEarlyMinutes": [480, 240, 120, 60], "eveningFrom": "17:00", "eveningNoticeAt": "13:00",
            "goalCheckOn": False, "goalLeaveOn": True, "goalStartOn": True, "wakeEventsOn": True, "endOfDayOn": True, "morningPopupAfter": 15, "eveningPopupAt": "20:30", "goalCheckAt": "10:00", "goalCheckSound": "voice", "goalDueDays": 7, "goalStallDays": 5, "goalStallDaysTimed": 2, "goalStartMinutes": 10}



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


# ---- What the Goal Shepherd checks, as in routine-core.js ----
# Once a day ("goalCheckAt") it speaks of the goals that need a word, a few at a time: one with a day to finish
# by that is near ("goalDueDays" days, or just past), one with nothing listed or logged that would meet it, one
# with no hours given to it, and one with no progress for "goalStallDays" days. And "goalStartMinutes" after a goal's
# hours begin, it asks whether the user has started, if the goal's work is followed and nothing has been done for it that day. What is done for a goal
# is seen in the tasks and events put under it (their "goal" is the goal's id; a one-time one done shows on the day
# in its "doneOn", a repeating one on the days of its ticks) and in the goal's "worked" log: [{ day, minutes }].
# A goal that may slip the day to finish by is said to be at risk (goal_risk, which explains how it is worked out).
# A goal's "target" is what the user wants of it ("three times a week", "three hours a day"); the check-in asks for what the
# calendar lacks of it to be put there ("plan"). A goal put off is one the user has let slip: "slips" is [{ on, due, dueTime, was, wasTime }] (the new and old day to finish
# by), the check-ins mention how often, and the time to say nothing ("pausedUntil", a day) lets it rest; a put-off counts as
# the goal being looked at, so the days without progress count from it.
GOAL_NUDGE_MAX = 3   # the most goals spoken of in a day
GOAL_NUDGE_GAP = 3   # minutes from one to the next
GOAL_EMPTY_DAYS = 2  # days a goal may be active with nothing listed or logged
GOAL_LATE_DAYS = 14  # days after the day to finish by that a goal is still spoken of


def _is_day(value):
    try:
        return isinstance(value, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", value) is not None and bool(date.fromisoformat(value))
    except ValueError:
        return False


def _is_time(value):
    return isinstance(value, str) and re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", value) is not None


def _whole(value):
    """A whole number of at least 0 from a saved value, or 0."""
    try:
        return max(0, int(float(value)))
    except (TypeError, ValueError, OverflowError):
        return 0


def _days_between(a, b):
    return (_day(b) - _day(a)).days


def _number_text(minutes):
    """Minutes as hours to a tenth, as text: 150 is "2.5", 120 is "2"."""
    tenths = (minutes * 10 + 30) // 60
    return f"{tenths // 10}" if tenths % 10 == 0 else f"{tenths // 10}.{tenths % 10}"


CONTENT_MIN = 5  # minutes of a day on a goal's web resources that count as work done for it


def with_content_time(goals, content):
    """The goals with the days of time on their web resources ("content-days": { "days": { day: { goal id: ms } }, "terminal": the same
    for time in terminals }) added to
    their "worked" logs, a day counting if it comes to CONTENT_MIN minutes. The same goals if there are none."""
    sources = [d for d in ((content or {}).get("days"), (content or {}).get("terminal")) if isinstance(d, dict)] if isinstance(content, dict) else []
    if not sources:
        return goals
    out = []
    for goal in goals:
        ms = {}
        for days in sources:
            for day, per in days.items():
                if _is_day(day) and isinstance(per, dict):
                    ms[day] = ms.get(day, 0) + _whole(per.get(goal.get("id")))
        extra = [{"day": day, "minutes": n // 60000} for day, n in ms.items() if n // 60000 >= CONTENT_MIN]
        out.append({**goal, "worked": [*(goal["worked"] if isinstance(goal.get("worked"), list) else []), *extra]} if extra else goal)
    return out


TARGET_MAX = {"day": 24, "week": 168, "month": 744}


def goal_target(goal):
    """What the user wants of a goal, from its "target": { amount, unit: "times" | "hours", per: "day" | "week" | "month" }, such
    as three times a week, three hours a day or two times a month; or None. The calendar is one week that repeats, so a month of it
    is 52/12 weeks. A habit-forming goal ("Health" is what such goals were saved as before) has one. So do a keeping-in-touch goal and a
    goal of any other type marked as recurrent, only as times a week or a month."""
    if goal.get("type") in ("Habit-forming", "Health"):
        units, pers = ("times", "hours"), tuple(TARGET_MAX)
    elif goal.get("type") == "Keeping-in-touch" or goal.get("recurrent") is True:
        units, pers = ("times",), ("week", "month")
    else:
        return None
    t = goal.get("target")
    if not isinstance(t, dict) or t.get("unit") not in units or t.get("per") not in pers:
        return None
    amount = t.get("amount")
    if isinstance(amount, bool) or not isinstance(amount, (int, float)) or not 0 < amount <= TARGET_MAX[t["per"]]:
        return None
    if t["unit"] == "times" and amount != int(amount):
        return None
    return {"amount": amount, "unit": t["unit"], "per": t["per"]}


def _amount_text(amount):
    return str(int(amount)) if amount == int(amount) else str(amount)


def _hours_said(text):
    return f"{text} {'hour' if text == '1' else 'hours'}"


def goal_gap(goal):
    """What the goal's hours on the calendar of the week (its "slots") lack of its target, said as a sentence that asks for the
    rest to be put there; None if the calendar has what the user wants, or there is no target."""
    t = goal_target(goal)
    if not t:
        return None
    slots = [s for s in goal.get("slots") or [] if isinstance(s, dict) and s.get("end", 0) > s.get("start", 0)]
    times = t["unit"] == "times"
    need = t["amount"] if times else math.floor(t["amount"] * 60 + 0.5)
    have_of = lambda ss: len(ss) if times else sum(s["end"] - s["start"] for s in ss)
    amount = _amount_text(t["amount"])
    wanted = (("once" if t["amount"] == 1 else f"{amount} times") if times else _hours_said(amount)) + f" a {t['per']}"
    name = goal.get("name") or "A goal"
    if t["per"] in ("week", "month"):
        have = have_of(slots) * 52 // 12 if t["per"] == "month" else have_of(slots)
        if have >= need:
            return None
        said = "nothing" if have == 0 else (f"{have} time{'' if have == 1 else 's'}" if times else _hours_said(_number_text(have)))
        return f"{name}: you want {wanted}, but your calendar has {said} {'a month' if t['per'] == 'month' else 'this week'}. " + ("Please put it on the calendar." if have == 0 else "Please put the rest on the calendar.")
    good = sum(1 for d in range(7) if have_of([s for s in slots if s.get("day") == d]) >= need)
    if good == 7:
        return None
    if good == 0:
        return f"{name}: you want {wanted}, but none of the 7 days have that on your calendar. Please put it on the calendar every day."
    return f"{name}: you want {wanted}, but only {good} of 7 days have that on your calendar. Please fill in the other days."


RISK_BUFFER_DAYS = 2   # the work should be done this many days before the day to finish by
RISK_MAX_DAYS = 366    # a day to finish by further off than this is not looked at


def _waking_minutes(routine, weekday):
    """The minutes of a weekday between being ready (after waking and the getting-ready steps) and bed time."""
    morning = {**DEFAULT_OFF, **(routine.get("off") or {})} if weekday in routine["offDays"] else routine
    stages = morning["stages"] if morning.get("stages") is not None else DEFAULT_STAGES
    ready = _minutes(morning["wake"]) + sum(int(s.get("minutes") or 0) for s in stages)
    return max(0, _minutes(routine["bed"]) - ready)


def goal_risk(goal, goals, tasks, key, routine, progress=None, cache=None):
    """Whether a goal with a day to finish by and an estimate may slip it, worked out so that it can be explained. The work is to be done
    RISK_BUFFER_DAYS days before the day to finish by ("finish"), so the days that count are today to then ("days"). What is still to do
    ("todo") is the estimate less the time logged for the goal. The goal is at risk if any of three things falls short of that:
      1. the hours it has on the calendar in those days (its weekly hours, each week) ("planned");
      2. the hours it would get at the pace it has had so far (the time logged over the days it has been active, if three or more) ("pace");
      3. the free waking time in those days, which is waking time (from being ready to bed time) less the hours of the other goals and the
         timed events ("free").
    Gives { status: "risk" | "ok" | "unknown", finish, todo, days, planned, pace, free, reasons } (the numbers in minutes), or None with no day
    to finish by, or one too far off, or the goal met or inactive. "unknown" is for a goal with no estimate."""
    due = goal.get("due")
    if goal.get("met") or goal.get("inactive") or not _is_day(due):
        return None
    estimate = goal.get("estimate")
    if isinstance(estimate, bool) or not isinstance(estimate, (int, float)) or not estimate > 0:
        return {"status": "unknown", "reasons": []}
    p = progress or goal_progress(goal, tasks, key)
    # How complete the user says it is counts over the time seen.
    spent = p["minutes"] if p["completion"] is None else math.floor(estimate * 60 * p["completion"] / 100 + 0.5)
    todo = max(0, math.floor(estimate * 60 + 0.5) - spent)
    finish = _add_days(due, -RISK_BUFFER_DAYS)
    n = _days_between(key, finish) + 1
    result = {"status": "ok", "finish": finish, "todo": todo, "days": max(0, n), "planned": None, "pace": None, "free": None, "reasons": []}
    if n > RISK_MAX_DAYS:
        return None
    hours = lambda m: _hours_said(_number_text(m))
    if todo == 0:
        return result
    if n <= 0:
        return {**result, "status": "risk", "reasons": [f"The day to finish it by, with {RISK_BUFFER_DAYS} days to spare, has come, and {hours(todo)} are still to do."]}
    days = [_add_days(key, i) for i in range(n)]
    slots = [s for s in goal.get("slots") or [] if isinstance(s, dict) and s.get("end", 0) > s.get("start", 0)]
    planned = sum(s["end"] - s["start"] for d in days for s in slots if s.get("day") == _js_weekday(d))
    reasons = []
    if planned < todo:
        reasons.append(f"Only {hours(planned)} are on your calendar before then, and {hours(todo)} are still to do.")
    pace = None
    if p["age"] is not None and p["age"] >= 3:
        pace = spent * n // p["age"]
        if pace < todo:
            reasons.append(f"At the pace you have worked so far ({hours(spent // p['age'])} a day), you would do {hours(pace)} by then, and {hours(todo)} are still to do.")
    mine = goal.get("id")
    others = [g for g in goals or [] if g.get("id") != mine and not g.get("met") and not g.get("inactive")]
    own = any(t.get("goal") == mine for t in tasks or [])
    cache = cache if cache is not None else {}
    free = 0
    for d in days:
        if (own and mine, d) not in cache:
            cache[(own and mine, d)] = sum((o["length"] or 60) for t in tasks or [] if not own or t.get("goal") != mine
                                           for o in _occurrences(t, d) if o["time"] and not o["done"])
        weekday = _js_weekday(d)
        busy = sum(s["end"] - s["start"] for g in others for s in g.get("slots") or [] if isinstance(s, dict) and s.get("day") == weekday and s.get("end", 0) > s.get("start", 0))
        free += max(0, _waking_minutes(routine, weekday) - busy - cache[(own and mine, d)])
    if free < todo:
        reasons.append(f"You have about {hours(free)} of free waking time before then, and {hours(todo)} are still to do.")
    return {**result, "status": "risk" if reasons else "ok", "planned": planned, "pace": pace, "free": free, "reasons": reasons}


def _task_times(mine, key):
    """The minutes of the tasks and events ticked off by day "key", as (day, minutes): a task marks time on its goal by its length."""
    found = []

    def add(day, length):
        if _is_day(day) and day <= key and _whole(length):
            found.append((day, _whole(length)))

    for t in mine:
        places = t.get("places") or []
        if t.get("repeat", "once") == "once":
            if t.get("done"):
                for p in places:
                    add(t.get("doneOn"), p.get("length"))
        else:
            for p in places:
                for orig in p.get("done") or {}:
                    length = ((p.get("moved") or {}).get(orig) or {}).get("length")
                    add(orig, p.get("length") if length is None else length)
    return found


def _completion_of(goal, key):
    """How complete the user has said the goal is (dragged on its slider), in percent, as of day "key"; None if not said."""
    value = goal.get("completion")
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 <= value <= 100:
        return None
    return math.floor(value + 0.5) if _is_day(goal.get("completionOn")) and goal["completionOn"] <= key else None


def goal_progress(goal, tasks, key):
    """What can be seen of the work for a goal by day "key": its one-time tasks and events (total, done), the
    minutes logged, the days something was done (days), the last of them, the days since then, or since the goal
    became active if there is none (idle), the goal's age in days (None if not known), the tasks still to do, soonest first."""
    mine = [t for t in tasks or [] if t.get("goal") == goal.get("id")]
    once = [t for t in mine if t.get("repeat", "once") == "once"]
    worked = [w for w in goal.get("worked") or [] if isinstance(w, dict) and _is_day(w.get("day")) and w["day"] <= key and _whole(w.get("minutes")) > 0]
    days = {w["day"] for w in worked}
    ticked = _task_times(mine, key)
    completion = _completion_of(goal, key)
    if completion:
        days.add(goal["completionOn"])
    days |= {t["doneOn"] for t in once if t.get("done") and _is_day(t.get("doneOn")) and t["doneOn"] <= key}
    days |= {d for t in mine if t.get("repeat", "once") != "once" for p in t.get("places") or [] for d in (p.get("done") or {}) if _is_day(d) and d <= key}
    periods = goal.get("activity") or []
    period = periods[-1] if periods and isinstance(periods[-1], dict) else {}
    since = period["from"] if _is_day(period.get("from")) and not period.get("to") else None
    last = max(days) if days else None
    slips = [x["on"] for x in goal.get("slips") or [] if isinstance(x, dict) and _is_day(x.get("on")) and x["on"] <= key]
    seen = max([d for d in (last, since, max(slips) if slips else None) if d], default=None)
    paused = _is_day(goal.get("pausedUntil")) and key < goal["pausedUntil"]
    pending = sorted((t for t in once if not t.get("done")), key=lambda t: t.get("due") if _is_day(t.get("due")) else "9999-99-99")
    return {"linked": len(mine), "total": len(once), "done": sum(1 for t in once if t.get("done")),
            "minutes": sum(_whole(w["minutes"]) for w in worked) + sum(m for _, m in ticked), "completion": completion, "days": days, "last": last,
            "age": max(0, _days_between(since, key)) if since else None,
            "idle": max(0, _days_between(seen, key)) if seen else None, "slips": len(slips), "paused": bool(paused),
            "pending": [((t.get("title") or "A task").split("\n")[0])[:60] for t in pending]}


def _progress_text(p, goal):
    estimate = goal.get("estimate")
    if p["completion"] is not None:
        return f"{p['completion']}% complete."
    if p["total"]:
        return f"{p['done']} of {p['total']} task{'' if p['total'] == 1 else 's'} done."
    if p["minutes"]:
        hours = _number_text(p["minutes"])
        word = "hour" if hours == "1" else "hours"
        if isinstance(estimate, (int, float)) and not isinstance(estimate, bool) and estimate > 0:
            return f"{hours} of {int(estimate) if estimate == int(estimate) else estimate} hours logged."
        return f"{hours} {word} logged."
    return "No progress is recorded yet."


def goal_checkin(goal, tasks, key, routine, progress=None, goals=None, cache=None):
    """What the Goal Shepherd says of a goal on day "key": (kind, days left, text), or None. The kinds, most
    pressing first: "due", "risk" (may slip its day to finish by: goal_risk), "plan" (less on the calendar than its target), "empty" (nothing seen that would meet it), "notime" (no hours given to it) and "stalled"."""
    p = progress or goal_progress(goal, tasks, key)
    if p["paused"]:
        return None
    name = goal.get("name") or "A goal"
    notime = not any(s.get("end", 0) > s.get("start", 0) for s in goal.get("slots") or [])
    empty = p["age"] is not None and p["age"] >= GOAL_EMPTY_DAYS and p["linked"] == 0 and not p["days"]
    near = _whole(routine.get("goalDueDays"))
    left = _days_between(key, goal["due"]) if near and _is_day(goal.get("due")) else None
    risk = goal_risk(goal, goals if goals is not None else [goal], tasks, key, routine, p, cache)
    risky = bool(risk) and risk["status"] == "risk"
    if left is not None and -GOAL_LATE_DAYS <= left <= near:
        when = ("was due yesterday" if left == -1 else f"was due {-left} days ago") if left < 0 else "is due " + ("today" if left == 0 else "tomorrow" if left == 1 else f"in {left} days")
        text = f"{name} {when}. {_progress_text(p, goal)}"
        if p["slips"]:
            text += " It has been put off once." if p["slips"] == 1 else f" It has been put off {p['slips']} times."
        if risky:
            text += " It is at risk of missing its deadline."
        if p["total"] and p["done"] == p["total"]:
            text += " Everything listed is done. Mark the goal as met if it is finished."
        elif notime:
            text += " Set aside time for it now."
        elif empty:
            text += " List the tasks still to do, one at a time."
        return ("due", left, text)
    if risky:
        return ("risk", 0, f"{name} is at risk of missing its deadline. " + " ".join(risk["reasons"]) + " Please put more time on the calendar, or move the deadline.")
    gap = goal_gap(goal)
    if gap and p["age"] is not None and p["age"] >= 1:
        return ("plan", 0, gap)
    if empty:
        return ("empty", 0, f"I can't see anything you're doing to meet {name}. List the tasks that would meet it, one at a time. What is the first one?"
                + (" Then give it some hours." if notime else ""))
    if notime and p["age"] is not None and p["age"] >= 1:
        return ("notime", 0, f"You haven't set aside any time for {name}. Please allocate time for it.")
    # A goal with a day to finish by is asked after sooner ("goalStallDaysTimed").
    stall = _whole(routine.get("goalStallDaysTimed" if _is_day(goal.get("due")) else "goalStallDays"))
    if stall and not notime and p["idle"] is not None and p["idle"] >= stall:
        return ("stalled", 0, f"You haven't made progress on {name} for {p['idle']} days. Please allocate time for it today." if p["last"]
                else f"You haven't made any progress on {name} yet. Please allocate time for it today.")
    return None


def goal_checkins(goals, tasks, key, routine):
    """The goals to speak of on day "key", at most GOAL_NUDGE_MAX, as (goal, kind, text): those due soonest, then those
    with less on the calendar than they should have, with nothing listed, with no hours, and with no progress. Of the last three, which of them come first turns with the
    day, so that every goal has its turn."""
    cache = {}
    found = [(g, c) for g in goals or [] if not g.get("met") and not g.get("inactive") for c in [goal_checkin(g, tasks, key, routine, None, goals, cache)] if c]
    due = sorted((f for f in found if f[1][0] == "due"), key=lambda f: f[1][1])
    rest = [f for f in found if f[1][0] != "due"]
    if rest:
        turn = (_day(key) - date(1970, 1, 1)).days % len(rest)
        rest = rest[turn:] + rest[:turn]
    rank = {"risk": 0, "plan": 1, "empty": 2, "notime": 3, "stalled": 4}
    rest.sort(key=lambda f: rank[f[1][0]])
    return [(g, c[0], c[2]) for g, c in (due + rest)[:GOAL_NUDGE_MAX]]


# ---- Alarms, as in routine-core.js ----

# The video of a YouTube link, as youtubeVideo in routine-core.js.
YOUTUBE_VIDEO = re.compile(r"(?:https?://)?(?:(?:www|m|music)\.)?(?:youtu\.be/|youtube\.com/(?:watch\?(?:[^#\s]*&)?v=|shorts/|embed/|live/))([\w-]{11})(?![\w-])",
                           re.IGNORECASE | re.ASCII)


def _shepherd_of(id):
    """Which Shepherd an alarm is of, by its id, as the routine's key that says whether it is on (as shepherdOf in routine-core.js)."""
    if re.match(r"(wake(\+\d+)?$|stage\d)", id):
        return "wakerShepherdOn"
    if re.match(r"(sleepBefore\d|sleepAfter\d|bed(\+\d+)?$)", id):
        return "sleepShepherdOn"
    return "taskShepherdOn" if re.match(r"(event|evening) ", id) else "goalShepherdOn"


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
    base_routine = routine  # without a day's moved or deferred times: what the waking hours are worked out from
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
    events_today = {"afterHeard": f"Today you have {'one event' if n == 1 else f'{n} events'}: " + ", ".join(f"{title} at {time}" for time, title in todays) + "."} if n and routine["wakeEventsOn"] else {}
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
        # Soft music may be a YouTube video instead of the tune: it is the alarm's "prelude", for the step's minutes
        # (10 at most), with nothing said after it (as in routine-core.js).
        lull = st.get("sound") == "lullaby"
        video = YOUTUBE_VIDEO.match(str(st.get("music") or "").strip()) if lull else None
        extra = ({"prelude": f"/player?v={video[1]}&for={min(int(st.get('minutes') or 0) * 60, 600)}"} if video
                 else {"minutes": int(st.get("minutes") or 0)} if lull else {})
        add(f"sleepAfter{i}{bed_tag}", at, "" if video else sleep_text(st), "voice" if video else st.get("sound", "voice"), False, None,
            {"quiet": True, **extra})
        at += int(st.get("minutes") or 0)
    warn, warn_again = int(routine["warnMinutes"] or 0), int(routine.get("warnAgain") or 0)
    began = _whole(routine.get("goalStartMinutes"))
    for goal in goals or []:
        if goal.get("met") or goal.get("inactive"):
            continue
        progress = goal_progress(goal, tasks, key) if began else None
        # Only for a goal whose work is followed: something is put under it, or logged for it.
        tracked = bool(progress) and bool(progress["linked"] or progress["days"]) and not progress["paused"]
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
            if before and routine["goalLeaveOn"]:
                add(f"{id} leave", slot["start"] - before, f"Leave now for {name}. Travel takes {before} minutes.", routine["warnSound"], routine.get("warnRepeat"), None, DELAYABLE)
            if routine["goalStartOn"]:
                add(f"{id} start", slot["start"], f"Time to start {name}", routine["warnSound"], routine.get("warnRepeat"), None, DELAYABLE)
            # Some minutes into the hours: has anything been done for the goal today? If not, it says where to begin.
            if tracked and key not in progress["days"] and slot["end"] - slot["start"] > 2 * began:
                first = progress["pending"][0] if progress["pending"] else None
                add(f"{id} begin", slot["start"] + began, f"Have you started {name}? " + (f"Start with {first}." if first else "Begin with the first small step."),
                    routine["goalCheckSound"], False)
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
    # The Goal Shepherd's check-in, a meeting putting it off until the meeting is over.
    if routine["goalCheckOn"] and _is_time(routine["goalCheckAt"]):
        notice = _minutes(routine["goalCheckAt"])
        for s, e in sorted(busy):
            if s <= notice < e:
                notice = e
        for i, (goal, kind, text) in enumerate(goal_checkins(goals, tasks, key, base_routine)):
            add(f"goal {goal.get('id')} {kind}", notice + GOAL_NUDGE_GAP * i, text, routine["goalCheckSound"], False)
    return sorted((a for a in alarms if routine.get(_shepherd_of(a["id"])) is not False and not any(s <= a["at"] < e for s, e in busy)), key=lambda a: a["at"])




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
    """The goals as they stand in the week of day "key": a week runs Monday to Sunday. The "nextweek"
    document, { week: its Monday, slots: { goal id: [slots] } }, holds the hours planned for a week;
    when that week has begun they are this week's. Nothing is carried from one week to the next, so a
    week after this one that was not planned, or one that has begun since the planned one, has no
    hours. As goalsFor in weeks-core.js."""
    has = isinstance(nextweek, dict) and isinstance(nextweek.get("week"), str) and isinstance(nextweek.get("slots"), dict)
    def with_slots(slots):
        return [{**g, "slots": [dict(s) for s in (slots.get(g.get("id")) or []) if isinstance(s, dict)]} for g in goals]
    this, week = _monday(today), _monday(key)
    if week > this:
        return with_slots(nextweek["slots"] if has and nextweek["week"] == week else {})
    if has and nextweek["week"] <= this:
        return with_slots(nextweek["slots"] if nextweek["week"] == this else {})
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
    if not routine["enabled"] or not routine.get("lockUntilReady") or routine.get("wakerShepherdOn") is False or weekday in routine["offDays"]:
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
    goals = with_content_time(goals, docs.get("content-days"))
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


# A voice reads "Adv." as "adv", so the word is written out. It is done here, to what the extension
# is sent, so that the extension need not change; the website's page and alerter.py do it as they speak.
ADVOCATE = re.compile(r"\bAdv\b\.?", re.IGNORECASE)


def written_out(instructions):
    """The instructions (instructions_for, may be None) with short forms in the alarms' texts written out."""
    for alarm in (instructions or {}).get("alarms", []):
        alarm["text"] = ADVOCATE.sub("Advocate", alarm["text"])
    return instructions


# ---- Delaying the next goal, which only the website needs ----
# As delayNext, paintSlots and paintWeek in web/static/actual-core.js (test_alarms.py compares them), for
# the popups of the extension, which can't paint the Plan page's hours themselves.

DELAY_GOAL_MINUTES = 30
UNDO_STEPS = 30
EDIT_LOG = 500


def _paint_slots(slots, goal_id, day, start, end):
    """The slots [[goal id, day, start, end]] with [start, end) of a day given to a goal (None: to
    nothing); what was there is cut away, and the goal's own touching stretches join."""
    kept = []
    for gid, d, s, e in slots:
        if d != day or e <= start or s >= end:
            kept.append([gid, d, s, e])
        else:
            if s < start:
                kept.append([gid, d, s, start])
            if e > end:
                kept.append([gid, d, end, e])
    if goal_id:
        kept.append([goal_id, day, start, end])
    out = []
    for slot in sorted(kept, key=lambda x: (x[1], x[2], x[3])):
        if out and out[-1][0] == slot[0] and out[-1][1] == slot[1] and out[-1][3] >= slot[2]:
            out[-1][3] = max(out[-1][3], slot[3])
        else:
            out.append(list(slot))
    return out


def delay_next(slots, day, now, by=DELAY_GOAL_MINUTES, start=None):
    """The strokes of paint that start the next goal of a day (the one that starts after minute "now")
    "by" minutes later, its end staying, and let whatever came right up to its start, the goal under way
    or nothing, go on for those minutes: {"goal": id, "start", "changes": [[goal id or None, day, start, end]]},
    or None if no goal starts later that day. With "start", the goal that starts then is the one, whatever
    the time (a popup pressed late still means the goal it was about)."""
    today = [s for s in slots if s[1] == day]
    later = [s for s in today if s[2] == start] if start is not None else [s for s in today if s[2] > now]
    if not later:
        return None
    nxt = min(later, key=lambda s: s[2])
    before = next((s for s in today if s[3] == nxt[2]), None)
    return {"goal": nxt[0], "start": nxt[2], "changes": [[before[0] if before else None, day, nxt[2], min(nxt[2] + by, nxt[3])]]}


def delay_next_goal(actuals, goals, nextweek, key, clock, at, by=DELAY_GOAL_MINUTES, start=None):
    """The "actuals" document with the next goal of day "key" (the user's own date) delayed from "clock"
    (their "HH:MM"), as one stroke of paint that can be undone on the Plan page; "at" is when, in ms.
    "start" names the goal to delay by when it starts (a popup's own), else it is the next one after "clock".
    None if the date or time is not one, or there is no such goal."""
    if start is not None and not (type(start) is int and 0 <= start < 1440):
        return None
    if not DAY.fullmatch(key or "") or not CLOCK.fullmatch(clock or ""):
        return None
    actuals = actuals if isinstance(actuals, dict) else {}
    goals = [g for g in goals or [] if isinstance(g, dict) and isinstance(g.get("slots", []), list)]
    current = goals_for(goals, nextweek if isinstance(nextweek, dict) else {}, key, key)
    week, day = _monday(key), _js_weekday(key)
    intended = [g for g in current if not g.get("met") and not g.get("inactive") and g.get("slots")]
    kept = actuals.get(week) if isinstance(actuals.get(week), dict) and isinstance(actuals[week].get("slots"), list) else None
    names = {g["id"]: {"name": g.get("name"), "colour": g.get("colour")} for g in current if "id" in g}
    if kept:
        before, known = [list(s) for s in kept["slots"]], dict(kept.get("goals") or {})
    else:
        before = [[g["id"], s["day"], s["start"], s["end"]] for g in intended for s in g["slots"]]
        known = {g["id"]: {"name": g.get("name"), "colour": g.get("colour")} for g in intended}
    found = delay_next(before, day, _minutes(clock), by, start)
    if not found:
        return None
    slots = before
    for goal_id, d, start, end in found["changes"]:
        slots = _paint_slots(slots, goal_id, d, start, end)
    if slots == before:
        return None
    goals_known = {**known, **{i: v for i, v in names.items() if any(s[0] == i for s in slots)}}
    own = lambda lst, d: [s for s in lst if s[1] == d]
    dates = [_add_days(week, i) for i, d in enumerate([1, 2, 3, 4, 5, 6, 0]) if own(slots, d) != own(before, d)]
    old = kept or {}
    undo = [*(old.get("undo") or []), {"at": at, "slots": before}][-UNDO_STEPS:]
    edits = [*(old.get("edits") or []), {"at": at, "on": key, "dates": dates}][-EDIT_LOG:]
    return {**actuals, week: {**old, "week": week, "slots": slots, "goals": goals_known, "life": old.get("life") or [], "undo": undo, "edits": edits}}


# ---- Deferring, which only the website needs ----

DEFER_MINUTES = 30
CLOCK = re.compile(r"([01]\d|2[0-3]):[0-5]\d")
DAY = re.compile(r"\d{4}-\d{2}-\d{2}")
# The alarms that start waking up and going to bed, as they are named on a day that was deferred.
MOVED = re.compile(r"([01]\d|2[0-3]):[0-5]\d")
DEFERRABLE = re.compile(r"(\d{4}-\d{2}-\d{2}) (wake|sleepBefore0)(\+\d+)?")
KINDS = {"wake": "wake", "sleepBefore0": "sleep"}


def defer(shifts, kind, key, clock, routine=None):
    """The "shifts" document with waking ("wake") or going to bed ("sleep") on day "key" put
    off by 30 minutes more, pressed at "clock" ("HH:MM", the user's own time). Each day keeps, per kind,
    { by: minutes deferred in all, deferrals: [{ at, by }], heard: when it was finally heard }.
    None if the day is not a date or the alarm would fall after midnight."""
    if kind not in ("wake", "sleep") or not DAY.fullmatch(key or "") or not CLOCK.fullmatch(clock or ""):
        return None
    shifts = {k: v for k, v in (shifts if isinstance(shifts, dict) else {}).items() if isinstance(v, dict)}
    day = dict(shifts.get(key) or {})
    record = dict(day.get(kind) if isinstance(day.get(kind), dict) else {})
    by = shift_of(shifts, key)[kind] + DEFER_MINUTES
    if kind == "sleep":
        # The first step of getting ready for bed is the one that is deferred; the bed time follows it.
        base = {**DEFAULTS, **(routine or {})}
        if _minutes(shift_of(shifts, key).get("moved", {}).get("sleep") or base["bed"]) + by >= 1440:
            return None
    record["by"] = by
    record["deferrals"] = [*(record.get("deferrals") if isinstance(record.get("deferrals"), list) else []), {"at": clock, "by": DEFER_MINUTES}]
    record.pop("heard", None)
    day[kind] = record
    return {**shifts, key: day}


def note_heard(shifts, ids, clock):
    """The "shifts" document with the time at which the wake-up (or the first step of getting
    ready for bed) was heard, taken as when the user was up (or on their way to bed). Unchanged
    if "ids" holds none of those, or one was heard before."""
    if not CLOCK.fullmatch(clock or ""):
        return shifts
    shifts = shifts if isinstance(shifts, dict) else {}
    for id in ids:
        found = DEFERRABLE.fullmatch(id)
        if not found:
            continue
        key, name = found.group(1), found.group(2)
        kind, tag = KINDS[name], found.group(3)
        by = shift_of(shifts, key)[kind]
        # Only the alarm of the day's current time counts: one that was deferred was not the last.
        if (int(tag[1:]) if tag else 0) != by:
            continue
        day = dict(shifts.get(key) or {})
        record = dict(day.get(kind) if isinstance(day.get(kind), dict) else {})
        if record.get("heard"):
            continue
        record["heard"] = clock
        record.setdefault("by", 0)
        record.setdefault("deferrals", [])
        day[kind] = record
        shifts = {**shifts, key: day}
    return shifts
