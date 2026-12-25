# Beta test plan

For whoever runs the test. Testers get [beta-guide.md](beta-guide.md).

**The question:** can people with several jobs trust ShiftRun with a real week, and do they come back?

## Who

10 people to begin with, up to 30 after the first week goes well. Many people belong to more than one group.

| Group | At least | Because |
|---|---|---|
| University students | 5 | Classes that cannot move |
| Two or more jobs | 5 | The reason ShiftRun exists |
| Paid by the hour | 8 | Pay can be checked against a stub |
| Rides the CTA to work | 6 | Trips can be checked against real life |
| Evening or weekend shifts | 4 | Last rides, shifts past midnight, less service |

Include two people who use only a phone, one iPhone and one Android. Include one person who uses a screen reader or
step-free trips, if you can. Adults only. No one's boss should be the one asking them to take part.

## When

| Week | What |
|---|---|
| 0 | You use it for your own real week. Fix what gets in the way |
| 1 | 5 people, one at a time, 30 minutes each, with you watching |
| 2 and 3 | The same people on their own, and 5 more |
| 4 | A 10-minute talk with each. Decide what happens next |

## Before each session

Read this out, and get a yes:

> I am testing ShiftRun, not you. Your schedule stays in your browser. I will write down how long things take and where
> you get stuck, with a number instead of your name. You can use made-up pay. You can stop at any time.

Do not record the screen or sound unless they agree. Their pay and places may be on it.

## Tasks

Say the task, then stay quiet. Help only after two minutes, and write down that you did.

| # | Say | It worked if | Time |
|---|---|---|---|
| 1 | "Look at this page. What is it for?" | They mention jobs and one week | 30 s |
| 2 | "Look around an example, then start your own." | They know the sample is not theirs, and clear it | 2 min |
| 3 | "Add your main job and what it pays." | The right rate is saved | 2 min |
| 4 | "Add your next shift there." | The right day and times | 2 min |
| 5 | "Add another job, or a class." | It is on the right days | 3 min |
| 6 | "Can you do everything you have planned?" | They find the clash, or see there is none | 2 min |
| 7 | "How would you get to work for that shift?" | A trip they would really take | 3 min |
| 8 | "What will you earn that week?" | They find it, and say it is before tax | 1 min |
| 9 | "You were offered one more shift. Take it?" | They add it as optional and compare | 3 min |
| 10 | "Your laptop breaks tomorrow. What would you do?" | They download a copy | 2 min |
| 11 | "Something looks wrong. Tell me through the app." | They find the report | 1 min |

For people whose shifts are in a calendar, also: "Bring your shifts in from your calendar." For Google Calendar,
add their address as a test user first ([google-calendar.md](google-calendar.md)).

Then ask: What was hardest? What did you not believe? Would you open it again on Sunday? What would stop you?

## What to measure

Nothing is collected behind anyone's back. ShiftRun has no analytics. Numbers come from watching, from test notes a
person switches on and sends, and from what they tell you.

| Measure | How | Aim |
|---|---|---|
| Time to the first shift | Test notes, or your watch | Under 5 minutes for 8 of 10 |
| Time to a second job | Same | Under 10 minutes for 8 of 10 |
| Trip searches that find a way | Test notes: found, none, failed | 95% do not fail |
| Calendar imports that work | Test notes, and their word | 9 of 10 |
| Clashes found | Task 6, and "Was it a real one?" | All real ones; at most 1 in 10 false |
| **Wrong trips** | Reports, each checked against CTA's own times | **None that make someone miss a ride** |
| **Wrong pay** | Reports, and stub against Earnings | **None** |
| Trouble people report | Count by page | No task that 3 people need help with |
| Coming back | "Days used" in the notes, or ask | 6 of 10 on 3 or more days in two weeks |

Test notes count from the moment they are switched on, so have people do that first. Someone who reads the sample for
ten minutes will show a long time; your own watch is better in sessions.

## What to write down

One line per person. Use a number, not a name, and keep the list of who is who somewhere else. Never write down
pay, employers or addresses.

| Person | Groups | Phone or laptop | T1 to T11: worked, helped, failed | Min to shift | Min to 2nd job | Trips found / none / failed | Imports ok / failed | Clashes real / false | Wrong trips | Wrong pay | Days used | Hardest thing |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | | | | | | | | | | | | |

## When something is wrong

| Report | Do |
|---|---|
| A trip that could strand someone, wrong pay, a lost schedule, private data in the wrong place | **Stop inviting people today.** Tell testers what to avoid. Make it happen again, add a test, fix, deploy |
| A task that cannot be finished | Fix within the week |
| Confusing words, looks | Collect them. Fix what 2 people mention |
| A wish | Write it down. Build nothing during the beta |

For a trip, write down both stops, day and time, then compare with the CTA trip planner for the same moment. Live times
differ; the schedule should not.

## Go on, or not

**Invite more people if** there were no wrong trips or pay still unfixed, no lost schedules, and 8 of 10 finished tasks 3 to
8 without help.

**Stop and rethink if** fewer than 4 of 10 come back in the second week, or people check everything somewhere else
because they do not trust it.

Afterwards, delete your notes about people within 30 days, and tell them that you did.
