import * as Sentry from '@sentry/react';

let initialized = false;

export function scrubSensitiveTelemetryText(input: string): string {
  return input
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]')
    .replace(/(?:\+?\d[\d\s\-().]{6,}\d)/g, '[REDACTED_PHONE]');
}

export function isFrontendSentryConfigured(): boolean {
  return Boolean(import.meta.env.VITE_SENTRY_DSN?.trim());
}

export function initFrontendMonitoring(): void {
  if (initialized) return;
  initialized = true;

  if (isFrontendSentryConfigured()) {
    Sentry.init({
      dsn: import.meta.env.VITE_SENTRY_DSN.trim(),
      tracesSampleRate: 0.2,
      beforeSend(event) {
        if (event.message) {
          event.message = scrubSensitiveTelemetryText(event.message);
        }
        if (event.user) {
          delete event.user;
        }
        if (event.request?.headers) {
          delete event.request.headers.authorization;
          delete event.request.headers.cookie;
        }
        return event;
      },
    });
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('error', (event) => {
      void captureFrontendEvent({
        level: 'error',
        message: event.message || 'Unhandled browser error',
        stack: event.error instanceof Error ? event.error.stack : null,
        route: window.location.pathname,
      });
    });

    window.addEventListener('unhandledrejection', (event) => {
      const reason =
        event.reason instanceof Error ? event.reason.message : String(event.reason || 'Promise rejected');
      void captureFrontendEvent({
        level: 'error',
        message: reason,
        stack: event.reason instanceof Error ? event.reason.stack : null,
        route: window.location.pathname,
      });
    });
  }
}

export async function captureFrontendEvent(params: {
  level: 'error' | 'warning' | 'info';
  message: string;
  stack?: string | null;
  route?: string | null;
  durationMs?: number | null;
}): Promise<void> {
  const safeMessage = scrubSensitiveTelemetryText(params.message);
  const safeStack = params.stack ? scrubSensitiveTelemetryText(params.stack) : null;

  if (isFrontendSentryConfigured()) {
    if (params.level === 'error') {
      Sentry.captureException(new Error(safeMessage));
    } else {
      Sentry.captureMessage(safeMessage, params.level === 'warning' ? 'warning' : 'info');
    }
  }

  try {
    await fetch('/api/monitoring/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        level: params.level,
        message: safeMessage,
        stack: safeStack,
        route: params.route || (typeof window !== 'undefined' ? window.location.pathname : '/'),
        durationMs: params.durationMs ?? null,
      }),
    });
  } catch {
    // avoid cascading telemetry failure
  }
}
