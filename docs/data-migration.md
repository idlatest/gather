# Membership data migration

Open **Members → Import CSV** while connected and signed in as an administrator. This tool creates new profiles one at a time. Existing profiles and card credentials stay unchanged. For [historical attendance](history-import.md), keep each person's old identifier and save the reconciliation CSV after importing.

## Prepare a pilot

1. Keep an access-restricted, read-only copy of the original spreadsheet. Work in a separate copy. Before a live import, verify the database backup and recovery procedure with the operator.
2. Download the template or use your existing headers. Save each file as UTF-8, comma-separated CSV with one header row, at most 100 columns, 250 people and 1 MB. Use `YYYY-MM-DD` dates. Quote values containing commas.
3. Check the source declarations. Record consent only where documented. Leave unknown optional details empty and omit unneeded columns. Keep safeguarding and pastoral notes out of this file.
4. Test a few synthetic rows in a separate environment. Reconcile the resulting names, generated IDs, statuses, units and consent flags before importing real records.

**Preserve leading zeros.** In Excel, choose **Data → From Text/CSV → Transform Data**. Remove any automatic type conversion and set ID and phone columns to **Text** before loading. Check that `00042` still reads `00042`. Reopen the source if Excel has already converted IDs to numbers. Use the original downloaded reconciliation CSV for attendance matching.

## Accepted columns

| Group                 | CSV headers                                                                                                |
| --------------------- | ---------------------------------------------------------------------------------------------------------- |
| Required on every row | `firstName`, `surname`, `registrationDate`, `consent`                                                      |
| Required for members  | `signature` (typed name on the declaration), `signedDate`                                                  |
| Profile               | `middleName`, `registrationType`, `status`, `gender`, `dob`, `anniversary`, `maritalStatus`, `baptismYear` |
| Contact               | `phone`, `altPhone`, `whatsapp`, `email`, `preferredChannel`, `contactConsent`                             |
| Address               | `street`, `city`, `state`, `country`                                                                       |
| Origin (optional)     | `stateOfOrigin`, `lga` (local government area of origin)                                                   |
| Church and household  | `branch`, `department`, `fellowship`, `committee`, `zone`, `household`, `relationship`                     |
| Volunteering          | `occupation`, `skills`                                                                                     |
| Emergency contact     | `emergencyName`, `emergencyPhone`, `emergencyRelationship`                                                 |
| Optional matching key | `legacyId` (included only in the reconciliation report)                                                    |

Set `consent` to `yes` only when confirmed. Optional messages require a separate `contactConsent` value of `yes`, which defaults to `no`. Phone numbers must contain 7–15 digits.

The following sample contains fictional people.

```csv
legacyId,firstName,surname,registrationDate,registrationType,status,phone,consent,signature,signedDate,contactConsent
00042,Ada,Example,2024-02-29,Existing Member,Active Member,08000900001,yes,Ada Example,2024-02-29,no
00043,Efe,Sample,2024-03-03,First-Time Visitor,Visitor,08000900002,yes,,,no
```

- Default registration is `Existing Member` with status `Active Member`. Use `New Member` for a recent joiner. Other member statuses include `On Leave`, `Student`, `Transferred` and `Exited`.
- Enter `Distant Member` in `registrationType`. If you leave `status` blank, Gather assigns `Active Member`.
- Use `state` for the current address. Gather maps **State of Origin** to `stateOfOrigin` and **Local Government Area** or **LGA** to `lga`. Leave unknown values blank.
- Use an optional wedding `anniversary` in YYYY-MM-DD format. Review unit names first. Exact names link to existing units, and new names create new groups. Use unique household labels and check branch-specific assignments.
- For multiple committees, departments or fellowships, separate names with a vertical bar in the same CSV cell, for example `Finance | Welfare`. List each group once, up to 50 per category. Enter only one branch, residential zone and household. Leave hidden categories blank.
- Use `Transferred Member` with `Active Member` for an incoming transfer. For someone leaving, edit their existing profile to `Transferred` and record the reason. Transferred profiles cannot obtain a card.
- Use `First-Time Visitor` or `Returning Visitor` with status `Visitor`. For a repeat visit by someone already in the directory, check in the existing person. Edit their profile and complete the declaration when they join.

## Match columns and review rows

Choose **Review columns** to inspect suggested matches. For example, `Member No.` maps to `legacyId`, `Mobile` to `phone` and `Campus` to `branch`. Missing required fields or duplicate matches open the editor automatically. Assign each field once and choose **Ignore** for extra columns. Verify the privacy declaration and messaging permission separately. **Apply columns** rebuilds the preview and resets selections. **Back** discards changes.

Keep old IDs unique across all batches. Matching is case-sensitive and trims outer spaces. Duplicate IDs block every affected row in the current file. Use at most 120 characters without controls or leading `=`, `+`, `-`, `@` or apostrophe. Gather assigns a new ID when it saves a profile. The browser retains the old ID only for review and reporting.

- Compare the preview count with the source. Row numbers include the header and blank rows. Rows with a missing phone, similar name or missing ID in a partly populated ID column are unchecked. Verify each flagged person before selecting them.

## Review possible duplicates

Gather compares each row with existing profiles and earlier eligible rows. It lists matching IDs or row numbers, the fields involved and a confidence level. Review the strongest match first. Registration and profile edits use the same rules.

| Confidence | Evidence                                                                                                               | Action                                                                                                              |
| ---------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Very high  | Same email, or all three names plus birth date and primary phone                                                       | Use the existing profile or correct the details. Even an administrator cannot override this match.                  |
| High       | Matching or similar first name and surname, plus the same birth date or primary phone                                  | Check both profiles. Register distinct people individually and document the exception.                              |
| Medium     | Shared primary phone, or matching first name and surname without stronger evidence                                     | Check for a shared household number or namesakes. Register distinct people individually and document the exception. |
| Low        | One spelling difference, or the same first name and surname with both different middle names and different birth dates | Check the notice. Select the row manually if correct.                                                               |

The comparison ignores accents, punctuation, case and reversed first and last names. Nigerian numbers beginning with `+234` and `0` can match. Missing values never count as matching evidence. A shared surname alone is insufficient.

Medium and high matches block CSV import for the affected row. In individual registration, an administrator can confirm distinct people and enter a reason of at least eight characters. Gather records the decision in the activity log. Profiles are never merged automatically.

## Review existing profiles

In **Members**, choose **Possible duplicates** from the status filter. Administrators see the strongest match for each profile at medium confidence or higher. Search by name or card number to see the linked profile even if it falls outside the search. Previously approved exceptions can still appear, including relatives who share a phone.

Open both profiles and verify the details with the individuals. If both records belong to one person, open the profile to keep, choose **Merge duplicate** and verify the other card number before confirming. Gather moves attendance and follow-ups to the retained record and retires the other card.

## Save and reconcile

Choose **Import selected**. A server failure stops the batch and preserves earlier successes. Check the directory before retrying because a lost response can hide a successful save. Deselect the failed row to continue with others.

**Download reconciliation CSV before closing.** The dialog holds this report in memory. `member-reconciliation.csv` includes `sourceRow`, `legacyId`, `memberId`, `status` and `notes`. Only `Imported` rows have confirmed new IDs. `Selected` and `Skipped` rows have no confirmed save. Review `Blocked` and `Failed` rows with the administrator. Refresh the directory and upload only corrected unsaved rows.

The `memberId` column contains the permanent card number, for example `COC-4827-KM`. Keep earlier reconciliation files with `CH-` IDs. Gather can still use them to match attendance.

Check a sample before the next batch. Protect the mapping like the original spreadsheet and follow the church’s approved retention policy.
