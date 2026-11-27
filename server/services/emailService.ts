import crypto from 'crypto';

export interface AuthEmailPayload {
  to: string;
  subject: string;
  template: 'email_verification' | 'password_reset';
  token: string;
  actionUrl: string;
}

export interface EmailDispatchResult {
  deliveryStatus: 'sent' | 'simulated_dev' | 'failed';
  providerMessageId: string | null;
}

export type MailDispatcherFn = (payload: AuthEmailPayload) => Promise<EmailDispatchResult>;

export function isEmailProviderConfigured(): boolean {
  return Boolean(
    process.env.EMAIL_WEBHOOK_URL?.trim() && process.env.EMAIL_FROM?.trim()
  );
}

export async function dispatchAuthEmail(
  payload: AuthEmailPayload,
  customDispatcher?: MailDispatcherFn
): Promise<EmailDispatchResult> {
  if (customDispatcher) {
    return customDispatcher(payload);
  }

  if (isEmailProviderConfigured()) {
    try {
      const res = await fetch(process.env.EMAIL_WEBHOOK_URL!.trim(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(process.env.EMAIL_API_KEY?.trim()
            ? { Authorization: `Bearer ${process.env.EMAIL_API_KEY.trim()}` }
            : {}),
        },
        body: JSON.stringify({
          from: process.env.EMAIL_FROM!.trim(),
          to: payload.to,
          subject: payload.subject,
          template: payload.template,
          actionUrl: payload.actionUrl,
        }),
      });
      if (res.ok) {
        const data = (await res.json().catch(() => ({}))) as { id?: string };
        return {
          deliveryStatus: 'sent',
          providerMessageId: data.id || `msg_${crypto.randomUUID().slice(0, 12)}`,
        };
      }
      return { deliveryStatus: 'failed', providerMessageId: null };
    } catch {
      return { deliveryStatus: 'failed', providerMessageId: null };
    }
  }

  return {
    deliveryStatus: 'simulated_dev',
    providerMessageId: `dev_mail_${crypto.randomUUID().slice(0, 12)}`,
  };
}
