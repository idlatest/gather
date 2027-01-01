# Pilot and training checklist

Rehearse with fictional profiles in a separate test environment. Use the built application for offline reload tests. The development server does not install the service worker. Never put real records in the local demonstration database.

## Run the isolated checks

From the installed project, run `npm run pilot`. This creates a fictional church in memory and exercises the API without opening a port or loading deployment credentials. Check for three PASS lines and a clean exit. Run `docker build --target verify .` for the browser, outage, database and recovery tests. Follow the [hosting rehearsal](deployment.md#rehearse-without-a-server) before setting up a staging site.

## Reconcile a sample register

1. On staging, use the [member CSV example](data-migration.md). Confirm that an old ID with leading zeros survives the downloaded reconciliation file. Import the same file again and verify duplicate warnings.
2. Create the historical services and follow the [attendance import guide](history-import.md). Reconcile a recorded arrival and a missing time. Review the same file again and confirm the previously saved visits appear as existing. Compare service totals and the activity log.
3. Test **Messages** with an adult who opted in, another who declined and a shared family phone. Verify exclusions, save a rehearsal and confirm that the provider is disabled. Check an attendance officer cannot open this screen. Review the [gateway procedure](messaging.md) before enabling any external communication.

## Rehearse the new workflows

1. In **Members**, give a fictional student a flexible period and add a distant member. Confirm that a recorded visit still appears in the register and a missed local service does not prompt an absence alert.
2. Select a mix of printed and unprinted cards. Review the selection, cancel a print, and verify the ledger stays unchanged. Confirm a successful print, record collection, replace a lost credential and verify the old code fails on a refreshed desk.
3. Give a service a planning target. Count unregistered visitors separately, sync all desks and compare confirmed attendance with the physical count. Review discrepancies before closing. Submit a correction from an officer account and verify an administrator can resolve it.
4. In **Reports → Compare**, save a view, change the period and compare the Excel file with the on-screen totals. Select people across two filters. Verify the follow-up officer receives only their assigned cases and check **Activity log** for the export.
5. Open [member self-service](portal.md) with a linked test account. Request a protected profile change, verify the original record stays unchanged and review the request as an administrator. Check that withdrawing an announcement removes it from the refreshed portal.
6. In **Administration → Security & recovery**, review permissions and revoke a second test session after its desk has synced. Rehearse an isolated restore and record the evidence. Keep live gateways and phone activation off during recovery.

## Prepare the team

- **System administrator** — Test the HTTPS deployment and a backup restore. Assign each operator their own account. Confirm that department leaders see only their unit, members see only their own profile and care officers see only assigned work. Verify that attendance officers cannot edit profiles or view pastoral outcomes.
- **Church administrator** — Follow the [migration checklist](data-migration.md). Register a member and a visitor. Check consent and try a duplicate. Open the member’s profile, select **Membership card** and print or save the QR. Create two services for today at different times in West Africa Time.
- **Attendance officers** — Use two charged, screen-locked devices with automatic date and time. Sign in online with separate attendance accounts. Open **Attendance**, select the first service on both devices and verify that the test member appears in manual search. Check camera permission or focus the scanner input and confirm the external scanner sends Enter. Avoid private browsing.

## Check the directory and account recovery

Use the [administration guide](church-administration.md) to create two test branches and a household. Verify attendance totals, leadership changes and member privacy from a separate user session. Confirm a transferred profile keeps attendance but loses card access. Test [two-step sign-in and password recovery](account-recovery.md) on a temporary account. Print a sample branded card and scan it on each physical device.

## Verify the attendance setup

- Follow the [attendance guide](attendance-operations.md) to schedule three weekly services. Check the dates and cancel an unused future date with a reason. Verify the audit entry.
- Prepare eleven fictional member cards. Confirm that the print preview has two A4 pages. Check card dimensions and camera readability on both sheets.
- Rename two stations by entrance. Run one in kiosk mode using an attendance officer login. Verify that the directory is hidden and that a reload keeps the chosen service. Try both a phone camera and a scanner that sends Enter.
- Watch **Live monitor** from another browser. With one scanner disconnected, save a new arrival and pause that station from **Stations** before reconnecting it. Confirm the scan stays pending and the live count stays unchanged. Resume the station, confirm the count increases once and check the corresponding station label.

## Rehearse a welcome

1. In two browser profiles, sign in as an administrator and a follow-up officer. Register a fictional visitor without contact permission. Confirm **Follow-up → Welcome** shows **Contact restricted**.
2. Record permission for the test visitor. Assign a welcome with a reminder for today. Confirm it appears for the assigned officer. Record an attempt and select **Escalate now**. Use the administrator's notification bell to acknowledge it. Verify that the officer can see the acknowledgement.
3. Complete the assignment and confirm the officer can no longer see the contact details. Use **Register as member**, verify that consent must be collected again and check the ID and visits after saving.
4. Assign another test case due three days ago. Check that it appears once under **Escalated** after restart. Review the [operating procedure](pastoral-care.md) with the team and designate the supervisor on duty.

## Rehearse an outage

1. Disconnect both stations. On station A, scan the test member’s QR and confirm the member name, time and pending count. Repeat the scan. The second attempt must leave the count unchanged.
2. On station B, use **Manual check-in** for the same person and service. Verify the ID before confirming. Each disconnected station can record a local entry.
3. On A, choose the second service and scan the same card. Expect two pending records on A and one on B. Reload the prepared app offline and check that the entries remain.
4. Reconnect both devices with the app open. Wait for both pending counts to reach zero. Check for rejected entries. From an independent administrator session, verify one check-in per service for that person. The two services together should have gained exactly two check-ins.
5. Replace the test card online and refresh the stations. Verify the old card fails. Ask an officer to request an attendance correction with a reason. An administrator reviews **Activity log → Correction requests**, checks the service and applies the change. Verify the resulting count and audit entry.

## Verify reports and access

Use a fictional workspace with recorded Sunday attendance. Follow the [analytics guide](analytics.md).

- In **Engagement**, expand **Dates** and verify one score against six confirmed Sunday dates. Check that an assigned task can be reviewed without a second suggestion.
- In **Retention**, compare 30 and 60 days. Match one monthly group to the dates in the register. Confirm that the CSV contains counts only.
- As a pastor, open the latest **Leadership** report and print to PDF. Confirm the period, version and absence of member details. As an administrator, correct a past check-in and regenerate the report. Verify that only the affected figures and version metadata change.
- In **Intelligence**, verify the latest two plotted Sundays against their registers. Confirm that a missing register in the latest twelve Sundays suppresses the forecast. Reconcile it, refresh and inspect the historical error. Check that the [briefing](intelligence.md) contains no personal records.
- Ask “What changed this month?” and confirm the comparison dates and service counts. Try a request for named members and verify that it is declined.
- Sign in as a department leader. Confirm that participation and retention answers are limited to that unit and that saved Leadership and Intelligence links cannot display church-wide data.

## Run one supervised service

Keep a restricted paper backup available. Welcome people without a working card. Use manual check-in or record the minimum details needed for later reconciliation. If a device fails, keep its browser data intact. Reconnect and sign in with the original account if its session expires.

After service, reconcile every station, rejected entry and paper exception before using the reports. Compare service totals with an independent headcount and explain any difference. A supervisor should review engagement changes in context, confirm contact permission and assign a follow-up with a due date. Have the officer record a brief outcome without confidential pastoral details.

Expand only after the church administrator and service lead document successful checks, resolve discrepancies and name an owner for ongoing support. Pause rollout if records disappear, access exceeds a role or synchronization remains unresolved.
