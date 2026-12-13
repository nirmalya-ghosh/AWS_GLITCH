# Club Treasury — System Architecture & Data Design

## 1. End-to-End AWS Serverless Architecture

```mermaid
flowchart TB
    subgraph Client["Next.js 15 App Router (Dark-Mode Financial Command Center)"]
        UI["UI Views: Budget Center | Claim Wizard | Tracker | Approval Workbench | Bank Vault | Athena Studio"]
        AuthClient["Cognito Hosted UI / Local Persona Switcher"]
    end

    subgraph Edge["Auth & API Edge"]
        Cognito["Amazon Cognito User Pool\nGroups: Member | Treasurer | FacultyApprover"]
        APIGW["Amazon API Gateway (HTTP API)\nJWT Authorizer + Strict CORS + Throttling"]
    end

    subgraph Compute["AWS Lambda (Node.js 20 + TypeScript + Zod + Powertools PII Redaction)"]
        PresignFn["Receipt Presign & SHA-256 Check"]
        ClaimFn["Claims CRUD & Budget Reservation"]
        DecisionFn["Approval Decision Callback (SendTaskSuccess)"]
        VaultFn["Payout Vault Encrypt & Audited Reveal (30s)"]
        ReportFn["Post-Event Spend Report & Athena Runner"]
    end

    subgraph Workflow["Step Functions & AI Auditing"]
        SFN["AWS Step Functions (Standard Workflow)\nHuman-in-the-Loop .waitForTaskToken + 48h SLA"]
        Bedrock["Amazon Bedrock (Converse API)\nMultimodal Receipt Extraction + Executive Summary"]
    end

    subgraph Storage["Storage, Encryption & Analytics"]
        DDB["Amazon DynamoDB (Single-Table)\nTransactWriteItems + Hash-Chained AUDIT#"]
        KMS["AWS KMS CMK\nEnvelope Encryption for PAYOUT_VAULT# & S3 SSE-KMS"]
        S3Receipts["Amazon S3 (receipts)\nPrivate + Presigned PUT/GET (60s)"]
        S3Analytics["Amazon S3 (analytics-reports)\nPartitioned year=.../event_id=.../"]
        GlueAthena["AWS Glue Data Catalog + Amazon Athena"]
    end

    subgraph Notify["Real-Time Alerts & Transactional Email"]
        SNS["Amazon SNS\n75%/90%/100% Budget Burn + SLA + Duplicate Flags"]
        SES["Amazon SES\nStyled HTML Claim & Spend Report Emails"]
    end

    UI -->|HTTPS + JWT| APIGW
    AuthClient -->|OAuth2 / OIDC| Cognito
    Cognito -->|Verify JWT & Groups| APIGW
    UI -->|Direct Presigned PUT/GET| S3Receipts

    APIGW --> PresignFn & ClaimFn & DecisionFn & VaultFn & ReportFn

    ClaimFn -->|StartExecution| SFN
    DecisionFn -->|SendTaskSuccess| SFN

    SFN -->|Invoke| Bedrock
    SFN -->|Notify| SNS & SES
    SFN -->|Atomic Ledger Update| DDB
    SFN -->|Write Approved Partition| S3Analytics

    PresignFn & ClaimFn & DecisionFn & ReportFn --> DDB
    VaultFn -->|GenerateDataKey / Decrypt| KMS
    VaultFn -->|Encrypted Envelope + Audit Entry| DDB
    ReportFn -->|StartQueryExecution / GetQueryResults| GlueAthena
    GlueAthena -->|Scan Partitions| S3Analytics
    ReportFn -->|Store PDF/CSV + Summary| S3Analytics
```

## 2. Step Functions Human-in-the-Loop Workflow

```mermaid
stateDiagram-v2
    [*] --> AnalyzeReceiptWithBedrock
    AnalyzeReceiptWithBedrock --> CheckPolicyAndBudget
    CheckPolicyAndBudget --> RejectPolicyViolation: Duplicate SHA-256 or Hard Policy Block
    CheckPolicyAndBudget --> AwaitTreasurerReview: Valid & Headroom Checked

    AwaitTreasurerReview --> SendSlaReminder: 48h Timeout (States.Timeout)
    SendSlaReminder --> AwaitTreasurerReview: Re-enter Wait Loop

    AwaitTreasurerReview --> HandleTreasurerDecision: SendTaskSuccess
    HandleTreasurerDecision --> AwaitMemberClarification: Decision = REQUEST_INFO
    AwaitMemberClarification --> AwaitTreasurerReview: Member Replies
    HandleTreasurerDecision --> ReleaseBudgetAndReject: Decision = REJECTED
    HandleTreasurerDecision --> CheckTierRouting: Decision = APPROVED

    CheckTierRouting --> AwaitFacultyReview: Amount > Tier1 Threshold OR Over-Budget Override
    CheckTierRouting --> FinalizeApprovedClaim: Tier-1 Within Budget

    AwaitFacultyReview --> SendFacultySlaReminder: 48h Timeout
    SendFacultySlaReminder --> AwaitFacultyReview: Re-enter Wait Loop
    AwaitFacultyReview --> HandleFacultyDecision: SendTaskSuccess
    HandleFacultyDecision --> ReleaseBudgetAndReject: Decision = REJECTED
    HandleFacultyDecision --> AwaitMemberClarification: Decision = REQUEST_INFO
    HandleFacultyDecision --> FinalizeApprovedClaim: Decision = APPROVED

    FinalizeApprovedClaim --> [*]
    ReleaseBudgetAndReject --> [*]
    RejectPolicyViolation --> [*]
```

