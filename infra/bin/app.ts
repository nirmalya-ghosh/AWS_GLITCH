#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { ClubTreasuryStack } from '../lib/club-treasury-stack.js';

const app = new cdk.App();

new ClubTreasuryStack(app, 'ClubTreasuryStack', {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION ?? 'ap-south-1',
  },
  description:
    'Club Treasury: Serverless Campus Club Financial Ledger, AI Receipt Auditor & HITL Reimbursement Engine',
});
