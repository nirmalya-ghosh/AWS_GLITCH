export type SandboxRole = "Main Treasurer" | "Sub-Treasurer" | "Member";
export type PersonaId = "treasurer" | "sub-treasurer" | "member";

export type SandboxAccount = {
  sub: string;
  personaId: PersonaId;
  email: string;
  displayName: string;
  department: string;
  bio: string;
  role: SandboxRole;
  roleRequest?: "Sub-Treasurer";
  roleReason?: string;
};

export type SandboxGroup = {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  leadSub: string;
  managers: string[];
  archived: boolean;
  archiveReason?: string;
};

export type SandboxMembership = {
  groupId: string;
  sub: string;
  email: string;
  displayName: string;
  status: "Approved" | "Pending" | "Rejected";
  sourceGroupId?: string;
  reason?: string;
  decidedBy?: string;
  timestamp: string;
};

export type SandboxReceipt = {
  key: string;
  name: string;
  type: string;
  dataBase64: string;
  sha256: string;
};

export type SandboxClaim = {
  id: string;
  groupId: string;
  eventId: string;
  title: string;
  amountPaise: number;
  category: string;
  purpose: string;
  deadline?: string;
  status: "Pending" | "Clarification requested" | "Approved" | "Rejected";
  submitterSub: string;
  submitterName: string;
  submitterEmail: string;
  reason?: string;
  receipt?: SandboxReceipt;
  createdAt: string;
  updatedAt: string;
};

export type SandboxEvent = {
  id: string;
  groupId: string;
  name: string;
  budgetPaise: number;
  remainingPaise: number;
  version: number;
  createdAt: string;
};

export type SandboxAudit = {
  id: string;
  scope: "club" | "group" | "event";
  groupId?: string;
  eventId?: string;
  claimId?: string;
  action: string;
  reason: string;
  actor: string;
  actorRole: SandboxRole;
  timestamp: string;
  affected?: string;
  acknowledgedDuplicate?: boolean;
  matchedClaimIds?: string[];
};

export type SandboxNotice = {
  id: string;
  targetSub: string;
  type:
    | "JOIN_APPROVED"
    | "JOIN_REJECTED"
    | "ROLE_UPDATED"
    | "GROUP_ARCHIVED"
    | "GROUP_DELETED"
    | "MEMBER_REMOVED";
  title: string;
  detail: string;
  groupId?: string;
  timestamp: string;
};

export type SandboxState = {
  mode: "preloaded" | "scratch";
  accounts: SandboxAccount[];
  groups: SandboxGroup[];
  memberships: SandboxMembership[];
  events: SandboxEvent[];
  claims: SandboxClaim[];
  audit: SandboxAudit[];
  notices: SandboxNotice[];
};

export type RankedClaim = {
  id: string;
  eventId: string;
  eventName: string;
  groupId: string;
  title: string;
  amountPaise: number;
  score: number;
  reason: string;
  fund: boolean;
};

export type ReviewPreview = {
  claim: SandboxClaim;
  event: SandboxEvent;
  allocatedPaise: number;
  approvedPaise: number;
  pendingPaise: number;
  availablePaise: number;
  otherPendingPaise: number;
  projectedPaise: number | null;
  eligible: boolean;
  blockingClaim?: { id: string; title: string };
  matches: Array<{
    claimId: string;
    eventId: string;
    eventName: string;
    title: string;
    submittedAt: string;
  }>;
  audit: SandboxAudit[];
};

const STORAGE_KEY = "club-treasury-judge-sandbox-v1";

export const PERSONA_META: Record<
  PersonaId,
  { label: string; username: string; title: string; summary: string }
