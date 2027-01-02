# The Goal Shepherd's aims

The aims of the Goal Shepherd are as follows, in the order they are to be met. The rules are in
[`web/static/aims-core.js`](web/static/aims-core.js).

| Aim | What it encourages | What it suggests |
|---|---|---|
| **1. Set goals** | At least 7 goals are active (neither inactive nor completed). | Adding goals, if there are fewer than 7. |
| **2. Prioritize** | At least 3 goals are prioritized each week. | Choosing them, and giving time today to any that has none. |
| **3. A week ahead filled with goals** | Goals fill at least 50% of the waking hours of at least 5 days of the week ahead. | Naming the first day short of that. |
| **4. Set deadlines** | At least 6 goals have deadlines for completion. | Setting end dates. |
| **5. Have habit-forming goals** | At least 1 habit-forming (recurring) goal is active, and at least 1 is on the calendar each week. | Creating one, and putting one on the calendar this week or next. |

A day's **waking hours** run from waking to bed time, as the routine sets them for that day. Hours given to two
goals at once count once, and travel does not count.

With fewer than 3 open goals, the priorities asked for are as many as there are.

A goal is **habit-forming** if it is of that type and has a target on its page, such as 3 times a week, 2 hours a day or
twice a month, and it is active (neither inactive nor completed). It is on the calendar in a week if it has any
time there; this week and next are both checked.

The Shepherd also suggests deferring a goal that is past its end date, by a week or a month.

## What else is suggested

These are listed with the aims' suggestions, under *Suggested for today* on the Shepherds page:

- Events and to-dos of the last 7 days that are over and not marked done. Repeating events are left out.
- What the daily check-in would say, such as that a goal is due soon or is making no progress.

## Planning the week

Each step needs the one before it, so they are taken in turn:

1. **Set goals**: at least 3 open goals.
2. **Prioritize**: 3 priorities for the week.
3. **Give them time**: three priorities (all, with fewer goals) have hours on the calendar that week; the rest need not.
4. **Add tasks** (the Task Shepherd's): each priority with hours has a task that week, for it or over its hours.

The Planners page shows these above the calendar in every mode, with a button for the first not done. It also opens in the
mode for where the week stands: Create goals with no goals, then Prioritize goals until the week has its priorities, then
Rough-schedule goals until three have hours, and Add tasks after that. A link to something on the page opens that instead. Until the first three are done,
it does not point out tasks lying on another goal's hours. The rules are in
[`web/static/weekplan-core.js`](web/static/weekplan-core.js).

The same box nudges about habit-forming goals, each with "Not today". One given time in an earlier week and none in the week
being planned (for a target by the month, none so far that month) is to be continued: "Repeat those hours" gives it the
latest such hours again, where they are still to come and free. If none has ever had time, or there is none, it says so.
Completed and inactive goals are left out.

**Time-critical goals.** An open goal that is at risk, or due within 7 days or overdue, and is not a priority of that
week, is named in the same place and among the suggestions, with **Make it a priority**. Prioritize goals marks them ⚠.

**Planning time.** "Set aside Sundays 18:00 to plan", in the same place, adds a half-hour weekly event outside working
hours. It is an ordinary event: move or delete it as you like, and the Task Shepherd warns before it as before others.
From that time (if it is on a Friday, Saturday or Sunday; without one, Sunday 18:00) the week being planned is the next.

## Order

1. The step of planning the week.
2. Unfinished events and to-dos, the latest first.
3. The aims' suggestions: goals, priorities, a day short of goals (today or tomorrow), then the Task Shepherd's.
4. Overdue goals, end dates, then habit-forming goals.
5. The daily check-in's notes.
6. A day short of goals later than tomorrow.

The first 5 also pop up on the website, after waking and in the evening. The times are set on the
Goal Shepherd tab.
