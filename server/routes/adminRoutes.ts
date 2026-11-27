import crypto from 'crypto';
import express, { type RequestHandler } from 'express';
import type Database from 'better-sqlite3';
import { recordAuditLog } from '../services/auditService.js';
import { hashPassword } from '../services/cryptoService.js';
import {
  DEFAULT_BRANCH_ID,
  hasPermission,
  isSuperAdmin,
  resolveTargetHospitalId,
} from '../services/rbacService.js';
import type { EnterpriseAuthRequest } from '../middleware/authMiddleware.js';
import {
  adminUserCreateSchema,
  adminUserUpdateSchema,
  hospitalCreateSchema,
} from '../validation.js';

export function createAdminRouter(deps: {
  db: Database.Database;
  requireAuth: RequestHandler;
  sensitiveLimiter: RequestHandler;
}): express.Router {
  const { db, requireAuth, sensitiveLimiter } = deps;
  const router = express.Router();

  router.get('/dashboard', requireAuth, (req: EnterpriseAuthRequest, res) => {
    const actor = req.auth!;
    if (!hasPermission(actor, 'admin:dashboard')) {
      recordAuditLog(db, {
        hospitalId: actor.hospitalId,
        actorUserId: actor.userId,
        actorRole: actor.roles[0] || 'User',
        action: 'AUTHORIZATION_DENIED',
        resourceType: 'admin_dashboard',
        resourceId: 'dashboard',
        outcome: 'denied',
        ipAddress: req.ip,
        details: 'Attempted unauthorized admin dashboard access.',
      });
      res.status(403).json({ error: 'Administrator or finance privileges required.' });
      return;
    }

    const requestedHospital =
      typeof req.query.hospitalId === 'string' ? req.query.hospitalId : undefined;
    const scope = resolveTargetHospitalId(actor, requestedHospital);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }
    const hospitalId = scope.hospitalId;

    const totalPatients = (
      db
        .prepare('SELECT COUNT(*) as c FROM patients WHERE hospital_id = ? AND deleted_at IS NULL')
        .get(hospitalId) as { c: number }
    ).c;

    const totalDoctors = (
      db
        .prepare("SELECT COUNT(*) as c FROM doctors WHERE hospital_id = ? AND status = 'active'")
        .get(hospitalId) as { c: number }
    ).c;

    const totalUsers = (
      db
        .prepare('SELECT COUNT(*) as c FROM users WHERE hospital_id = ? AND deleted_at IS NULL')
        .get(hospitalId) as { c: number }
    ).c;

    const appointmentCounts = db
      .prepare(
        `SELECT status, COUNT(*) as count
         FROM appointments WHERE hospital_id = ?
         GROUP BY status`
      )
      .all(hospitalId) as Array<{ status: string; count: number }>;

    const totalAppointments = appointmentCounts.reduce((acc, r) => acc + r.count, 0);
    const departmentBreakdown = db
      .prepare(
        `SELECT d.department_name as department, COUNT(*) as count
         FROM appointments a JOIN doctors d ON d.id = a.doctor_id
         WHERE a.hospital_id = ?
         GROUP BY d.department_name`
      )
      .all(hospitalId);

    const recentAuditLogs = db
      .prepare(
        `SELECT id, actor_user_id, actor_role, action, resource_type, resource_id, outcome, details, created_at
         FROM audit_logs WHERE hospital_id = ? ORDER BY created_at DESC LIMIT 20`
      )
      .all(hospitalId);

    res.json({
      hospitalId,
      metrics: {
        totalPatients,
        totalDoctors,
        totalUsers,
        totalAppointments,
        appointmentsByStatus: appointmentCounts,
        appointmentsByDepartment: departmentBreakdown,
      },
      recentAuditLogs,
    });
  });

  router.get('/users', requireAuth, (req: EnterpriseAuthRequest, res) => {
    const actor = req.auth!;
    if (!hasPermission(actor, 'admin:users:read')) {
      res.status(403).json({ error: 'Administrator privileges required to list users.' });
      return;
    }

    const requestedHospital =
      typeof req.query.hospitalId === 'string' ? req.query.hospitalId : undefined;
    const scope = resolveTargetHospitalId(actor, requestedHospital);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }

    const users = db
      .prepare(
        `SELECT u.id, u.hospital_id, u.branch_id, u.email, u.full_name, u.phone,
                u.status, u.email_verified, u.mfa_enabled, u.last_login_at, u.created_at,
                GROUP_CONCAT(r.name) as roles_csv
         FROM users u
         LEFT JOIN user_roles ur ON ur.user_id = u.id AND ur.hospital_id = u.hospital_id
         LEFT JOIN roles r ON r.id = ur.role_id
         WHERE u.hospital_id = ? AND u.deleted_at IS NULL
         GROUP BY u.id
         ORDER BY u.created_at DESC`
      )
      .all(scope.hospitalId) as Array<{
      id: string;
      hospital_id: string;
      branch_id: string | null;
      email: string;
      full_name: string;
      phone: string;
      status: string;
      email_verified: number;
      mfa_enabled: number;
      last_login_at: string | null;
      created_at: string;
      roles_csv: string | null;
    }>;

    res.json({
      users: users.map((u) => ({
        id: u.id,
        hospitalId: u.hospital_id,
        branchId: u.branch_id,
        email: u.email,
        fullName: u.full_name,
        phone: u.phone,
        status: u.status,
        emailVerified: Boolean(u.email_verified),
        mfaEnabled: Boolean(u.mfa_enabled),
        roles: u.roles_csv ? u.roles_csv.split(',') : [],
        lastLoginAt: u.last_login_at,
        createdAt: u.created_at,
      })),
    });
  });

  router.post('/users', sensitiveLimiter, requireAuth, async (req: EnterpriseAuthRequest, res) => {
    const actor = req.auth!;
    if (!hasPermission(actor, 'admin:users:write')) {
      res.status(403).json({ error: 'Administrator privileges required to create users.' });
      return;
    }

    const parsed = adminUserCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid user payload.' });
      return;
    }

    const data = parsed.data;
    const scope = resolveTargetHospitalId(actor, data.hospitalId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }

    // Only Super Admin may create another Super Admin
    if (data.roleName === 'Super Admin' && !isSuperAdmin(actor)) {
      res.status(403).json({ error: 'Only Super Admin may assign the Super Admin role.' });
      return;
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(data.email);
    if (existing) {
      res.status(409).json({ error: 'User with this email already exists.' });
      return;
    }

    const hospitalId = scope.hospitalId;
    const userId = `usr_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const passwordHash = await hashPassword(data.password);
    const now = new Date().toISOString();

    const roleRow = db.prepare('SELECT id FROM roles WHERE name = ?').get(data.roleName) as
      | { id: string }
      | undefined;
    if (!roleRow) {
      res.status(400).json({ error: 'Unknown enterprise role.' });
      return;
    }

    const branchId =
      data.branchId ||
      (
        db
          .prepare('SELECT id FROM branches WHERE hospital_id = ? AND is_primary = 1 LIMIT 1')
          .get(hospitalId) as { id: string } | undefined
      )?.id ||
      DEFAULT_BRANCH_ID;

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO users (
          id, hospital_id, branch_id, email, password_hash, full_name, phone,
          status, email_verified, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        userId,
        hospitalId,
        branchId,
        data.email,
        passwordHash,
        data.fullName,
        data.phone,
        data.status,
        data.emailVerified ? 1 : 0,
        now,
        now
      );

      db.prepare(
        `INSERT INTO user_roles (id, user_id, role_id, hospital_id, branch_id, assigned_by, assigned_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        `ur_${crypto.randomUUID().slice(0, 12)}`,
        userId,
        roleRow.id,
        hospitalId,
        branchId,
        actor.userId,
        now
      );

      recordAuditLog(db, {
        hospitalId,
        actorUserId: actor.userId,
        actorRole: actor.roles[0] || 'Admin',
        action: 'ADMIN_USER_CREATED',
        resourceType: 'user',
        resourceId: userId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        details: `Created user account with role ${data.roleName}.`,
      });
    });

    tx();

    res.status(201).json({
      user: {
        id: userId,
        hospitalId,
        branchId,
        email: data.email,
        fullName: data.fullName,
        role: data.roleName,
        status: data.status,
      },
    });
  });

  router.patch('/users/:id', sensitiveLimiter, requireAuth, (req: EnterpriseAuthRequest, res) => {
    const actor = req.auth!;
    if (!hasPermission(actor, 'admin:users:write')) {
      res.status(403).json({ error: 'Administrator privileges required to modify users.' });
      return;
    }

    const targetId = req.params.id;
    const targetUser = db
      .prepare('SELECT id, hospital_id, status FROM users WHERE id = ? AND deleted_at IS NULL')
      .get(targetId) as { id: string; hospital_id: string; status: string } | undefined;

    if (!targetUser) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const scope = resolveTargetHospitalId(actor, targetUser.hospital_id);
    if (!scope.allowed) {
      recordAuditLog(db, {
        hospitalId: actor.hospitalId,
        actorUserId: actor.userId,
        actorRole: actor.roles[0] || 'Admin',
        action: 'AUTHORIZATION_TENANT_DENIED',
        resourceType: 'user',
        resourceId: targetId,
        outcome: 'denied',
        ipAddress: req.ip,
        details: 'Attempted cross-hospital user modification.',
      });
      res.status(403).json({ error: scope.error });
      return;
    }

    const parsed = adminUserUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid user update payload.' });
      return;
    }

    const data = parsed.data;
    if (data.roleName === 'Super Admin' && !isSuperAdmin(actor)) {
      res.status(403).json({ error: 'Only Super Admin may assign Super Admin role.' });
      return;
    }
    if (targetUser.id === actor.userId && (data.status === 'suspended' || data.status === 'deactivated')) {
      res.status(400).json({ error: 'Administrators cannot suspend or deactivate their own active account.' });
      return;
    }

    const now = new Date().toISOString();
    const tx = db.transaction(() => {
      const sets: string[] = [];
      const vals: Array<string | number | null> = [];
      if (data.fullName !== undefined) {
        sets.push('full_name = ?');
        vals.push(data.fullName);
      }
      if (data.phone !== undefined) {
        sets.push('phone = ?');
        vals.push(data.phone);
      }
      if (data.status !== undefined) {
        sets.push('status = ?');
        vals.push(data.status);
      }
      if (data.mfaEnabled !== undefined) {
        sets.push('mfa_enabled = ?');
        vals.push(data.mfaEnabled ? 1 : 0);
      }
      if (data.branchId !== undefined) {
        sets.push('branch_id = ?');
        vals.push(data.branchId);
      }
      if (sets.length > 0) {
        sets.push('updated_at = ?');
        vals.push(now, targetUser.id);
        db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
      }

      if (data.roleName) {
        const roleRow = db.prepare('SELECT id FROM roles WHERE name = ?').get(data.roleName) as {
          id: string;
        };
        db.prepare('DELETE FROM user_roles WHERE user_id = ? AND hospital_id = ?').run(
          targetUser.id,
          targetUser.hospital_id
        );
        db.prepare(
          `INSERT INTO user_roles (id, user_id, role_id, hospital_id, assigned_by, assigned_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).run(
          `ur_${crypto.randomUUID().slice(0, 12)}`,
          targetUser.id,
          roleRow.id,
          targetUser.hospital_id,
          actor.userId,
          now
        );
      }

      if (data.status === 'suspended' || data.status === 'deactivated') {
        db.prepare('UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(
          now,
          targetUser.id
        );
      }

      recordAuditLog(db, {
        hospitalId: targetUser.hospital_id,
        actorUserId: actor.userId,
        actorRole: actor.roles[0] || 'Admin',
        action: data.roleName ? 'ADMIN_ROLE_ASSIGNED' : 'ADMIN_USER_UPDATED',
        resourceType: 'user',
        resourceId: targetUser.id,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        details: `Updated user ${targetUser.id}${data.roleName ? ` (role: ${data.roleName})` : ''}${data.status ? ` (status: ${data.status})` : ''}.`,
      });
    });

    tx();

    const updated = db
      .prepare('SELECT id, hospital_id, branch_id, email, full_name, phone, status, mfa_enabled FROM users WHERE id = ?')
      .get(targetUser.id);
    res.json({ user: updated });
  });

  router.get('/hospitals', requireAuth, (req: EnterpriseAuthRequest, res) => {
    const actor = req.auth!;
    if (isSuperAdmin(actor)) {
      const hospitals = db.prepare('SELECT * FROM hospitals ORDER BY created_at ASC').all();
      res.json({ hospitals });
      return;
    }
    const own = db.prepare('SELECT * FROM hospitals WHERE id = ?').all(actor.hospitalId);
    res.json({ hospitals: own });
  });

  router.post('/hospitals', sensitiveLimiter, requireAuth, (req: EnterpriseAuthRequest, res) => {
    const actor = req.auth!;
    if (!hasPermission(actor, 'platform:manage_hospitals')) {
      res.status(403).json({ error: 'Super Admin privileges required to create hospital tenants.' });
      return;
    }

    const parsed = hospitalCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid hospital payload.' });
      return;
    }

    const data = parsed.data;
    const hospitalId = `hosp_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
    const branchId = `br_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
    const now = new Date().toISOString();

    const existing = db.prepare('SELECT id FROM hospitals WHERE code = ?').get(data.code);
    if (existing) {
      res.status(409).json({ error: 'Hospital code already exists.' });
      return;
    }

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO hospitals (id, code, name, timezone, phone, address, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`
      ).run(hospitalId, data.code, data.name, data.timezone, data.phone, data.address, now, now);

      db.prepare(
        `INSERT INTO branches (id, hospital_id, code, name, address, phone, is_primary, status, created_at, updated_at)
         VALUES (?, ?, 'MAIN', 'Main Campus', ?, ?, 1, 'active', ?, ?)`
      ).run(branchId, hospitalId, data.address, data.phone, now, now);

      recordAuditLog(db, {
        hospitalId,
        actorUserId: actor.userId,
        actorRole: 'Super Admin',
        action: 'ADMIN_HOSPITAL_CREATED',
        resourceType: 'hospital',
        resourceId: hospitalId,
        ipAddress: req.ip,
        details: `Provisioned hospital tenant ${data.name} (${data.code}).`,
      });
    });
    tx();

    const hospital = db.prepare('SELECT * FROM hospitals WHERE id = ?').get(hospitalId);
    res.status(201).json({ hospital, primaryBranchId: branchId });
  });

  router.get('/audit-logs', requireAuth, (req: EnterpriseAuthRequest, res) => {
    const actor = req.auth!;
    if (!hasPermission(actor, 'admin:audit:read')) {
      res.status(403).json({ error: 'Administrator privileges required to view audit logs.' });
      return;
    }

    const requestedHospital =
      typeof req.query.hospitalId === 'string' ? req.query.hospitalId : undefined;
    const scope = resolveTargetHospitalId(actor, requestedHospital);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }

    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50) || 50));
    const logs = db
      .prepare('SELECT * FROM audit_logs WHERE hospital_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(scope.hospitalId, limit);

    res.json({ auditLogs: logs });
  });

  return router;
}