> = {
  treasurer: {
    label: "Main Treasurer",
    username: "treasurer",
    title: "Founder & Club Overseer",
    summary:
      "Full club-wide oversight: approve Sub-Treasurer requests, create/archive/delete groups, assign leads, review any claim, and export CSV.",
  },
  "sub-treasurer": {
    label: "Sub-Treasurer",
    username: "sub-treasurer",
    title: "Assigned Group Lead",
    summary:
      "Scoped strictly to assigned groups: approve member join requests, create events, inspect SHA-256 duplicates, decide claims, and export group CSV.",
  },
  member: {
    label: "Member",
    username: "member",
    title: "Club Contributor",
    summary:
      "Edit profile, apply for Sub-Treasurer, browse & request group access, upload SHA-256 fingerprinted receipts, and reply to clarifications.",
  },
};

export function createReceiptBase64(text: string): string {
  if (typeof btoa === "function") {
    const utf8 = new TextEncoder().encode(text);
    let binary = "";
    for (const byte of utf8) binary += String.fromCharCode(byte);
    return btoa(binary);
  }
  return Buffer.from(text, "utf8").toString("base64");
}

export async function sha256HexFromBytes(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function sha256FallbackSync(text: string): string {
  // Deterministic non-empty hex fingerprint for seeded static sample receipts
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (
    (h1 >>> 0).toString(16).padStart(8, "0") +
    (h2 >>> 0).toString(16).padStart(8, "0") +
    "d3f4c890a1b2e3456789abcdef0123456789abcdef012345"
  ).slice(0, 64);
}

const PRIORITY_POSITIVE = [
  "safety",
  "mandatory",
  "permit",
  "medical",
  "first aid",
  "fire",
  "security",
  "barrier",
  "lighting",
  "stage",
  "power",
  "sound",
  "water",
  "emergency",
];

const PRIORITY_NEGATIVE = [
  "optional",
  "souvenir",
  "gift",
  "tshirt",
  "swags",
  "merch",
  "banner",
  "decor",
  "poster",
];

export function scoreClaimPriority(claim: SandboxClaim): {
  score: number;
  reason: string;
} {
  const haystack = `${claim.title} ${claim.purpose} ${claim.category}`.toLowerCase();
  let score = 50;
  const reasons: string[] = [];

  for (const kw of PRIORITY_POSITIVE) {
    if (haystack.includes(kw)) {
      score += 12;
      if (reasons.length < 2) reasons.push(`Contains "${kw}"`);
    }
  }
  for (const kw of PRIORITY_NEGATIVE) {
    if (haystack.includes(kw)) {
      score -= 15;
      if (reasons.length < 2) reasons.push(`Optional keyword "${kw}"`);
    }
  }
  if (claim.deadline) {
    const daysLeft = Math.ceil(
      (new Date(claim.deadline).getTime() - Date.now()) / 86_400_000,
    );
    if (daysLeft <= 3) {
      score += 18;
      reasons.push("Urgent deadline");
    } else if (daysLeft <= 10) {
      score += 8;
      reasons.push("Near deadline");
    }
  }
  if (claim.receipt) {
    score += 5;
    reasons.push("Receipt verified");
  }
  score = Math.max(10, Math.min(99, score));
  return {
    score,
    reason: reasons.length ? reasons.join(" · ") : "Standard operational claim",
  };
}

export function rankEventClaims(
  event: SandboxEvent,
  claims: SandboxClaim[],
): RankedClaim[] {
  const unresolved = claims.filter(
    (c) => c.eventId === event.id && c.status === "Pending",
  );
  const scored = unresolved
    .map((c) => {
      const { score, reason } = scoreClaimPriority(c);
      return { claim: c, score, reason };
    })
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.claim.createdAt.localeCompare(b.claim.createdAt) ||
        a.claim.id.localeCompare(b.claim.id),
    );

  let pool = event.remainingPaise;
  return scored.map(({ claim, score, reason }) => {
    const fund = pool >= claim.amountPaise;
    if (fund) pool -= claim.amountPaise;
    return {
      id: claim.id,
      eventId: event.id,
      eventName: event.name,
      groupId: event.groupId,
      title: claim.title,
      amountPaise: claim.amountPaise,
      score,
      reason,
      fund,
    };
  });
}

