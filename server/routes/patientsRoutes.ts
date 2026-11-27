import crypto from 'crypto';
import express, { type RequestHandler } from 'express';
import type Database from 'better-sqlite3';
import { recordAuditLog } from '../services/auditService.js';
import {
  DEFAULT_BRANCH_ID,
  hasPermission,
  resolveTargetHospitalId,
} from '../services/rbacService.js';
import type { EnterpriseAuthRequest } from '../middleware/authMiddleware.js';
import {
  enterprisePatientCreateSchema,
  enterprisePatientUpdateSchema,
} from '../validation.js';

export function createPatientsRouter(deps: {
  db: Database.Database;
  requireAuth: RequestHandler;
  sensitiveLimiter: RequestHandler;
}): express.Router {
  const { db, requireAuth, sensitiveLimiter } = deps;
  const router = express.Router();

  router.get('/', requireAuth, (req: EnterpriseAuthRequest, res) => {
    const actor = req.auth!;
    const requestedHospitalId =
      typeof req.query.hospitalId === 'string' ? req.query.hospitalId : undefined;
    const scope = resolveTargetHospitalId(actor, requestedHospitalId);
    if (!scope.allowed) {
      recordAuditLog(db, {
        hospitalId: actor.hospitalId,
        actorUserId: actor.userId,
        actorRole: actor.roles[0] || 'User',
        action: 'AUTHORIZATION_TENANT_DENIED',
        resourceType: 'patient',
        resourceId: requestedHospitalId || 'unknown',
        outcome: 'denied',
        ipAddress: req.ip,
        details: 'Attempted cross-hospital patient listing.',
      });
      res.status(403).json({ error: scope.error });
      return;
    }

    const search = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const page = Math.max(1, Number(req.query.page || 1) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 25) || 25));
    const offset = (page - 1) * limit;

    // Patients can only read their own record
    if (!hasPermission(actor, 'patients:read_all')) {
      const own = db
        .prepare(
          `SELECT * FROM patients WHERE hospital_id = ? AND user_id = ? AND deleted_at IS NULL`
        )
        .all(actor.hospitalId, actor.userId);
      res.json({ patients: own, page: 1, limit, total: own.length });
      return;
    }

    const conditions = ['hospital_id = ?', 'deleted_at IS NULL'];
    const params: Array<string | number> = [scope.hospitalId];
    if (search) {
      conditions.push('(full_name LIKE ? OR email LIKE ? OR phone LIKE ? OR patient_code LIKE ?)');
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }

    const whereSql = conditions.join(' AND ');
    const countRow = db
      .prepare(`SELECT COUNT(*) as total FROM patients WHERE ${whereSql}`)
      .get(...params) as { total: number };
    const rows = db
      .prepare(
        `SELECT * FROM patients WHERE ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset);

    res.json({
      patients: rows,
      page,
      limit,
      total: countRow.total,
    });
  });

  router.post('/', sensitiveLimiter, requireAuth, (req: EnterpriseAuthRequest, res) => {
    const actor = req.auth!;
    if (!hasPermission(actor, 'patients:create')) {
      res.status(403).json({ error: 'Forbidden: role cannot create patient records.' });
      return;
    }

    const parsed = enterprisePatientCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid patient payload.' });
      return;
    }

    const data = parsed.data;
    const scope = resolveTargetHospitalId(actor, data.hospitalId);
    if (!scope.allowed) {
      recordAuditLog(db, {
        hospitalId: actor.hospitalId,
        actorUserId: actor.userId,
        actorRole: actor.roles[0] || 'User',
        action: 'AUTHORIZATION_TENANT_DENIED',
        resourceType: 'patient',
        resourceId: data.hospitalId || 'unknown',
        outcome: 'denied',
        ipAddress: req.ip,
        details: 'Attempted cross-hospital patient creation.',
      });
      res.status(403).json({ error: scope.error });
      return;
    }

    const hospitalId = scope.hospitalId;
    const isSelfPatient = !hasPermission(actor, 'patients:read_all');
    const patientEmail = isSelfPatient ? actor.email : data.email;

    const dup = db
      .prepare(
        `SELECT id, patient_code FROM patients
         WHERE hospital_id = ? AND deleted_at IS NULL AND (email = ? OR (phone = ? AND date_of_birth = ?))`
      )
      .get(hospitalId, patientEmail, data.phone, data.dateOfBirth) as
      | { id: string; patient_code: string }
      | undefined;

    if (dup) {
      res.status(409).json({
        error: `Duplicate patient detected (${dup.patient_code}).`,
      });
      return;
    }

    if (isSelfPatient) {
      const existingSelf = db
        .prepare('SELECT id FROM patients WHERE user_id = ? AND deleted_at IS NULL')
        .get(actor.userId);
      if (existingSelf) {
        res.status(409).json({ error: 'Patient profile already exists for this user account.' });
        return;
      }
    }

    const patientId = `pat_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const patientCode = `CP-PT-${new Date().getFullYear()}-${String(
      Math.floor(10000 + Math.random() * 90000)
    )}`;
    const now = new Date().toISOString();

    const linkedUser = isSelfPatient
      ? actor.userId
      : (
          db
            .prepare('SELECT id FROM users WHERE email = ? AND hospital_id = ?')
            .get(patientEmail, hospitalId) as { id: string } | undefined
        )?.id || null;

    if (data.primaryPhysicianId) {
      const doctor = db
        .prepare('SELECT id FROM doctors WHERE id = ? AND hospital_id = ?')
        .get(data.primaryPhysicianId, hospitalId);
      if (!doctor) {
        res.status(400).json({ error: 'Selected primary physician does not belong to this hospital.' });
        return;
      }
    }

    const branch = db
      .prepare('SELECT id FROM branches WHERE hospital_id = ? AND is_primary = 1 LIMIT 1')
      .get(hospitalId) as { id: string } | undefined;

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO patients (
          id, hospital_id, branch_id, user_id, patient_code, full_name, email, phone,
          date_of_birth, gender, address, blood_group, identification_type, identification_number,
          primary_physician_id, past_medical_history, family_medical_history, current_medications,
          insurance_provider, insurance_policy_number, privacy_consent, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'active', ?, ?)`
      ).run(
        patientId,
        hospitalId,
        branch?.id || DEFAULT_BRANCH_ID,
        linkedUser,
        patientCode,
        data.fullName,
        patientEmail,
        data.phone,
        data.dateOfBirth,
        data.gender,
        data.address,
        data.bloodGroup,
        data.identificationType,
        data.identificationNumber,
        data.primaryPhysicianId || null,
        data.pastMedicalHistory,
        data.familyMedicalHistory,
        data.currentMedications,
        data.insuranceProvider,
        data.insurancePolicyNumber,
        now,
        now
      );

      db.prepare(
        `INSERT INTO patient_contacts (
          id, hospital_id, patient_id, contact_name, relationship, phone, is_emergency, is_primary, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'Emergency Contact', ?, 1, 1, ?, ?)`
      ).run(
        `pc_${crypto.randomUUID().slice(0, 14)}`,
        hospitalId,
        patientId,
        data.emergencyContactName,
        data.emergencyContactPhone,
        now,
        now
      );

      db.prepare(
        `INSERT INTO patient_consents (
          id, hospital_id, patient_id, consent_type, purpose, granted, granted_at, recorded_by, version, created_at
        ) VALUES (?, ?, ?, 'HIPAA_DPDP_PRIVACY', 'Clinical care and coordination', 1, ?, ?, '1.0', ?)`
      ).run(`pcon_${crypto.randomUUID().slice(0, 14)}`, hospitalId, patientId, now, actor.userId, now);

      if (data.allergies && data.allergies.toLowerCase() !== 'none reported' && data.allergies.toLowerCase() !== 'none') {
        db.prepare(
          `INSERT INTO allergies (
            id, hospital_id, patient_id, allergen, reaction, severity, status, recorded_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'Reported at registration', 'moderate', 'active', ?, ?, ?)`
        ).run(`alg_${crypto.randomUUID().slice(0, 14)}`, hospitalId, patientId, data.allergies, actor.userId, now, now);
      }

      recordAuditLog(db, {
        hospitalId,
        actorUserId: actor.userId,
        actorRole: actor.roles[0] || 'User',
        action: 'PATIENT_CREATED',
        resourceType: 'patient',
        resourceId: patientCode,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        details: `Created patient record ${patientCode}.`,
      });
    });

    tx();

    const created = db.prepare('SELECT * FROM patients WHERE id = ?').get(patientId);
    res.status(201).json({ patient: created });
  });

  router.get('/:id', requireAuth, (req: EnterpriseAuthRequest, res) => {
    const actor = req.auth!;
    const idParam = req.params.id;

    const patient = db
      .prepare('SELECT * FROM patients WHERE (id = ? OR patient_code = ?) AND deleted_at IS NULL')
      .get(idParam, idParam) as
      | { id: string; hospital_id: string; user_id: string | null; patient_code: string }
      | undefined;

    if (!patient) {
      res.status(404).json({ error: 'Patient record not found.' });
      return;
    }

    const scope = resolveTargetHospitalId(actor, patient.hospital_id);
    if (!scope.allowed) {
      recordAuditLog(db, {
        hospitalId: actor.hospitalId,
        actorUserId: actor.userId,
        actorRole: actor.roles[0] || 'User',
        action: 'AUTHORIZATION_TENANT_DENIED',
        resourceType: 'patient',
        resourceId: patient.patient_code,
        outcome: 'denied',
        ipAddress: req.ip,
        details: 'Attempted cross-hospital patient record read.',
      });
      res.status(403).json({ error: scope.error });
      return;
    }

    const canReadAll = hasPermission(actor, 'patients:read_all');
    const isOwner = patient.user_id === actor.userId;
    if (!canReadAll && !isOwner) {
      recordAuditLog(db, {
        hospitalId: actor.hospitalId,
        actorUserId: actor.userId,
        actorRole: actor.roles[0] || 'Patient',
        action: 'AUTHORIZATION_DENIED',
        resourceType: 'patient',
        resourceId: patient.patient_code,
        outcome: 'denied',
        ipAddress: req.ip,
        details: 'Unauthorized patient record access attempt.',
      });
      res.status(403).json({ error: 'Access denied to another patient record.' });
      return;
    }

    const contacts = db.prepare('SELECT * FROM patient_contacts WHERE patient_id = ?').all(patient.id);
    const consents = db.prepare('SELECT * FROM patient_consents WHERE patient_id = ?').all(patient.id);
    const allergies = db.prepare('SELECT * FROM allergies WHERE patient_id = ?').all(patient.id);

    recordAuditLog(db, {
      hospitalId: patient.hospital_id,
      actorUserId: actor.userId,
      actorRole: actor.roles[0] || 'User',
      action: 'PATIENT_RECORD_ACCESSED',
      resourceType: 'patient',
      resourceId: patient.patient_code,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
      details: `Viewed patient record ${patient.patient_code}.`,
    });

    res.json({ patient, contacts, consents, allergies });
  });

  router.patch('/:id', sensitiveLimiter, requireAuth, (req: EnterpriseAuthRequest, res) => {
    const actor = req.auth!;
    const idParam = req.params.id;

    const patient = db
      .prepare('SELECT * FROM patients WHERE (id = ? OR patient_code = ?) AND deleted_at IS NULL')
      .get(idParam, idParam) as
      | { id: string; hospital_id: string; user_id: string | null; patient_code: string }
      | undefined;

    if (!patient) {
      res.status(404).json({ error: 'Patient record not found.' });
      return;
    }

    const scope = resolveTargetHospitalId(actor, patient.hospital_id);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }

    const canUpdateAll = hasPermission(actor, 'patients:update_all');
    const isOwner = patient.user_id === actor.userId && hasPermission(actor, 'patients:update_own');
    if (!canUpdateAll && !isOwner) {
      res.status(403).json({ error: 'Access denied to update this patient record.' });
      return;
    }

    const parsed = enterprisePatientUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update payload.' });
      return;
    }

    const u = parsed.data;
    const now = new Date().toISOString();

    const tx = db.transaction(() => {
      const updates: string[] = [];
      const values: Array<string> = [];
      const map: Record<string, string | undefined> = {
        full_name: u.fullName,
        phone: u.phone,
        address: u.address,
        blood_group: u.bloodGroup,
        current_medications: u.currentMedications,
        past_medical_history: u.pastMedicalHistory,
        family_medical_history: u.familyMedicalHistory,
        insurance_provider: u.insuranceProvider,
        insurance_policy_number: u.insurancePolicyNumber,
      };
      for (const [col, val] of Object.entries(map)) {
        if (val !== undefined) {
          updates.push(`${col} = ?`);
          values.push(val);
        }
      }

      if (updates.length > 0) {
        updates.push('updated_at = ?');
        values.push(now, patient.id);
        db.prepare(`UPDATE patients SET ${updates.join(', ')} WHERE id = ?`).run(...values);
      }

      if (u.emergencyContactName !== undefined || u.emergencyContactPhone !== undefined) {
        const contact = db
          .prepare('SELECT id, contact_name, phone FROM patient_contacts WHERE patient_id = ? AND is_emergency = 1 LIMIT 1')
          .get(patient.id) as { id: string; contact_name: string; phone: string } | undefined;

        if (contact) {
          db.prepare(
            `UPDATE patient_contacts SET contact_name = ?, phone = ?, updated_at = ? WHERE id = ?`
          ).run(
            u.emergencyContactName ?? contact.contact_name,
            u.emergencyContactPhone ?? contact.phone,
            now,
            contact.id
          );
        }
      }

      recordAuditLog(db, {
        hospitalId: patient.hospital_id,
        actorUserId: actor.userId,
        actorRole: actor.roles[0] || 'User',
        action: 'PATIENT_RECORD_UPDATED',
        resourceType: 'patient',
        resourceId: patient.patient_code,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        details: `Updated patient record ${patient.patient_code}.`,
      });
    });

    tx();
    const updated = db.prepare('SELECT * FROM patients WHERE id = ?').get(patient.id);
    res.json({ patient: updated });
  });

  return router;
}
