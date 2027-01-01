# Member self-service

Open `/member` on the church's Gather site. The sign-in screen redirects to `/#member`. Existing users sign in with their assigned username and password. The membership QR code is only for attendance. It cannot sign anyone in.

## Give an existing member access

A system administrator should verify the person's identity privately, check for an existing account, then create a **Member** account in Administration linked to the correct profile. Give the member their username and temporary password privately. The member sets their own password after signing in. Use this route for shared phones, unavailable gateways and people needing assistance. Follow church safeguarding procedures for children.

### Optional activation by phone

Keep `GATHER_PORTAL_ACTIVATION` off until the production messaging gateway and consent records are ready. Setting it to `true` allows real SMS or WhatsApp delivery through the configured gateway. Activation sends directly to the gateway and may incur charges outside campaign budgets. Configure gateway rate and spend limits first.

Choose **Activate my account**, enter the full membership number and the phone number on file for the preferred channel, then enter the six-digit code and choose a password. Sign in with the membership number. Codes expire in five minutes, have five attempts and can be replaced after 90 seconds. Check the gateway if delivery fails. Gather protects the code with a keyed digest and does not include it in the audit log or campaign history.

An eligible profile needs an adult date of birth, current membership, consent to contact and a unique SMS or WhatsApp destination. A linked account, including a disabled one, prevents activation. The form gives the same response for unmatched numbers. A profile edit during activation invalidates the challenge. Login and password recovery stay separate.

## Optional registration

Set `GATHER_PORTAL_REGISTRATION=true` to enable **Request membership**. Restart the API after changing deployment settings. Both public options default to off and remain off in demo mode. Public submissions and verification attempts are limited by the server's observed IP. A shared proxy can combine many people into one limit. Apply additional client limits at the trusted edge.

Only adults should submit this brief registration. Staff must independently verify identity, age, signature, consent and possible duplicate records. Approval creates a new member without a login or permission for messages. Complete missing information separately. Decline duplicate submissions and update the existing profile after verification.

## Handle requests

- Members can view their card, personal attendance, upcoming services and recent requests. Use profile editing for routine updates and submit one correction per protected field.
- Administrators review pending requests in **Activity log**. Verify a change of phone or email through an independent channel. Changed profiles and replaced cards can make a request stale. Decline an outdated request and ask for a fresh one.
- A lost-card request alone leaves the old card valid. Approving replaces its credential. For urgent cases contact the office immediately. Refresh each offline desk before relying on the change.
- Arrange pastoral contact privately before approving the request. Approval records a decision. It does not send a message or create a pastoral case.
- Attendance corrections use the existing correction review queue. Members cannot change their own attendance directly.
- Decisions are audited. Gather removes submitted details from this queue after review. Approved profile data and standard membership history remain in the register.

## Member notice board

An administrator with messaging permission can open **Messages → Create notice**. Enter a title, plain text and the last visible date in Lagos time. Choose **Review notice** and check that the announcement is appropriate for every member. Keep personal details and care requests off the board.

**Publish notice** posts immediately to the signed-in member portal, even in rehearsal mode. Members see active notices above upcoming services when their workspace refreshes. This sends no SMS, email or WhatsApp messages.

The board holds up to 10 notices for up to 90 days each, including publication day. To correct a notice, expand the active list, choose **Withdraw notice**, confirm and publish a replacement. The activity log records who published or withdrew a notice and its identifier. Expired notices disappear from the portal and the next board change clears their stored text.
