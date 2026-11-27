import crypto from 'crypto';
import type Database from 'better-sqlite3';
import type { VerifiedFirebaseUser } from './firebaseTokenVerifier.js';

export const DEFAULT_HOSPITAL_ID = 'hosp_carepulse_hq';
export const DEFAULT_BRANCH_ID = 'br_hq_main';

export const ENTERPRISE_ROLES = [
  'Super Admin',
  'Hospital Admin',
  'Doctor',
  'Nurse',
  'Receptionist',
  'Lab Technician',
  'Pharmacist',
  'Accountant',
  'Patient',
  'Insurance Officer',
] as const;

export type EnterpriseRoleName = (typeof ENTERPRISE_ROLES)[number];

export const PRIVILEGED_ROLES: ReadonlySet<EnterpriseRoleName> = new Set([
  'Super Admin',
  'Hospital Admin',
  'Doctor',
  'Nurse',
  'Receptionist',
  'Lab Technician',
  'Pharmacist',
  'Accountant',
  'Insurance Officer',
]);

export const ROLE_PERMISSION_MATRIX: Record<EnterpriseRoleName, string[]> = {
  'Super Admin': [
    'platform:manage_hospitals',
    'admin:dashboard',
    'admin:users:read',
    'admin:users:write',
    'admin:audit:read',
    'patients:read_all',
    'patients:read_own',
    'patients:create',
    'patients:update_all',
    'patients:update_own',
    'doctors:read',
    'doctors:write',
    'appointments:read_all',
    'appointments:read_own',
    'appointments:create',
    'appointments:manage_all',
    'appointments:cancel_own',
    'documents:read_all',
    'documents:own',
  ],
  'Hospital Admin': [
    'admin:dashboard',
    'admin:users:read',
    'admin:users:write',
    'admin:audit:read',
    'patients:read_all',
    'patients:create',
    'patients:update_all',
    'doctors:read',
    'doctors:write',
    'appointments:read_all',
    'appointments:create',
    'appointments:manage_all',
    'documents:read_all',
  ],
  Doctor: [
    'patients:read_all',
    'patients:update_all',
    'doctors:read',
    'appointments:read_all',
    'appointments:manage_all',
    'documents:read_all',
  ],
  Nurse: [
    'patients:read_all',
    'doctors:read',
    'appointments:read_all',
    'appointments:manage_all',
    'documents:read_all',
  ],
  Receptionist: [
    'patients:read_all',
    'patients:create',
    'patients:update_all',
    'doctors:read',
    'appointments:read_all',
    'appointments:create',
    'appointments:manage_all',
  ],
  'Lab Technician': [
    'patients:read_all',
    'doctors:read',
    'appointments:read_all',
    'documents:read_all',
  ],
  Pharmacist: [
    'patients:read_all',
    'doctors:read',
    'appointments:read_all',
  ],
  Accountant: [
    'admin:dashboard',
    'patients:read_all',
    'doctors:read',
    'appointments:read_all',
  ],
  Patient: [
    'patients:read_own',
    'patients:create',
    'patients:update_own',
    'doctors:read',
    'appointments:read_own',
    'appointments:create',
    'appointments:cancel_own',
    'documents:own',
  ],
  'Insurance Officer': [
    'patients:read_all',
    'doctors:read',
    'appointments:read_all',
    'documents:read_all',
  ],
};

export interface AuthActor {
  userId: string;
  firebaseUid: string | null;
  email: string;
  fullName: string;
  hospitalId: string;
  branchId: string | null;
  status: string;
  emailVerified: boolean;
  mfaEnabled: boolean;
  mfaVerifiedInSession: boolean;
  roles: EnterpriseRoleName[];
  permissions: Set<string>;
  authProvider: 'session' | 'firebase';
  sessionId?: string;
}

export function isSuperAdmin(actor: AuthActor): boolean {
  return actor.roles.includes('Super Admin');
}

export function isPrivilegedActor(actor: AuthActor): boolean {
  return actor.roles.some((r) => PRIVILEGED_ROLES.has(r));
}

export function hasPermission(actor: AuthActor, permission: string): boolean {
  return actor.permissions.has(permission);
}

export function hasAnyRole(actor: AuthActor, allowed: EnterpriseRoleName[]): boolean {
  return actor.roles.some((r) => allowed.includes(r));
}

export function resolveTargetHospitalId(
  actor: AuthActor,
  requestedHospitalId?: string | null
): { allowed: true; hospitalId: string } | { allowed: false; error: string } {
  const trimmed = requestedHospitalId?.trim();
  if (!trimmed || trimmed === actor.hospitalId) {
    return { allowed: true, hospitalId: actor.hospitalId };
  }
  if (isSuperAdmin(actor)) {
    return { allowed: true, hospitalId: trimmed };
  }
  return {
    allowed: false,
    error: 'Cross-hospital tenant access is denied for your role.',
  };
}

