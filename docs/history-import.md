# Import historical attendance

Sign in online as a church or system administrator. Back up the database, sync attendance devices and resolve pending corrections. Complete [member migration](data-migration.md) first. Under **Services → Past services**, verify each service. Add missing dates individually using **New service**. Imports can only reference existing services before today in Lagos.

## Prepare the register

Open **Services → Import attendance → Download template**. Save as comma-separated UTF-8 with a header and up to 250 visits. Each file can be up to 1 MB. Use one row per confirmed visit.

```csv
memberId,date,time,service,present,checkIn
COC-4827-KM,2024-04-07,09:00,Sunday Worship,yes,08:58
COC-9362-RT,2024-04-07,09:00,Sunday Worship,yes,
```

- Use the full card number in `memberId`. Previous Gather IDs such as `CH-000001` also work. Both identify the same person for duplicate checks.
- For spreadsheet IDs, replace `memberId` with `legacyId` and attach the member reconciliation CSV under **Member ID mapping CSV**. Preserve case and leading zeros. Only successful mappings count. A verified two-column `legacyId,memberId` file also works. Limit mappings to 5,000 rows.
- Match the service name, date and start time exactly, or replace all three columns with `eventId`. Times use 24-hour Lagos time. Keep separate services on separate rows.
- Set `present` to `yes`, `true`, `1` or `present`. Omit unknown or absent visits. Leave `checkIn` blank if arrival time is unknown. Gather marks the service start as **Scheduled time**.

## Review and reconcile

1. Choose **Attendance CSV**, then **Review attendance**. Compare names and dates with the register. Confirm any visit before registration or for someone now on leave, transferred or exited before selecting it.
2. Resolve blocked rows in the source. Conflicting times for one visit block both entries. Use attendance corrections for previously removed records. Existing attendance stays unchanged.
3. Choose **Import selected**. Gather rechecks the batch before saving. If interrupted, review again to see which visits already exist.
4. **Download results** before closing or reviewing again. Match source rows and attendance IDs to the register. The activity log records the operator, batch, source row and time source. Protect these files and remove temporary copies.
5. Verify service totals and [regenerate affected leadership reports](analytics.md) where needed.
