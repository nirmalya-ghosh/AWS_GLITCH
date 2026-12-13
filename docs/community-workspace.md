# Club Treasury Community Workspace

The community workspace uses Google for identity, Amazon Cognito for federation, API Gateway for signed token validation, Lambda for onboarding and permissions, Amazon SES for the first-time code, DynamoDB for records and atomic approvals, S3 for private receipts, and Vercel for the Next.js frontend.

## Permissions

| Action | Member | Sub-Treasurer | Main Treasurer |
|---|---|---|---|
| Browse group descriptions, request to join or transfer | Yes | Yes | Yes |
| Read and submit own claims | Approved membership | Approved membership where acting as a member | Staff can review all groups |
| Create groups | | Yes, initially manages the group | Yes |
| Review claims, receipts and join requests, remove memberships, manage events | | Assigned groups | All groups |
| Compare budgets and review administrative activity | | Assigned group history and event totals | Club-wide |
| Change another user's role, assign managers, archive groups | | | Yes |

Group membership is separate from the global role. A transfer creates a pending destination request. Approving it removes the source membership and grants the destination membership in one transaction. Joining an additional group preserves existing access. An archived group is available to its management as read-only history. Users retain the role associated with their Cognito subject; a changed verified email triggers another code without creating a second account or role.

The initial Main Treasurer (`CommunityFounderEmail`) is provisioned automatically on `status` once Google confirms the verified deployment founder email (`email_verified=true`), avoiding a self-sent SES OTP. All other accounts verify their email via a 6-digit SES OTP sent from `CommunitySender`. Normal role changes apply to other accounts only, leaving at least one Main Treasurer. Community roles grant no AWS administrative access.

## Data and approval

Club profiles, groups, memberships, requests and administrative activity use the `COMMUNITY#AWS-GLITCH` partition. The challenge partition stores an HMAC of each OTP, a ten-minute expiry, a revision, send limits, and attempt counts. Verification consumes the hash in the transaction that records the verified email. A separate Cognito app client and API authorizer isolate the community from the original demo identities.

Group event keys use the reserved `EVENT#cw-<group ID>-<event ID>` prefix. Each protected operation checks the current verified profile and group authorization. Event writes also condition the transaction on the current club revision, so transfers, archival and revocations invalidate in-flight mutations. Approval updates the claim, remaining balance and decision audit together. Private S3 receipt reads route through the same group-scoped authorization. The original solo events keep their original keys. The public judge practice ledger runs in the browser.

The pilot is a single club. Club metadata and group event lookups use paginated strongly consistent reads. Group dashboard totals and oldest pending items come from the same event ledger.

## Enable Google and SES

1. Choose the initial Main Treasurer's Google email and a sender email or domain you control. Verify the SES sender in Sydney. While the account is in the SES sandbox, also verify every recipient used in a pilot, or obtain SES production access before inviting arbitrary users.
2. Create a Google OAuth **Web application** client. Set its JavaScript origin to `https://<domain-prefix>.auth.ap-southeast-2.amazoncognito.com` and its redirect URI to that origin plus `/oauth2/idpresponse`. The template defaults the prefix to `glitch-treasury-community`; choose another unique prefix if required. The Cognito app redirects back to `https://aws-glitch-treasury.vercel.app/community/`. Google OAuth scopes are OpenID, email and profile.
3. Generate an external CloudFormation template with `node scripts/live-stack.mjs <temporary-path>`. Update `club-treasury-live` in Sydney with `CAPABILITY_IAM`, `EnableCommunity=true`, `Origin=https://aws-glitch-treasury.vercel.app`, `GoogleClientId`, `GoogleClientSecret`, `CommunityDomainPrefix`, `CommunitySender`, `CommunityFounderEmail` and a random `CommunityOtpSecret` of at least 32 characters. Keep secret inputs in secure deployment settings, outside the repo and build logs. Google and OTP secrets belong on AWS only.
4. Set Vercel's public build variables `NEXT_PUBLIC_COMMUNITY_CLIENT_ID` and `NEXT_PUBLIC_COMMUNITY_COGNITO_DOMAIN` from the stack outputs `CommunityClient` and `CommunityDomain`. Deploy the frontend with live-ledger mode enabled.
5. Test with fictional pilot identities. The founder signs in through Google and verifies the delivered OTP. A second account requests Sub-Treasurer; the founder approves it. The Sub-Treasurer creates a group, reviews a member's join request and opens an event. The member submits a claim, then the manager approves it. Sign out and return to check that role and membership persist. Test a second group and an explicit transfer before inviting participants.

