import crypto from 'crypto';
import express, { type RequestHandler } from 'express';
import type Database from 'better-sqlite3';
import { recordAuditLog } from '../services/auditService.js';
import {
  hasPermission,
  resolveTargetHospitalId,
} from '../services/rbacService.js';
import { dispatchAppointmentNotification } from '../services/twilioService.js';
import type { EnterpriseAuthRequest } from '../middleware/authMiddleware.js';
import {
  enterpriseAppointmentCreateSchema,
  enterpriseAppointmentUpdateSchema,
} from '../validation.js';

function buildSlotKey(doctorId: string, appointmentDate: string, appointmentTime: string): string {
  return `${doctorId}_${appointmentDate}_${appointmentTime.replace(':', '')}`.replace(
    /[^a-zA-Z0-9_-]/g,
    ''
  );
}

export function createAppointmentsRouter(deps: {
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
      res.status(403).json({ error: scope.error });
      return;
    }

    const canReadAll = hasPermission(actor, 'appointments:read_all');
    const conditions = ['a.hospital_id = ?'];
    const params: Array<string | number> = [scope.hospitalId];

    if (!canReadAll) {
      const ownPatient = db
        .prepare('SELECT id FROM patients WHERE user_id = ? AND hospital_id = ? AND deleted_at IS NULL')
        .get(actor.userId, actor.hospitalId) as { id: string } | undefined;

      if (!ownPatient) {
        res.json({ appointments: [], page: 1, limit: 25, total: 0 });
        return;
      }
      conditions.push('a.patient_id = ?');
      params.push(ownPatient.id);
    }

    if (typeof req.query.status === 'string' && req.query.status !== 'All') {
      conditions.push('a.status = ?');
      params.push(req.query.status);
    }
    if (typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)) {
      conditions.push('a.appointment_date = ?');
      params.push(req.query.date);
    }
    if (typeof req.query.doctorId === 'string' && req.query.doctorId.trim()) {
      conditions.push('a.doctor_id = ?');
      params.push(req.query.doctorId.trim());
    }

    const page = Math.max(1, Number(req.query.page || 1) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 25) || 25));
    const offset = (page - 1) * limit;

    const whereSql = conditions.join(' AND ');
    const countRow = db
      .prepare(`SELECT COUNT(*) as total FROM appointments a WHERE ${whereSql}`)
      .get(...params) as { total: number };

    const rows = db
      .prepare(
        `SELECT a.*, p.full_name as patient_name, p.patient_code, d.full_name as doctor_name, d.department_name
         FROM appointments a
         JOIN patients p ON p.id = a.patient_id
         JOIN doctors d ON d.id = a.doctor_id
         WHERE ${whereSql}
         ORDER BY a.appointment_date DESC, a.appointment_time DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset);

    res.json({ appointments: rows, page, limit, total: countRow.total });
  });

  router.post('/', sensitiveLimiter, requireAuth, (req: EnterpriseAuthRequest, res) => {
    const actor = req.auth!;
    if (!hasPermission(actor, 'appointments:create')) {
      res.status(403).json({ error: 'Forbidden: role cannot book appointments.' });
      return;
    }

    const parsed = enterpriseAppointmentCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid appointment payload.' });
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
        resourceType: 'appointment',
        resourceId: data.hospitalId || 'unknown',
        outcome: 'denied',
        ipAddress: req.ip,
        details: 'Attempted cross-hospital appointment creation.',
      });
      res.status(403).json({ error: scope.error });
      return;
    }

    const hospitalId = scope.hospitalId;
    const canManageAll = hasPermission(actor, 'appointments:read_all');

    let targetPatient:
      | { id: string; hospital_id: string; patient_code: string; phone: string }
      | undefined;

    if (canManageAll && data.patientId) {
      targetPatient = db
        .prepare(
          'SELECT id, hospital_id, patient_code, phone FROM patients WHERE (id = ? OR patient_code = ?) AND deleted_at IS NULL'
        )
        .get(data.patientId, data.patientId) as typeof targetPatient;
    } else {
      targetPatient = db
        .prepare(
          'SELECT id, hospital_id, patient_code, phone FROM patients WHERE user_id = ? AND hospital_id = ? AND deleted_at IS NULL'
        )
        .get(actor.userId, hospitalId) as typeof targetPatient;
    }

    if (!targetPatient) {
      res.status(404).json({ error: 'Patient profile not found for this hospital.' });
      return;
    }
    if (targetPatient.hospital_id !== hospitalId) {
      res.status(403).json({ error: 'Cross-hospital patient booking denied.' });
      return;
    }
    if (!canManageAll && data.patientId && data.patientId !== targetPatient.id && data.patientId !== targetPatient.patient_code) {
      res.status(403).json({ error: 'Patients cannot book appointments on behalf of another patient.' });
      return;
    }

    const doctor = db
      .prepare('SELECT id, hospital_id, branch_id, department_id, full_name, availability_json, status FROM doctors WHERE id = ?')
      .get(data.doctorId) as
      | {
          id: string;
          hospital_id: string;
          branch_id: string | null;
          department_id: string | null;
          full_name: string;
          availability_json: string;
          status: string;
        }
      | undefined;

    if (!doctor || doctor.hospital_id !== hospitalId || doctor.status !== 'active') {
      res.status(404).json({ error: 'Selected physician is unavailable in this hospital.' });
      return;
    }

    // Weekday availability verification
    const [y, m, d] = data.appointmentDate.split('-').map(Number);
    const weekday = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
      weekday: 'long',
      timeZone: 'UTC',
    });
    const availDays = JSON.parse(doctor.availability_json || '[]') as string[];
    if (availDays.length > 0 && !availDays.includes(weekday)) {
      res.status(400).json({ error: `${doctor.full_name} is not available on ${weekday}.` });
      return;
    }

    const aptId = `apt_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const aptCode = `CP-APT-${new Date().getFullYear()}-${String(
      Math.floor(10000 + Math.random() * 90000)
    )}`;
    const slotKey = buildSlotKey(doctor.id, data.appointmentDate, data.appointmentTime);
    const now = new Date().toISOString();

    try {
      const tx = db.transaction(() => {
        db.prepare(
          `INSERT INTO appointments (
            id, hospital_id, branch_id, department_id, appointment_code, patient_id, doctor_id,
            appointment_date, appointment_time, slot_key, reason, notes, status, admin_remarks,
            booked_by_user_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', '', ?, ?, ?)`
        ).run(
          aptId,
          hospitalId,
          doctor.branch_id,
          doctor.department_id,
          aptCode,
          targetPatient!.id,
          doctor.id,
          data.appointmentDate,
          data.appointmentTime,
          slotKey,
          data.reason,
          data.notes,
          actor.userId,
          now,
          now
        );

        recordAuditLog(db, {
          hospitalId,
          actorUserId: actor.userId,
          actorRole: actor.roles[0] || 'User',
          action: 'APPOINTMENT_BOOKED',
          resourceType: 'appointment',
          resourceId: aptCode,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
          details: `Booked ${doctor.full_name} on ${data.appointmentDate} at ${data.appointmentTime}.`,
        });
      });

      tx();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('UNIQUE constraint failed') || msg.includes('idx_appointments_active_slot')) {
        res.status(409).json({
          error: 'This physician time slot is already booked. Please select a different slot.',
        });
        return;
      }
      throw err;
    }

    const created = db.prepare('SELECT * FROM appointments WHERE id = ?').get(aptId);
    res.status(201).json({ appointment: created });
  });

  router.patch('/:id', sensitiveLimiter, requireAuth, async (req: EnterpriseAuthRequest, res) => {
    const actor = req.auth!;
    const idParam = req.params.id;

    const apt = db
      .prepare(
        `SELECT a.*, p.user_id as patient_user_id, p.phone as patient_phone, d.full_name as doctor_name
         FROM appointments a
         JOIN patients p ON p.id = a.patient_id
         JOIN doctors d ON d.id = a.doctor_id
         WHERE a.id = ? OR a.appointment_code = ?`
      )
      .get(idParam, idParam) as
      | {
          id: string;
          hospital_id: string;
          appointment_code: string;
          doctor_id: string;
          doctor_name: string;
          patient_id: string;
          patient_user_id: string | null;
          patient_phone: string;
          appointment_date: string;
          appointment_time: string;
          status: string;
        }
      | undefined;

    if (!apt) {
      res.status(404).json({ error: 'Appointment not found.' });
      return;
    }

    const scope = resolveTargetHospitalId(actor, apt.hospital_id);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }

    const parsed = enterpriseAppointmentUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid appointment update.' });
      return;
    }

    const data = parsed.data;
    const canManageAll = hasPermission(actor, 'appointments:manage_all');
    const isOwnPatient = apt.patient_user_id === actor.userId;

    if (!canManageAll) {
      if (!isOwnPatient || data.action !== 'cancel') {
        res.status(403).json({
          error: 'Patients may only cancel their own active appointments.',
        });
        return;
      }
      if (apt.status === 'Completed' || apt.status === 'Cancelled') {
        res.status(400).json({ error: `Cannot cancel an appointment in ${apt.status} status.` });
        return;
      }
    }

    const nextDate = data.appointmentDate || apt.appointment_date;
    const nextTime = data.appointmentTime || apt.appointment_time;
    const statusMap: Record<typeof data.action, string> = {
      confirm: 'Confirmed',
      schedule: 'Scheduled',
      reschedule: 'Scheduled',
      checkin: 'CheckedIn',
      complete: 'Completed',
      cancel: 'Cancelled',
      no_show: 'NoShow',
    };
    const nextStatus = statusMap[data.action];
    const nextSlotKey = buildSlotKey(apt.doctor_id, nextDate, nextTime);
    const now = new Date().toISOString();

    try {
      const tx = db.transaction(() => {
        db.prepare(
          `UPDATE appointments
           SET appointment_date = ?, appointment_time = ?, slot_key = ?, status = ?,
               admin_remarks = ?, cancelled_at = CASE WHEN ? = 'Cancelled' THEN ? ELSE cancelled_at END,
               cancellation_reason = COALESCE(?, cancellation_reason),
               updated_at = ?
           WHERE id = ?`
        ).run(
          nextDate,
          nextTime,
          nextSlotKey,
          nextStatus,
          data.adminRemarks,
          nextStatus,
          now,
          data.cancellationReason || null,
          now,
          apt.id
        );

        recordAuditLog(db, {
          hospitalId: apt.hospital_id,
          actorUserId: actor.userId,
          actorRole: actor.roles[0] || 'User',
          action: `APPOINTMENT_${data.action.toUpperCase()}`,
          resourceType: 'appointment',
          resourceId: apt.appointment_code,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
          details: `Transitioned ${apt.appointment_code} from ${apt.status} to ${nextStatus}.`,
        });
      });
      tx();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('UNIQUE constraint failed') || msg.includes('idx_appointments_active_slot')) {
        res.status(409).json({ error: 'The requested reschedule slot is already booked.' });
        return;
      }
      throw err;
    }

    if (data.action === 'confirm' || data.action === 'schedule' || data.action === 'reschedule' || data.action === 'cancel') {
      await dispatchAppointmentNotification(db, {
        patientId: apt.patient_id,
        appointmentId: apt.id,
        recipientPhone: apt.patient_phone,
        notificationType: `appointment_${data.action}`,
        message: `CarePulse: Appointment ${apt.appointment_code} with ${apt.doctor_name} is ${nextStatus} for ${nextDate} at ${nextTime}.`,
        dedupeKey: `${apt.patient_id}:${apt.id}:${data.action}:${nextDate}:${nextTime}`,
      });
    }

    const updated = db.prepare('SELECT * FROM appointments WHERE id = ?').get(apt.id);
    res.json({ appointment: updated });
  });

  router.delete('/:id', sensitiveLimiter, requireAuth, (req: EnterpriseAuthRequest, res) => {
    const actor = req.auth!;
    const idParam = req.params.id;
    const apt = db
      .prepare(
        `SELECT a.*, p.user_id as patient_user_id
         FROM appointments a JOIN patients p ON p.id = a.patient_id
         WHERE a.id = ? OR a.appointment_code = ?`
      )
      .get(idParam, idParam) as
      | {
          id: string;
          hospital_id: string;
          appointment_code: string;
          status: string;
          patient_user_id: string | null;
        }
      | undefined;

    if (!apt) {
      res.status(404).json({ error: 'Appointment not found.' });
      return;
    }

    const scope = resolveTargetHospitalId(actor, apt.hospital_id);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }

    const canManageAll = hasPermission(actor, 'appointments:manage_all');
    const isOwner = apt.patient_user_id === actor.userId && hasPermission(actor, 'appointments:cancel_own');
    if (!canManageAll && !isOwner) {
      res.status(403).json({ error: 'Access denied to cancel/delete this appointment.' });
      return;
    }

    if (!canManageAll && apt.status === 'Completed') {
      res.status(400).json({ error: 'Completed clinical appointments cannot be cancelled by patients.' });
      return;
    }

    const now = new Date().toISOString();
    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE appointments SET status = 'Cancelled', cancelled_at = ?, cancellation_reason = ?, updated_at = ? WHERE id = ?`
      ).run(now, 'Cancelled via API', now, apt.id);

      recordAuditLog(db, {
        hospitalId: apt.hospital_id,
        actorUserId: actor.userId,
        actorRole: actor.roles[0] || 'User',
        action: 'APPOINTMENT_CANCELLED',
        resourceType: 'appointment',
        resourceId: apt.appointment_code,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        details: `Appointment ${apt.appointment_code} marked Cancelled.`,
      });
    });

    tx();
    res.json({ cancelled: true, appointmentCode: apt.appointment_code });
  });

  return router;
}
