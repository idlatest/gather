# Announcements, birthdays and service reminders

Church and system administrators can open **Messages** while online. Local and demo workspaces always use **Rehearsal only**. Production also starts in rehearsal mode unless the operator configures a gateway. A rehearsal saves the draft, administrator, final text and audience totals. It creates no delivery jobs and cannot turn into a live send.

## Review a message

1. Choose the message type, optional department and one future time within 90 days in Lagos. Birthday greetings match that date. In a non-leap year, 29 February birthdays match 28 February. Service reminders automatically include the selected service name, date and time. Each approval covers one scheduled message.
2. Write up to 480 characters. Use wording suitable for everyone listed. Avoid personal details, prayer requests and pastoral notes. Check the provider’s length limits and cost.
3. Choose **Preview audience**. Review the final text, channel totals, exclusions and individual recipients. **Save rehearsal** records the review. To send through an approved production gateway, preview again, tick the live approval and choose **Schedule live message**.
4. Open **Message history** to check progress. **Cancel waiting deliveries** stops unclaimed work. Requests already in progress cannot be recalled.

Gather checks the current roster at preview, approval and dispatch. Only registered adults with a recorded birth date, data consent, contact permission and usable preferred destination qualify. SMS uses the primary phone, WhatsApp uses its own number and email uses the registered address. There is no fallback to another channel. Shared destinations, visitors, members on leave and departed members are excluded. Resolve permission withdrawals promptly in the profile and the gateway suppression list.

A changed recipient list or edited text requires a fresh preview. Dispatch skips changed profiles, a disabled or demoted approver, changed gateway address, changed or started services, jobs over two hours late and jobs past midnight in Lagos.

## Configure the gateway

The operator must supply a compatible HTTPS gateway or provider adapter. Before enabling it, confirm approved senders, opt-out handling, channel restrictions, rate limits, cost controls and retention. Test against a sandbox with fictional destinations. Use independent credentials for each environment.

Set both keys in the private production environment. Keep them out of source control, browser configuration and logs.

- `GATHER_MESSAGE_URL` is the HTTPS POST endpoint. Omit credentials, query parameters and fragments.
- `GATHER_MESSAGE_TOKEN` is a separate random bearer token of at least 32 characters with no spaces.

For Compose, run `npm run preflight` and recreate the app as described in [deployment](deployment.md). Preflight checks configuration without contacting the gateway. To disable dispatch, remove both values on all replicas and restart. Review and cancel outstanding work before re-enabling, especially after a restore.

## Request and response

Gather sends JSON, a bearer authorization header and an `Idempotency-Key` equal to the delivery ID. Deduplicate requests by this ID before accepting a job. The channel is `Email`, `SMS` or `WhatsApp`. The gateway handles country codes, provider templates, sender identity and response tracking.

```json
{
  "id": "16d684eb-9413-4dd2-881c-9059bff0dc24",
  "channel": "Email",
  "to": "recipient@example.org",
  "text": "Choir practice begins at 5 pm on Friday."
}
```

Each app instance checks the queue every five seconds and claims up to twelve deliveries per pass. Allow for processing time on large lists. The gateway should return a 2xx response after accepting a request. Gather ignores response bodies and refuses redirects.

| Status    | Operator action                                                                                                                           |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Accepted  | Check the provider for final delivery or rejection.                                                                                       |
| Failed    | The gateway returned a non-success response. Inspect the provider reference.                                                              |
| Uncertain | A timeout, interrupted request or abandoned claim left the outcome unknown. Check **View provider references** before any further action. |
| Skipped   | Recheck eligibility, approval and schedule.                                                                                               |
| Cancelled | No further action is needed for these requests.                                                                                           |

Gather times out after eight seconds and marks abandoned claims uncertain after five minutes. Failed and uncertain requests are never replayed automatically. Avoid resending an entire batch to resolve individual failures. History includes the latest 100 batches and all currently pending work. Protect the database and backups because they contain approved text and delivery history.