## 3. DynamoDB Single-Table Design (`ClubTreasuryTable`)

Primary Key: `PK` (String), `SK` (String)
Global Secondary Indexes:
- `GSI1`: `GSI1PK` (String), `GSI1SK` (String) — Reviewer queue by claim status & creation timestamp
- `GSI2`: `GSI2PK` (String), `GSI2SK` (String) — Member personal tracker by submitterId
- `GSI3`: `GSI3PK` (String), `GSI3SK` (String) — Live event rollups & claims by eventId

| Entity | PK | SK | GSI1PK / GSI1SK | GSI2PK / GSI2SK | GSI3PK / GSI3SK | Key Attributes & Guardrails |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Club Config** | `CLUB#<clubId>` | `METADATA` | — | — | — | `name`, `tier1LimitInr`, `auditHeadHash`, `auditSeq` |
| **Event Budget** | `CLUB#<clubId>` | `EVENT#<eventId>` | `EVENT_STATUS#<status>` / `<startDate>` | — | `EVENT#<eventId>` / `METADATA` | `allocatedBudget`, `pendingAmount`, `approvedAmount`, `reimbursedAmount`, `version` (optimistic lock + atomic `TransactWriteItems`) |
| **Reimbursement Claim** | `CLUB#<clubId>` | `CLAIM#<claimId>` | `STATUS#<status>` / `<createdAt>#<claimId>` | `SUBMITTER#<userId>` / `<createdAt>#<claimId>` | `EVENT#<eventId>` / `CLAIM#<createdAt>#<claimId>` | `amount`, `status`, `tier`, `overBudgetFlag`, `receiptKey`, `receiptSha256`, `aiAudit`, `taskToken`, `payoutReference`, `settledAt` (**ZERO raw bank/UPI fields**) |
| **Receipt Hash Guard** | `CLUB#<clubId>` | `RECEIPT_SHA256#<sha256>` | — | — | — | `claimId`, `uploadedBy`, `uploadedAt` — `attribute_not_exists(PK)` blocks duplicate bill uploads |
| **Isolated Payout Vault** | `PAYOUT_VAULT#<userId>` | `PROFILE` | — | — | — | `encryptedPayload` (AES-256-GCM), `encryptedDataKey` (KMS), `iv`, `authTag`, `maskedAccount` (`•••• 4821`), `maskedIfsc`, `maskedUpi` |
| **Immutable Audit Entry** | `AUDIT#<scopeId>` | `SEQ#<zeroPaddedSeq>#<timestamp>` | `AUDIT_GLOBAL#<clubId>` / `<timestamp>#<seq>` | `AUDIT_ACTOR#<actorId>` / `<timestamp>` | `EVENT#<eventId>` / `AUDIT#<timestamp>#<seq>` | `seq`, `timestamp`, `actorId`, `actorRole`, `action`, `previousState`, `newState`, `receiptSha256`, `prevHash`, `entryHash`, `metadata` |
| **Post-Event Spend Report** | `CLUB#<clubId>` | `REPORT#<eventId>#<reportId>` | — | — | `EVENT#<eventId>` / `REPORT#<createdAt>` | `s3Key`, `totalApproved`, `claimCount`, `executiveSummary`, `auditHeadHash`, `generatedBy`, `generatedAt` |

## 4. Non-Negotiable Guardrails Verification

1. **Record Money, Never Move It**: Zero payment-movement SDKs (`stripe`, `razorpay`, bank payout APIs) exist anywhere in dependencies or handlers. Offline settlements are recorded via `POST /claims/:id/payout-record` with an external UTR/reference ID and timestamp.
2. **Hide Bank Details (Strict PII Isolation)**: Payout profiles are stored exclusively under `PAYOUT_VAULT#<userId>` encrypted via KMS envelope encryption (`GenerateDataKey` + AES-256-GCM). Only masked values (`•••• 4821`) are stored in display fields. Standard `GET /claims` and `GET /events` handlers have no KMS decrypt IAM permissions; only `POST /payout-details/reveal` (restricted to `Treasurer`) calls `kms:Decrypt`, logs `PAYOUT_DETAILS_REVEALED` to the hash-chained audit ledger, and returns a 30-second ephemeral view.
3. **Immutable Approval History**: Every state transition atomically appends an `AUDIT#` item chained via `entryHash = SHA256(canonical({ seq, timestamp, scopeId, actorId, actorRole, action, previousState, newState, receiptSha256, prevHash, metadata }))`. Any tampering breaks downstream verification.
