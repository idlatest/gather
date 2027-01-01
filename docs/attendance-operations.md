# Running attendance

Use one staffed browser profile per entrance. Each operator needs an individual attendance officer account. A church or system administrator manages services, cards and stations. Use the [pilot checklist](pilot.md) with fictional records before the first live service.

## Before the service

1. In **Services → New service**, create one event or [schedule a series](recurring-services.md). Each occurrence has its own register. Verify the date, time and service name in West Africa Time.
2. In **Members → Print cards**, start with **To print**. Filter by date, name, membership status or group. Additional assignments also match. Select individuals or choose **Select matches**. Changing the print status or date range clears the selection. Other filters keep it, so check the total for hidden selections. Prepare up to 300 cards at once.
3. Select **Prepare cards → Print A4 sheets**. Print portrait at 100% with headers and footers off. A full sheet holds ten 86 × 54 mm cards. Check the sheets and scan a sample before choosing **Confirm printed**. Secure printed cards, discarded sheets and any saved PDFs.
4. Open **Attendance → Desk** online on every scanner. Select today's service. On the administrator's device, use **Attendance → Stations** to match the displayed station names and rename them by location. Verify each device's offline readiness in the sync menu. Keep the tab open.

## Avoid repeat printing

**To print** shows current cards without a confirmed print. On the first run, select cards you know were printed earlier and use **Mark already printed → Confirm printed**. This records today's confirmation time. Old preview logs cannot establish whether the job printed.

- **Added to Gather** uses the recorded time the person became a member in Gather, including visitor conversions. Select dates to reveal optional start and end times in West Africa Time. Both endpoint minutes count. For instance, 09:00 through 09:29 includes 09:29:59.
- **Registration date** uses the date on the form, including backdated registrations and older records without an entry timestamp.
- **Printed → Print confirmed** filters by the latest confirmation time. Use this view for deliberate reprints. Reprinting keeps the QR code. Replacing a lost card puts its new QR code in **To print**.

After a cancelled or partially successful job, choose **Leave unconfirmed**. Select only the successful cards and use **Mark already printed**. Administrators can also confirm single prints from **Membership card**. Previews, downloads and member self-service printing leave the office queue unchanged.

## At the entrance

Select **Start kiosk** to keep one service on screen. Use **Start camera** or a scanner configured to send Enter after the code. Reloading in the same tab normally restores that service. Restart the camera if needed.

Wait for the green check mark before moving to the next card. The desk shows **Check-in saved** and the kiosk briefly welcomes the member by first name. Gather beeps once and supported phones vibrate when the check-in is saved on the device. Select **Sound on** to mute the beep for this browser. The visual confirmation still works if the browser blocks sound or vibration.

**Waiting to sync** means the check-in still needs to reach the server. Keep the station signed in and review any sync issues. **Already checked in** means no new entry is needed. For **Card not recognized**, check the card or use manual check-in. Move the card out of view before scanning it again.

Keep the kiosk supervised. **Exit kiosk** returns to the signed-in account without a PIN. Use an attendance officer login, lock unattended devices and keep the screen out of view of other visitors. For someone without a card, exit to **Manual check-in**, verify the person and service, then return to kiosk mode. Follow the church's separate procedures for child check-in, custody and release.

## Monitor the service

**Attendance → Live monitor** checks for changes every five seconds while visible. Select a service to see confirmed arrivals, QR and manual counts, check-ins in the past five minutes and totals by station. Arrival intervals use the recorded check-in time. Unit leaders see their assigned scope. During an outage the monitor shows saved totals and this browser's pending count. The desk list includes locally saved entries marked **Pending**.

**Stations** shows the most recent operator, service, signal time and last reported queue across all services. Visible attendance screens report about every 12 seconds. After 40 seconds without an update, check the device directly. A background tab can stop reporting. A stale zero cannot confirm that the device has finished uploading.

**Pause** blocks uploads attributed to that station. A disconnected browser can still collect scans until it receives the pause. Keep its data intact. **Resume** allows it to upload the same saved operations automatically. A station identifies a browser profile. Other profiles and older scans without a station ID are outside this control. For a lost device, disable the operator account and follow the church's device recovery procedure.

## Close the register

Reconnect every station using its original account. Wait for zero pending check-ins on each device and review any conflicts. A second scan at the same service counts once. A second service has a separate register. Compare with the headcount and send corrections through attendance history. Administrators review requests under **Activity log**. Sign out after reconciliation.

Administrators, pastors and unit leaders can [view and export a service report](analytics.md#report-on-one-service). Use **Summary only** when the recipient only needs totals.
