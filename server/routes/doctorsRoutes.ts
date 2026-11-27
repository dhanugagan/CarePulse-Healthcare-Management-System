import crypto from 'crypto';
import express, { type RequestHandler } from 'express';
import type Database from 'better-sqlite3';
import { recordAuditLog } from '../services/auditService.js';
import {
  DEFAULT_BRANCH_ID,
  DEFAULT_HOSPITAL_ID,
  hasPermission,
  isSuperAdmin,
  resolveTargetHospitalId,
} from '../services/rbacService.js';
import {
  extractBearerToken,
  type EnterpriseAuthRequest,
} from '../middleware/authMiddleware.js';
import { APPOINTMENT_TIME_SLOTS, enterpriseDoctorCreateSchema } from '../validation.js';

export function createDoctorsRouter(deps: {
  db: Database.Database;
  requireAuth: RequestHandler;
  sensitiveLimiter: RequestHandler;
}): express.Router {
  const { db, requireAuth, sensitiveLimiter } = deps;
  const router = express.Router();

  router.get('/', (req, res) => {
    const requestedHospital =
      typeof req.query.hospitalId === 'string' && req.query.hospitalId.trim()
        ? req.query.hospitalId.trim()
        : DEFAULT_HOSPITAL_ID;
    const department =
      typeof req.query.department === 'string' && req.query.department !== 'All'
        ? req.query.department.trim()
        : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';

    const conditions = ['hospital_id = ?', "status = 'active'"];
    const params: string[] = [requestedHospital];
    if (department) {
      conditions.push('department_name = ?');
      params.push(department);
    }
    if (q) {
      conditions.push('(full_name LIKE ? OR specialization LIKE ? OR department_name LIKE ?)');
      const like = `%${q}%`;
      params.push(like, like, like);
    }

    const rows = db
      .prepare(
        `SELECT id, hospital_id, branch_id, department_id, doctor_code, full_name, department_name,
                specialization, experience_years, contact_info, bio, avatar_url, availability_json, status
         FROM doctors WHERE ${conditions.join(' AND ')} ORDER BY full_name ASC`
      )
      .all(...params) as Array<{
      id: string;
      hospital_id: string;
      branch_id: string | null;
      department_id: string | null;
      doctor_code: string;
      full_name: string;
      department_name: string;
      specialization: string;
      experience_years: number;
      contact_info: string;
      bio: string;
      avatar_url: string;
      availability_json: string;
      status: string;
    }>;

    const doctors = rows.map((d) => ({
      id: d.id,
      hospitalId: d.hospital_id,
      doctorCode: d.doctor_code,
      doctorName: d.full_name,
      department: d.department_name,
      specialization: d.specialization,
      experienceYears: d.experience_years,
      contactInformation: d.contact_info,
      bio: d.bio,
      avatarUrl: d.avatar_url,
      availability: JSON.parse(d.availability_json || '[]') as string[],
      status: d.status,
    }));

    res.json({ doctors });
  });

  router.post('/', sensitiveLimiter, requireAuth, (req: EnterpriseAuthRequest, res) => {
    const actor = req.auth!;
    if (!hasPermission(actor, 'doctors:write')) {
      res.status(403).json({ error: 'Forbidden: administrator privileges required to create doctors.' });
      return;
    }

    const parsed = enterpriseDoctorCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid doctor payload.' });
      return;
    }

    const data = parsed.data;
    const scope = resolveTargetHospitalId(actor, data.hospitalId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }

    const hospitalId = scope.hospitalId;
    const doctorId = `doc_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
    const doctorCode = `CP-DOC-${String(Math.floor(1000 + Math.random() * 9000))}`;
    const now = new Date().toISOString();

    const tx = db.transaction(() => {
      const deptCode = data.departmentName.toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 16);
      let dept = db
        .prepare('SELECT id FROM departments WHERE hospital_id = ? AND name = ?')
        .get(hospitalId, data.departmentName) as { id: string } | undefined;

      if (!dept) {
        const deptId = `dept_${crypto.randomUUID().slice(0, 12)}`;
        const branch = db
          .prepare('SELECT id FROM branches WHERE hospital_id = ? AND is_primary = 1 LIMIT 1')
          .get(hospitalId) as { id: string } | undefined;
        db.prepare(
          `INSERT INTO departments (id, hospital_id, branch_id, code, name, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(
          deptId,
          hospitalId,
          branch?.id || DEFAULT_BRANCH_ID,
          deptCode || 'DEPT',
          data.departmentName,
          now,
          now
        );
        dept = { id: deptId };
      }

      db.prepare(
        `INSERT INTO doctors (
          id, hospital_id, branch_id, department_id, doctor_code, full_name, department_name,
          specialization, license_number, experience_years, contact_info, bio, avatar_url,
          availability_json, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`
      ).run(
        doctorId,
        hospitalId,
        DEFAULT_BRANCH_ID,
        dept.id,
        doctorCode,
        data.fullName,
        data.departmentName,
        data.specialization,
        data.licenseNumber,
        data.experienceYears,
        data.contactInfo,
        data.bio,
        data.avatarUrl,
        JSON.stringify(data.availability),
        now,
        now
      );

      for (const day of data.availability) {
        db.prepare(
          `INSERT OR IGNORE INTO doctor_schedules (
            id, hospital_id, doctor_id, day_of_week, start_time, end_time, slot_duration_minutes, is_active, created_at, updated_at
          ) VALUES (?, ?, ?, ?, '09:00', '17:00', 30, 1, ?, ?)`
        ).run(`sch_${doctorId}_${day.toLowerCase()}`, hospitalId, doctorId, day, now, now);
      }

      recordAuditLog(db, {
        hospitalId,
        actorUserId: actor.userId,
        actorRole: actor.roles[0] || 'Admin',
        action: 'DOCTOR_CREATED',
        resourceType: 'doctor',
        resourceId: doctorCode,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        details: `Created physician ${data.fullName} (${data.departmentName}).`,
      });
    });

    tx();

    const created = db.prepare('SELECT * FROM doctors WHERE id = ?').get(doctorId);
    res.status(201).json({ doctor: created });
  });

  router.get('/:id', (req: EnterpriseAuthRequest, res) => {
    const idParam = req.params.id;
    const doctor = db
      .prepare('SELECT * FROM doctors WHERE id = ? OR doctor_code = ?')
      .get(idParam, idParam) as
      | {
          id: string;
          hospital_id: string;
          doctor_code: string;
          full_name: string;
          department_name: string;
          specialization: string;
          experience_years: number;
          contact_info: string;
          bio: string;
          avatar_url: string;
          availability_json: string;
          status: string;
        }
      | undefined;

    if (!doctor) {
      res.status(404).json({ error: 'Doctor not found.' });
      return;
    }

    // If caller passes an authenticated context (optional), enforce cross-tenant privacy if non-super-admin
    const bearer = extractBearerToken(req);
    if (bearer && req.auth && !isSuperAdmin(req.auth) && req.auth.hospitalId !== doctor.hospital_id) {
      res.status(403).json({ error: 'Cross-hospital doctor access denied.' });
      return;
    }

    const schedules = db
      .prepare('SELECT day_of_week, start_time, end_time, slot_duration_minutes, is_active FROM doctor_schedules WHERE doctor_id = ?')
      .all(doctor.id) as Array<{
      day_of_week: string;
      start_time: string;
      end_time: string;
      slot_duration_minutes: number;
      is_active: number;
    }>;

    let slots: Array<{ time: string; available: boolean }> | undefined;
    const dateParam = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
      const [y, m, d] = dateParam.split('-').map(Number);
      const weekday = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
        weekday: 'long',
        timeZone: 'UTC',
      });
      const availableDays = JSON.parse(doctor.availability_json || '[]') as string[];
      if (!availableDays.includes(weekday)) {
        slots = APPOINTMENT_TIME_SLOTS.map((time) => ({ time, available: false }));
      } else {
        const bookedRows = db
          .prepare(
            `SELECT appointment_time FROM appointments
             WHERE doctor_id = ? AND appointment_date = ? AND status IN ('Pending', 'Scheduled', 'Confirmed', 'CheckedIn')`
          )
          .all(doctor.id, dateParam) as Array<{ appointment_time: string }>;
        const bookedSet = new Set(bookedRows.map((r) => r.appointment_time));
        slots = APPOINTMENT_TIME_SLOTS.map((time) => ({
          time,
          available: !bookedSet.has(time),
        }));
      }
    }

    res.json({
      doctor: {
        id: doctor.id,
        hospitalId: doctor.hospital_id,
        doctorCode: doctor.doctor_code,
        doctorName: doctor.full_name,
        department: doctor.department_name,
        specialization: doctor.specialization,
        experienceYears: doctor.experience_years,
        contactInformation: doctor.contact_info,
        bio: doctor.bio,
        avatarUrl: doctor.avatar_url,
        availability: JSON.parse(doctor.availability_json || '[]') as string[],
        status: doctor.status,
      },
      schedules,
      ...(slots ? { slots } : {}),
    });
  });

  return router;
}
