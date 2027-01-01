# Using Gather Intelligence

Sign in online as a pastor, church administrator or system administrator. Open **Reports → Intelligence** or select **Attendance forecast** on Overview. Synchronize each station and reconcile corrections first. A single confirmed scan can make a register look recorded while another device still holds unsynced attendance.

## Prepare for Sunday

The chart shows unique people across Sunday services, including visitors. Hover, tap or focus a point to read its count. Open **Show figures** to inspect up to 26 calendar Sundays. An incomplete date leaves a gap.

Use the **planning range** to review seating, volunteers and check-in capacity. Check the schedule for special events and changes of venue. A forecast can appear before the next service has been scheduled. Gather flags this in the forecast note.

- The forecast targets the next Sunday strictly after today in Lagos. A Sunday in progress is excluded.
- A date counts as complete when at least one Sunday service was scheduled and each scheduled Sunday register contains a confirmed check-in. A missing or empty register breaks the sequence. Gather needs at least 12 consecutive complete Sundays ending with the latest completed Sunday.
- Gather compares the median of the last four counts with a trend fitted to the last six. It estimates the trend using the median slope between pairs of Sundays. The method with the smaller sum of past absolute errors wins. The median wins ties.
- For each historical trial, Gather uses only counts and errors available at the simulated forecast date. On Sundays, the trial looks two Sundays ahead from the last complete observation. On other days it looks one ahead.
- **Average absolute error** measures how far estimates missed actual counts in people. The range extends by the 80th percentile of historical absolute errors on each side, with a minimum margin of one person and a lower limit of zero. Future results can fall outside this range.

## Review recommended actions

Read the figures under each recommendation before opening its linked report. Gather presents up to three actions covering register gaps, turnout, unresolved care, engagement, visitor returns or capacity. It never automatically contacts a member or assigns care based on a prediction. Attendance alone cannot explain an absence.

Compare committees, zones, branches, departments or fellowships for the latest four complete calendar Sundays against the preceding four. Only enabled categories are available. All eight dates must have complete registers. Each eligible member counts once per period in each of their current groups. A branch reflects the member's current affiliation, regardless of which location they visited. Groups with fewer than five eligible members are hidden.

**Download briefing** saves the current evidence, planning range, actions and comparisons as a text file. Keep exports within the approved leadership team. The dated [Leadership reports](analytics.md#use-a-leadership-report) remain available separately.

## Ask a question

Open **Reports → Ask reports**. Questions are matched locally to approved calculations using a small text classifier trained on example questions. Gather does not train on member records, send questions to an AI provider or include your typed prompts in downloads. The assistant can decline unfamiliar wording or unsupported filters. Choose a suggested question to see the supported calculations.

| Example                                                  | What the answer measures                                                                                                                     |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| What changed this month?                                 | Confirmed check-ins through yesterday compared with the same elapsed portion of the previous month.                                          |
| What are our top three attendance trends this month?     | Check-ins, distinct people and check-ins per service. Missing coverage blocks growth conclusions.                                            |
| How many members attended the last four Sundays?         | Distinct eligible members across recorded Sundays. The supporting daily counts include visitors.                                             |
| How many visitors returned within 60 days?               | First-time visitors with a later recorded visit during a complete 60-day window.                                                             |
| Which fellowship has the highest attendance consistency? | Share attending at least four of six complete Sundays. Requires at least two groups of five eligible members registered by the first Sunday. |
| What turnout should we expect next Sunday?               | Planning range, method and historical accuracy.                                                                                              |
| How many follow-ups are overdue?                         | Current workload and pending supervisor acknowledgements. Open Follow-up to review authorized cases.                                         |

Use the link beneath an answer to open the relevant report or queue. Administrators can also choose the suggested questions about cards ready for collection, missing primary phone numbers, outstanding service reconciliation and pending member requests. The request count requires inbox access. A register without recorded closure can predate the new closure workflow. Review it before interpreting the count.

Weeks start Monday. Current weeks, months, quarters and years use elapsed complete days, capped at the prior period's end. Asking for last month compares two closed months. Rolling comparisons support 1–365 days. Sunday questions support 1–12 recorded Sundays. Retention windows support 30, 60 or 90 days.

Department leaders can ask about attendance and retention within their assigned unit. Church-wide forecasts, cross-group comparisons and pastoral figures are restricted to administrators and pastors. Questions requesting personal records are outside the assistant's scope.
