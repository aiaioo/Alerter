A tool to watch my time usage and alert me when I am not making good use of my time.

# Alerter — User Manual

The local alert code is in `alerter/`. Run the commands and Python examples
below from inside that folder.

`alerter.py` reads your Chrome, Firefox, Safari, Edge, and Internet Explorer
browsing history and alerts you to these patterns:

- **Doom-scrolling (short-form content)** — repeated visits to one site
  spaced 0 to 10 minutes apart, sustained for more than 7 minutes.
- **YouTube Shorts** — speaks an alert each time you start watching a
  Short (URLs under `/shorts/`). Reloading the Short you're on stays silent.
- **Long-form watching** — speaks an alert each time you start watching a
  YouTube video (`/watch?v=...` URLs; the homepage, search and channel pages
  don't count). Reloading or seeking in the same video stays silent; coming
  back to it more than 30 minutes later fires again.
- **Off-topic browsing** — any URL that isn't related to your configured
  learning goals (default: AI & programming).
- **YouTube limit** — once you've watched more than a daily limit (default
  10) of YouTube Shorts (URLs under `/shorts/`) on a calendar day, every
  Short watched after that is flagged.
- **Calendar reminders** — speaks "You have a scheduled event at &lt;time&gt;"
  15, 10, and 5 minutes before each timed event on your Google Calendar
  (all-day events are ignored, since they have no specific time to count
  down to). Requires `googlecal.py` to be set up; see below.
- **Wake-up routine** — on weekday mornings, walks you through a fixed
  get-ready checklist (wake, brush, breakfast while the bath water heats,
  bathe/shave, dress and pack, then leave) timed backward from a work
  arrival time and commute duration, so you leave home with enough margin
  to get there on time.

