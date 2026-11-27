import type Database from 'better-sqlite3';
import type { NextFunction, Request, Response } from 'express';
import { recordAuditLog } from '../services/auditService.js';
import { sha256Hex } from '../services/cryptoService.js';
import type { VerifiedFirebaseUser } from '../services/firebaseTokenVerifier.js';
import {
  type AuthActor,
  type EnterpriseRoleName,
  hasAnyRole,
  hasPermission,
  loadAuthActorByUserId,
  syncOrLoadFirebaseActor,
} from '../services/rbacService.js';

export type TokenVerifierFn = (token: string) => Promise<VerifiedFirebaseUser | null>;

export interface EnterpriseAuthRequest extends Request {
  auth?: AuthActor;
  firebaseUser?: VerifiedFirebaseUser;
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    const token = header.slice(7).trim();
    return token || null;
  }
  return null;
}

export function createAuthMiddlewares(params: {
  db: Database.Database;
  verifyFirebaseToken: TokenVerifierFn;
}) {
  const { db, verifyFirebaseToken } = params;

  async function requireAuth(
    req: EnterpriseAuthRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication token required.' });
      return;
    }

    // 1) Check Enterprise Session Bearer Token
    if (token.startsWith('cp_sess_')) {
      const tokenHash = sha256Hex(token);
      const session = db
        .prepare(
          `SELECT id, user_id, mfa_verified, expires_at, revoked_at
           FROM user_sessions WHERE token_hash = ?`
        )
        .get(tokenHash) as
        | {
            id: string;
            user_id: string;
            mfa_verified: number;
            expires_at: string;
            revoked_at: string | null;
          }
        | undefined;

      if (!session || session.revoked_at || session.expires_at <= new Date().toISOString()) {
        res.status(401).json({ error: 'Session is invalid, expired, or logged out.' });
        return;
      }

      const actor = loadAuthActorByUserId(db, session.user_id, {
        authProvider: 'session',
        mfaVerifiedInSession: Boolean(session.mfa_verified),
        sessionId: session.id,
      });

      if (!actor || actor.status !== 'active' || !actor.emailVerified) {
        res.status(401).json({ error: 'Account is inactive or unverified.' });
        return;
      }

      if (actor.mfaEnabled && !actor.mfaVerifiedInSession) {
        res.status(401).json({ error: 'MFA verification required for this session.' });
        return;
      }

      req.auth = actor;
      next();
      return;
    }

    // 2) Fallback: Verify Firebase Auth Bearer ID Token & sync/load enterprise actor
    const verified = await verifyFirebaseToken(token);
    if (!verified || !verified.emailVerified) {
      res.status(401).json({ error: 'Invalid or unverified authentication token.' });
      return;
    }

    const actor = syncOrLoadFirebaseActor(db, verified);
    if (!actor || actor.status !== 'active') {
      res.status(403).json({ error: 'Account is suspended or deactivated.' });
      return;
    }

    req.firebaseUser = verified;
    req.auth = actor;
    next();
  }

  function requirePermission(permission: string) {
    return (req: EnterpriseAuthRequest, res: Response, next: NextFunction): void => {
      if (!req.auth) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (!hasPermission(req.auth, permission)) {
        recordAuditLog(db, {
          hospitalId: req.auth.hospitalId,
          actorUserId: req.auth.userId,
          actorRole: req.auth.roles[0] || 'Unknown',
          action: 'AUTHORIZATION_DENIED',
          resourceType: 'api_endpoint',
          resourceId: req.originalUrl,
          outcome: 'denied',
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
          details: `Missing required permission: ${permission}`,
        });
        res.status(403).json({ error: 'Forbidden: insufficient role permissions.' });
        return;
      }
      next();
    };
  }

  function requireRole(...roles: EnterpriseRoleName[]) {
    return (req: EnterpriseAuthRequest, res: Response, next: NextFunction): void => {
      if (!req.auth) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (!hasAnyRole(req.auth, roles)) {
        recordAuditLog(db, {
          hospitalId: req.auth.hospitalId,
          actorUserId: req.auth.userId,
          actorRole: req.auth.roles[0] || 'Unknown',
          action: 'AUTHORIZATION_DENIED',
          resourceType: 'api_endpoint',
          resourceId: req.originalUrl,
          outcome: 'denied',
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
          details: `Role restricted endpoint (${roles.join(', ')})`,
        });
        res.status(403).json({ error: 'Forbidden: role is not permitted for this action.' });
        return;
      }
      next();
    };
  }

  return {
    requireAuth,
    requirePermission,
    requireRole,
  };
}
