# Reading Gather reports

Open **Reports** after all attendance stations have synced. The [walkthrough](role-walkthrough.html) shows sample screens with fictional data. Dates follow West Africa Time.

## Report on one service

Open **Services → Past services → View report** or choose **Reports → Service attendance**. For today's service, use **View report** on the attendance desk. Check the date and time to distinguish multiple services on the same day. Select **Refresh report** after other stations finish syncing.

The summary counts each confirmed attendee once, including visitors. The register separates members present, visitors and members with no recorded check-in. Use the status, zone and committee filters or search by name or membership number. Select **Summary only** to exclude the register from all exports.

**Who attended** shows the member and visitor shares. **Check-in times** highlights the busiest interval in WAT. Select a bar to read its time range and count. Interval lengths adapt to the spread of arrivals. Corrections and imports that use the scheduled time still count towards attendance, but Gather excludes them from the arrival chart.

- **Export Excel** creates a workbook with a summary, the filtered register and available breakdowns.
- **Export CSV** downloads the same sections in one file.
- **Print or save PDF** includes the charts and every matching entry across pages. Choose **Save as PDF** in the print dialog.

Filters change the register. Totals and breakdowns still cover the service within your access scope. Administrators can see full names and aggregate age and gender counts. Pastors see the profile fields available to their role. Unit leaders see only their assigned people. Protect files containing member details.

**Not checked in** is provisional today. For an earlier service, **Absent** means no confirmed record for a currently eligible member registered by the service date. Check the register for omissions before follow-up. Gather hides absences when no attendance is confirmed, local uploads are pending, or a unit service cannot be matched to one group. Check-in times marked **scheduled** come from imports without an arrival time.

## Compare participation

Choose 7, 30, 90 or 365 days and a service type. **Ending** defaults to yesterday. Selecting today includes partial results. The previous period has the same number of days. Check how many services have attendance in each period before interpreting a change.

**Check-ins over time** compares matching intervals in the selected and preceding periods. The date under each pair marks the start of the selected interval. Select a pair to see both date ranges, check-ins and service coverage. A dash means no confirmed attendance data for that interval. Check for unsynced registers before drawing conclusions.

A person attending two services produces two check-ins. Member participation counts that person once. The denominator includes currently eligible members registered by the end date. Leave, transfers, exits and visitors are excluded. Historical comparisons use current statuses and unit assignments. Administrators can also group by age.

Use the group selector to compare committees, zones and other enabled groups available to your role. Members appear once in each group they belong to. Use the church total for a unique count across overlapping groups. Department leaders see only their assigned department or fellowship, including members who serve in other units too.

**Ask reports** answers supported questions from the same permitted records and offers a text summary. It sends no questions or member records to external providers.

## Review the forecast

Open **Reports → Intelligence** to check the next Sunday estimate, its historical error and coverage gaps. The [intelligence guide](intelligence.md) explains the calendar rules, recommendations, comparisons and supported questions.

## Review engagement

Church and system administrators and pastors can open **Reports → Engagement**. Search by name or member ID. Use **Dates** to inspect the check-ins behind a result.

A score of 67% means attendance on four of the last six recorded Sunday dates. Two services on the same date count once. Gather skips today, pending scans and dates without confirmed check-ins. Members need six recorded Sundays since joining for a score and another twelve earlier dates for change comparisons.

| Pattern          | Attendance evidence                                                      |
| ---------------- | ------------------------------------------------------------------------ |
| Extended absence | Zero of the latest six Sundays                                           |
| Declining        | At least eight of the preceding twelve, then one or two of six           |
| Improving        | At most four of the preceding twelve, then at least four of six          |
| Consistent       | Four or more of six, including improving members in the overview         |
| Occasional       | One to three of six, with declines shown separately in the detailed list |

Check other services, missing records, leave and contact permission before assigning care. Attendance alone cannot explain anyone's circumstances. Open assignments and follow-ups completed within the past 30 days suppress repeat suggestions. Review existing tasks from the same row. The [welcome queue](pastoral-care.md) also shows first visits, return visits and contact restrictions. A completed visitor welcome leaves new member integration available after registration.

## Measure retention

Choose a 30-, 60- or 90-day return window. The **New members** group starts on the recorded joining date for New Member registrations. **First-time visitors** start on their first recorded visit on or after registration. Each person counts once per group. Converted visitors can appear in both groups when their original registration history exists.

A later check-in through the last day of the window counts as a return. For example, a visitor first seen on 1 March who attends again on 31 March qualifies for the 30-day measure. Two visits on 1 March alone do not qualify. The rate excludes open windows, visitors without a first visit and windows with no recorded services after the start. Review the exclusions and monthly groups before comparing rates. The retention CSV contains aggregate counts only.

## Use a leadership report

Under **Reports → Leadership**, administrators and pastors can select a saved week or month. Weeks run Monday to Sunday. Monthly reports use complete calendar months. Each report compares attendance with the preceding calendar period. Coverage gaps suppress growth claims. Engagement and 30-day return figures use the report end date. Follow-up totals reflect the publication date. Escalated cases are a subset of open work. Awaiting acknowledgement counts the escalations a supervisor still needs to review. Older reports retain their original fields.

The server starts with the latest completed week and month. It checks on startup, hourly while running and when an authorized user opens the archive. After downtime it fills missing periods since the first publication, up to three weeks and three months per check.

Choose **Print or save PDF** or **Download report** for a text copy. Keep reports within the authorized audience. Gather does not send them automatically. After late uploads or corrections, an administrator can **Regenerate** the selected report. Review the period and select **Save new version**. The archive displays the latest version and preserves prior versions in the database for audit.
