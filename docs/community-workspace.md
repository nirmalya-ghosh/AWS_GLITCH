# Club Treasury Community Workspace

The community workspace uses Google for identity, Amazon Cognito for federation, API Gateway for signed token validation, Lambda for onboarding and permissions, **Gmail API (`users.messages.send` from `nirmalyaghosh2127@gmail.com`)** for automatic 10-minute email OTP delivery (with Amazon SES only when `CommunityOtpProvider=ses` is explicitly selected, never via silent fallback), DynamoDB for records and atomic approvals, S3 for private receipts, and Vercel for the Next.js frontend.

## Permissions

| Action | Member | Sub-Treasurer | Main Treasurer |
|---|---|---|---|
| Browse group descriptions, request to join or transfer | Yes | Yes | Yes |
| Read and submit own claims | Approved membership | Approved membership where acting as a member | Staff can review all groups |
| Create groups | | Yes, initially manages the group | Yes |
| Review claims, receipts and join requests, remove memberships, manage events | | Assigned groups | All groups |
| Compare budgets and review administrative activity | | Assigned group history and event totals | Club-wide |
| Change another user's role, assign managers, reopen archived groups | | | Yes |
| Archive a group in read-only mode (stops new activity; preserves budgets, claims, receipts & history) | | Assigned groups | All groups |
| Permanently delete a group (empty groups with zero records only) | | Assigned empty groups | All empty groups |

Group membership is separate from the global role. A transfer creates a pending destination request. Approving it removes the source membership and grants the destination membership in one transaction. Joining an additional group preserves existing access. **Archiving a group** is the default way to close a group: it stops all new joins, events, claims, and edits while keeping past budgets, claims, receipts, Closeout CSV, and approval history available in read-only mode to authorised treasurers. **Permanent deletion** is reserved exclusively for empty groups with zero events, claims, receipts, memberships, or requests (`409` otherwise). Users retain the role associated with their Cognito subject; a changed verified email triggers another code without creating a second account or role.

The initial Main Treasurer (`CommunityFounderEmail`, `nirmalyaghosh2127@gmail.com`) is provisioned automatically on `status` once Google confirms the verified deployment founder email (`email_verified=true`), requiring no verification code for founder login. All other accounts verify their email via a 6-digit OTP delivered automatically by **Gmail API** from `nirmalyaghosh2127@gmail.com`, with the destination email masked on screen, explicit delivery states (`sending`, `sent`, `error`), and a 60-second resend countdown. Normal role changes apply to other accounts only, leaving at least one Main Treasurer. Community roles grant no AWS administrative access.

## Data and approval

Club profiles, groups, memberships, requests and administrative activity use the `COMMUNITY#AWS-GLITCH` partition. The challenge partition stores an HMAC of each OTP, a ten-minute expiry, a revision, send limits, and attempt counts. Verification consumes the hash in the transaction that records the verified email. A separate Cognito app client and API authorizer isolate the community from the original demo identities.

Group event keys use the reserved `EVENT#cw-<group ID>-<event ID>` prefix. Each protected operation checks the current verified profile and group authorization. Event writes also condition the transaction on the current club revision, so transfers, archival and revocations invalidate in-flight mutations. Approval updates the claim, remaining balance and decision audit together. Private S3 receipt reads route through the same group-scoped authorization. The original solo events keep their original keys. The public judge practice ledger runs in the browser.

The pilot is a single club. Club metadata and group event lookups use paginated strongly consistent reads. Group dashboard totals and oldest pending items come from the same event ledger.

## Enable Google Sign-In, Dedicated Gmail API OTP, and Explicit SES Option

1. **Club Sign-In OAuth Client (Cognito Federation)**: Used exclusively for Cognito `openid email profile` federation (`https://<domain-prefix>.auth.ap-southeast-2.amazoncognito.com/oauth2/idpresponse`). Club members never grant Gmail permissions.
2. **Dedicated Gmail Sender OAuth Client (`gmail.send` Only)**: Create a separate Google OAuth client in Google Cloud Console with **Gmail API** enabled and `http://127.0.0.1:8765/callback` in Authorized redirect URIs, requesting **only** `https://www.googleapis.com/auth/gmail.send`.
   - **Pilot Consent Screen Limitation**: While the Google Cloud OAuth consent screen is in **Testing** status, only listed Test users (including `nirmalyaghosh2127@gmail.com`) can authorize mail sending, and Google expires **Testing** refresh tokens after **7 days** (re-run `Authorize-GmailOtp.ps1` weekly or publish the app / use Google Workspace Internal to avoid 7-day expiry).
3. **Server-Side Storage in AWS Secrets Manager**: CloudFormation creates `club-treasury-live/gmail-otp` (`AWS::SecretsManager::Secret`, retained across stack updates) and grants Lambda's execution role `secretsmanager:GetSecretValue` strictly on that secret ARN. Run `%LOCALAPPDATA%\ClubTreasuryDemo\Authorize-GmailOtp.ps1` once as `nirmalyaghosh2127@gmail.com` to exchange offline consent for a refresh token and write `{ client_id, client_secret, refresh_token, sender }` directly into AWS Secrets Manager—never into Git, Vercel, CloudFormation parameters, Lambda env vars, or logs.
4. **Explicit Provider Selection (`CommunityOtpProvider`)**: Defaults to `gmail` (no silent fallback to SES if Gmail fails or is unauthorized). Set `CommunityOtpProvider=ses` explicitly only if you intentionally want Amazon SES delivery instead.
5. **Automatic 10-Minute OTP on Google Login**: When an unverified user signs in with Google at `/community/`, the frontend automatically triggers `POST /community/send` (subject: `Your Club Treasury verification code`, plain-text body with 6-digit OTP, 10-minute UTC expiry, and unsolicited-email notice), while preserving the 60s cooldown, 5/hr rate limit, 5-attempt cap, and single-use consumption.