export function createInitialSandboxState(
  mode: "preloaded" | "scratch" = "preloaded",
): SandboxState {
  const now = Date.now();
  const iso = (offsetMinutes: number) =>
    new Date(now + offsetMinutes * 60_000).toISOString();

  const baseAccounts: SandboxAccount[] = [
    {
      sub: "acc-treasurer",
      personaId: "treasurer",
      email: "founder@clubtreasury.demo",
      displayName: "Alex Rivera",
      department: "Student Council · Finance Lead",
      bio: "Main Treasurer overseeing campus club groups, audits, and allocations.",
      role: "Main Treasurer",
    },
    {
      sub: "acc-sub-treasurer",
      personaId: "sub-treasurer",
      email: "priya.nair@clubtreasury.demo",
      displayName: "Priya Nair",
      department: "Technical Council · Lead",
      bio: "Sub-Treasurer assigned to Technical Events.",
      role: "Sub-Treasurer",
    },
    {
      sub: "acc-member",
      personaId: "member",
      email: "aarav.mehta@clubtreasury.demo",
      displayName: "Aarav Mehta",
      department: "Computer Science · Year 3",
      bio: "Logistics & Event Operations Volunteer.",
      role: "Member",
    },
  ];

  if (mode === "scratch") {
    return {
      mode: "scratch",
      accounts: baseAccounts,
      groups: [],
      memberships: [],
      events: [],
      claims: [],
      audit: [
        {
          id: "aud-init",
          scope: "club",
          action: "Sandbox initialized",
          reason:
            "Started clean from scratch. Create a group as Main Treasurer, then switch personas to test every step.",
          actor: "founder@clubtreasury.demo",
          actorRole: "Main Treasurer",
          timestamp: iso(-1),
        },
      ],
      notices: [],
    };
  }

  const sharedReceiptText =
    "CAMPUS HARDWARE & SAFETY SUPPLY\nInvoice #: INV-2026-4402\nItem: Safety Helmet & Barricade Tape Kit\nTotal Paid: INR 2,000.00\nGSTIN: 29ABCDE1234F1Z5";
  const sharedHash = sha256FallbackSync(sharedReceiptText);
  const souvenirReceiptText =
    "CAMPUS MERCH PRINTING STUDIO\nInvoice #: INV-2026-8819\nItem: Custom Souvenir Mugs (Batch A)\nTotal Paid: INR 2,000.00";
  const souvenirHash = sha256FallbackSync(souvenirReceiptText);
  const acousticReceiptText =
    "STAGE & SOUND RENTALS\nInvoice #: INV-2026-9910\nItem: Wireless Microphone Receiver Deposit\nTotal Paid: INR 1,800.00";
  const acousticHash = sha256FallbackSync(acousticReceiptText);

  const accounts: SandboxAccount[] = [
    ...baseAccounts,
    {
      sub: "acc-sneha",
      personaId: "member",
      email: "sneha.iyer@clubtreasury.demo",
      displayName: "Sneha Iyer",
      department: "Cultural & Arts Society",
      bio: "Applying to lead Cultural Events finances.",
      role: "Member",
      roleRequest: "Sub-Treasurer",
      roleReason: "Elected Cultural Society Co-Treasurer for Spring 2026.",
    },
  ];

  const groups: SandboxGroup[] = [
    {
      id: "grp-tech",
      name: "Technical Events",
      description:
        "Robotics, hackathons, hardware workshops, and campus engineering summits.",
      createdAt: iso(-240),
      leadSub: "acc-sub-treasurer",
      managers: ["acc-treasurer", "acc-sub-treasurer"],
      archived: false,
    },
    {
      id: "grp-cultural",
      name: "Cultural Events",
      description:
        "Annual fest, performing arts, acoustic nights, and literary events.",
      createdAt: iso(-210),
      leadSub: "acc-treasurer",
      managers: ["acc-treasurer"],
      archived: false,
    },
  ];

  const memberships: SandboxMembership[] = [
    {
      groupId: "grp-tech",
      sub: "acc-member",
      email: "aarav.mehta@clubtreasury.demo",
      displayName: "Aarav Mehta",
      status: "Approved",
      reason: "Approved Technical Events volunteer",
      decidedBy: "priya.nair@clubtreasury.demo",
      timestamp: iso(-180),
    },
    {
      groupId: "grp-cultural",
      sub: "acc-member",
      email: "aarav.mehta@clubtreasury.demo",
      displayName: "Aarav Mehta",
      status: "Pending",
      timestamp: iso(-28),
    },
  ];

  const events: SandboxEvent[] = [
    {
      id: "evt-techfest",
      groupId: "grp-tech",
      name: "Campus TechFest — Judge Demo",
      budgetPaise: 500000,
      remainingPaise: 300000,
      version: 2,
      createdAt: iso(-160),
    },
    {
      id: "evt-robotics",
      groupId: "grp-tech",
      name: "Hardware Safety Workshop",
      budgetPaise: 200000,
      remainingPaise: 200000,
      version: 1,
      createdAt: iso(-130),
    },
    {
      id: "evt-cultural-night",
      groupId: "grp-cultural",
      name: "Spring Acoustic Night",
      budgetPaise: 400000,
      remainingPaise: 400000,
      version: 1,
      createdAt: iso(-120),
    },
  ];

  const claims: SandboxClaim[] = [
    {
      id: "clm-safety",
      groupId: "grp-tech",
      eventId: "evt-techfest",
      title: "Mandatory safety permit & barricade kit",
      amountPaise: 200000,
      category: "Supplies",
      purpose: "Required fire-aisle barrier tape and safety helmets for demo booths",
      deadline: new Date(now + 2 * 86_400_000).toISOString().slice(0, 10),
      status: "Pending",
      submitterSub: "acc-member",
      submitterName: "Aarav Mehta",
      submitterEmail: "aarav.mehta@clubtreasury.demo",
      receipt: {
        key: "receipt-safety-kit.txt",
        name: "safety-kit-invoice.txt",
        type: "text/plain",
        dataBase64: createReceiptBase64(sharedReceiptText),
        sha256: sharedHash,
      },
      createdAt: iso(-95),
      updatedAt: iso(-95),
    },
    {
      id: "clm-souvenir",
      groupId: "grp-tech",
      eventId: "evt-techfest",
      title: "Optional souvenir welcome mugs",
      amountPaise: 200000,
      category: "Other",
      purpose: "Optional promotional merchandise for VIP table",
      status: "Pending",
      submitterSub: "acc-member",
      submitterName: "Aarav Mehta",
      submitterEmail: "aarav.mehta@clubtreasury.demo",
      receipt: {
        key: "receipt-mugs.txt",
        name: "souvenir-mugs-bill.txt",
        type: "text/plain",
        dataBase64: createReceiptBase64(souvenirReceiptText),
        sha256: souvenirHash,
      },
      createdAt: iso(-70),
      updatedAt: iso(-70),
    },
    {
      id: "clm-stage-approved",
      groupId: "grp-tech",
      eventId: "evt-techfest",
      title: "Stage power distribution cable rental",
      amountPaise: 200000,
      category: "Venue",
      purpose: "Approved heavy-duty electrical cabling for hackathon stage",
      status: "Approved",
      submitterSub: "acc-member",
      submitterName: "Aarav Mehta",
      submitterEmail: "aarav.mehta@clubtreasury.demo",
      reason: "Verified vendor invoice and essential venue infrastructure",
      createdAt: iso(-150),
      updatedAt: iso(-140),
    },
    {
      id: "clm-dup-workshop",
      groupId: "grp-tech",
      eventId: "evt-robotics",
      title: "Workshop protective gear (renamed duplicate bill)",
      amountPaise: 200000,
      category: "Supplies",
      purpose: "Submitted across events in the same group with same receipt bytes",
      status: "Pending",
      submitterSub: "acc-member",
      submitterName: "Aarav Mehta",
      submitterEmail: "aarav.mehta@clubtreasury.demo",
      receipt: {
        key: "receipt-renamed-copy.txt",
        name: "workshop-gear-renamed.txt",
        type: "text/plain",
        dataBase64: createReceiptBase64(sharedReceiptText),
        sha256: sharedHash,
      },
      createdAt: iso(-42),
      updatedAt: iso(-42),
    },
    {
      id: "clm-cultural-clarify",
      groupId: "grp-cultural",
      eventId: "evt-cultural-night",
      title: "Stage mic receiver deposit",
      amountPaise: 180000,
      category: "Venue",
      purpose: "Audio equipment rental deposit",
      status: "Clarification requested",
      submitterSub: "acc-member",
      submitterName: "Aarav Mehta",
      submitterEmail: "aarav.mehta@clubtreasury.demo",
      reason: "Please confirm exact return date and whether refundable deposit applies.",
      receipt: {
        key: "receipt-audio.txt",
        name: "audio-rental-slip.txt",
        type: "text/plain",
        dataBase64: createReceiptBase64(acousticReceiptText),
        sha256: acousticHash,
      },
      createdAt: iso(-55),
      updatedAt: iso(-20),
    },
  ];

  const audit: SandboxAudit[] = [
    {
      id: "aud-1",
      scope: "group",
      groupId: "grp-tech",
      action: "Group created",
      reason: "Technical Events group created with Priya Nair as Lead Sub-Treasurer.",
      actor: "founder@clubtreasury.demo",
      actorRole: "Main Treasurer",
      timestamp: iso(-240),
    },
    {
      id: "aud-2",
      scope: "event",
      groupId: "grp-tech",
      eventId: "evt-techfest",
      action: "Event created",
      reason: "Allocated INR 5,000.00 initial budget for Campus TechFest — Judge Demo.",
      actor: "priya.nair@clubtreasury.demo",
      actorRole: "Sub-Treasurer",
      timestamp: iso(-160),
    },
    {
      id: "aud-3",
      scope: "event",
      groupId: "grp-tech",
      eventId: "evt-techfest",
      claimId: "clm-stage-approved",
      action: "Approved",
      reason: "Verified vendor invoice and essential venue infrastructure",
      actor: "priya.nair@clubtreasury.demo",
      actorRole: "Sub-Treasurer",
      timestamp: iso(-140),
    },
    {
      id: "aud-4",
      scope: "event",
      groupId: "grp-cultural",
      eventId: "evt-cultural-night",
      claimId: "clm-cultural-clarify",
      action: "Clarification requested",
      reason: "Please confirm exact return date and whether refundable deposit applies.",
      actor: "founder@clubtreasury.demo",
      actorRole: "Main Treasurer",
      timestamp: iso(-20),
    },
  ];

  return {
    mode: "preloaded",
    accounts,
    groups,
    memberships,
    events,
    claims,
    audit,
    notices: [],
  };
}