export function loadAuthActorByUserId(
  db: Database.Database,
  userId: string,
  meta?: { authProvider?: 'session' | 'firebase'; mfaVerifiedInSession?: boolean; sessionId?: string }
): AuthActor | null {
  const userRow = db
    .prepare(
      `SELECT id, hospital_id, branch_id, firebase_uid, email, full_name, status, email_verified, mfa_enabled, deleted_at
       FROM users WHERE id = ?`
    )
    .get(userId) as
    | {
        id: string;
        hospital_id: string;
        branch_id: string | null;
        firebase_uid: string | null;
        email: string;
        full_name: string;
        status: string;
        email_verified: number;
        mfa_enabled: number;
        deleted_at: string | null;
      }
    | undefined;

  if (!userRow || userRow.deleted_at) {
    return null;
  }

  const roleRows = db
    .prepare(
      `SELECT r.name
       FROM user_roles ur
       JOIN roles r ON r.id = ur.role_id
       WHERE ur.user_id = ? AND ur.hospital_id = ?`
    )
    .all(userRow.id, userRow.hospital_id) as Array<{ name: EnterpriseRoleName }>;

  const roles = roleRows.map((r) => r.name);
  const permRows = db
    .prepare(
      `SELECT DISTINCT p.code
       FROM user_roles ur
       JOIN role_permissions rp ON rp.role_id = ur.role_id
       JOIN permissions p ON p.id = rp.permission_id
       WHERE ur.user_id = ? AND ur.hospital_id = ?`
    )
    .all(userRow.id, userRow.hospital_id) as Array<{ code: string }>;

  const permissions = new Set(permRows.map((p) => p.code));
  if (permissions.size === 0 && roles.length > 0) {
    for (const r of roles) {
      for (const p of ROLE_PERMISSION_MATRIX[r] || []) {
        permissions.add(p);
      }
    }
  }

  return {
    userId: userRow.id,
    firebaseUid: userRow.firebase_uid,
    email: userRow.email,
    fullName: userRow.full_name,
    hospitalId: userRow.hospital_id,
    branchId: userRow.branch_id,
    status: userRow.status,
    emailVerified: Boolean(userRow.email_verified),
    mfaEnabled: Boolean(userRow.mfa_enabled),
    mfaVerifiedInSession: Boolean(meta?.mfaVerifiedInSession),
    roles,
    permissions,
    authProvider: meta?.authProvider || 'session',
    sessionId: meta?.sessionId,
  };
}

export function syncOrLoadFirebaseActor(
  db: Database.Database,
  firebaseUser: VerifiedFirebaseUser
): AuthActor | null {
  if (!firebaseUser.emailVerified) {
    return null;
  }

  const normalizedEmail = firebaseUser.email.trim().toLowerCase();
  const configuredAdminEmail = (process.env.ADMIN_EMAIL || 'dhanushudedar@gmail.com')
    .trim()
    .toLowerCase();
  const isBootstrapAdmin =
    firebaseUser.isAdminClaim || normalizedEmail === configuredAdminEmail;

  const existingByUid = db
    .prepare('SELECT id FROM users WHERE firebase_uid = ?')
    .get(firebaseUser.uid) as { id: string } | undefined;

  let userId = existingByUid?.id;

  if (!userId && normalizedEmail) {
    const existingByEmail = db
      .prepare('SELECT id FROM users WHERE email = ?')
      .get(normalizedEmail) as { id: string } | undefined;
    if (existingByEmail) {
      db.prepare('UPDATE users SET firebase_uid = ?, email_verified = 1, updated_at = ? WHERE id = ?').run(
        firebaseUser.uid,
        new Date().toISOString(),
        existingByEmail.id
      );
      userId = existingByEmail.id;
    }
  }

  const now = new Date().toISOString();

  if (!userId) {
    userId = `usr_fb_${crypto.createHash('sha256').update(firebaseUser.uid).digest('hex').slice(0, 16)}`;
    const roleName: EnterpriseRoleName = isBootstrapAdmin ? 'Super Admin' : 'Patient';

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO users (
          id, hospital_id, branch_id, firebase_uid, email, full_name, status, email_verified, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'active', 1, ?, ?)`
      ).run(
        userId,
        DEFAULT_HOSPITAL_ID,
        DEFAULT_BRANCH_ID,
        firebaseUser.uid,
        normalizedEmail,
        firebaseUser.name || normalizedEmail,
        now,
        now
      );

      const roleRow = db.prepare('SELECT id FROM roles WHERE name = ?').get(roleName) as {
        id: string;
      };
      db.prepare(
        `INSERT OR IGNORE INTO user_roles (id, user_id, role_id, hospital_id, branch_id, assigned_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        `ur_${crypto.randomUUID().slice(0, 12)}`,
        userId,
        roleRow.id,
        DEFAULT_HOSPITAL_ID,
        DEFAULT_BRANCH_ID,
        now
      );
    });
    tx();
  } else if (isBootstrapAdmin) {
    const superAdminRole = db
      .prepare("SELECT id FROM roles WHERE name = 'Super Admin'")
      .get() as { id: string } | undefined;
    if (superAdminRole) {
      db.prepare(
        `INSERT OR IGNORE INTO user_roles (id, user_id, role_id, hospital_id, branch_id, assigned_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        `ur_${crypto.randomUUID().slice(0, 12)}`,
        userId,
        superAdminRole.id,
        DEFAULT_HOSPITAL_ID,
        DEFAULT_BRANCH_ID,
        now
      );
    }
  }

  return loadAuthActorByUserId(db, userId, {
    authProvider: 'firebase',
    mfaVerifiedInSession: true,
  });
}
