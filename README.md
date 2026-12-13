# AWS GLITCH — Club Treasury

AWS CodeQuest 2026 · Track 6: Club Treasury

Scattered receipts delay club reimbursements and make it hard for treasurers to see how much an event can still spend. Club Treasury will give members one place to submit receipts and track claims, and give treasurers a live view of available budgets and approval history.

## Planned workflow

1. A club member submits a reimbursement claim with a sample receipt.
2. An authorised approver reviews the claim and the remaining event budget.
3. Approval updates the claim, deducts the approved amount and records the decision in one DynamoDB transaction. The approval succeeds only if the claim is still pending and the budget can cover it.
4. The member sees the updated claim status, and the treasurer can see who approved it and when.

**Demo scenario.** Two approvers submit separate ₹2,000 approvals against a ₹3,000 balance at the same time. The expected result is that one claim is approved, the other stays pending and ₹1,000 remains.

## Planned architecture

```mermaid
flowchart TD
    UI[Club Treasury web app] --> Auth[Amazon Cognito]
    UI --> API[Amazon API Gateway]
    API --> Lambda[AWS Lambda]
    Lambda --> DB[Amazon DynamoDB]
    Lambda --> S3[Private Amazon S3 receipt storage]
```

The app will use fictional clubs, users and receipts for the demo. It will record reimbursement decisions without moving money or collecting bank details.

## Project status

This is the initial README for the CodeQuest repository milestone. Application code, local setup commands and demo links will be documented as the prototype is built.
