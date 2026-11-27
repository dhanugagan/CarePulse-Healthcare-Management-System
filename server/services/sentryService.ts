import * as Sentry from '@sentry/node';
import crypto from 'crypto';
import type Database from 'better-sqlite3';
import type { MonitoringEventRecord } from '../../src/types/carepulse.js';

let sentryInitialized = false;

const SENSITIVE_KEY_PATTERN =
  /pass(word|code)?|token|secret|auth|cookie|email|phone|dob|dateofbirth|medical|allerg|medic|identif|ssn|address|emergenc/i;

export function scrubSensitiveText(input: string): string {
  return input
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]')
    .replace(/(?:\+?\d[\d\s\-().]{6,}\d)/g, '[REDACTED_PHONE]');
}

export function scrubSensitiveRecord(obj: unknown): unknown {
  if (!obj || typeof obj !== 'object') {
    return typeof obj === 'string' ? scrubSensitiveText(obj) : obj;
  }
  if (Array.isArray(obj)) {
    return obj.map(scrubSensitiveRecord);
  }
  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      result[key] = '[REDACTED]';
    } else {
      result[key] = scrubSensitiveRecord(val);
    }
  }
  return result;
}

export function isSentryConfigured(): boolean {
  return Boolean(process.env.SENTRY_DSN?.trim());
}

export function initBackendSentry(): void {
  if (sentryInitialized || !isSentryConfigured()) {
    return;
  }
  Sentry.init({
    dsn: process.env.SENTRY_DSN!.trim(),
    tracesSampleRate: 0.25,
    environment: process.env.NODE_ENV || 'development',
    beforeSend(event) {
      if (event.message) {
        event.message = scrubSensitiveText(event.message);
      }
      if (event.user) {
        delete event.user;
      }
      if (event.request) {
        delete event.request.cookies;
        if (event.request.headers) {
          delete event.request.headers.authorization;
          delete event.request.headers.cookie;
        }
        if (event.request.data) {
          event.request.data = scrubSensitiveRecord(event.request.data);
        }
      }
      if (event.extra) {
        event.extra = scrubSensitiveRecord(event.extra) as Record<string, unknown>;
      }
      return event;
    },
  });
  sentryInitialized = true;
}

export function recordMonitoringEvent(
  db: Database.Database,
  input: {
    source: 'frontend' | 'backend';
    level: 'error' | 'warning' | 'info';
    message: string;
    stack?: string | null;
    route?: string | null;
    durationMs?: number | null;
  }
): MonitoringEventRecord {
  const safeMessage = scrubSensitiveText(input.message).slice(0, 1000);
  const safeStack = input.stack ? scrubSensitiveText(input.stack).slice(0, 4000) : null;
  const safeRoute = input.route ? scrubSensitiveText(input.route).slice(0, 250) : null;

  let sentryEventId: string | null = null;

  if (isSentryConfigured()) {
    initBackendSentry();
    if (input.level === 'error') {
      sentryEventId = Sentry.captureException(new Error(safeMessage), {
        extra: {
          source: input.source,
          route: safeRoute,
          durationMs: input.durationMs,
        },
      });
    } else {
      sentryEventId = Sentry.captureMessage(safeMessage, input.level === 'warning' ? 'warning' : 'info');
    }
  }

  const id = `mon_${crypto.randomUUID().slice(0, 12)}`;
  const createdAt = new Date().toISOString();

  db.prepare(`
    INSERT INTO monitoring_events (
      id, source, level, message, stack, route, durationMs, sentryEventId, createdAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.source,
    input.level,
    safeMessage,
    safeStack,
    safeRoute,
    typeof input.durationMs === 'number' ? input.durationMs : null,
    sentryEventId,
    createdAt
  );

  return {
    id,
    source: input.source,
    level: input.level,
    message: safeMessage,
    stack: safeStack,
    route: safeRoute,
    durationMs: typeof input.durationMs === 'number' ? input.durationMs : null,
    sentryEventId,
    createdAt,
  };
}
