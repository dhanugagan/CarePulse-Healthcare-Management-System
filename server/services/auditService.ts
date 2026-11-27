import crypto from 'crypto';
import type Database from 'better-sqlite3';
import { scrubSensitiveText } from './sentryService.js';

export interface AuditLogInput {
  hospitalId?: string | null;
  actorUserId: string;
  actorRole: string;
  action: string;
  resourceType: string;
  resourceId: string;
  outcome?: 'success' | 'denied' | 'failure';
  ipAddress?: string | null;
  userAgent?: string | null;
  details?: string;
}

export function recordAuditLog(db: Database.Database, input: AuditLogInput): string {
  const id = `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const safeDetails = scrubSensitiveText(input.details || '').slice(0, 500);
  const safeAgent = input.userAgent ? input.userAgent.slice(0, 200) : null;
  const safeIp = input.ipAddress ? input.ipAddress.slice(0, 64) : null;

  db.prepare(`
    INSERT INTO audit_logs (
      id, hospital_id, actor_user_id, actor_role, action,
      resource_type, resource_id, outcome, ip_address, user_agent, details, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.hospitalId ?? null,
    input.actorUserId,
    input.actorRole,
    input.action,
    input.resourceType,
    input.resourceId,
    input.outcome || 'success',
    safeIp,
    safeAgent,
    safeDetails,
    new Date().toISOString()
  );

  return id;
}
