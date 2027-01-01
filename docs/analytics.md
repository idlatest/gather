# Reading Gather reports

Open **Reports** after all attendance stations have synced. The [walkthrough](role-walkthrough.html) shows sample screens with fictional data. Dates follow West Africa Time.

Select a figure marked with an arrow to see the people behind it. Search by name or membership number, then select a name to open the profile. Closing the profile returns you to the list. Lists use the records available to your role. Participation, retention, comparison and leadership exports contain summaries. **Export selected** in a people list creates a separate file containing names, card numbers and report details. Keep it with authorized staff.

In **Service attendance** or **Engagement**, use **Select people** to start with the filtered register or pattern list. Use **Select matches** or tick individual names, then **Show selected** to review people across filters. Where your role permits, assign follow-up, prepare a message for review or print cards. Clear the selection when finished.

Report export buttons need a connection. Gather records the account, report, format and count before starting an export. The log confirms a request. A cancelled download or print dialog can still leave a log entry. Browser print shortcuts operate independently.

## Report on one service

Open **Services → Past services → View report** or choose **Reports → Service attendance**. For today's service, use **View report** on the attendance desk. Check the date and time to distinguish multiple services on the same day. Select **Refresh report** after other stations finish syncing.

The summary counts each confirmed attendee once, including visitors. The register separates members present, visitors and members with no recorded check-in. Use the status, zone and committee filters or search by name or membership number. Select **Summary only** to exclude the register from all exports.

Select a service total, zone or committee to replace the register filters and jump to matching names. **Total present** includes visitors. Check the filters before exporting. **Summary only** disables these links until you choose a different register status.

**Who attended** shows the member and visitor shares. **Check-in times** highlights the busiest interval in WAT. Select a bar to read its time range and count. Interval lengths adapt to the spread of arrivals. Corrections and imports that use the scheduled time still count towards attendance, but Gather excludes them from the arrival chart.

- **Export Excel** creates a workbook with a summary, the filtered register and available breakdowns.
- **Export CSV** downloads the same sections in one file.
- **Print or save PDF** includes the charts and every matching entry across pages. Choose **Save as PDF** in the print dialog.

Filters change the register. Totals and breakdowns still cover the service within your access scope. Administrators can see full names and aggregate age and gender counts. Pastors see the profile fields available to their role. Unit leaders see only their assigned people. Protect files containing member details.