export function loadSandboxState(): SandboxState {
  if (typeof window === "undefined") return createInitialSandboxState("preloaded");
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialSandboxState("preloaded");
    const parsed = JSON.parse(raw) as SandboxState;
    if (!Array.isArray(parsed.accounts) || !Array.isArray(parsed.groups)) {
      return createInitialSandboxState("preloaded");
    }
    return parsed;
  } catch {
    return createInitialSandboxState("preloaded");
  }
}

export function saveSandboxState(state: SandboxState) {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota exceptions inside private browsing sandboxes
  }
}

export function canManageGroup(
  account: SandboxAccount,
  group: SandboxGroup | undefined,
): boolean {
  if (!group) return false;
  if (account.role === "Main Treasurer") return true;
  if (account.role === "Sub-Treasurer") {
    return group.managers.includes(account.sub) || group.leadSub === account.sub;
  }
  return false;
}

export function canViewGroup(
  state: SandboxState,
  account: SandboxAccount,
  group: SandboxGroup | undefined,
): boolean {
  if (!group) return false;
  if (canManageGroup(account, group)) return true;
  return state.memberships.some(
    (m) =>
      m.groupId === group.id &&
      m.sub === account.sub &&
      m.status === "Approved",
  );
}

export function buildReviewPreview(
  state: SandboxState,
  account: SandboxAccount,
  claimId: string,
): ReviewPreview | null {
  const claim = state.claims.find((c) => c.id === claimId);
  if (!claim) return null;
  const group = state.groups.find((g) => g.id === claim.groupId);
  const event = state.events.find((e) => e.id === claim.eventId);
  if (!group || !event || !canManageGroup(account, group)) return null;

  const eventClaims = state.claims.filter((c) => c.eventId === event.id);
  const approvedPaise = eventClaims
    .filter((c) => c.status === "Approved")
    .reduce((sum, c) => sum + c.amountPaise, 0);
  const pendingPaise = eventClaims
    .filter((c) => c.status === "Pending" || c.status === "Clarification requested")
    .reduce((sum, c) => sum + c.amountPaise, 0);
  const otherPendingPaise = eventClaims
    .filter(
      (c) =>
        c.id !== claim.id &&
        (c.status === "Pending" || c.status === "Clarification requested"),
    )
    .reduce((sum, c) => sum + c.amountPaise, 0);

  const ranked = rankEventClaims(event, eventClaims);
  const topFund = ranked.find((r) => r.fund);
  const eligible =
    claim.status === "Pending" &&
    Boolean(topFund && topFund.id === claim.id) &&
    event.remainingPaise >= claim.amountPaise;

  const blockingClaim =
    claim.status === "Pending" && topFund && topFund.id !== claim.id
      ? { id: topFund.id, title: topFund.title }
      : undefined;

  const matches = claim.receipt?.sha256
    ? state.claims
        .filter(
          (other) =>
            other.id !== claim.id &&
            other.groupId === claim.groupId &&
            other.receipt?.sha256 === claim.receipt?.sha256,
        )
        .map((other) => ({
          claimId: other.id,
          eventId: other.eventId,
          eventName:
            state.events.find((e) => e.id === other.eventId)?.name || "Event",
          title: other.title,
          submittedAt: other.createdAt,
        }))
    : [];

  return {
    claim,
    event,
    allocatedPaise: event.budgetPaise,
    approvedPaise,
    pendingPaise,
    availablePaise: event.remainingPaise,
    otherPendingPaise,
    projectedPaise:
      claim.status === "Pending"
        ? event.remainingPaise - claim.amountPaise
        : null,
    eligible,
    blockingClaim,
    matches,
    audit: state.audit.filter((a) => a.claimId === claim.id),
  };
}

