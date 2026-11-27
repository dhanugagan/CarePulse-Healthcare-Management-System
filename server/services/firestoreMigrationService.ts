import crypto from 'crypto';
import type Database from 'better-sqlite3';
import { DEFAULT_BRANCH_ID, DEFAULT_HOSPITAL_ID } from './rbacService.js';
import type {
  AppointmentRecord,
  AuditLogRecord,
  DoctorRecord,
  MedicalDocumentRecord,
  NotificationRecord,
  PatientRecord,
} from '../../src/types/carepulse.js';

export interface FirestoreExportSnapshot {
  hospitalId?: string;
  doctors?: DoctorRecord[];
  patients?: PatientRecord[];
  appointments?: AppointmentRecord[];
  medicalDocuments?: MedicalDocumentRecord[];
  notifications?: NotificationRecord[];
  auditLogs?: AuditLogRecord[];
}

export interface MigrationSummary {
  hospitalId: string;
  doctorsImported: number;
  patientsImported: number;
  appointmentsImported: number;
  documentsImported: number;
  notificationsImported: number;
  auditLogsImported: number;
}

/**
 * Safely and idempotently imports a read-only Firestore JSON snapshot into the
 * CarePulse Enterprise relational tables without modifying Firestore source data.
 */
export function importFirestoreExportNonDestructive(
  db: Database.Database,
  snapshot: FirestoreExportSnapshot
): MigrationSummary {
  const hospitalId = snapshot.hospitalId || DEFAULT_HOSPITAL_ID;
  const now = new Date().toISOString();

  const summary: MigrationSummary = {
    hospitalId,
    doctorsImported: 0,
    patientsImported: 0,
    appointmentsImported: 0,
    documentsImported: 0,
    notificationsImported: 0,
    auditLogsImported: 0,
  };

  const patientIdByUid = new Map<string, string>();

  const tx = db.transaction(() => {
    for (const doc of snapshot.doctors || []) {
      const deptCode = doc.department.toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 24) || 'GENERAL';
      const deptId = `dept_${hospitalId}_${deptCode.toLowerCase()}`;
      db.prepare(
        `INSERT OR IGNORE INTO departments (id, hospital_id, branch_id, code, name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(deptId, hospitalId, DEFAULT_BRANCH_ID, deptCode, doc.department, now, now);

      const res = db
        .prepare(
          `INSERT OR IGNORE INTO doctors (
            id, hospital_id, branch_id, department_id, doctor_code, full_name,
            department_name, specialization, experience_years, contact_info, bio, avatar_url,
            availability_json, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`
        )
        .run(
          doc.id,
          hospitalId,
          DEFAULT_BRANCH_ID,
          deptId,
          `CP-DOC-${doc.id.slice(0, 12).toUpperCase()}`,
          doc.doctorName,
          doc.department,
          doc.specialization,
          doc.experienceYears,
          doc.contactInformation,
          doc.bio,
          doc.avatarUrl,
          JSON.stringify(doc.availability || []),
          now,
          now
        );
      if (res.changes > 0) summary.doctorsImported += 1;

      for (const day of doc.availability || []) {
        db.prepare(
          `INSERT OR IGNORE INTO doctor_schedules (
            id, hospital_id, doctor_id, day_of_week, start_time, end_time, slot_duration_minutes, is_active, created_at, updated_at
          ) VALUES (?, ?, ?, ?, '09:00', '17:00', 30, 1, ?, ?)`
        ).run(`sch_${doc.id}_${day.toLowerCase()}`, hospitalId, doc.id, day, now, now);
      }
    }

    const patientRole = db.prepare("SELECT id FROM roles WHERE name = 'Patient'").get() as {
      id: string;
    };

    for (const pat of snapshot.patients || []) {
      const userId = `usr_mig_${crypto.createHash('sha256').update(pat.uid).digest('hex').slice(0, 14)}`;
      const patId = `pat_mig_${crypto.createHash('sha256').update(pat.uid).digest('hex').slice(0, 14)}`;

      db.prepare(
        `INSERT OR IGNORE INTO users (
          id, hospital_id, branch_id, firebase_uid, email, full_name, phone, status, email_verified, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', 1, ?, ?)`
      ).run(
        userId,
        hospitalId,
        DEFAULT_BRANCH_ID,
        pat.uid,
        pat.email.toLowerCase(),
        pat.fullName,
        pat.phone,
        pat.createdAt || now,
        pat.updatedAt || now
      );

      const resolvedUser = db
        .prepare('SELECT id FROM users WHERE email = ? OR firebase_uid = ? LIMIT 1')
        .get(pat.email.toLowerCase(), pat.uid) as { id: string };

      db.prepare(
        `INSERT OR IGNORE INTO user_roles (id, user_id, role_id, hospital_id, branch_id, assigned_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        `ur_${crypto.randomUUID().slice(0, 12)}`,
        resolvedUser.id,
        patientRole.id,
        hospitalId,
        DEFAULT_BRANCH_ID,
        now
      );

      const insPat = db
        .prepare(
          `INSERT OR IGNORE INTO patients (
            id, hospital_id, branch_id, user_id, patient_code, full_name, email, phone,
            date_of_birth, gender, address, identification_type, identification_number,
            primary_physician_id, past_medical_history, family_medical_history, current_medications,
            insurance_provider, insurance_policy_number, privacy_consent, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`
        )
        .run(
          patId,
          hospitalId,
          DEFAULT_BRANCH_ID,
          resolvedUser.id,
          pat.patientId,
          pat.fullName,
          pat.email.toLowerCase(),
          pat.phone,
          pat.dateOfBirth,
          pat.gender,
          pat.address,
          pat.identificationType,
          pat.identificationNumber,
          pat.medicalHistory?.primaryPhysicianId || null,
          pat.medicalHistory?.pastMedicalHistory || 'None reported',
          pat.medicalHistory?.familyMedicalHistory || 'None reported',
          pat.medicalHistory?.currentMedications || 'None reported',
          pat.medicalHistory?.insuranceProvider || '',
          pat.medicalHistory?.insurancePolicyNumber || '',
          pat.privacyConsent ? 1 : 0,
          pat.createdAt || now,
          pat.updatedAt || now
        );

      const existingPat = db
        .prepare('SELECT id FROM patients WHERE patient_code = ?')
        .get(pat.patientId) as { id: string } | undefined;
      if (existingPat) {
        patientIdByUid.set(pat.uid, existingPat.id);
      }

      if (insPat.changes > 0) {
        summary.patientsImported += 1;

        if (pat.emergencyContactName && pat.emergencyContactPhone) {
          db.prepare(
            `INSERT OR IGNORE INTO patient_contacts (
              id, hospital_id, patient_id, contact_name, relationship, phone, is_emergency, is_primary, created_at, updated_at
            ) VALUES (?, ?, ?, ?, 'Emergency Contact', ?, 1, 1, ?, ?)`
          ).run(
            `pc_${crypto.randomUUID().slice(0, 12)}`,
            hospitalId,
            patId,
            pat.emergencyContactName,
            pat.emergencyContactPhone,
            pat.createdAt || now,
            pat.updatedAt || now
          );
        }

        db.prepare(
          `INSERT OR IGNORE INTO patient_consents (
            id, hospital_id, patient_id, consent_type, purpose, granted, granted_at, recorded_by, version, created_at
          ) VALUES (?, ?, ?, 'HIPAA_DPDP_PRIVACY', 'Clinical care and coordination', ?, ?, ?, '1.0', ?)`
        ).run(
          `pcon_${crypto.randomUUID().slice(0, 12)}`,
          hospitalId,
          patId,
          pat.privacyConsent ? 1 : 0,
          pat.createdAt || now,
          resolvedUser.id,
          pat.createdAt || now
        );

        const allergyText = pat.medicalHistory?.allergies?.trim();
        if (allergyText && allergyText.toLowerCase() !== 'none' && allergyText.toLowerCase() !== 'none reported') {
          db.prepare(
            `INSERT OR IGNORE INTO allergies (
              id, hospital_id, patient_id, allergen, reaction, severity, status, recorded_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, 'Reported at intake', 'moderate', 'active', ?, ?, ?)`
          ).run(
            `alg_${crypto.randomUUID().slice(0, 12)}`,
            hospitalId,
            patId,
            allergyText,
            resolvedUser.id,
            now,
            now
          );
        }
      }
    }

    for (const apt of snapshot.appointments || []) {
      const patientId = patientIdByUid.get(apt.patientUid);
      if (!patientId) continue;

      const res = db
        .prepare(
          `INSERT OR IGNORE INTO appointments (
            id, hospital_id, branch_id, appointment_code, patient_id, doctor_id,
            appointment_date, appointment_time, slot_key, reason, notes, status, admin_remarks,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          apt.id,
          hospitalId,
          DEFAULT_BRANCH_ID,
          apt.appointmentId,
          patientId,
          apt.doctorId,
          apt.appointmentDate,
          apt.appointmentTime,
          apt.slotKey,
          apt.reason,
          apt.notes || '',
          apt.status,
          apt.adminRemarks || '',
          apt.createdAt || now,
          apt.updatedAt || now
        );
      if (res.changes > 0) summary.appointmentsImported += 1;
    }

    for (const docItem of snapshot.medicalDocuments || []) {
      const patientId = patientIdByUid.get(docItem.patientUid);
      if (!patientId) continue;
      const res = db
        .prepare(
          `INSERT OR IGNORE INTO medical_documents (
            id, hospital_id, patient_id, document_name, document_type, mime_type,
            file_size, storage_provider, storage_file_id, storage_path, is_private, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
        )
        .run(
          docItem.id,
          hospitalId,
          patientId,
          docItem.documentName,
          docItem.documentType,
          docItem.mimeType,
          docItem.fileSize,
          docItem.storageProvider,
          docItem.storageFileId,
          docItem.storagePath || `medical-documents/${docItem.patientUid}/${docItem.storageFileId}`,
          docItem.uploadedAt || now
        );
      if (res.changes > 0) summary.documentsImported += 1;
    }

    for (const notif of snapshot.notifications || []) {
      const res = db
        .prepare(
          `INSERT OR IGNORE INTO notifications (
            id, hospitalId, patientId, appointmentId, recipientPhone, channel, message,
            notificationType, deliveryStatus, providerSid, createdAt
          ) VALUES (?, ?, ?, ?, ?, 'sms', ?, ?, ?, ?, ?)`
        )
        .run(
          notif.id,
          hospitalId,
          notif.patientUid,
          notif.appointmentId,
          notif.recipientPhone,
          notif.message,
          notif.notificationType,
          notif.deliveryStatus,
          notif.providerSid,
          notif.createdAt || now
        );
      if (res.changes > 0) summary.notificationsImported += 1;
    }

    for (const aud of snapshot.auditLogs || []) {
      const res = db
        .prepare(
          `INSERT OR IGNORE INTO audit_logs (
            id, hospital_id, actor_user_id, actor_role, action, resource_type, resource_id, outcome, details, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'success', ?, ?)`
        )
        .run(
          aud.id,
          hospitalId,
          aud.actorUid,
          aud.userRole,
          aud.action,
          aud.resourceType,
          aud.resourceId,
          aud.details,
          aud.timestamp || now
        );
      if (res.changes > 0) summary.auditLogsImported += 1;
    }
  });

  tx();
  return summary;
}
