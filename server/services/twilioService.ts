import crypto from 'crypto';
import type Database from 'better-sqlite3';
import type { NotificationDeliveryStatus, NotificationRecord } from '../../src/types/carepulse.js';

export function isTwilioConfigured(): boolean {
  return Boolean(
    process.env.TWILIO_ACCOUNT_SID?.trim() &&
      process.env.TWILIO_AUTH_TOKEN?.trim() &&
      process.env.TWILIO_PHONE_NUMBER?.trim()
  );
}

export interface SendAppointmentSmsInput {
  patientId: string;
  appointmentId: string | null;
  recipientPhone: string;
  notificationType: string;
  message: string;
  dedupeKey?: string;
}

export interface DispatchedNotificationResult extends NotificationRecord {
  deduplicated?: boolean;
}

function computeDedupeKey(input: SendAppointmentSmsInput): string {
  if (input.dedupeKey?.trim()) {
    return input.dedupeKey.trim().slice(0, 160);
  }
  const msgHash = crypto.createHash('sha256').update(input.message.trim()).digest('hex').slice(0, 16);
  return `${input.patientId}:${input.appointmentId || 'none'}:${input.notificationType}:${msgHash}`;
}

export async function dispatchAppointmentNotification(
  db: Database.Database,
  input: SendAppointmentSmsInput
): Promise<DispatchedNotificationResult> {
  const dedupeKey = computeDedupeKey(input);
  const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();

  // Duplicate SMS guard: avoid re-sending identical notifications within 10 minutes
  const existing = db
    .prepare(
      `SELECT * FROM notifications
       WHERE dedupeKey = ? AND createdAt >= ? AND deliveryStatus != 'failed'
       ORDER BY createdAt DESC LIMIT 1`
    )
    .get(dedupeKey, tenMinutesAgo) as
    | {
        id: string;
        patientId: string;
        appointmentId: string | null;
        recipientPhone: string;
        message: string;
        notificationType: string;
        deliveryStatus: NotificationDeliveryStatus;
        providerSid: string | null;
        createdAt: string;
      }
    | undefined;

  if (existing) {
    return {
      id: existing.id,
      patientUid: existing.patientId,
      appointmentId: existing.appointmentId,
      recipientPhone: existing.recipientPhone,
      message: existing.message,
      notificationType: existing.notificationType,
      deliveryStatus: existing.deliveryStatus,
      providerSid: existing.providerSid,
      createdAt: existing.createdAt,
      deduplicated: true,
    };
  }

  const id = `notif_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  let deliveryStatus: NotificationDeliveryStatus = 'simulated_dev';
  let providerSid: string | null = null;

  if (isTwilioConfigured()) {
    const accountSid = process.env.TWILIO_ACCOUNT_SID!.trim();
    const authToken = process.env.TWILIO_AUTH_TOKEN!.trim();
    const fromNumber = process.env.TWILIO_PHONE_NUMBER!.trim();

    try {
      const formBody = new URLSearchParams({
        To: input.recipientPhone,
        From: fromNumber,
        Body: input.message,
      });

      const credentials = Buffer.from(`${accountSid}:${authToken}`).toString('base64');
      const response = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${credentials}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: formBody.toString(),
        }
      );

      if (response.ok) {
        const data = (await response.json()) as { sid?: string };
        deliveryStatus = 'sent';
        providerSid = data.sid || null;
      } else {
        deliveryStatus = 'failed';
      }
    } catch {
      deliveryStatus = 'failed';
    }
  } else {
    deliveryStatus = 'simulated_dev';
  }

  db.prepare(`
    INSERT INTO notifications (
      id, patientId, appointmentId, recipientPhone, message,
      notificationType, deliveryStatus, providerSid, dedupeKey, createdAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.patientId,
    input.appointmentId,
    input.recipientPhone,
    input.message,
    input.notificationType,
    deliveryStatus,
    providerSid,
    dedupeKey,
    now
  );

  return {
    id,
    patientUid: input.patientId,
    appointmentId: input.appointmentId,
    recipientPhone: input.recipientPhone,
    message: input.message,
    notificationType: input.notificationType,
    deliveryStatus,
    providerSid,
    createdAt: now,
    deduplicated: false,
  };
}
