# The standard order of goals

Wherever goals are listed to be seen or chosen from, the most pressing come first:

1. **At risk**: may miss the day to finish by (as `goalRisk` in [`web/static/routine-core.js`](web/static/routine-core.js) works it out).
2. **This week's priorities**, in the order they were chosen.
3. Deadline **within a week**, including one that has passed.
4. Deadline **within two weeks**.
5. Deadline **within a month**.
6. **Repeating**: has a target, such as 3 times a week.
7. **The rest**, including deadlines more than a month away.

Completed goals go last. A goal is placed in the first group it fits. Within the deadline groups and
the at-risk group the soonest deadline comes first; otherwise goals keep the order they were saved in.

The rule is `goalsInOrder` in [`web/static/goal-order.js`](web/static/goal-order.js). A new list of goals
should be passed through `inGoalOrder`. The order is only for showing: it is not saved.

## Where the order differs

- Lists by time of day, such as the calendar, alarms and the hours given to goals today, go by time.
- The daily check-in puts days to finish by first, and takes turns among the other goals so that each
  is spoken of in time.
- The Goals tab keeps its headings (At risk, Working on, Not yet worked on, Completed); the order
  applies under each.
