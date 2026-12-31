# Church administration

Back up before upgrading. Gather keeps existing IDs, cards, assignments and leaders. The first upgrade records existing memberships and leadership positions with unknown dates where the original records had none.

## Choose the groups your church uses

Committees and zones are always available. A system administrator can hide or restore branches, departments and fellowships in **Administration → Organization settings**. They start enabled. Before hiding a category, remove member assignments, detach units that depend on its branches and reassign any linked staff accounts. Hiding a category preserves its directory and history.

| Group      | What it records                        | Example            | Per member |
| ---------- | -------------------------------------- | ------------------ | ---------- |
| Committee  | A specific responsibility or project   | Building Committee | Up to 50   |
| Zone       | Residential area for local care        | Zone 3             | One        |
| Branch     | Primary place of worship               | Central Church     | One        |
| Department | A regular service team                 | Choir              | Up to 50   |
| Fellowship | A community for connection and support | Youth Fellowship   | Up to 50   |

During registration or **Edit profile**, use **Add another committee** for each additional assignment. Departments and fellowships work the same way. Leave a field blank when it does not apply.

## Organize the directory

1. In **Organization**, choose **Create unit**. Create any branches first. Other units can serve one branch or the whole church. Use distinct names such as `North Choir` and `South Choir`.
2. Open a unit and choose **Add member**. Search by name, ID or phone and enter a reason. Adding a committee keeps the person's other committees. Assigning a zone replaces the previous zone. Assign the correct branch before adding someone to a branch-specific unit. Change incompatible assignments together in **Edit profile**.
3. Edit a unit to rename it across linked profiles. A department or fellowship rename also updates account scopes and unit services. Affected staff must sign in again. Archive empty groups after removing child groups and reassigning linked accounts. Groups with unit service history are retained.
4. In **Families**, create a uniquely named household. Each person can belong to one household. Record their relationship to the head and select the head from current members. Household access stays with administrators.

## Record responsibility and review history

Use **Assign leader** to select an eligible unit member and enter a position such as Chair. Use **Add position** to appoint a Secretary or Treasurer. Each active position title must be unique within the unit, regardless of capitalization.

Choose an appointment date from registration through today. Leave the end date blank for an open term, or choose today or later. A term includes its final day in Lagos. **End appointment** ends just that position immediately. The person stays on the roster.

Appointments grant no account permissions. System administrators manage logins separately in **Administration**. A department leader login covers one named department or fellowship, including people who list it as an additional assignment.

Open **Membership history** in the unit to search for a name, ID, position or action. Check joins, departures, appointments and term endings before resolving a roster discrepancy.

Choose a reporting period to see participation and repeat visits. Each eligible member counts once per group. Someone in two committees appears in both, so use church totals for a unique headcount. Repeat visits require different dates. CSV exports follow the selected group or directory filter. Keep exports in restricted storage.

## Register a distant member

Open **Members → Add member** or **Edit profile** and select **Distant Member** under **Registration type**. Check **Membership status** separately. New distant registrations default to **Active Member**. Attendance reports and follow-up suggestions still use the usual participation rules.

Under **Place of origin**, enter the member’s **State of origin** and **Local government area (LGA)** if provided. Record their current address under **Residential address**. Both origin fields are optional.

## Update a member

- **Add photo** accepts JPEG, PNG or WebP. Check permission and the square preview before saving. The system stores a 192 × 192 image. Only administrators and the linked member can view or replace the portrait.
- **Membership history → Add milestone** records baptism, discipleship or membership dates. A baptism adds the year to an empty profile. Resolve conflicting years first. Members see their own timeline without administrative details or operator names.
- **Membership history → Transfer or exit** records an effective date and reason. Confirmation ends card access, member sign-in and group leadership immediately. Earlier attendance and affiliations stay on record. Review any separate staff accounts. Reinstating a member requires issuing their current card again.
- **Calendar** shows birthdays and wedding anniversaries by month. Select a day to filter the list. Leap-day celebrations appear on 28 February in other years. Review communication consent before making contact. Gather sends no automatic messages.

## Membership numbers and cards

Cards show first name, middle name (when recorded) and surname. When two members share a first name and surname, compare their middle names and card numbers before printing. Correct a missing middle name in **Edit profile**, then save or print the card again.

Gather assigns each profile a permanent number such as `COC-4827-KM`. The four digits and two letters are random and carry no information about seniority or joining date. Gather skips `0`, `1`, `I` and `O` to make the numbers easier to read.

Existing profiles receive their numbers automatically on upgrade. Search **Members** by the new number or the old `CH-000001` ID. Printed QR codes still work. To update the printed number, save or print the card again. Use **Replace card** only when you need to invalidate a QR code. The membership number stays the same.

Open **Administration → Church branding & membership cards** as the system administrator. Set a logo, accent, card message and photo preference. Save and review a card on screen before printing. **Save card** downloads the complete PNG. **Save QR** downloads just the credential. Replace a lost credential from the member profile. Existing printed cards retain their old design.

Keep [account recovery](account-recovery.md) current and rehearse [a local restore](local-backup.md) or [hosted recovery](deployment.md) with the matching original issuer key.