For repeatable backend checks, `node scripts/verify-community.cjs` uses AWS credentials and a disposable DynamoDB table. Its fictional identity source and captured mail are test fixtures. They exercise onboarding and real DynamoDB transactions without a live Google account or SES sender. For dependency and frontend checks, run `npm ci`, `npm test`, and build the frontend with the live settings from `vercel.json`.

[Google sign-in with Cognito](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-social-idp-google.html) · [SES production access](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html)

## Fingerprint coverage & Review Desk behavior

- Every receipt uploaded or replaced through the community ledger is fingerprinted server-side using SHA-256 over the raw uploaded bytes (`RECEIPTS#<group>` partition) and stored alongside the claim's `receiptSha256`.
- Exact file matches are detected across all events within the same group even when filenames differ, while strictly isolating other groups.
- Replacing a receipt during clarification atomically removes the superseded `RECEIPTS#` index entry so duplicate warnings always reflect the active receipt.
- Any older claim created before SHA-256 fingerprinting that lacks `receiptSha256` is **not** backfilled automatically and is visibly marked as **Unchecked (legacy receipt)** on the Review Desk.

## Two-minute judge walkthrough (Authenticated `/community/`)

Use fictional accounts and fresh, isolated demo events:

1. **Onboarding & Group Join (`Member` + `Treasurer`)**: Sign in at `/community/` with Google, verify the SES OTP, approve a member's **Technical Events** group join request as the treasurer, and verify the member can now submit a claim.
2. **Duplicate Receipt Warning & Cross-Group Isolation**: Upload the same fictional receipt twice under different filenames (e.g. `original.txt` and `renamed.txt`). Open the **Treasurer Review Desk** to verify the **Exact file match** warning and authorized link, then approve with the required duplicate acknowledgement checkbox and recorded reason. Confirm an unrelated **Cultural Events** Sub-Treasurer receives `403` when attempting to open the Technical Events claim, receipt, or review desk.
3. **Per-Claim Budget Preview & Concurrent ₹2,000 Race**: In a fresh ₹3,000 event with two ₹2,000 pending claims, inspect the Review Desk preview (`₹3,000.00 available. Approving this ₹2,000.00 claim would leave ₹1,000.00.`), race two concurrent approvals, and verify one claim is `Approved`, one remains `Pending`, `₹1,000.00` remains, and only one approval audit entry is written. Retry the approved request and confirm the balance is unchanged (`409` conflict + automatic ledger refresh).
4. **Event Closeout CSV**: Click **Export approved expenses CSV** for the event and confirm it includes only the single approved expense (without private receipt links or bank details) and persists after refreshing the deployed ledger.

## Verified during implementation

- The isolated Sydney DynamoDB test passed code throttling, attempt limits, expiry, re-verification, protected role changes, approval-based joining and transfer, and cross-group authorization across two fictional groups. Its two simultaneous ₹2,000 decisions left one Approved claim, one Pending claim, ₹1,000 remaining and one approval audit record.
- The test uploaded and read a fictional receipt through the group ledger using the existing private Sydney S3 bucket. It also checked that the transferred member could no longer access the source receipt.
- The production-format Next.js build passed. Local Chrome checked the Google authorization URL with a fixture domain, callback, state and PKCE. Existing production Chrome checks confirmed the public practice workflow still works.
- AWS accepted the generated CloudFormation template for validation. The community release awaits a configured Google OAuth client, a verified Sydney SES sender and a configured founder email. SES reported sandbox access, so pilot recipients need verification or SES production access.
