# Account security and recovery

Use **Account → Security & recovery** while online. Complete any required temporary password change first. These controls are unavailable in the demo.

## Set up your account

1. Select **Set up authenticator** and confirm your current password.
2. Scan the private QR code in a time-based authenticator app or enter the setup key manually. Keep this separate from your membership card. Never send the key or QR image to another person.
3. Within ten minutes, enter the six-digit code and choose **Verify and enable**. Save all eight recovery codes in a private password manager or a locked location separate from the phone.
4. At sign-in, enter your password and a fresh code. Each accepted time step works once. If a code fails, check automatic time settings and wait for the next code.

You can also generate recovery codes without enabling an authenticator. Each code works once. Generating a new set or enabling two-step verification replaces every earlier code. Save the new set before closing the window.

## Restore access

| Situation                                     | Action                                                                                                                                                                                                                                                           |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Forgot your password                          | Select **Forgot password?** Enter your username, one saved recovery code and a new password. Sign in again. Two-step verification stays on and requires a fresh authenticator code or another unused recovery code.                                              |
| Phone temporarily unavailable                 | Sign in with your password, select **Use a recovery code** and enter one unused code. Save a new set before running low.                                                                                                                                         |
| Lost your phone                               | Sign in with your password and an unused recovery code. Select **I lost my authenticator** before submitting. This revokes the old authenticator, remaining recovery codes and other sessions. Immediately enroll your replacement phone and save the new codes. |
| Lost phone, forgotten password, one code left | Keep that code. Ask your system administrator for a temporary password, then use the lost-phone option at sign-in. A password reset with the last code requires a working authenticator when two-step verification is on.                                        |
| No recovery codes                             | Ask a system administrator for a temporary password. You still need your authenticator if two-step verification is on. Gather sends no email or SMS reset links.                                                                                                 |

## Administrator procedure

Verify the person's identity through an established church contact before assigning a temporary password. Deliver it privately. An administrator password reset preserves two-step verification and its unused backup codes. Disabling an account revokes its recovery codes. A password reset alone cannot restore access if both the authenticator and every backup code are lost. Escalate that case to the church's authorized system owner for identity review and account replacement. Keep a second active system administrator enrolled.

Store the original issuer key with protected recovery material. Gather derives an account-specific encryption key from this secret and stores recovery codes as hashes. Restoring an older database can reactivate earlier credentials. Review access and regenerate codes after recovery.

Gather uses the [RFC 6238](https://www.rfc-editor.org/rfc/rfc6238#appendix-B) time-based format with six digits, SHA-1 and 30-second periods. The server accepts one adjacent period on either side for clock drift.