- **Shepherds page** — opens with what the Goal Shepherd suggests for the day
  ([its aims](GOAL_SHEPHERD.md), in `web/static/aims-core.js`, listed in the order each depends on the one before; the
  Planners page shows the next step of [planning the week](GOAL_SHEPHERD.md#planning-the-week) above its calendar): goals in half the waking hours of five of the next
  seven days (a short day later than tomorrow is listed last), seven active goals, three priorities each week (chosen on the
  Plan page), end dates for six, two habit-forming goals
  (of that type, which takes a target such as 3 times a week; a Keeping-in-touch goal, or one marked
  Recurrent on its page, also takes one, in times a week or a month, but does not count here)
  among the week's priorities with one on the calendar, and a week's or a month's
  deferral of a
  goal past its end date, in one click. "Ignore" drops a suggestion for the rest of the day. "On your task list" shows the task in the list on the Plan page. A suggestion can be added to the task
  list. The [Task Shepherd's aims](TASK_SHEPHERD.md) are suggested there too. Its daily check-in is shown there, and said aloud only if asked for. The
  Shepherds' alert settings are below, a tab each, followed by a Shields tab.
- **Website alarms** — the alarms set on the website's Shepherds page (the Waker
  Shepherd's wake time, getting-ready stages, and travel before goal hours, the
  Sleep Shepherd's bed time, the Goal Shepherd's warnings before goals, and the
  Task Shepherd's warnings before calendar events; none during a meeting) are
  worked out by the website (`GET /api/alarms`, in `web/alarms.py`), which gives
  the browser extension the next two days' alarms to play. The extension knows
  nothing of the routine, the goals or any Shepherd, so a new Shepherd's alarms
  are added in the website's code alone and the extension need not be updated.
  (It keeps one file shared with the website, `playback-core.js`, for how alarms
  sound: voices, repeating, soft music; only a new kind of sound or behaviour
  needs that, and an extension update.) The extension sounds
  them itself (speech or a tone; no notifications), unless you switch "Sound
  alarms" off in its popup. Nothing is written to your Downloads folder, and
  `alerter.py` no longer sounds the wake-up, sleep or other website alarms.

  *The alarm popup.* When an alarm sounds, a popup appears over the page you
  are on, with what the alarm said and a red "I heard you" button. Nothing
  switches pages. On a page the extension can't draw on (the new-tab page, the
  browser's own pages) a small window shows it instead. Without the extension,
  the website shows the same popup on its own pages. Alarms that sound together
  don't stack up: a new popup closes the one before, and "I heard you" on it
  answers them all. An unanswered popup goes after 10 minutes.

  *The sleep routine* (the Sleep Shepherd). Three sections: getting ready for
  bed, timed back from your bed time (by default "put any devices that need
  charging on their chargers", which repeats until you say "I heard you", and
  then says "You don't have to respond to the rest."); going to bed ("pull the
  covers over you, and turn off the lights"); and what follows, by default 15
  minutes of soft music (a slow, generated tune, which fades out). Instead of the tune,
  the music step takes a YouTube link ("Lullaby"): the video plays for the step's minutes, 10 at most, fading in and
  out, and again if it is shorter. The extension plays it from version 2.1. Only the
  first step asks for an answer. The rest are quiet, with no popup and no repeat
  option. The card shows the hours of sleep until your next wake-up (a working
  day's or a holiday's) and the eighths of the day, three hours each, that you
  sleep through. `alerter.py` speaks the steps; soft music needs the website or
  the extension.

  *Music before the wake-up.* The wake routine takes a YouTube link ("Music
  first", one for working days and one for holidays). At wake-up time the song
  plays once, fading in and out gently, and then the wake-up (with the first getting-ready step) sounds.
  It sounds at once if the video can't be played (some don't allow it outside
  YouTube) or hasn't started within 20 seconds, and after 10 minutes at most.
  "I heard you" stops the song and the alarm. The song is played by a page of
  the site (`/player`), framed by the website's pages or, from version 2.1, by
  the extension; older extensions sound the wake-up with no song. Without the
  extension, a browser may refuse to start sound on a page not yet clicked.

  *Repeating.* An alarm set to repeat (the wake-up one is by default) sounds
  again every 30 seconds, for 10 minutes at most, until you press "I heard
  you" (in the popup, the extension's toolbar popup, or the big button on the
  Shepherds page). The icon shows "!" meanwhile.

  *Deferring.* The wake-up alarm and the first step of getting ready for bed
  also offer "Defer 30 minutes" (in the website's popup, the Shepherds page and
  the extension's popup). The whole flow then comes 30 minutes later: the
  wake-up and its steps, or the bed time and its steps (and the browser lock
  on working days). It can be repeated, but going to bed can't be put off past
  midnight. Each day's deferrals, the time each was asked for and the time the
  final alarm was heard (when you were up) are kept in the `shifts` document
  (`POST /api/defer`) and drawn on the calendar as dotted lines, with the
  wake and bed lines at their new times.

  *This week and next.* Weeks run Monday to Sunday. Next week starts empty: paint
  hours on it, or carry this week's over to it (the `nextweek` document). Nothing is
  carried over unless you ask. When its week begins it becomes this week's, so a week
  that was not planned begins empty. The Plan page and the alarms use next week's
  hours for its days. This week's calendar is saved as you change it, and is saved for
  good at midnight after Sunday in your own time zone; a saved week is never
  changed (the server refuses it).

  *Tab times.* The extension keeps which tab is in front: its address (without
  the `#` part) and when it came to the front and left it, for 35 days, in the
  browser's local storage (`tabNow`, `tabLog`; `tabtime.js`). Nothing else about
  the page is kept, private windows are skipped, and so are times when the
  browser is not the window in front or you have been away for 2 minutes (unless
  the tab is playing sound). It is never sent to the server: the Plan page asks
  the extension for a day's spans (while painting, in the day view) and lists
  them. The popup can switch it off or clear it.

  *Goal state changes.* When a goal is made, activated, completed, made
  inactive or deleted, the time is kept (`goal-events`: goal, from, to, the
  time in UTC and the user's offset), added to by `POST /api/goal-events` and
  never rewritten, for analysis later, such as how long goals wait before they are
  activated. The Metrics page shows each goal's changes.

  *Coordinating a meeting.* "Coordinate meeting" on the Plan page opens `/invite/`: paint proposed times on a calendar
  (your timed events show as taken, without details), and give the people to invite, a message, how you
  will meet and for how long. Replies go to your account's address. Emails give times in your time zone, and each
  person's page can show them in any. You are emailed a copy of each invitation sent, with a link of your own to look at it, which answers for nobody and counts only as your view (the card shows when). Each person gets an email with the calendar and a personal link (no account needed) to pick
  times, propose others, decline, or ask for no more emails. People are in confirmation groups: any one answers for the group,
  and the person in charge alone gets reminders, at a time of day the sender chooses (6:00 in the sender's time zone if none), two a week by default, or one, the first no later than a quarter of the way through the period proposed; the status card shows what each led to. Anyone can stop a sender's emails; the sender is told and may ask once to be allowed again. Until someone answers (or declines), the sender can edit everything but who is invited; nobody is emailed about a change, which their links and any later reminder show. "Edit proposal" paints the old times on the calendar, past ones too, to be erased with the Eraser or added to (times that have passed or been taken are not saved). Whoever answers may choose another length. The meeting is confirmed at the earliest time every group picked, at the shortest length any chose,
  skipping times that any meeting on your calendar has since taken,
  and is then put on your Plan page (cancelling it on `/invite/` takes it off). The calendar you propose on shades, with scattered dots, the times of invitations still awaiting a time, darker where several overlap; a time that a meeting takes is dropped from the other invitations (and comes back if that meeting is cancelled). Each sent invitation has a card with a small, view-only calendar of the times proposed (and, once confirmed, the time confirmed), the date and time of every reminder sent, and who has opened their page,
  picked a time, proposed others or declined. Under each person on it is their own link to the meeting, to copy alone or in a message to send them. Senders
  confirm their own address once, and can invite at most 200 people a day. Email clients run no scripts, so painting happens
  on the web page; the email's calendar is a table whose times are links. A card for a cancelled, replaced, past or expired invitation can be removed from the list. The email's title is "<first name> checking when you're free" unless changed, with the
  name from the Account page (else your email address). Server code is `web/invites.py`; reminders are sent by
  `flask --app app send-reminders`, which `deploy.py` runs every quarter hour. Emails need `POSTMARK_TOKEN`; without it they are logged.

  *Create goals* and *Prioritize goals.* The first two modes on the Plan page. In the first you create goals; its capsules open each goal's page, and the tabs below stay as they are, as they do in every mode. In the
  second you drag goals' capsules into and out of the priority area for this week or next week (this week first). "Show
  next week too" (or "Show this week too") shows both areas, and dragging from one to the other copies the goal; a click or
  tap adds to the week chosen at the top. The priorities are
  kept by the week in the `priorities` document and are not carried over unless copied, with "Copy all to next week" or
  "Copy to prev week" (`modes.js`). A list in the priority area, "Add a past priority…", adds a goal that was a priority
  in an earlier week than the one shown and is not yet completed. "‹" goes back a week at a time, as far as the first week that has priorities; weeks
  gone by are only for looking at.

  *Rough-schedule goals.* On the Plan page, this mode (left of "Fine-tune goals") asks you to paint at least 3 goals
  into the coming week, and lists only the week's priority goals to paint with. It shows this week and next week (this week first) of the goals calendar and paints a goal's hours
  roughly, three hours at a time. If next week has no hours by Saturday, "Carry over this week's goals" appears, to copy this week's
  to it (rules in `allocate-core.js`, tested by `node test_allocate.js`). "‹" goes back a week at a time, as far as the first week that had hours, showing the hours as planned then;
  weeks gone by are only for looking at. Below the calendar are tabs: Goals (cards, as on the Goals page, which keeps each goal's
  details), Events, Meetings, Content, Progress and Commemorations. Turning from "Add tasks" to a goals mode changes
  the Events tab over to Goals, and turning back changes it to Events; any other tab is left as it is.

  The two modes that paint on the calendar, "Rough-schedule goals" and "Fine-tune goals", have a paintbrush on
  their buttons.

  *To next week.* In "Add tasks", while a task not yet done is dragged (or moved by its grip), a "Next week" strip stands at
  the calendar's edge. Dropped there, it moves to the following week (or this one, if that is gone by): to the first day,
  from Monday, with a free time starting within 2 hours of its own and between waking and bed, clear of other events,
  getting ready and travel. With none, it stays. Of a repeating task only that occurrence moves. In the day view the strip
  reads "Next day", and the same is done with the following day alone (or today).

  *Tasks on another goal's time.* In "Add tasks", a timed card that sits mostly on the hours of a goal it is not for (a
  goal and its sub-goal count as one) is pointed out above the calendar, one at a time: the task can be made for that
  goal, or that day's half hours painted with the task's goal (not offered for a task with none), or the suggestion dismissed.

  *Timesheets.* A goal with "Keep a timesheet" switched on (on its card or its page) can have time entered for it. An entry is a day, a
  start and an end in quarter hours, and an optional note; it is only there because it was put there (nothing comes from the
  plan, tasks or "Fine-tune goals"), it is never ahead of now, and no two share any time. The "Timesheet" mode paints
  them over the calendar, each entry a square bracket with its times down the right of its day (tap it for the note), with the goal's name on the bracket; "Select" picks an entry, which a tap on a goal then moves to that goal,
  with the tasks faded behind; a task's details have "Add to timesheet"; and the Timesheet tab lists
  one goal's entries for a week or month, with totals and a CSV download. Rules in `timesheet-core.js`, tested by
  `node test_timesheet.js`; kept in the `timesheet` document. On the calendar, the hours of a goal that keeps one have a
  clock before its name. The mode is enabled while an active
  goal keeps a timesheet. With none, it is disabled in a view with neither such hours (planned or done, past days
  included) nor any entry.

  *The grip bar.* On a narrow screen, a dotted bar beside a calendar is dragged or swiped to scroll the page past it.
  It is on the right, unless the Account page's "Calendar grip bar" is set to the left.

  *The first touch in a painting mode.* On a narrow screen, after switching to "Rough-schedule goals", "Fine-tune
  goals" or "Timesheet", the first touch where it would paint changes nothing. A dialog names what it would paint (or says
  that it would erase), and says to scroll with the grips.

  *Moving a card by touch.* On a narrow screen, in "Add tasks", tapping a card on the hours puts a textured grip to its
  left, which is dragged to move it (for a repeating event, that one occurrence). While it shows, bigger bars at the card's top and
  bottom change when it starts and ends. A second tap opens the card. On a touch screen, holding a card and lifting
  the finger counts as a tap, so there a held card is not dragged.

  *Actual weeks.* On the Plan page, "Fine-tune goals" paints the goals you
  actually worked on over the calendar in half hours (a goal's colour, or the
  eraser, which leaves the time empty), with Undo for the strokes made since you switched to the mode (the
  same in "Rough-schedule goals"). The priority goals of the week in view
  are shown; the rest are under "Other goals", which has to be opened to paint
  with them. An inactive goal is listed too, and
  becomes active once it is painted with. The Goals page keeps the intended
  hours. Each week (Sunday to Saturday) starts as a copy of its intended
  calendar and is kept in the `actuals` document with that week's wake and bed
  times, planned and actual. The Metrics page shows each week's intended and
  actual calendars side by side.

  *All devices.* Pressing "I heard you" is recorded on the site (`/api/heard`),
  so the alarm stops in all your tabs, browsers and devices, and a device that
  was not running at the time does not sound it late. This is polling, not a
  push: the website notices within about 5 seconds; the extension within about
  3 seconds while its popup is on screen, and 30 otherwise.

It works even while the browser is open, by copying the history database
files before reading them (browsers lock these files while running).

## Requirements

- Python 3.9+ (standard library only — no dependencies to install, except
  optionally for Internet Explorer, see below)
- Spoken alerts use macOS's `say` command; on other platforms `speak()` just
  prints the message instead
- At least one of Chrome, Firefox, Safari, or Edge, previously used on this
  machine (Safari is macOS-only; Edge/Chrome/Firefox work on macOS and
  Windows; IE is Windows-only)

Browser paths are detected automatically based on OS:

| Browser | macOS | Windows |
|---|---|---|
| Chrome | `~/Library/Application Support/Google/Chrome/*/History` | `%LOCALAPPDATA%\Google\Chrome\User Data\*\History` |
| Edge | `~/Library/Application Support/Microsoft Edge/*/History` | `%LOCALAPPDATA%\Microsoft\Edge\User Data\*\History` |
| Firefox | `~/Library/Application Support/Firefox/Profiles/*/places.sqlite` | `%APPDATA%\Mozilla\Firefox\Profiles\*\places.sqlite` |
| Safari | `~/Library/Safari/History.db` | not available |
| Internet Explorer | not available | `%LOCALAPPDATA%\Microsoft\Windows\WebCache\WebCacheV01.dat` |

**Safari note:** modern macOS protects `~/Library/Safari/History.db` behind
Full Disk Access (TCC). If you see a permission warning, grant your terminal
app (or `python3`) Full Disk Access under System Settings > Privacy &
Security > Full Disk Access, then re-run.

**Internet Explorer note:** IE has been retired by Microsoft (replaced by
Edge) and stores history in a proprietary ESE database (`WebCacheV01.dat`),
not SQLite. Reading it requires the optional `libesedb-python` package
(`pip install libesedb-python`); without it, `alerter.py` still finds and
copies the file but skips parsing it, with a note explaining why. This path
is best-effort and unverified — the ESE container/column layout can vary by
Windows version, and there's no supported IE install left to test against.

## Quick start

```bash
python3 alerter.py             # just the live alert check, no report
python3 alerter.py day         # also print a report over the last 24 hours
python3 alerter.py week        # ...over the last 7 days
python3 alerter.py month       # ...over the last 30 days
```

Every invocation will:

1. Copy every history database it can find (Chrome, Firefox, Safari, Edge,
   IE) into `./history/`.
2. If a period (`day`/`week`/`month`) is given, report on all four
   conditions over that window: doom-scrolling and long-form watching as
   time periods, off-topic browsing as per-day-per-domain visit counts, and
   YouTube Shorts over the daily limit as a per-day count. With no period,
   this step is skipped entirely.
3. Check whether you are *currently* doom-scrolling, watching long-form
   content, browsing off-topic, or over your YouTube Shorts limit — and if
   exactly one of those is true, speak an alert out loud (e.g. "I have
   detected that you are doom scrolling."). This always runs, regardless of
   whether a report was requested.

Example output for `python3 alerter.py day`:

```
Doom-scrolling in the past 1 day: 6.58 hours
Periods:
  youtube.com: 2026-07-26 01:37 - 02:08
  youtube.com: 2026-07-26 18:08 - 20:46
Long-form content watching in the past 1 day: 0.00 hours
No long-form content watching periods detected.
Off-topic visits in the past 1 day: 730
  2026-07-26 youtube.com: 496 visits
  2026-07-26 linkedin.com: 38 visits
YouTube Shorts over the daily limit of 10 in the past 1 day: 484
  2026-07-26: 484 shorts over the limit
No alert condition currently active.
```

## How it works

### `Alerter`

Finds and copies your browser history, then parses it into visits.

```python
from alerter import Alerter

alerter = Alerter()                 # copies land in ./history/ next to alerter.py
alerter.copy_history_files()        # explicitly (re)copy every browser's history DB
visits = alerter.read_urls(24)      # copy + read visits from the last 24 hours
```

`read_urls(n)` always makes a fresh copy first, then returns a list of
`Visit` objects sorted by time:

```python
Visit(url, domain, time, title, browser)
```

- `url` — the full URL visited
- `domain` — the site's domain (`www.` stripped)
- `time` — a `datetime` of when it was visited
- `title` — the page title, if the browser recorded one (IE visits don't carry a title)
- `browser` — `"chrome"`, `"firefox"`, `"safari"`, `"edge"`, or `"ie"`

The `./history/` folder contains raw copies of your history databases
(`chrome_0_History`, `firefox_0_places.sqlite`, `safari_0_History.db`,
`edge_0_History`, `ie_0_WebCacheV01.dat`, etc. — indexed per browser profile
found). These are refreshed every time `read_urls`/`copy_history_files` runs
and are not cleaned up automatically — treat them like your browser history,
since that's exactly what they are.

### `Alert` and `AlertManager`

`AlertManager` holds a set of configured `Alert` objects and runs them
against history pulled from an `Alerter`.

```python
from alerter import (Alerter, AlertManager, DoomScrollAlert, LongFormAlert, OffTopicAlert,
                     YouTubeLimitAlert, YouTubeShortAlert)

alerter = Alerter()
manager = AlertManager(alerter)
manager.add_alert(YouTubeShortAlert())  # order matters: see "Spoken alerts"
manager.add_alert(LongFormAlert())
manager.add_alert(DoomScrollAlert())
manager.add_alert(OffTopicAlert())
manager.add_alert(YouTubeLimitAlert())

# All matches per alert, over a given lookback window (hours):
results = manager.evaluate_all(hours=24)
for name, periods in results.items():
    for p in periods:
        print(name, p.domain, p.start, p.end, p.duration)

# Which alerts are firing right now? -> {name: matches}, matches being
# whatever that alert's active_matches()/evaluate() returns.
active_now = manager.detect_current(hours=3, recent_window=timedelta(minutes=1))
```

Each match is a `Period(domain, start, end, visit_count)`, except for
`CalendarAlert`, whose matches are `CalendarReminder`s (see below).

### Excluding domains from every alert

Pass `excluded_domains` to `AlertManager` to filter out visits to certain
domains (and their subdomains) before *any* alert sees them -- e.g. sites
you use for work, job-hunting, or learning that would otherwise look like
doom-scrolling or off-topic browsing:

```python
manager = AlertManager(alerter, excluded_domains={"linkedin.com", "google.com"})
```

`alerter.py`'s own `main()` sets this to `EXCLUDED_DOMAINS` (currently
`linkedin.com`, `mercor.com`, `alignerr.com`, `turing.com`, `gmail.com`,
`google.com`, `arxiv.org`, `github.com`, and `kaggle.com` -- `google.com`
also covers Google subdomains like `mail.google.com` and `docs.google.com`,
since matching is by domain suffix). This applies to the live check,
`evaluate_all`, and the period reports alike, since all three read visits
through `manager.read_visits(hours)`.

### Printed reports

`AlertManager` also has four methods that evaluate an alert and print a
human-readable report, returning the matched `Period`s as well:

```python
visits = alerter.read_urls(24)
manager.report_doom_scrolling(visits)  # total hours + list of dated periods
manager.report_long_form(visits)       # same, for long-form watching
manager.report_off_topic(visits)       # visit count per off-topic domain, per day
manager.report_youtube_limit(visits)   # count of over-the-limit Shorts, per day
```

All four take an optional `hours` argument (default `24`) purely to label
the printed header (e.g. "in the past 7 days") — pass the same value you
used for `read_urls(n)`.

### `main(period=None)` and the CLI

`main()` always runs the live alert check. Pass `period="day"`, `"week"`, or
`"month"` (or run `python3 alerter.py <period>` from the shell) to also print
the four reports above first, over that window — `PERIOD_HOURS` maps each
name to an hours count (`day`→24, `week`→168, `month`→720; a month is a
fixed 30-day window, not a calendar month). Leave it unset for just the
alert check, with no report.

### Built-in alerts

| Class | Trigger | Default threshold |
|---|---|---|
| `DoomScrollAlert` | consecutive same-site visits with gaps under `max_gap` | 0 min < gap < 10 min, sustained > 7 min |
| `YouTubeShortAlert` | each YouTube Short (`/shorts/<id>`) viewing | `rewatch_gap=30 min` |
| `LongFormAlert` | each YouTube video (`/watch?v=<id>`) viewing | `max_gap=2 hr` (report sessions), `rewatch_gap=30 min` |
| `OffTopicAlert` | any visited domain/page not matching your allow-list or keywords | see below |
| `YouTubeLimitAlert` | any YouTube Shorts visit (`/shorts/...`) once today's count exceeds `daily_limit` | `daily_limit=10` |
| `CalendarAlert` | a timed Google Calendar event starting in one of `lead_times` | `lead_times=(15, 10, 5)` minutes |
| `WakeUpAlert` | weekday morning get-ready stages timed back from `arrival_time` | `arrival_time=8:00 AM`, `commute=75 min` |

All thresholds are constructor arguments:

```python
DoomScrollAlert(max_gap=timedelta(minutes=10), min_duration=timedelta(minutes=7))
YouTubeShortAlert(rewatch_gap=timedelta(minutes=30))
LongFormAlert(max_gap=timedelta(hours=2), rewatch_gap=timedelta(minutes=30))
YouTubeLimitAlert(daily_limit=10)
CalendarAlert(google_cal, lead_times=(timedelta(minutes=15), timedelta(minutes=10), timedelta(minutes=5)))
WakeUpAlert(arrival_time=time(8, 0), commute=timedelta(minutes=75))
```

### `CalendarAlert`

Speaks "You have a scheduled event at &lt;time&gt;" 15, 10, and 5 minutes
before each *timed* event on your Google Calendar. All-day events are
skipped entirely, since they have no specific time to count down to.

```python
from googlecal import GoogleCal
from alerter import Alerter, AlertManager, CalendarAlert

manager = AlertManager(Alerter())
manager.add_alert(CalendarAlert(GoogleCal()))
```

It takes any object exposing `get_events(time_min, time_max)` (i.e. a
`GoogleCal`), so `alerter.py` itself never imports `googlecal.py` — that
import only happens where you wire the two together (`main()` does this
lazily too, so the browsing alerts still work if `googlecal.py`'s
dependencies aren't installed, or the calendar feed can't be reached).

Each match is a `CalendarReminder(summary, location, start, lead)`. Because
a reminder needs to speak details specific to *which* event and *which*
lead time fired — not a fixed string like the other alerts — `CalendarAlert`
overrides `speak_message(matches)` instead of using the shared
`ALERT_MESSAGES` lookup. `catch_window` (default 5 minutes) controls how
long after a trigger instant it still counts as "now"; it should be at
least as long as how often you run the live check (e.g. the `* * * * *`
cron cadence below), so a trigger can't fall between two runs unnoticed.

`YouTubeLimitAlert` identifies a Short by domain (`youtube.com` or
`m.youtube.com`) plus a URL path starting with `/shorts/`; it counts visits
per calendar day (`visit.time.date()`), and every Short after the
`daily_limit`-th one on a given day is flagged.

**`YouTubeShortAlert` and `LongFormAlert`:** a visit starts a new "viewing"
only if the same video (the `/shorts/<id>` id, or the `v=` parameter of a
`/watch` URL) wasn't visited in the previous `rewatch_gap` (default 30
minutes). Reloads and seeks, which add history entries for the video you're
already watching, therefore stay silent, while returning to a video later
fires again. Swiping to a different Short, or opening a different video,
always counts as a new viewing. `LongFormAlert` only looks at `/watch` URLs,
so the YouTube homepage, search results, channel pages and Shorts never
trigger it; for reports it chains `/watch` visits into sessions whose
consecutive views are at most `max_gap` (2 hours) apart. `DoomScrollAlert`
is untouched — YouTube visits still count towards a doom-scrolling session
like any other visit.

### `WakeUpAlert`

Walks you through a morning routine on weekdays (Monday–Friday), timed
backward from a work arrival time and commute duration. Its steps and wording
are the Goal Shepherd site's default morning for working days (see
`sitealarms.py`), so the two say the same thing; once a site routine is found
(see "Website alarms") that routine is used instead of this one.

```python
from datetime import time, timedelta
from alerter import Alerter, AlertManager, WakeUpAlert

manager = AlertManager(Alerter())
manager.add_alert(WakeUpAlert(arrival_time=time(8, 0), commute=timedelta(minutes=75)))
```

With the defaults above (8:00 AM arrival, 75-minute commute), `leave_time`
works out to 6:45 AM, and six stages fire in 5-minute windows (the last
centered on its time), one for waking and one for each 15-minute step:

| Stage | Time | Message |
|---|---|---|
| Wake | 5:30 | "Good morning. It's 5:30. Time to wake up, gently. There's no rush, but the day is waiting for you." (spoken slowly and softly) |
| Brush your teeth | 5:30 | "It's time to go to work. Brush your teeth." |
| Breakfast | 5:45 | Stop brushing, eat breakfast, put the bath water on to heat |
| Bathe and shave | 6:00 | Finish breakfast, water should be hot — bathe and shave |
| Dress and pack | 6:15 | Get dressed and pack your bag |
| Leave | 6:30 (± 5) | Leave the house and go to work |

Change `arrival_time`/`commute` to retarget the whole schedule at a
different office or arrival time — every stage shifts with `leave_time`
since each is defined as an offset before it. Pass a custom `stages` list of
`WakeUpStage(label, offset, window, centered, message)` to change the
wording, spacing, or number of stages entirely.

Like `CalendarAlert`, each stage fires at most once per day (tracked in
`wake_up_alert_state.json` next to `alerter.py`), so it won't repeat if the
`* * * * *` cron job catches the same window twice, and `speak_message`
is overridden since the message is stage-specific rather than a single
fixed string.

### Customizing "on topic" for `OffTopicAlert`

By default, `OffTopicAlert` treats a page as on-topic (AI & programming,
cloud/deployment, job-hunting, or notes/productivity) if its domain is on
an allow-list, or its URL/title contains a keyword like `python`,
`machine learning`, `algorithm`, `devops`, `job search`, etc. — the
keyword list is meant to generalize past the allow-listed domains
themselves, so a similar site not explicitly listed (e.g. another cloud
host or job board) still gets treated as on-topic. Anything else is
flagged. Override either list to match your own learning goals:

```python
OffTopicAlert(
    allowed_domains={"github.com", "arxiv.org", "en.wikipedia.org"},
    keywords={"python", "statistics", "history"},
    min_recent_visits=3,
    lookback_window=timedelta(minutes=15),
)
```

The alert is active once `min_recent_visits` (default 3) off-topic visits
land within `lookback_window` (default 15 minutes) — a single stray
off-topic page load won't trigger speech — provided at least one of those
visits also falls within `active_matches()`'s `recent_window` (the cron
cadence, 1 minute in `main()`). That second check means a burst of
off-topic visits stops re-triggering once it's trailed off for more than
`recent_window`, even if it's still within `lookback_window`.

### Writing your own alert

Subclass `Alert` and implement `evaluate(visits)`, returning a list of
`Period` matches:

```python
from alerter import Alert, Period

class LateNightAlert(Alert):
    name = "late_night"

    def evaluate(self, visits):
        return [Period(v.domain, v.time, v.time, 1) for v in visits if v.time.hour >= 23 or v.time.hour < 5]

manager.add_alert(LateNightAlert())
```

By default, the message spoken for an active alert comes from
`ALERT_MESSAGES[name]`. If your alert needs to speak something specific to
which match(es) fired (like `CalendarAlert` does), override
`speak_message(matches)` instead:

```python
class LateNightAlert(Alert):
    name = "late_night"

    def evaluate(self, visits):
        return [Period(v.domain, v.time, v.time, 1) for v in visits if v.time.hour >= 23 or v.time.hour < 5]

    def speak_message(self, matches):
        return f"You're up late browsing {matches[0].domain}."
```

## Spoken alerts

`main()` calls `speak(message)`, which shells out to macOS's `say` command.
Calendar reminders and wake-up stages are always spoken. For the browsing
alerts, only **one** is spoken per run: if several are active at once it
prints the list and speaks the first in registration order. `main()`
registers the YouTube Short and long-form alerts before doom-scrolling and
off-topic, so those more specific alerts aren't drowned out by the broader
ones.

For live detection, `main()` calls `detect_current` with a lookback of
"hours since midnight" (minimum 3), rather than a fixed 3 hours. A fixed
short window would work fine for doom-scrolling/long-form, but
`YouTubeLimitAlert` needs to see the *whole* day's Shorts count to know
whether the limit has actually been crossed — a 3-hour window late in the
day could miss the earlier Shorts that pushed you over the limit.

## Running it periodically

`alerter.py` runs once and exits. To get ongoing alerts, schedule it, e.g.
with `cron` or `launchd`, every minute:

```
* * * * * /usr/bin/python3 /path/to/alerter/alerter.py >> /path/to/alerter.log 2>&1
```

`main()` treats a browsing visit as "current" only if it happened within
`CRON_INTERVAL` (3 minutes, wider than the 1-minute cron period to tolerate
Chrome's delayed history writes). To stop a visit being announced by several
consecutive runs, the YouTube Short, long-form, off-topic and YouTube-limit
alerts record what they've spoken in `spoken_alert_state.json` (entries expire
after an hour). If you schedule cron less often, raise `CRON_INTERVAL` to
match or you'll miss visits.

## `googlecal.py`: Google Calendar reports

`googlecal.py` reads a Google Calendar and reports on appointments for the
current day, week, or month. It reads the calendar's public iCal feed over
plain HTTP — no Google API client, no OAuth, nothing to authenticate. That
also means it only works for a calendar that's shared publicly.

### Requirements

```bash
pip install -r requirements.txt
```

Then, for the calendar to read from:

1. In Google Calendar, open Settings for that calendar.
2. Under "Access permissions", check "Make available to public" (either
   "See only free/busy" or "See all event details").
3. Grab its share link (Settings and sharing, or the calendar's three-dot
   menu) — it looks like `https://calendar.google.com/calendar/u/1?cid=...`
   — or just note its calendar ID (usually its owner's email address).

There's nothing to install locally and nothing sensitive to protect, since
the calendar has to be public for this to work at all.

### Quick start

```bash
python3 googlecal.py             # appointments for today (default)
python3 googlecal.py day         # same as above, explicit
python3 googlecal.py week        # appointments for the current Mon-Sun week
python3 googlecal.py month       # appointments for the current calendar month
```

### `GoogleCal`

```python
from googlecal import GoogleCal

cal = GoogleCal()                        # uses the default share link baked into googlecal.py
cal = GoogleCal(share_url="https://calendar.google.com/calendar/u/1?cid=...")
cal = GoogleCal(calendar_id="someone@example.com")
events = cal.get_events_for_day()        # today; pass a date to target a different day
events = cal.get_events_for_week()       # current Mon-Sun calendar week
events = cal.get_events_for_month()      # current calendar month

cal.report_day()                         # prints the day's appointments, returns the Events
cal.report_week()
cal.report_month()
```

Each result is a list of `Event(summary, start, end, location, all_day)`,
sorted by start time. Use `get_events(time_min, time_max)` directly for a
custom window.

## Limitations & privacy notes

- IE support is best-effort and requires the optional `libesedb-python`
  dependency; see the Internet Explorer note above.
- Safari requires Full Disk Access on modern macOS; see the Safari note above.
- History timestamps and matching are approximate — the site-grouping logic
  treats consecutive visits to the *same domain* (with no visit to another
  domain in between) as one browsing session; navigating away and back
  quickly to the same site can under- or over-count sessions.
- The `./history/` folder holds a real copy of your browsing history in
  plain SQLite files. Don't commit it or share it — treat it as sensitive.
- Detection only looks backward from "now," so a session in progress is
  only flagged once its most recent visit falls inside the alert's timing
  window.

# Goal Shepherd site and extension

Accounts and everything saved in them are kept in PostgreSQL. The extension
keeps a copy so that it can block while offline, and syncs it with the account
once you open a Goal Shepherds page while signed in.

```bash
cd web
pip install -r requirements.txt
createdb minclutter             # or set DATABASE_URL
flask --app app init-db
python3 app.py                  # http://localhost:8000
```

To deploy the committed, pushed code: `python3 web/deploy.py` (see the notes at
its top). In production `SECRET_KEY` and `COOKIE_SECURE=1` are set; the script
does this.

"Forgot your password?" emails a reset link through Postmark. Verify
`goalshepherd.com` there, then add `POSTMARK_TOKEN=...` to
`/etc/minclutter/minclutter.env` on the server and restart `minclutter`. Run
locally without a token, the link is printed in the server's log.

The server backs up the database every night at 02:30 IST, keeping 14, in
`/var/backups/minclutter`. To restore one, as root on the server:
`cd /tmp && runuser -u postgres -- pg_restore --clean --if-exists -d minclutter < FILE`. To reset a forgotten
password: `flask --app app set-password you@example.com`.

Administrators get a link on the Account page to the Admin page (`/admin/`),
which lists the users, when each joined and when each was last active on the
website (the extension's own requests don't count), and lets them mark others as
administrators. From the server: `flask --app app set-admin EMAIL`, or with
`--off` to take it away.

**Terminal time tracking** (macOS and Linux; zsh and bash). "Connect a terminal" on the
Account page gives a one-line command, `curl -fsSL https://goalshepherd.com/install.sh | sh -s -- TOKEN`.
It records when each command, and each Claude Code reply, started and ended, with the address of the
project's git remote (or, without one, the folder's name, never its path), and sends that to the account at most once an hour (when a command or reply next finishes);
never the command or its output. The time counts
toward a goal that has that address, or `folder:Name`, among its web resources. Work in the home
folder itself is not recorded. The token can only add such records.
Claude Code's hooks are added beside any already there. To remove it: `sh ~/.goalshepherd/uninstall.sh`.
The installer is `web/terminal/install.sh`; test it with `python3 test_terminal.py` in `web/`.

To test:
`createdb minclutter_test && python3 test_app.py`, then `node test_routine.js`,
`node test_plan.js`, `node test_goals.js`, `node test_allocate.js`, `node test_playback.js` and
`python3 test_alarms.py` (which checks that `alarms.py` makes the same alarms as
`routine-core.js` and has the same shared part as `alerter/sitealarms.py`) in
`web/`, `node test.js` in `extension/`, and `python3 test_sitealarms.py` in `alerter/`.