export function generateCloseoutCsv(
  state: SandboxState,
  event: SandboxEvent,
): string {
  const esc = (raw: string) => {
    const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const approved = state.claims.filter(
    (c) => c.eventId === event.id && c.status === "Approved",
  );
  const header = [
    "Event",
    "Claim",
    "Category",
    "Submitter",
    "Amount (INR)",
    "Approved By",
    "Decision Timestamp (UTC)",
    "Review Note",
  ]
    .map(esc)
    .join(",");

  const rows = approved.map((c) => {
    const approvalAudit = [...state.audit]
      .reverse()
      .find((a) => a.claimId === c.id && a.action === "Approved");
    return [
      event.name,
      c.title,
      c.category,
      c.submitterName,
      (c.amountPaise / 100).toFixed(2),
      approvalAudit?.actor || "Treasurer",
      approvalAudit?.timestamp || c.updatedAt,
      c.reason || "Approved",
    ]
      .map(esc)
      .join(",");
  });

  const totalPaise = approved.reduce((s, c) => s + c.amountPaise, 0);
  const footer = [
    "TOTAL APPROVED",
    `${approved.length} claim(s)`,
    "",
    "",
    (totalPaise / 100).toFixed(2),
    "",
    new Date().toISOString(),
    `Remaining: ${(event.remainingPaise / 100).toFixed(2)}`,
  ]
    .map(esc)
    .join(",");

  return [header, ...rows, footer].join("\r\n");
}
