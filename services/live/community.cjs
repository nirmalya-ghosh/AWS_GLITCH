const {
  randomUUID,
  randomInt,
  createHmac,
  timingSafeEqual,
} = require("node:crypto");
const {
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
} = require("@aws-sdk/lib-dynamodb");
const CLUB = "COMMUNITY#AWS-GLITCH";
const roles = ["Member", "Sub-Treasurer", "Main Treasurer"];
const groupKey = (id) => "GROUP#" + id;
const memberKey = (group, sub) => "MEMBERSHIP#" + group + "#" + sub;
const validId = (id) => typeof id === "string" && /^[\w-]{1,100}$/.test(id);
const emailAddress = (value) =>
  String(value || "")
    .trim()
    .toLowerCase();
const maskEmailAddress = (value) => {
  const clean = emailAddress(value);
  const at = clean.indexOf("@");
  if (at <= 0) return "***";
  const local = clean.slice(0, at);
  const domain = clean.slice(at + 1);
  const prefix = local.length >= 2 ? local.slice(0, 2) : local.slice(0, 1);
  const suffix = local.length >= 5 ? local.slice(-1) : "";
  return `${prefix}***${suffix}@${domain}`;
};

function createCommunity({
  db,
  TableName,
  sendCode,
  otpSecret,
  founderEmail,
  autoVerifyFounder = false,
  hasGroupRecords,
  namespace = CLUB,
  clock = Date.now,
}) {
  const key = (SK) => ({ PK: namespace, SK });
  const get = async (Key) =>
    (await db.send(new GetCommand({ TableName, Key, ConsistentRead: true })))
      .Item;
  const transaction = (TransactItems) =>
    db.send(new TransactWriteCommand({ TransactItems }));
  const fail = (status, message) => {
    throw Object.assign(new Error(message), { status });
  };
  const stamp = () => new Date(clock()).toISOString();
  const put = (Item, old) => ({
    Put: {
      TableName,
      Item,
      ConditionExpression:
        old === undefined ? "attribute_not_exists(SK)" : "#revision=:old",
      ...(old === undefined
        ? {}
        : {
            ExpressionAttributeNames: { "#revision": "revision" },
            ExpressionAttributeValues: { ":old": old },
          }),
    },
  });
  const del = (Key) => ({ Delete: { TableName, Key } });
  const guard = (revision) => ({
    ConditionCheck: {
      TableName,
      Key: key("REVISION"),
      ConditionExpression: revision
        ? "revision=:r"
        : "attribute_not_exists(SK)",
      ...(revision ? { ExpressionAttributeValues: { ":r": revision } } : {}),
    },
  });
  const audit = (actor, action, group, affected) =>
    put({
      ...key("HISTORY#" + randomUUID()),
      actor,
      action,
      group,
      affected,
      timestamp: stamp(),
    });
  async function records() {
    const start = (await get(key("REVISION")))?.revision || 0;
    const list = [];
    let cursor;
    do {
      const result = await db.send(
        new QueryCommand({
          TableName,
          KeyConditionExpression: "PK=:pk",
          ExpressionAttributeValues: { ":pk": namespace },
          ConsistentRead: true,
          ExclusiveStartKey: cursor,
        }),
      );
      list.push(...result.Items);
      cursor = result.LastEvaluatedKey;
    } while (cursor);
    if (start !== ((await get(key("REVISION")))?.revision || 0))
      fail(409, "Club changed. Refresh and try again.");
    return { revision: start, rows: new Map(list.map((row) => [row.SK, row])) };
  }
  async function save(snapshot, ...changes) {
    const rev = snapshot.revision;
    await transaction([
      put({ ...key("REVISION"), revision: rev + 1 }, rev || undefined),
      ...changes,
    ]);
  }
  const text = (value, max = 100) => {
    if (typeof value !== "string" || !value.trim() || value.length > max)
      fail(400, "Enter valid text");
    return value.trim();
  };
  const optionalText = (value, max = 300) => {
    if (value === undefined || value === null || value === "") return "";
    if (typeof value !== "string" || value.length > max)
      fail(400, "Text exceeds " + max + " characters");
    return value.trim();
  };
  const notice = (sub, type, title, detail, groupId = "") => {
    const id = randomUUID();
    return put({
      ...key("NOTICE#" + sub + "#" + id),
      id,
      sub,
      type,
      title,
      detail,
      groupId,
      timestamp: stamp(),
    });
  };
  const digest = (sub, email, nonce, code) =>
    createHmac("sha256", otpSecret)
      .update(JSON.stringify([sub, email, nonce, code]))
      .digest("hex");
  function auth(identity) {
    if (
      !validId(identity.sub) ||
      !identity.verified ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identity.email)
    )
      fail(403, "A verified Google email is required");
    return { sub: identity.sub, email: emailAddress(identity.email) };
  }
  async function onboard(op, snapshot, user, profile, body) {
    if (!otpSecret || otpSecret.length < 32 || !sendCode)
      fail(503, "Email verification is awaiting configuration");
    if (profile?.email === user.email) return { verified: true };
    const otpKey = { PK: namespace + "#OTP", SK: user.sub };
    const challenge = await get(otpKey),
      now = clock(),
      previous = challenge?.revision,
      revision = (previous || 0) + 1;
    if (op === "send") {
      if (challenge && challenge.sentAt + 60_000 > now)
        fail(429, "Wait one minute before requesting another code");
      const window =
        challenge && challenge.window + 3_600_000 > now
          ? challenge.window
          : now;
      const sends = window === challenge?.window ? challenge.sends + 1 : 1;
      if (sends > 5) fail(429, "Too many codes requested. Try again later.");
      const otp = String(randomInt(0, 1_000_000)).padStart(6, "0"),
        nonce = randomUUID(),
        expires = now + 600_000,
        expiresAt = new Date(expires).toISOString();
      try {
        await sendCode(user.email, otp, { expiresAt, expiresInMinutes: 10 });
      } catch (err) {
        try {
          await transaction([
            put(
              {
                ...otpKey,
                revision,
                email: user.email,
                sentAt: challenge?.sentAt || 0,
                window,
                sends,
              },
              previous,
            ),
          ]);
        } catch {}
        if (err && err.status) throw err;
        fail(503, "Could not deliver a code. Try again in one minute.");
      }
      await transaction([
        put(
          {
            ...otpKey,
            revision,
            nonce,
            email: user.email,
            sentAt: now,
            expires,
            window,
            sends,
            attempts: 0,
            hash: digest(user.sub, user.email, nonce, otp),
          },
          previous,
        ),
      ]);
      return {
        sent: true,
        expiresAt,
        cooldownSeconds: 60,
        maskedEmail: maskEmailAddress(user.email),
      };
    }
    if (
      !challenge?.hash ||
      challenge.email !== user.email ||
      challenge.expires <= now ||
      challenge.attempts >= 5
    )
      fail(400, "Code expired or locked. Request a new code.");
    const hash = digest(
      user.sub,
      user.email,
      challenge.nonce,
      String(body.code || ""),
    );
    if (
      !timingSafeEqual(
        Buffer.from(hash, "hex"),
        Buffer.from(challenge.hash, "hex"),
      )
    ) {
      await transaction([
        put(
          { ...challenge, revision, attempts: challenge.attempts + 1 },
          previous,
        ),
      ]);
      fail(400, "Incorrect code");
    }
    const changes = [
      put(
        {
          ...otpKey,
          revision,
          sentAt: challenge.sentAt,
          window: challenge.window,
          sends: challenge.sends,
        },
        previous,
      ),
    ];
    const account = {
      ...key("USER#" + user.sub),
      sub: user.sub,
      email: user.email,
      verifiedAt: stamp(),
      role: profile?.role || null,
      roleRequest: profile?.roleRequest || null,
    };
    if (
      !profile &&
      emailAddress(founderEmail) === user.email &&
      !snapshot.rows.has("FOUNDER")
    ) {
      account.role = "Main Treasurer";
      changes.push(
        put({ ...key("FOUNDER"), sub: user.sub }),
        audit("deployment", "Initial Main Treasurer provisioned", "", user.sub),
      );
    }
    await save(snapshot, { Put: { TableName, Item: account } }, ...changes);
    return { verified: true };
  }
  function access(
    snapshot,
    user,
    groupId,
    { write = false, manage = false } = {},
  ) {
    const { rows } = snapshot,
      profile = rows.get("USER#" + user.sub);
    if (profile?.email !== user.email || !profile.role)
      fail(403, "Complete onboarding first");
    const group = rows.get(groupKey(groupId));
    if (!group) fail(404, "Group unavailable");
    const manager =
      profile.role === "Main Treasurer" ||
      (profile.role === "Sub-Treasurer" && group.managers.includes(user.sub));
    if (!manager && (!rows.has(memberKey(groupId, user.sub)) || manage))
      fail(403, "Group access required");
    if (group.archived && (write || !manager))
      fail(403, "This group is archived");
    return { group, manager, profile, guard: guard(snapshot.revision) };
  }
  async function handle(op, identity, body = {}, args = {}) {
    const user = auth(identity),
      snapshot = await records(),
      { rows } = snapshot;
    const isFounderEmail =
      Boolean(founderEmail) && emailAddress(founderEmail) === user.email;
    let profile = rows.get("USER#" + user.sub),
      verified = profile?.email === user.email;
    if (op === "send" || op === "verify")
      return onboard(op, snapshot, user, profile, body);
    if (op === "status") {
      if (!verified && autoVerifyFounder && isFounderEmail) {
        const account = {
          ...key("USER#" + user.sub),
          sub: user.sub,
          email: user.email,
          verifiedAt: stamp(),
          role: profile?.role || null,
          roleRequest: profile?.roleRequest || null,
        };
        const extraFounder = [];
        if (!profile && !rows.has("FOUNDER")) {
          account.role = "Main Treasurer";
          extraFounder.push(
            put({ ...key("FOUNDER"), sub: user.sub }),
            audit(
              "deployment",
              "Initial Main Treasurer provisioned",
              "",
              user.sub,
            ),
          );
        }
        await save(
          snapshot,
          { Put: { TableName, Item: account } },
          ...extraFounder,
        );
        const refreshed = await records();
        rows.clear();
        for (const [k, v] of refreshed.rows) rows.set(k, v);
        profile = rows.get("USER#" + user.sub);
        verified = profile?.email === user.email;
      }
      if (!verified) {
        const otpKey = { PK: namespace + "#OTP", SK: user.sub };
        const challenge = await get(otpKey);
        const now = clock();
        const otpCooldownSeconds = challenge?.sentAt
          ? Math.max(0, Math.ceil((challenge.sentAt + 60_000 - now) / 1000))
          : 0;
        const hasActiveCode = Boolean(
          challenge?.hash &&
            challenge.email === user.email &&
            challenge.expires > now &&
            (challenge.attempts || 0) < 5,
        );
        return {
          verified: false,
          email: user.email,
          maskedEmail: maskEmailAddress(user.email),
          otpCooldownSeconds,
          hasActiveCode,
          otpExpiresAt: hasActiveCode
            ? new Date(challenge.expires).toISOString()
            : null,
        };
      }
      const leadFor = (group) => {
        const list = Array.isArray(group.managers) ? group.managers : [];
        const preferred =
          (group.leadSub && list.includes(group.leadSub) && group.leadSub) ||
          list.find((id) => rows.get("USER#" + id)?.role === "Sub-Treasurer") ||
          list[0];
        if (!preferred) return null;
        const u = rows.get("USER#" + preferred);
        return {
          sub: preferred,
          label: u?.displayName || u?.email || preferred,
          role: u?.role || null,
        };
      };
      const groups = [...rows.values()]
        .filter((r) => r.SK.startsWith("GROUP#"))
        .map((group) => {
          const manager =
            profile.role === "Main Treasurer" ||
            (profile.role === "Sub-Treasurer" &&
              group.managers.includes(user.sub));
          const joined = rows.has(memberKey(group.id, user.sub));
          const allowed = manager || (!group.archived && joined);
          return {
            id: group.id,
            name: group.name,
            description: group.description,
            archived: group.archived,
            archivedAt: group.archivedAt || "",
            archiveReason: group.archiveReason || "",
            allowed,
            manager,
            leadManager: leadFor(group),
            ...(manager ? { managers: group.managers } : {}),
          };
        })
        .filter((g) => !g.archived || g.manager);
      const requests = [...rows.values()]
        .filter(
          (r) =>
            r.SK.startsWith("REQUEST#") &&
            (r.sub === user.sub ||
              groups.some((g) => g.id === r.group && g.manager)),
        )
        .map((r) => ({
          ...r,
          ...(r.decidedBy
            ? {
                decidedByEmail:
                  rows.get("USER#" + r.decidedBy)?.email || r.decidedBy,
              }
            : {}),
        }));
      const admin = profile.role === "Main Treasurer";
      const relevant = admin
        ? [...rows.values()].filter((r) => r.SK.startsWith("USER#"))
        : [];
      return {
        verified: true,
        email: user.email,
        sub: user.sub,
        displayName: profile.displayName || "",
        department: profile.department || "",
        bio: profile.bio || "",
        role: profile.role,
        roleRequest: profile.roleRequest,
        roleReason: profile.roleReason || "",
        groups,
        requests,
        notices: [...rows.values()]
          .filter((r) => r.SK.startsWith("NOTICE#" + user.sub + "#"))
          .sort((a, b) => b.timestamp.localeCompare(a.timestamp)),
        history: admin
          ? [...rows.values()]
              .filter((r) => r.SK.startsWith("HISTORY#"))
              .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
          : [],
        accounts: relevant.map(
          ({
            sub,
            email,
            displayName,
            department,
            bio,
            role,
            roleRequest,
            roleReason,
          }) => ({
            sub,
            email,
            displayName: displayName || "",
            department: department || "",
            bio: bio || "",
            role,
            roleRequest,
            roleReason: roleReason || "",
          }),
        ),
      };
    }
    if (!verified) fail(403, "Verify your email first");
    const main = profile.role === "Main Treasurer",
      staff = main || profile.role === "Sub-Treasurer";
    const groupId = args.group || body.group;
    if (op === "role") {
      if (profile.role || profile.roleRequest)
        fail(409, "Your role selection is already saved");
      if (!roles.includes(body.role)) fail(400, "Choose a role");
      const account = {
        ...profile,
        role: body.role === "Member" ? "Member" : null,
        roleRequest: body.role === "Member" ? null : body.role,
      };
      await save(
        snapshot,
        { Put: { TableName, Item: account } },
        audit(user.sub, "Role selected: " + body.role, "", user.sub),
      );
    } else if (op === "update-profile") {
      const displayName = text(body.displayName, 100);
      const department = optionalText(body.department, 120);
      const bio = optionalText(body.bio, 300);
      await save(
        snapshot,
        {
          Put: {
            TableName,
            Item: {
              ...profile,
              displayName,
              department,
              bio,
              updatedAt: stamp(),
            },
          },
        },
        audit(user.sub, "Profile updated", "", user.sub),
      );
    } else if (op === "request-role") {
      if (profile.role !== "Member")
        fail(409, "Only Member accounts can apply for Sub-Treasurer");
      if (profile.roleRequest === "Sub-Treasurer")
        fail(409, "Your Sub-Treasurer application is already pending review");
      const roleReason =
        optionalText(body.reason, 500) || "Applied for Sub-Treasurer role";
      await save(
        snapshot,
        {
          Put: {
            TableName,
            Item: {
              ...profile,
              roleRequest: "Sub-Treasurer",
              roleReason,
            },
          },
        },
        audit(user.sub, "Sub-Treasurer promotion requested", "", user.sub),
      );
    } else if (op === "dismiss-notice") {
      if (!validId(body.id)) fail(400, "Invalid notice ID");
      const targetKey = key("NOTICE#" + user.sub + "#" + body.id);
      if (!rows.has(targetKey.SK)) fail(404, "Notice unavailable");
      await save(snapshot, del(targetKey));
    } else if (op === "assign-role") {
      if (!main || body.sub === user.sub)
        fail(403, "Another Main Treasurer must manage this account");
      const target = rows.get("USER#" + body.sub);
      if (!target || !roles.includes(body.role))
        fail(400, "Invalid account or role");
      const noteText = optionalText(body.reason, 300);
      const changed =
        target.role !== body.role || Boolean(target.roleRequest);
      await save(
        snapshot,
        {
          Put: {
            TableName,
            Item: {
              ...target,
              role: body.role,
              roleRequest: null,
              roleReason: "",
            },
          },
        },
        audit(user.sub, "Role granted: " + body.role, "", target.sub),
        ...(changed
          ? [
              notice(
                target.sub,
                "ROLE_UPDATED",
                "Role updated to " + body.role,
                "Updated by " +
                  user.email +
                  (noteText ? " · " + noteText : ""),
              ),
            ]
          : []),
      );
    } else if (op === "create-group") {
      if (!staff) fail(403, "Treasurer role required");
      const id = randomUUID();
      await save(
        snapshot,
        put({
          ...key(groupKey(id)),
          id,
          name: text(body.name),
          description: text(body.description, 500),
          managers: [user.sub],
          leadSub: user.sub,
          archived: false,
        }),
        audit(user.sub, "Group created", id, user.sub),
      );
      return { id };
    } else if (op === "join") {
      const group = rows.get(groupKey(groupId));
      if (!profile.role || !group || group.archived)
        fail(403, "Group is unavailable");
      const source = body.source || "";
      if (
        source &&
        (source === groupId || !rows.has(memberKey(source, user.sub)))
      )
        fail(400, "Select a group you belong to");
      if (rows.has(memberKey(groupId, user.sub)))
        fail(409, "Membership already exists");
      const SK = "REQUEST#" + groupId + "#" + user.sub,
        previous = rows.get(SK);
      if (previous?.status === "Pending")
        fail(409, "A request is already pending");
      await save(
        snapshot,
        {
          Put: {
            TableName,
            Item: {
              ...key(SK),
              group: groupId,
              sub: user.sub,
              email: user.email,
              source,
              status: "Pending",
              timestamp: stamp(),
            },
          },
        },
        audit(
          user.sub,
          source ? "Transfer requested" : "Join requested",
          groupId,
          user.sub,
        ),
      );
    } else if (op === "group") {
      const a = access(snapshot, user, groupId);
      const members = a.manager
        ? [...rows.values()]
            .filter((r) => r.SK.startsWith("MEMBERSHIP#" + groupId + "#"))
            .map((r) => {
              const memberUser = rows.get("USER#" + r.sub);
              return {
                sub: r.sub,
                email: memberUser?.email || r.sub,
                displayName: memberUser?.displayName || "",
                department: memberUser?.department || "",
              };
            })
        : undefined;
      const history = a.manager
        ? [...rows.values()]
            .filter((r) => r.SK.startsWith("HISTORY#") && r.group === groupId)
            .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
        : undefined;
      const leadId =
        (a.group.leadSub &&
          a.group.managers?.includes(a.group.leadSub) &&
          a.group.leadSub) ||
        a.group.managers?.find(
          (id) => rows.get("USER#" + id)?.role === "Sub-Treasurer",
        ) ||
        a.group.managers?.[0];
      const leadUser = leadId ? rows.get("USER#" + leadId) : null;
      return {
        group: {
          id: a.group.id,
          name: a.group.name,
          description: a.group.description,
          archived: a.group.archived,
          archivedAt: a.group.archivedAt || "",
          archiveReason: a.group.archiveReason || "",
          leadManager: leadId
            ? {
                sub: leadId,
                label: leadUser?.displayName || leadUser?.email || leadId,
                role: leadUser?.role || null,
              }
            : null,
        },
        manager: a.manager,
        members,
        history,
      };
    } else {
      const { group } = access(snapshot, user, groupId, {
        manage: true,
        write: !["manage-group", "archive-group", "delete-group"].includes(op),
      });
      if (op === "decide") {
        const req = rows.get("REQUEST#" + groupId + "#" + body.sub);
        if (
          !req ||
          req.status !== "Pending" ||
          !["Approved", "Rejected"].includes(body.status)
        )
          fail(409, "Request is no longer pending");
        const decisionReason = text(body.reason, 500);
        const changes = [
          {
            Put: {
              TableName,
              Item: {
                ...req,
                status: body.status,
                reason: decisionReason,
                decidedAt: stamp(),
                decidedBy: user.sub,
              },
            },
          },
        ];
        if (body.status === "Approved") {
          if (req.source && !rows.has(memberKey(req.source, req.sub)))
            fail(409, "Source membership has changed");
          changes.push(
            put({
              ...key(memberKey(groupId, req.sub)),
              group: groupId,
              sub: req.sub,
            }),
          );
          if (req.source)
            changes.push(del(key(memberKey(req.source, req.sub))));
        }
        await save(
          snapshot,
          ...changes,
          notice(
            req.sub,
            "JOIN_" + body.status.toUpperCase(),
            (req.source ? "Transfer " : "Group join ") +
              body.status.toLowerCase() +
              ": " +
              group.name,
            "Reviewed by " + user.email + " · " + decisionReason,
            body.status === "Approved" ? groupId : "",
          ),
          audit(
            user.sub,
            (req.source ? "Transfer " : "Join ") + body.status,
            groupId,
            req.sub,
          ),
          ...(req.source && body.status === "Approved"
            ? [
                audit(
                  user.sub,
                  "Membership transferred out",
                  req.source,
                  req.sub,
                ),
              ]
            : []),
        );
      } else if (op === "archive-group") {
        const nextArchived =
          body.archived === undefined ? true : Boolean(body.archived);
        if (!nextArchived && !main)
          fail(403, "Main Treasurer required to reopen an archived group");
        if (Boolean(group.archived) === nextArchived)
          fail(
            409,
            nextArchived
              ? "Group is already archived"
              : "Group is already active",
          );
        const reason =
          optionalText(body.reason, 500) ||
          (nextArchived
            ? "Closed cleanly in read-only archive mode"
            : "Reopened for active club use");
        const memberRows = [...rows.values()].filter((r) =>
          r.SK.startsWith("MEMBERSHIP#" + groupId + "#"),
        );
        const memberNotices = nextArchived
          ? [...new Set(memberRows.map((r) => r.sub))]
              .filter((sub) => sub !== user.sub)
              .map((sub) =>
                notice(
                  sub,
                  "GROUP_ARCHIVED",
                  "Group archived: " + group.name,
                  "Archived by " +
                    user.email +
                    " · Reason: " +
                    reason +
                    ". Past budgets, claims, receipts, and approval history remain preserved read-only for treasurers.",
                ),
              )
          : [];
        await save(
          snapshot,
          {
            Put: {
              TableName,
              Item: {
                ...group,
                archived: nextArchived,
                archivedAt: nextArchived ? stamp() : "",
                archivedBy: nextArchived ? user.sub : "",
                archiveReason: nextArchived ? reason : "",
              },
            },
          },
          ...memberNotices,
          audit(
            user.sub,
            (nextArchived ? "Group archived: " : "Group reopened: ") +
              group.name +
              " (" +
              reason +
              ")",
            groupId,
            memberRows.map((r) => r.sub).join(","),
          ),
        );
      } else if (op === "delete-group") {
        const reason = text(body.reason, 500);
        const memberRows = [...rows.values()].filter((r) =>
          r.SK.startsWith("MEMBERSHIP#" + groupId + "#"),
        );
        const requestRows = [...rows.values()].filter((r) =>
          r.SK.startsWith("REQUEST#" + groupId + "#"),
        );
        const hasEventsOrReceipts =
          typeof hasGroupRecords === "function"
            ? await hasGroupRecords(groupId)
            : false;
        if (
          memberRows.length > 0 ||
          requestRows.length > 0 ||
          hasEventsOrReceipts
        )
          fail(
            409,
            "Only empty groups with no events, claims, receipts, or memberships can be permanently deleted. Archive this group instead to preserve its records in read-only mode.",
          );
        const affectedSubs = new Set(group.managers || []);
        affectedSubs.delete(user.sub);
        const memberNotices = [...affectedSubs].map((sub) =>
          notice(
            sub,
            "GROUP_DELETED",
            "Empty group deleted: " + group.name,
            "Deleted by " + user.email + " · Reason: " + reason + ".",
          ),
        );
        await save(
          snapshot,
          del(key(groupKey(groupId))),
          ...memberNotices,
          audit(
            user.sub,
            "Empty group deleted: " + group.name + " (" + reason + ")",
            groupId,
            [...affectedSubs].join(","),
          ),
        );
      } else if (op === "remove") {
        if (!rows.has(memberKey(groupId, body.sub)))
          fail(404, "Membership unavailable");
        await save(
          snapshot,
          del(key(memberKey(groupId, body.sub))),
          audit(user.sub, "Membership removed", groupId, body.sub),
        );
      } else if (op === "manage-group") {
        if (!main) fail(403, "Main Treasurer required");
        const leadSub = body.leadSub ? String(body.leadSub).trim() : "";
        if (
          leadSub &&
          (!validId(leadSub) ||
            !roles.slice(1).includes(rows.get("USER#" + leadSub)?.role))
        )
          fail(400, "Select a valid lead Sub-Treasurer or Treasurer");
        if (
          typeof body.archived !== "boolean" ||
          !Array.isArray(body.managers) ||
          body.managers.length > 25 ||
          body.managers.some(
            (id) =>
              !validId(id) ||
              !roles.slice(1).includes(rows.get("USER#" + id)?.role),
          )
        )
          fail(400, "Select valid manager accounts");
        const rawManagers = [...new Set(body.managers)];
        const managers = leadSub
          ? [leadSub, ...rawManagers.filter((id) => id !== leadSub)]
          : rawManagers;
        await save(
          snapshot,
          {
            Put: {
              TableName,
              Item: {
                ...group,
                managers,
                leadSub: leadSub || managers[0] || "",
                archived: body.archived,
              },
            },
          },
          audit(
            user.sub,
            body.archived ? "Group archived" : "Group managers updated",
            groupId,
            managers.join(","),
          ),
        );
      } else fail(404, "Unknown workspace action");
    }
    return { ok: true };
  }
  return {
    handle,
    ledgerAccess: async (identity, group, write) => {
      const user = auth(identity);
      return access(await records(), user, group, { write });
    },
  };
}
module.exports = { createCommunity };
