import { FieldValue, getFirestore, type Firestore } from 'firebase-admin/firestore';
import {
  getOrInitFirebaseAdminApp,
  hasServiceAccountCredentials,
  loadFirebaseAppletConfig,
} from './firebaseTokenVerifier.js';
import type { AppointmentStatus, DoctorRecord, NotificationDeliveryStatus } from '../../src/types/carepulse.js';

export function isAdminFirestoreConfigured(): boolean {
  return hasServiceAccountCredentials();
}

function getAdminFirestore(): Firestore | null {
  if (!hasServiceAccountCredentials()) {
    return null;
  }
  const app = getOrInitFirebaseAdminApp();
  if (!app) return null;

  const cfg = loadFirebaseAppletConfig();
  if (cfg.firestoreDatabaseId && cfg.firestoreDatabaseId !== '(default)') {
    return getFirestore(app, cfg.firestoreDatabaseId);
  }
  return getFirestore(app);
}

/**
 * Applies a validated administrator appointment status update via Firebase Admin SDK
 * when service account credentials are present.
 * Note: Admin SDK bypasses Firestore rules, so callers MUST already be verified as admins
 * by requireFirebaseAuth + isVerifiedAdminEmail before calling this helper.
 */
export async function adminApplyAppointmentActionInFirestore(params: {
  adminUid: string;
  appointmentDocId: string;
  action: 'confirm' | 'schedule' | 'reschedule' | 'complete' | 'cancel';
  nextDate?: string;
  nextTime?: string;
  adminRemarks: string;
  smsResult?: {
    deliveryStatus: NotificationDeliveryStatus;
    providerSid: string | null;
    message: string;
    notificationType: string;
  } | null;
}): Promise<{ persistedInFirestore: boolean }> {
  const fsDb = getAdminFirestore();
  if (!fsDb) {
    return { persistedInFirestore: false };
  }

  const aptRef = fsDb.collection('appointments').doc(params.appointmentDocId);
  const aptSnap = await aptRef.get();
  if (!aptSnap.exists) {
    throw new Error('Appointment record not found in Firestore.');
  }

  const current = aptSnap.data() as {
    appointmentId: string;
    patientUid: string;
    patientName: string;
    patientPhone: string;
    doctorId: string;
    appointmentDate: string;
    appointmentTime: string;
    slotKey: string;
  };

  const statusMap: Record<typeof params.action, AppointmentStatus> = {
    confirm: 'Confirmed',
    schedule: 'Scheduled',
    reschedule: 'Scheduled',
    complete: 'Completed',
    cancel: 'Cancelled',
  };

  const nextStatus = statusMap[params.action];
  const nextDate = params.nextDate || current.appointmentDate;
  const nextTime = params.nextTime || current.appointmentTime;
  const nextSlotKey = `${current.doctorId}_${nextDate}_${nextTime.replace(':', '')}`.replace(
    /[^a-zA-Z0-9_-]/g,
    ''
  );
  const slotChanged = nextSlotKey !== current.slotKey;

  if (slotChanged && (params.action === 'reschedule' || params.action === 'schedule')) {
    const slotSnap = await fsDb.collection('appointmentSlots').doc(nextSlotKey).get();
    if (slotSnap.exists && (slotSnap.data() as { status?: string })?.status !== 'Cancelled') {
      throw new Error('The target date and time slot is already booked for this physician.');
    }
  }

  const batch = fsDb.batch();
  batch.update(aptRef, {
    appointmentDate: nextDate,
    appointmentTime: nextTime,
    slotKey: nextSlotKey,
    status: nextStatus,
    adminRemarks: params.adminRemarks,
    updatedAt: FieldValue.serverTimestamp(),
  });

  if (slotChanged && current.slotKey) {
    batch.update(fsDb.collection('appointmentSlots').doc(current.slotKey), {
      status: 'Cancelled',
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  batch.set(fsDb.collection('appointmentSlots').doc(nextSlotKey), {
    slotKey: nextSlotKey,
    doctorId: current.doctorId,
    appointmentDate: nextDate,
    appointmentTime: nextTime,
    appointmentId: params.appointmentDocId,
    status: nextStatus,
    updatedAt: FieldValue.serverTimestamp(),
  });

  if (params.smsResult) {
    const notifId = `notif_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    batch.set(fsDb.collection('notifications').doc(notifId), {
      id: notifId,
      patientUid: current.patientUid,
      patientName: current.patientName,
      appointmentId: params.appointmentDocId,
      appointmentCode: current.appointmentId,
      recipientPhone: current.patientPhone,
      message: params.smsResult.message,
      notificationType: params.smsResult.notificationType,
      deliveryStatus: params.smsResult.deliveryStatus,
      providerSid: params.smsResult.providerSid,
      createdAt: FieldValue.serverTimestamp(),
    });
  }

  const logId = `aud_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  batch.set(fsDb.collection('auditLogs').doc(logId), {
    id: logId,
    actorUid: params.adminUid,
    userRole: 'admin',
    action: `ADMIN_APPOINTMENT_${params.action.toUpperCase()}`,
    resourceType: 'appointment',
    resourceId: current.appointmentId,
    details: `Server-verified status update to ${nextStatus} (${nextDate} ${nextTime}).`,
    timestamp: FieldValue.serverTimestamp(),
  });

  await batch.commit();
  return { persistedInFirestore: true };
}

export async function adminUpsertDoctorInFirestore(params: {
  adminUid: string;
  doctor: DoctorRecord;
}): Promise<{ persistedInFirestore: boolean }> {
  const fsDb = getAdminFirestore();
  if (!fsDb) {
    return { persistedInFirestore: false };
  }

  const batch = fsDb.batch();
  batch.set(fsDb.collection('doctors').doc(params.doctor.id), params.doctor, { merge: true });
  const logId = `aud_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  batch.set(fsDb.collection('auditLogs').doc(logId), {
    id: logId,
    actorUid: params.adminUid,
    userRole: 'admin',
    action: 'ADMIN_UPSERT_DOCTOR',
    resourceType: 'doctor',
    resourceId: params.doctor.id,
    details: `Updated physician ${params.doctor.doctorName} (${params.doctor.department}).`,
    timestamp: FieldValue.serverTimestamp(),
  });
  await batch.commit();

  return { persistedInFirestore: true };
}