The church-wide summary shows the [register status and headcount](attendance-operations.md#close-the-register) when available. Unregistered visitors and other anonymous attendees contribute to the physical count separately from individual check-ins. Unit leaders see the register status only.

If an administrator set an **Attendance target** when scheduling, administrators and pastors see confirmed check-ins against that goal. A recorded physical headcount gets its own comparison with the same goal. For example, 90 check-ins and 105 people counted in the room against a target of 100 show 90% and 105%. The two counts overlap. The service CSV, Excel and print summaries include both comparisons when available, even if you filter the register.

**Not checked in** is provisional until the end of today or register closure. For an earlier service, **Absent** means no confirmed record for a currently eligible member registered by the service date. Check the register for omissions before follow-up. Gather hides absences when no attendance is confirmed, local uploads are pending, or a unit service cannot be matched to one group. Check-in times marked **scheduled** come from imports without an arrival time.

## Compare participation

Choose 7, 30, 90 or 365 days and a service type. **Ending** defaults to yesterday. Selecting today includes partial results. The previous period has the same number of days. Check how many services have attendance in each period before interpreting a change.

**Check-ins over time** compares matching intervals in the selected and preceding periods. The date under each pair marks the start of the selected interval. Select a pair to see both date ranges, check-ins and service coverage. A dash means no confirmed attendance data for that interval. Check for unsynced registers before drawing conclusions.

A person attending two services produces two check-ins. Member participation counts that person once. The denominator includes currently eligible members registered by the end date. Leave, transfers, exits, visitors and members on flexible attendance are excluded. Distant members default to flexible attendance unless an administrator changes the expectation. Historical comparisons use current statuses and unit assignments. Administrators can also group by age.

Open **Check-ins** or **Previous period** to see each attendee's visit count. **Participation** and **New members attending** start with attendees. Use **Filter people** to see everyone eligible or those with no recorded check-in. Select **Attended**, **Previous** or **Eligible** counts for a specific group.

Use the group selector to compare committees, zones and other enabled groups available to your role. Members appear once in each group they belong to. Use the church total for a unique count across overlapping groups. Department leaders see only their assigned department or fellowship, including members who serve in other units too.

**Ask reports** answers supported questions from the same permitted records and offers a text summary. It sends no questions or member records to external providers.

## Compare calendar periods

Administrators and pastors can open **Reports → Compare**. Choose **Weekly**, **Monthly**, **Quarterly** or **Yearly**. **Ending by** defaults to yesterday and selects the latest two complete periods. For example, a quarterly comparison ending by 15 July compares April–June with January–March. Weeks start on Monday. **Custom dates** accepts 1–366 days inclusive and compares the preceding equal number of days.

- Choose a service type. Select a date in **Daily check-ins** to see service coverage and open its attendance list. Darker squares indicate more check-ins, a dashed border marks missing records and grey indicates no scheduled service.
- **Both periods**, **Current only** and **Previous only** show distinct attendees, including visitors. A person can change services. Check the engagement history before assigning care. Gather withholds change estimates for unfinished dates, locally pending scans, missing registers or periods without services.
- Use **Group by** and **Group columns** to compare zones, committees, enabled departments and fellowships, or membership status. Administrators also have enabled branches, gender, age at the end date, state of origin and LGA with state. Status and group assignments use the current roster. The bars show attendance relative to the largest group. Check-ins count visits. Participation uses eligible members.
- **Membership activity** covers the whole church regardless of service type. Registration counts use the dates on file. Transfers out and exits count people once per type per period using effective dates. Earlier departures without dated history cannot be counted. A person can appear in multiple categories, so the rows do not establish net membership growth.
- **Save view** keeps up to 12 filter and column combinations in this browser for the current account, workspace and role. The default ending date rolls forward. Earlier cutoffs and custom ranges stay fixed. Saved views contain no names or report data. Select a saved view to restore or remove it.
- **Export Excel** provides summary, group and daily sheets. **Export CSV** includes the same sections. **Print or save PDF** includes the heatmap, selected columns and church branding. A dash means unavailable. If departure totals fail to load, use **Retry** before sharing the report.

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

Select either summary or a month to see the people in it. Filter by outcome to distinguish recorded returns, pending windows and gaps in service records.

A later check-in through the last day of the window counts as a return. For example, a visitor first seen on 1 March who attends again on 31 March qualifies for the 30-day measure. Two visits on 1 March alone do not qualify. The rate excludes open windows, visitors without a first visit and windows with no recorded services after the start. Review the exclusions and monthly groups before comparing rates. The retention CSV contains aggregate counts only.

## Use a leadership report

Under **Reports → Leadership**, administrators and pastors can choose **Date range**, set **Start date** and **End date**, then select **Apply dates**. Both dates count. Gather compares the preceding equal number of days. For example, 8–14 March compares with 1–7 March. The default covers the last 30 completed Lagos days.

Select a top figure in a live report to see the matching people. A visitor who joined during the same period can account for two registrations on one row. If totals differ, sync and apply the dates again. Use **Print or save PDF** or **Download report** to keep a copy. Custom ranges stay out of the archive.

**Saved reports** contains weekly and monthly summaries without names. Choose **View people for these dates** to open a live report for the same period. Late uploads or corrections may change the totals. The saved version stays intact.

Weeks run Monday to Sunday. Monthly reports use complete calendar months. Each compares attendance with the preceding calendar period. Incomplete coverage and ranges ending today suppress growth claims. Today's attendance and registrations are provisional. Engagement and 30-day returns use completed days through the end date. Follow-up totals reflect the generation date. Escalated cases are a subset of open work.

The server starts with the latest completed week and month. It checks on startup, hourly while running and when an authorized user opens the archive. After downtime it fills missing periods since the first publication, up to three weeks and three months per check.

Choose **Print or save PDF** for a branded document, **Export Excel** for a summary and service-type breakdown or **Download report** for a text copy. Keep reports within the authorized audience. Gather does not send them automatically. After late uploads or corrections, an administrator can **Regenerate** the selected report. Review the period and select **Save new version**. The archive displays the latest version and preserves prior versions in the database for audit.
