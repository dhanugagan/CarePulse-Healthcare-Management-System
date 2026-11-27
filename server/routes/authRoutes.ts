import crypto from 'crypto';
import express, { type RequestHandler } from 'express';
import type Database from 'better-sqlite3';
import { recordAuditLog } from '../services/auditService.js';
import {
  buildOtpAuthUri,
  decryptSecret,
  encryptSecret,
  generateOpaqueToken,
  generateTotpSecret,
  hashPassword,
  sha256Hex,
  verifyPassword,
  verifyTotpCode,
} from '../services/cryptoService.js';
import { dispatchAuthEmail, type MailDispatcherFn } from '../services/emailService.js';
import {
  DEFAULT_BRANCH_ID,
  DEFAULT_HOSPITAL_ID,
  isPrivilegedActor,
  loadAuthActorByUserId,
} from '../services/rbacService.js';
import {
  extractBearerToken,
  type EnterpriseAuthRequest,
} from '../middleware/authMiddleware.js';
import {
  authForgotPasswordSchema,
  authLoginSchema,
  authMfaVerifySchema,
  authRegisterSchema,
  authResetPasswordSchema,
  authVerifyEmailSchema,
} from '../validation.js';

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;
const SESSION_HOURS = 12;

export function createAuthRouter(deps: {
  db: Database.Database;
  requireAuth: RequestHandler;
  authLimiter: RequestHandler;
  mailDispatcher?: MailDispatcherFn;
}): express.Router {
  const { db, requireAuth, authLimiter, mailDispatcher } = deps;
  const router = express.Router();

  function issueSession(userId: string, hospitalId: string, mfaVerified: boolean, req: express.Request): string {
    const token = generateOpaqueToken('cp_sess');
    const tokenHash = sha256Hex(token);
    const sessionId = `sess_${crypto.randomUUID().slice(0, 14)}`;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + SESSION_HOURS * 60 * 60 * 1000).toISOString();

    db.prepare(
      `INSERT INTO user_sessions (
        id, user_id, hospital_id, token_hash, mfa_verified, ip_address, user_agent, expires_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      sessionId,
      userId,
      hospitalId,
      tokenHash,
      mfaVerified ? 1 : 0,
      req.ip || null,
      (req.get('user-agent') || '').slice(0, 200) || null,
      expiresAt,
      now.toISOString()
    );

    return token;
  }

  router.post('/register', authLimiter, async (req, res) => {
    const parsed = authRegisterSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration payload.' });
      return;
    }

    const data = parsed.data;
    const hospitalId = data.hospitalId || DEFAULT_HOSPITAL_ID;

    const hospital = db.prepare('SELECT id, status FROM hospitals WHERE id = ?').get(hospitalId) as
      | { id: string; status: string }
      | undefined;
    if (!hospital || hospital.status !== 'active') {
      res.status(400).json({ error: 'Selected hospital tenant is invalid or inactive.' });
      return;
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(data.email) as
      | { id: string }
      | undefined;
    if (existing) {
      res.status(409).json({ error: 'An account with this email address already exists.' });
      return;
    }

    const passwordHash = await hashPassword(data.password);
    const userId = `usr_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const verificationToken = generateOpaqueToken('cp_vrf');
    const tokenHash = sha256Hex(verificationToken);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
    const branch = db
      .prepare('SELECT id FROM branches WHERE hospital_id = ? AND is_primary = 1 LIMIT 1')
      .get(hospitalId) as { id: string } | undefined;

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO users (
          id, hospital_id, branch_id, email, password_hash, full_name, phone, status, email_verified, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending_verification', 0, ?, ?)`
      ).run(
        userId,
        hospitalId,
        branch?.id || DEFAULT_BRANCH_ID,
        data.email,
        passwordHash,
        data.fullName,
        data.phone,
        now.toISOString(),
        now.toISOString()
      );

      const patientRole = db.prepare("SELECT id FROM roles WHERE name = 'Patient'").get() as {
        id: string;
      };
      db.prepare(
        `INSERT INTO user_roles (id, user_id, role_id, hospital_id, branch_id, assigned_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        `ur_${crypto.randomUUID().slice(0, 12)}`,
        userId,
        patientRole.id,
        hospitalId,
        branch?.id || DEFAULT_BRANCH_ID,
        now.toISOString()
      );

      db.prepare(
        `INSERT INTO auth_tokens (id, user_id, token_type, token_hash, expires_at, created_at)
         VALUES (?, ?, 'email_verification', ?, ?, ?)`
      ).run(`tok_${crypto.randomUUID().slice(0, 14)}`, userId, tokenHash, expiresAt, now.toISOString());

      recordAuditLog(db, {
        hospitalId,
        actorUserId: userId,
        actorRole: 'Patient',
        action: 'AUTH_REGISTER',
        resourceType: 'user',
        resourceId: userId,
        outcome: 'success',
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        details: 'New patient account registered pending email verification.',
      });
    });

    tx();

    const appUrl = process.env.APP_URL?.trim() || 'http://localhost:3000';
    const mailResult = await dispatchAuthEmail(
      {
        to: data.email,
        subject: 'Verify your CarePulse Enterprise email address',
        template: 'email_verification',
        token: verificationToken,
        actionUrl: `${appUrl}/verify-email?token=${encodeURIComponent(verificationToken)}`,
      },
      mailDispatcher
    );

    res.status(201).json({
      user: {
        id: userId,
        hospitalId,
        email: data.email,
        fullName: data.fullName,
        role: 'Patient',
        status: 'pending_verification',
        emailVerified: false,
      },
      verificationEmailStatus: mailResult.deliveryStatus,
    });
  });

  router.post('/verify-email', authLimiter, (req, res) => {
    const parsed = authVerifyEmailSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid verification token.' });
      return;
    }

    const tokenHash = sha256Hex(parsed.data.token);
    const tokenRow = db
      .prepare(
        `SELECT id, user_id, expires_at, consumed_at
         FROM auth_tokens
         WHERE token_hash = ? AND token_type = 'email_verification'`
      )
      .get(tokenHash) as
      | { id: string; user_id: string; expires_at: string; consumed_at: string | null }
      | undefined;

    const now = new Date().toISOString();
    if (!tokenRow || tokenRow.consumed_at || tokenRow.expires_at <= now) {
      res.status(400).json({ error: 'Verification token is invalid or expired.' });
      return;
    }

    const userRow = db.prepare('SELECT hospital_id FROM users WHERE id = ?').get(tokenRow.user_id) as
      | { hospital_id: string }
      | undefined;

    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE users SET email_verified = 1, status = CASE WHEN status = 'pending_verification' THEN 'active' ELSE status END, updated_at = ?
         WHERE id = ?`
      ).run(now, tokenRow.user_id);

      db.prepare('UPDATE auth_tokens SET consumed_at = ? WHERE id = ?').run(now, tokenRow.id);

      recordAuditLog(db, {
        hospitalId: userRow?.hospital_id || DEFAULT_HOSPITAL_ID,
        actorUserId: tokenRow.user_id,
        actorRole: 'User',
        action: 'AUTH_EMAIL_VERIFIED',
        resourceType: 'user',
        resourceId: tokenRow.user_id,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        details: 'Email verification completed.',
      });
    });

    tx();
    res.json({ verified: true });
  });

  router.post('/login', authLimiter, async (req, res) => {
    const parsed = authLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid login credentials.' });
      return;
    }

    const { email, password, totpCode } = parsed.data;
    const now = new Date();
    const nowIso = now.toISOString();

    const userRow = db
      .prepare(
        `SELECT id, hospital_id, password_hash, full_name, status, email_verified,
                mfa_enabled, mfa_secret_encrypted, failed_login_attempts, locked_until, deleted_at
         FROM users WHERE email = ?`
      )
      .get(email) as
      | {
          id: string;
          hospital_id: string;
          password_hash: string | null;
          full_name: string;
          status: string;
          email_verified: number;
          mfa_enabled: number;
          mfa_secret_encrypted: string | null;
          failed_login_attempts: number;
          locked_until: string | null;
          deleted_at: string | null;
        }
      | undefined;

    if (!userRow || userRow.deleted_at || !userRow.password_hash) {
      recordAuditLog(db, {
        hospitalId: null,
        actorUserId: 'anonymous',
        actorRole: 'anonymous',
        action: 'AUTH_LOGIN_FAILED',
        resourceType: 'auth_session',
        resourceId: 'unknown',
        outcome: 'failure',
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        details: 'Failed login attempt for unknown or passwordless account.',
      });
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    if (userRow.status === 'suspended' || userRow.status === 'deactivated') {
      recordAuditLog(db, {
        hospitalId: userRow.hospital_id,
        actorUserId: userRow.id,
        actorRole: 'User',
        action: 'AUTH_LOGIN_DENIED_STATUS',
        resourceType: 'user',
        resourceId: userRow.id,
        outcome: 'denied',
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        details: `Blocked login for account status: ${userRow.status}`,
      });
      res.status(403).json({ error: `Account is ${userRow.status}. Contact hospital administrator.` });
      return;
    }

    if (userRow.locked_until && userRow.locked_until > nowIso) {
      recordAuditLog(db, {
        hospitalId: userRow.hospital_id,
        actorUserId: userRow.id,
        actorRole: 'User',
        action: 'AUTH_LOGIN_LOCKED',
        resourceType: 'user',
        resourceId: userRow.id,
        outcome: 'denied',
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        details: 'Attempted login while account is temporarily locked.',
      });
      res.status(423).json({
        error: 'Account temporarily locked due to multiple failed login attempts. Try again later or reset your password.',
      });
      return;
    }

    const validPassword = await verifyPassword(password, userRow.password_hash);
    if (!validPassword) {
      const nextFailures = userRow.failed_login_attempts + 1;
      const shouldLock = nextFailures >= MAX_FAILED_ATTEMPTS;
      const lockedUntil = shouldLock
        ? new Date(now.getTime() + LOCKOUT_MINUTES * 60 * 1000).toISOString()
        : null;

      db.prepare(
        `UPDATE users SET failed_login_attempts = ?, locked_until = ?, status = CASE WHEN ? THEN 'locked' ELSE status END, updated_at = ?
         WHERE id = ?`
      ).run(nextFailures, lockedUntil, shouldLock ? 1 : 0, nowIso, userRow.id);

      recordAuditLog(db, {
        hospitalId: userRow.hospital_id,
        actorUserId: userRow.id,
        actorRole: 'User',
        action: shouldLock ? 'AUTH_ACCOUNT_LOCKED' : 'AUTH_LOGIN_FAILED',
        resourceType: 'user',
        resourceId: userRow.id,
        outcome: 'failure',
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        details: shouldLock
          ? `Account locked after ${nextFailures} failed password attempts.`
          : `Failed password attempt (${nextFailures}/${MAX_FAILED_ATTEMPTS}).`,
      });

      res.status(shouldLock ? 423 : 401).json({
        error: shouldLock
          ? 'Too many failed login attempts. Your account has been temporarily locked.'
          : 'Invalid email or password.',
      });
      return;
    }

    if (!userRow.email_verified || userRow.status === 'pending_verification') {
      res.status(403).json({
        error: 'Please verify your email address before signing in.',
      });
      return;
    }

    // Clear lock state after valid password verification
    db.prepare(
      `UPDATE users SET failed_login_attempts = 0, locked_until = NULL, status = 'active', last_login_at = ?, updated_at = ?
       WHERE id = ?`
    ).run(nowIso, nowIso, userRow.id);

    const actor = loadAuthActorByUserId(db, userRow.id, { authProvider: 'session' });
    if (!actor) {
      res.status(401).json({ error: 'Unable to load user roles.' });
      return;
    }

    if (userRow.mfa_enabled && userRow.mfa_secret_encrypted) {
      if (totpCode) {
        const secret = decryptSecret(userRow.mfa_secret_encrypted);
        if (!verifyTotpCode(secret, totpCode)) {
          recordAuditLog(db, {
            hospitalId: actor.hospitalId,
            actorUserId: actor.userId,
            actorRole: actor.roles[0] || 'User',
            action: 'AUTH_MFA_FAILED',
            resourceType: 'user',
            resourceId: actor.userId,
            outcome: 'failure',
            ipAddress: req.ip,
            userAgent: req.get('user-agent'),
            details: 'Invalid TOTP MFA code submitted during login.',
          });
          res.status(401).json({ error: 'Invalid MFA verification code.' });
          return;
        }
      } else {
        const challengeToken = generateOpaqueToken('cp_mfa');
        const expiresAt = new Date(now.getTime() + 5 * 60 * 1000).toISOString();
        db.prepare(
          `INSERT INTO auth_tokens (id, user_id, token_type, token_hash, expires_at, created_at)
           VALUES (?, ?, 'mfa_challenge', ?, ?, ?)`
        ).run(
          `tok_${crypto.randomUUID().slice(0, 14)}`,
          actor.userId,
          sha256Hex(challengeToken),
          expiresAt,
          nowIso
        );
        res.status(200).json({
          mfaRequired: true,
          challengeToken,
        });
        return;
      }
    }

    const sessionToken = issueSession(actor.userId, actor.hospitalId, Boolean(userRow.mfa_enabled), req);
    recordAuditLog(db, {
      hospitalId: actor.hospitalId,
      actorUserId: actor.userId,
      actorRole: actor.roles[0] || 'User',
      action: 'AUTH_LOGIN_SUCCESS',
      resourceType: 'auth_session',
      resourceId: actor.userId,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
      details: `Successful login (${actor.roles.join(', ')}).`,
    });

    res.json({
      mfaRequired: false,
      mfaSetupRecommended: isPrivilegedActor(actor) && !actor.mfaEnabled,
      sessionToken,
      user: {
        id: actor.userId,
        hospitalId: actor.hospitalId,
        branchId: actor.branchId,
        email: actor.email,
        fullName: actor.fullName,
        roles: actor.roles,
        permissions: Array.from(actor.permissions),
        mfaEnabled: actor.mfaEnabled,
      },
    });
  });

  router.post('/mfa/setup', requireAuth, (req: EnterpriseAuthRequest, res) => {
    const actor = req.auth!;
    const secret = generateTotpSecret();
    const encrypted = encryptSecret(secret);
    const now = new Date().toISOString();

    db.prepare('UPDATE users SET mfa_secret_encrypted = ?, updated_at = ? WHERE id = ?').run(
      encrypted,
      now,
      actor.userId
    );

    recordAuditLog(db, {
      hospitalId: actor.hospitalId,
      actorUserId: actor.userId,
      actorRole: actor.roles[0] || 'User',
      action: 'AUTH_MFA_SETUP_INITIATED',
      resourceType: 'user',
      resourceId: actor.userId,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
      details: 'Generated TOTP MFA enrollment secret.',
    });

    res.json({
      otpauthUri: buildOtpAuthUri(actor.email, secret),
      secret,
      mfaEnabled: actor.mfaEnabled,
    });
  });

  router.post('/mfa/verify', authLimiter, async (req: EnterpriseAuthRequest, res) => {
    const parsed = authMfaVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid MFA verification request.' });
      return;
    }

    const { code, challengeToken } = parsed.data;
    const nowIso = new Date().toISOString();

    // Case A: Completing MFA login via challengeToken
    if (challengeToken) {
      const tokenHash = sha256Hex(challengeToken);
      const tokenRow = db
        .prepare(
          `SELECT id, user_id, expires_at, consumed_at
           FROM auth_tokens
           WHERE token_hash = ? AND token_type = 'mfa_challenge'`
        )
        .get(tokenHash) as
        | { id: string; user_id: string; expires_at: string; consumed_at: string | null }
        | undefined;

      if (!tokenRow || tokenRow.consumed_at || tokenRow.expires_at <= nowIso) {
        res.status(401).json({ error: 'MFA challenge token is invalid or expired.' });
        return;
      }

      const userRow = db
        .prepare('SELECT id, hospital_id, mfa_secret_encrypted FROM users WHERE id = ?')
        .get(tokenRow.user_id) as
        | { id: string; hospital_id: string; mfa_secret_encrypted: string | null }
        | undefined;

      if (!userRow?.mfa_secret_encrypted) {
        res.status(400).json({ error: 'MFA is not configured for this account.' });
        return;
      }

      const secret = decryptSecret(userRow.mfa_secret_encrypted);
      if (!verifyTotpCode(secret, code)) {
        recordAuditLog(db, {
          hospitalId: userRow.hospital_id,
          actorUserId: userRow.id,
          actorRole: 'User',
          action: 'AUTH_MFA_FAILED',
          resourceType: 'user',
          resourceId: userRow.id,
          outcome: 'failure',
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
          details: 'Invalid TOTP code during MFA login challenge.',
        });
        res.status(401).json({ error: 'Invalid MFA verification code.' });
        return;
      }

      db.prepare('UPDATE auth_tokens SET consumed_at = ? WHERE id = ?').run(nowIso, tokenRow.id);
      const actor = loadAuthActorByUserId(db, userRow.id, {
        authProvider: 'session',
        mfaVerifiedInSession: true,
      })!;
      const sessionToken = issueSession(actor.userId, actor.hospitalId, true, req);

      recordAuditLog(db, {
        hospitalId: actor.hospitalId,
        actorUserId: actor.userId,
        actorRole: actor.roles[0] || 'User',
        action: 'AUTH_MFA_VERIFIED',
        resourceType: 'auth_session',
        resourceId: actor.userId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        details: 'MFA challenge verified and session issued.',
      });

      res.json({
        verified: true,
        sessionToken,
        user: {
          id: actor.userId,
          hospitalId: actor.hospitalId,
          branchId: actor.branchId,
          email: actor.email,
          fullName: actor.fullName,
          roles: actor.roles,
          permissions: Array.from(actor.permissions),
          mfaEnabled: true,
        },
      });
      return;
    }

    // Case B: Confirming initial MFA enrollment for active authenticated session
    const bearer = extractBearerToken(req);
    if (!bearer || !bearer.startsWith('cp_sess_')) {
      res.status(401).json({ error: 'Authenticated session or challengeToken required.' });
      return;
    }

    const sessionRow = db
      .prepare(
        `SELECT id, user_id, expires_at, revoked_at FROM user_sessions WHERE token_hash = ?`
      )
      .get(sha256Hex(bearer)) as
      | { id: string; user_id: string; expires_at: string; revoked_at: string | null }
      | undefined;

    if (!sessionRow || sessionRow.revoked_at || sessionRow.expires_at <= nowIso) {
      res.status(401).json({ error: 'Invalid or expired session.' });
      return;
    }

    const userRow = db
      .prepare('SELECT id, hospital_id, mfa_secret_encrypted FROM users WHERE id = ?')
      .get(sessionRow.user_id) as
      | { id: string; hospital_id: string; mfa_secret_encrypted: string | null }
      | undefined;

    if (!userRow?.mfa_secret_encrypted) {
      res.status(400).json({ error: 'Call /api/auth/mfa/setup before verifying MFA.' });
      return;
    }

    const secret = decryptSecret(userRow.mfa_secret_encrypted);
    if (!verifyTotpCode(secret, code)) {
      res.status(401).json({ error: 'Invalid TOTP verification code.' });
      return;
    }

    const tx = db.transaction(() => {
      db.prepare('UPDATE users SET mfa_enabled = 1, updated_at = ? WHERE id = ?').run(
        nowIso,
        userRow.id
      );
      db.prepare('UPDATE user_sessions SET mfa_verified = 1 WHERE id = ?').run(sessionRow.id);
      recordAuditLog(db, {
        hospitalId: userRow.hospital_id,
        actorUserId: userRow.id,
        actorRole: 'User',
        action: 'AUTH_MFA_ENABLED',
        resourceType: 'user',
        resourceId: userRow.id,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        details: 'TOTP MFA verified and activated for user account.',
      });
    });
    tx();

    res.json({ verified: true, mfaEnabled: true });
  });

  router.post('/logout', requireAuth, (req: EnterpriseAuthRequest, res) => {
    const actor = req.auth!;
    const nowIso = new Date().toISOString();

    if (actor.sessionId) {
      db.prepare('UPDATE user_sessions SET revoked_at = ? WHERE id = ?').run(nowIso, actor.sessionId);
    }

    recordAuditLog(db, {
      hospitalId: actor.hospitalId,
      actorUserId: actor.userId,
      actorRole: actor.roles[0] || 'User',
      action: 'AUTH_LOGOUT',
      resourceType: 'auth_session',
      resourceId: actor.sessionId || actor.userId,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
      details: 'User logged out and session revoked.',
    });

    res.json({ loggedOut: true });
  });

  router.post('/forgot-password', authLimiter, async (req, res) => {
    const parsed = authForgotPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Valid email is required.' });
      return;
    }

    const userRow = db
      .prepare('SELECT id, hospital_id, email, status, deleted_at FROM users WHERE email = ?')
      .get(parsed.data.email) as
      | { id: string; hospital_id: string; email: string; status: string; deleted_at: string | null }
      | undefined;

    if (userRow && !userRow.deleted_at && userRow.status !== 'deactivated') {
      const resetToken = generateOpaqueToken('cp_rst');
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 30 * 60 * 1000).toISOString();

      db.prepare(
        `INSERT INTO auth_tokens (id, user_id, token_type, token_hash, expires_at, created_at)
         VALUES (?, ?, 'password_reset', ?, ?, ?)`
      ).run(
        `tok_${crypto.randomUUID().slice(0, 14)}`,
        userRow.id,
        sha256Hex(resetToken),
        expiresAt,
        now.toISOString()
      );

      recordAuditLog(db, {
        hospitalId: userRow.hospital_id,
        actorUserId: userRow.id,
        actorRole: 'User',
        action: 'AUTH_PASSWORD_RESET_REQUEST',
        resourceType: 'user',
        resourceId: userRow.id,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        details: 'Password reset token generated and queued.',
      });

      const appUrl = process.env.APP_URL?.trim() || 'http://localhost:3000';
      await dispatchAuthEmail(
        {
          to: userRow.email,
          subject: 'CarePulse Enterprise Password Reset',
          template: 'password_reset',
          token: resetToken,
          actionUrl: `${appUrl}/reset-password?token=${encodeURIComponent(resetToken)}`,
        },
        mailDispatcher
      );
    }

    // Generic response prevents email enumeration
    res.json({
      accepted: true,
      message: 'If an account matches that email address, password recovery instructions have been sent.',
    });
  });

  router.post('/reset-password', authLimiter, async (req, res) => {
    const parsed = authResetPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reset password request.' });
      return;
    }

    const tokenHash = sha256Hex(parsed.data.token);
    const nowIso = new Date().toISOString();

    const tokenRow = db
      .prepare(
        `SELECT id, user_id, expires_at, consumed_at
         FROM auth_tokens WHERE token_hash = ? AND token_type = 'password_reset'`
      )
      .get(tokenHash) as
      | { id: string; user_id: string; expires_at: string; consumed_at: string | null }
      | undefined;

    if (!tokenRow || tokenRow.consumed_at || tokenRow.expires_at <= nowIso) {
      res.status(400).json({ error: 'Password reset token is invalid or expired.' });
      return;
    }

    const passwordHash = await hashPassword(parsed.data.newPassword);
    const userRow = db.prepare('SELECT hospital_id FROM users WHERE id = ?').get(tokenRow.user_id) as
      | { hospital_id: string }
      | undefined;

    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE users
         SET password_hash = ?, failed_login_attempts = 0, locked_until = NULL,
             status = CASE WHEN status = 'locked' THEN 'active' ELSE status END,
             updated_at = ?
         WHERE id = ?`
      ).run(passwordHash, nowIso, tokenRow.user_id);

      db.prepare('UPDATE auth_tokens SET consumed_at = ? WHERE id = ?').run(nowIso, tokenRow.id);
      db.prepare('UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(
        nowIso,
        tokenRow.user_id
      );

      recordAuditLog(db, {
        hospitalId: userRow?.hospital_id || DEFAULT_HOSPITAL_ID,
        actorUserId: tokenRow.user_id,
        actorRole: 'User',
        action: 'AUTH_PASSWORD_RESET_SUCCESS',
        resourceType: 'user',
        resourceId: tokenRow.user_id,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        details: 'Password reset completed and active sessions revoked.',
      });
    });

    tx();
    res.json({ reset: true });
  });

  router.get('/me', requireAuth, (req: EnterpriseAuthRequest, res) => {
    const actor = req.auth!;
    res.json({
      user: {
        id: actor.userId,
        firebaseUid: actor.firebaseUid,
        hospitalId: actor.hospitalId,
        branchId: actor.branchId,
        email: actor.email,
        fullName: actor.fullName,
        roles: actor.roles,
        permissions: Array.from(actor.permissions),
        mfaEnabled: actor.mfaEnabled,
        authProvider: actor.authProvider,
      },
    });
  });

  return router;
}
