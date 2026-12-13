import type { UserPersona, UserRole } from '@club-treasury/shared';

export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly code = 'REQUEST_ERROR',
    public readonly details?: unknown
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const DEMO_PERSONAS: Record<string, UserPersona> = {
  'u-member-1': {
    userId: 'u-member-1',
    name: 'Aarav Mehta',
    email: 'aarav.mehta@campus.edu',
    role: 'Member',
    department: 'Computer Science & Robotics',
    clubId: 'club-acm-01',
  },
  'u-member-2': {
    userId: 'u-member-2',
    name: 'Sneha Iyer',
    email: 'sneha.iyer@campus.edu',
    role: 'Member',
    department: 'Electronics Engineering',
    clubId: 'club-acm-01',
  },
  'u-treasurer-1': {
    userId: 'u-treasurer-1',
    name: 'Priya Nair',
    email: 'priya.nair@campus.edu',
    role: 'Treasurer',
    department: 'Information Technology',
    clubId: 'club-acm-01',
  },
  'u-faculty-1': {
    userId: 'u-faculty-1',
    name: 'Dr. R. Krishnan',
    email: 'r.krishnan@campus.edu',
    role: 'FacultyApprover',
    department: 'Faculty Advisor — ACM Chapter',
    clubId: 'club-acm-01',
  },
};

export function requireRole(actor: UserPersona, allowedRoles: UserRole[]): void {
  if (!allowedRoles.includes(actor.role)) {
    throw new HttpError(
      403,
      `Forbidden: role '${actor.role}' is not authorized. Required: ${allowedRoles.join(', ')}`,
      'FORBIDDEN_ROLE'
    );
  }
}

export function extractAuthFromApiGatewayEvent(event: {
  requestContext?: {
    authorizer?: {
      jwt?: {
        claims?: Record<string, string | string[]>;
      };
    };
  };
}): UserPersona {
  const claims = event.requestContext?.authorizer?.jwt?.claims;
  if (!claims || !claims.sub) {
    throw new HttpError(401, 'Missing Cognito JWT claims', 'UNAUTHORIZED');
  }

  const rawGroups = claims['cognito:groups'];
  const groups = Array.isArray(rawGroups)
    ? rawGroups
    : typeof rawGroups === 'string'
      ? rawGroups.replace(/[\[\]]/g, '').split(/[,\s]+/).filter(Boolean)
      : [];

  let role: UserRole = 'Member';
  if (groups.includes('FacultyApprover')) role = 'FacultyApprover';
  else if (groups.includes('Treasurer')) role = 'Treasurer';
  else if (groups.includes('Member')) role = 'Member';

  return {
    userId: String(claims.sub),
    name: String(claims.name ?? claims.email ?? 'Club User'),
    email: String(claims.email ?? 'user@campus.edu'),
    role,
    department: String(claims['custom:department'] ?? 'Campus Club'),
    clubId: String(claims['custom:clubId'] ?? process.env.CLUB_ID ?? 'club-acm-01'),
  };
}

export function extractLocalAuthFromHeaders(
  headers: Record<string, string | string[] | undefined>
): UserPersona {
  const rawUserHeader = headers['x-demo-user'];
  const demoUserId = Array.isArray(rawUserHeader) ? rawUserHeader[0] : rawUserHeader;
  const authHeader = Array.isArray(headers['authorization'])
    ? headers['authorization'][0]
    : headers['authorization'];

  let resolvedId = demoUserId?.trim();
  if (!resolvedId && authHeader?.startsWith('Bearer local:')) {
    resolvedId = authHeader.slice('Bearer local:'.length).trim();
  }
  if (!resolvedId) {
    resolvedId = 'u-member-1';
  }

  const persona = DEMO_PERSONAS[resolvedId];
  if (!persona) {
    throw new HttpError(401, `Unknown local demo persona: ${resolvedId}`, 'UNAUTHORIZED');
  }
  return persona;
}