For repeatable backend checks, `node scripts/verify-gmail-otp.cjs` verifies plain-text MIME format, header-injection hardening, AWS Secrets Manager loading, no-SES-fallback guarantees, OAuth revocation/quota errors, rate limits, expiry, and single-use code consumption. `node scripts/verify-community.cjs` tests full DynamoDB transactions + S3 receipts in `ap-southeast-2`.

[Google sign-in with Cognito](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-social-idp-google.html) · [SES production access](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html)

## Fingerprint coverage & Review Desk behavior

- Every receipt uploaded or replaced through the community ledger is fingerprinted server-side using SHA-256 over the raw uploaded bytes (`RECEIPTS#<group>` partition) and stored alongside the claim's `receiptSha256`.
- Exact file matches are detected across all events within the same group even when filenames differ, while strictly isolating other groups.
- Replacing a receipt during clarification atomically removes the superseded `RECEIPTS#` index entry so duplicate warnings always reflect the active receipt.
- Any older claim created before SHA-256 fingerprinting that lacks `receiptSha256` is **not** backfilled automatically and is visibly marked as **Unchecked (legacy receipt)** on the Review Desk.

## Two-minute judge walkthrough (Live Demo `/` + Authenticated `/community/`)

### Shareable Live AWS Demo (`/` — Pre-Seeded & Zero Setup)

- Open the shareable event **`Campus TechFest — Judge Demo`** (`?event=recording-16a9ac8a552c49869c70c3f58c54e012`) or switch to the fresh second event **`Campus TechFest — Fresh Replay`** (`replay-techfest-demo`)—both pre-seeded with ₹3,000.00 available, judge accounts (`treasurer`, `member`, `reviewer-a`, `reviewer-b` with public password `CodeQuest#2026`) already assigned, and two ₹2,000.00 pending claims (**`Mandatory safety permit`** with **`safety-permit-receipt.pdf`** and **`Optional souvenir gifts`** with **`souvenir-gifts-receipt.pdf`**).
- Click **Copy demo link** in the workspace bar to copy a direct link that lands reviewers straight on the **Treasurer Review Desk** (`?event=...&section=review&claim=...`).

### Authenticated Community Workspace (`/community/`)

Use fictional accounts and fresh, isolated demo events:

1. **Onboarding & Group Join (`Member` + `Treasurer`)**: Sign in at `/community/` with Google. The founder (`nirmalyaghosh2127@gmail.com`) is auto-verified; non-founder users see their masked email (`pi***t@gmail.com`), explicit Gmail API OTP delivery status, and a 60-second resend countdown before entering the 6-digit code sent from `nirmalyaghosh2127@gmail.com`. Approve a member's **Technical Events** group join request as the treasurer, and verify the member can now submit a claim.
2. **Duplicate Receipt Warning & Cross-Group Isolation**: Upload **`safety-permit-receipt.pdf`** and then upload the exact same bytes renamed to **`safety-permit-copy.pdf`**. Open the **Treasurer Review Desk** to verify the **Exact file match** warning and authorized link, then approve with the required duplicate acknowledgement checkbox and recorded reason. Confirm an unrelated **Cultural Events** Sub-Treasurer receives `403` when attempting to open the Technical Events claim, receipt, or review desk.
3. **Per-Claim Budget Preview & Concurrent ₹2,000 Race**: In **`Campus TechFest — Judge Demo`** (₹3,000.00 event with **`Mandatory safety permit`** ₹2,000.00 and **`Optional souvenir gifts`** ₹2,000.00), inspect the Review Desk preview (`₹3,000.00 available. Approving this ₹2,000.00 claim would leave ₹1,000.00.`), race two concurrent approvals, and verify one claim is `Approved`, one remains `Pending`, `₹1,000.00` remains, and only one approval audit entry is written. Retry the approved request and confirm the balance is unchanged (`409` conflict + automatic ledger refresh).
4. **Event Closeout CSV & Default Group Archival**: Click **Export approved expenses CSV** for the event and confirm it includes only the single approved expense (`Mandatory safety permit`). Close a non-empty group with **Archive group** (stops new activity while keeping budgets, claims, receipts, and history read-only for treasurers; permanent deletion returns `409` unless the group is empty).

## Verified during implementation

- The isolated Sydney DynamoDB + S3 test suite (`scripts/verify-community.cjs`) passed non-founder OTP throttling, attempt limits, expiry, re-verification, `autoVerifyFounder`, role escalation protection, two-group isolation, transfer, archiving with read-only treasurer access, empty-only permanent deletion (`409` on non-empty, `200` on empty), duplicate SHA-256 detection (`safety-permit-receipt.pdf` vs `safety-permit-copy.pdf`), clarification resubmission (`corrected-receipt.pdf`), and atomic AWS approval with ₹1,000.00 remaining.
- `scripts/verify-gmail-otp.cjs` verified plain-text MIME format, header-injection hardening, Secrets Manager loading (`club-treasury-live/gmail-otp`), zero silent SES fallback when `COMMUNITY_OTP_PROVIDER=gmail`, OAuth revocation/quota errors, masked destination email metadata, cooldown state, and non-founder end-to-end OTP verification.
- Both live demo events (**`Campus TechFest — Judge Demo`** and **`Campus TechFest — Fresh Replay`**) are seeded in DynamoDB + S3 with valid PDF receipts, judge accounts assigned, ₹3,000.00 available, and ₹2,000.00 claims ready for immediate Review Desk inspection.
