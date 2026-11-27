// @vitest-environment node
import os from 'os';
import path from 'path';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createCarePulseApp, type TokenVerifierFn } from '../../server/app';
import { generateTotpCode } from '../../server/services/cryptoService';
import type { AuthEmailPayload } from '../../server/services/emailService';
import type { VerifiedFirebaseUser } from '../../server/services/firebaseTokenVerifier';
import { importFirestoreExportNonDestructive } from '../../server/services/firestoreMigrationService';
import { ENTERPRISE_ROLES } from '../../server/services/rbacService';

const MOCK_FIREBASE_USERS: Record<string, VerifiedFirebaseUser> = {
  'fb-super-admin': {
    uid: 'uid_fb_super_admin',
    email: 'dhanushudedar@gmail.com',
    emailVerified: true,
    name: 'Platform Super Admin',
    isAdminClaim: true,
  },
  'fb-patient': {
    uid: 'uid_fb_pat_1',
    email: 'fb.patient@synthetic.carepulse.example',
    emailVerified: true,
    name: 'Firebase Patient',
    isAdminClaim: false,
  },
};

const mockFirebaseVerifier: TokenVerifierFn = async (token: string) =>
  MOCK_FIREBASE_USERS[token] || null;

describe('CarePulse Enterprise – Phase 1 Foundation, Auth, 10-Role RBAC, Tenant Isolation & Relational DB', () => {
  const sentEmails: AuthEmailPayload[] = [];
  let ctx: ReturnType<typeof createCarePulseApp>;
  let app: ReturnType<typeof createCarePulseApp>['app'];

  let superAdminToken = '';
  let hospAHospAdminToken = '';
  let hospBId = '';
  let hospBAdminToken = '';
  let patientAToken = '';
  let patientBToken = '';
  let patientAId = '';
  let patientBId = '';
  let doctorBId = '';
  let appointmentAId = '';

  beforeAll(async () => {
    process.env.CAREPULSE_UPLOADS_DIR = path.join(
      os.tmpdir(),
      `carepulse_p1_uploads_${Date.now()}`
    );

    ctx = createCarePulseApp({
      dbPath: ':memory:',
      tokenVerifier: mockFirebaseVerifier,
      mailDispatcher: async (payload) => {
        sentEmails.push(payload);
        return { deliveryStatus: 'simulated_dev', providerMessageId: `test_${Date.now()}` };
      },
    });
    app = ctx.app;

    // Bootstrap Super Admin via Firebase Auth & issue an Enterprise Hospital Admin in Hospital A + Hospital B
    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer fb-super-admin');
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.roles).toContain('Super Admin');
    superAdminToken = 'fb-super-admin';

    // Create Hospital A Admin via Super Admin
    const createAdmARes = await request(app)
      .post('/api/admin/users')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        fullName: 'Hospital A Admin',
        email: 'admin.a@synthetic.carepulse.example',
        password: 'AdminPassword123!',
        roleName: 'Hospital Admin',
        emailVerified: true,
      });
    expect(createAdmARes.status).toBe(201);

    const loginAdmA = await request(app).post('/api/auth/login').send({
      email: 'admin.a@synthetic.carepulse.example',
      password: 'AdminPassword123!',
    });
    expect(loginAdmA.status).toBe(200);
    hospAHospAdminToken = loginAdmA.body.sessionToken;

    // Provision a second hospital tenant (Hospital B) via Super Admin
    const createHospB = await request(app)
      .post('/api/admin/hospitals')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        code: 'CP-WEST',
        name: 'CarePulse West Campus',
        timezone: 'America/Los_Angeles',
      });
    expect(createHospB.status).toBe(201);
    hospBId = createHospB.body.hospital.id;

    // Create Hospital B Admin & Doctor
    const createAdmB = await request(app)
      .post('/api/admin/users')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        hospitalId: hospBId,
        fullName: 'Hospital B Admin',
        email: 'admin.b@synthetic.carepulse.example',
        password: 'AdminPassword123!',
        roleName: 'Hospital Admin',
        emailVerified: true,
      });
    expect(createAdmB.status).toBe(201);

    const loginAdmB = await request(app).post('/api/auth/login').send({
      email: 'admin.b@synthetic.carepulse.example',
      password: 'AdminPassword123!',
    });
    expect(loginAdmB.status).toBe(200);
    hospBAdminToken = loginAdmB.body.sessionToken;

    const createDocB = await request(app)
      .post('/api/doctors')
      .set('Authorization', `Bearer ${hospBAdminToken}`)
      .send({
        fullName: 'Dr. Nina Kapoor',
        departmentName: 'Cardiology',
        specialization: 'Non-Invasive Cardiology',
        experienceYears: 9,
        contactInfo: 'west-cardio@carepulse.clinic',
        bio: 'West Campus cardiologist.',
        availability: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
      });
    expect(createDocB.status).toBe(201);
    doctorBId = createDocB.body.doctor.id;
  });

  it('seeds all 23 Phase 1 relational tables and all 10 enterprise roles cleanly', () => {
    const tables = (
      ctx.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as Array<{ name: string }>
    ).map((r) => r.name);

    const requiredTables = [
      'hospitals',
      'branches',
      'departments',
      'users',
      'roles',
      'permissions',
      'user_roles',
      'doctors',
      'nurses',
      'patients',
      'patient_contacts',
      'patient_consents',
      'appointments',
      'doctor_schedules',
      'encounters',
      'clinical_notes',
      'diagnoses',
      'allergies',
      'vitals',
      'prescriptions',
      'medical_documents',
      'notifications',
      'audit_logs',
    ];
    for (const tbl of requiredTables) {
      expect(tables).toContain(tbl);
    }

    const roleRows = (
      ctx.db.prepare('SELECT name FROM roles').all() as Array<{ name: string }>
    ).map((r) => r.name);
    for (const role of ENTERPRISE_ROLES) {
      expect(roleRows).toContain(role);
    }
  });

  it('supports user registration, email verification, login, logout session revocation, and preserves Firebase Auth', async () => {
    // Register Patient A
    const regA = await request(app).post('/api/auth/register').send({
      fullName: 'Alice Mercer',
      email: 'alice.mercer@synthetic.carepulse.example',
      password: 'PatientPassword1!',
      phone: '+1-555-019-1001',
    });
    expect(regA.status).toBe(201);
    expect(regA.body.user.role).toBe('Patient');
    expect(regA.body.user.emailVerified).toBe(false);

    // Unverified user cannot log in yet
    const blockedLogin = await request(app).post('/api/auth/login').send({
      email: 'alice.mercer@synthetic.carepulse.example',
      password: 'PatientPassword1!',
    });
    expect(blockedLogin.status).toBe(403);

    // Verify email using dispatched token
    const verifyMail = sentEmails.find(
      (m) => m.to === 'alice.mercer@synthetic.carepulse.example' && m.template === 'email_verification'
    );
    expect(verifyMail).toBeDefined();

    const verifyRes = await request(app).post('/api/auth/verify-email').send({
      token: verifyMail!.token,
    });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.verified).toBe(true);

    // Login succeeds after verification
    const loginA = await request(app).post('/api/auth/login').send({
      email: 'alice.mercer@synthetic.carepulse.example',
      password: 'PatientPassword1!',
    });
    expect(loginA.status).toBe(200);
    expect(loginA.body.sessionToken).toMatch(/^cp_sess_/);
    patientAToken = loginA.body.sessionToken;

    // Register & verify Patient B for cross-patient IDOR tests
    await request(app).post('/api/auth/register').send({
      fullName: 'Bob Sterling',
      email: 'bob.sterling@synthetic.carepulse.example',
      password: 'PatientPassword2!',
      phone: '+1-555-019-2002',
    });
    const verifyMailB = sentEmails.find(
      (m) => m.to === 'bob.sterling@synthetic.carepulse.example' && m.template === 'email_verification'
    );
    await request(app).post('/api/auth/verify-email').send({ token: verifyMailB!.token });
    const loginB = await request(app).post('/api/auth/login').send({
      email: 'bob.sterling@synthetic.carepulse.example',
      password: 'PatientPassword2!',
    });
    patientBToken = loginB.body.sessionToken;

    // Firebase Auth user also maps cleanly to Patient role
    const fbMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer fb-patient');
    expect(fbMe.status).toBe(200);
    expect(fbMe.body.user.roles).toContain('Patient');

    // Logout revokes session token immediately
    const tempLogin = await request(app).post('/api/auth/login').send({
      email: 'alice.mercer@synthetic.carepulse.example',
      password: 'PatientPassword1!',
    });
    const tempToken = tempLogin.body.sessionToken;
    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${tempToken}`);
    expect(logoutRes.status).toBe(200);

    const revokedMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${tempToken}`);
    expect(revokedMe.status).toBe(401);
  });

  it('enforces failed login lockout and password recovery flow without leaking tokens', async () => {
    await request(app).post('/api/auth/register').send({
      fullName: 'Lockout Test User',
      email: 'lockout@synthetic.carepulse.example',
      password: 'LockoutPass1!',
    });
    const vMail = sentEmails.find(
      (m) => m.to === 'lockout@synthetic.carepulse.example' && m.template === 'email_verification'
    );
    await request(app).post('/api/auth/verify-email').send({ token: vMail!.token });

    // 4 wrong attempts -> 401; 5th -> 423 Locked
    for (let i = 0; i < 4; i++) {
      const bad = await request(app).post('/api/auth/login').send({
        email: 'lockout@synthetic.carepulse.example',
        password: 'WrongPassword99!',
      });
      expect(bad.status).toBe(401);
    }

    const fifth = await request(app).post('/api/auth/login').send({
      email: 'lockout@synthetic.carepulse.example',
      password: 'WrongPassword99!',
    });
    expect(fifth.status).toBe(423);

    // Even valid password is blocked while locked
    const stillLocked = await request(app).post('/api/auth/login').send({
      email: 'lockout@synthetic.carepulse.example',
      password: 'LockoutPass1!',
    });
    expect(stillLocked.status).toBe(423);

    // Password recovery unlocks account & sets new password without returning token in HTTP body
    const forgotRes = await request(app).post('/api/auth/forgot-password').send({
      email: 'lockout@synthetic.carepulse.example',
    });
    expect(forgotRes.status).toBe(200);
    expect(JSON.stringify(forgotRes.body)).not.toContain('cp_rst_');

    const resetMail = sentEmails.find(
      (m) => m.to === 'lockout@synthetic.carepulse.example' && m.template === 'password_reset'
    );
    expect(resetMail).toBeDefined();

    const resetRes = await request(app).post('/api/auth/reset-password').send({
      token: resetMail!.token,
      newPassword: 'NewRecoveredPass2!',
    });
    expect(resetRes.status).toBe(200);

    const recoveredLogin = await request(app).post('/api/auth/login').send({
      email: 'lockout@synthetic.carepulse.example',
      password: 'NewRecoveredPass2!',
    });
    expect(recoveredLogin.status).toBe(200);
  });

  it('supports TOTP MFA enrollment and challenge verification for privileged users', async () => {
    const setupRes = await request(app)
      .post('/api/auth/mfa/setup')
      .set('Authorization', `Bearer ${hospAHospAdminToken}`);
    expect(setupRes.status).toBe(200);
    expect(setupRes.body.otpauthUri).toContain('otpauth://totp/');
    const secret = setupRes.body.secret as string;

    const code = generateTotpCode(secret);
    const verifyRes = await request(app)
      .post('/api/auth/mfa/verify')
      .set('Authorization', `Bearer ${hospAHospAdminToken}`)
      .send({ code });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.mfaEnabled).toBe(true);

    // Next login requires MFA challenge
    const challengeLogin = await request(app).post('/api/auth/login').send({
      email: 'admin.a@synthetic.carepulse.example',
      password: 'AdminPassword123!',
    });
    expect(challengeLogin.status).toBe(200);
    expect(challengeLogin.body.mfaRequired).toBe(true);
    expect(challengeLogin.body.challengeToken).toBeTruthy();

    const completeMfa = await request(app).post('/api/auth/mfa/verify').send({
      challengeToken: challengeLogin.body.challengeToken,
      code: generateTotpCode(secret),
    });
    expect(completeMfa.status).toBe(200);
    expect(completeMfa.body.sessionToken).toMatch(/^cp_sess_/);
    hospAHospAdminToken = completeMfa.body.sessionToken;
  });

  it('enforces role-based authorization across all 10 roles and prevents privilege escalation', async () => {
    const roleTokens: Record<string, string> = {};
    const staffRoles = [
      'Doctor',
      'Nurse',
      'Receptionist',
      'Lab Technician',
      'Pharmacist',
      'Accountant',
      'Insurance Officer',
    ] as const;

    for (const roleName of staffRoles) {
      const email = `${roleName.toLowerCase().replace(/\s+/g, '.')}@synthetic.carepulse.example`;
      const createRes = await request(app)
        .post('/api/admin/users')
        .set('Authorization', `Bearer ${hospAHospAdminToken}`)
        .send({
          fullName: `${roleName} User`,
          email,
          password: 'StaffPassword1!',
          roleName,
          emailVerified: true,
        });
      expect(createRes.status).toBe(201);

      const loginRes = await request(app).post('/api/auth/login').send({
        email,
        password: 'StaffPassword1!',
      });
      expect(loginRes.status).toBe(200);
      roleTokens[roleName] = loginRes.body.sessionToken;
    }

    // Hospital Admin cannot assign Super Admin role
    const escRes = await request(app)
      .post('/api/admin/users')
      .set('Authorization', `Bearer ${hospAHospAdminToken}`)
      .send({
        fullName: 'Escalation Attempt',
        email: 'escalate@synthetic.carepulse.example',
        password: 'StaffPassword1!',
        roleName: 'Super Admin',
      });
    expect(escRes.status).toBe(403);

    // Only Super Admin, Hospital Admin, Accountant can access /api/admin/dashboard
    expect(
      (await request(app).get('/api/admin/dashboard').set('Authorization', `Bearer ${roleTokens['Accountant']}`)).status
    ).toBe(200);
    expect(
      (await request(app).get('/api/admin/dashboard').set('Authorization', `Bearer ${roleTokens['Doctor']}`)).status
    ).toBe(403);
    expect(
      (await request(app).get('/api/admin/dashboard').set('Authorization', `Bearer ${patientAToken}`)).status
    ).toBe(403);

    // Non-admin roles cannot access /api/admin/users
    for (const role of staffRoles) {
      const r = await request(app)
        .get('/api/admin/users')
        .set('Authorization', `Bearer ${roleTokens[role]}`);
      expect(r.status).toBe(403);
    }

    // Pharmacist cannot create new patients; Receptionist can
    const pharmCreatePat = await request(app)
      .post('/api/patients')
      .set('Authorization', `Bearer ${roleTokens['Pharmacist']}`)
      .send({});
    expect(pharmCreatePat.status).toBe(403);
  });

  it('implements patient CRUD, duplicate prevention, and blocks unauthorized cross-patient IDOR access', async () => {
    const createPatA = await request(app)
      .post('/api/patients')
      .set('Authorization', `Bearer ${patientAToken}`)
      .send({
        fullName: 'Alice Mercer',
        email: 'alice.mercer@synthetic.carepulse.example',
        phone: '+1-555-019-1001',
        dateOfBirth: '1990-04-12',
        gender: 'Female',
        address: '418 Maple Ridge Ave, Portland, OR',
        emergencyContactName: 'Clara Mercer',
        emergencyContactPhone: '+1-555-019-1002',
        identificationType: 'Passport',
        identificationNumber: 'P90412',
        allergies: 'Penicillin',
        privacyConsent: true,
      });
    expect(createPatA.status).toBe(201);
    patientAId = createPatA.body.patient.id;

    // Duplicate patient detection
    const dupPat = await request(app)
      .post('/api/patients')
      .set('Authorization', `Bearer ${hospAHospAdminToken}`)
      .send({
        fullName: 'Alice Mercer Duplicate',
        email: 'alice.mercer@synthetic.carepulse.example',
        phone: '+1-555-019-1001',
        dateOfBirth: '1990-04-12',
        gender: 'Female',
        address: '418 Maple Ridge Ave, Portland, OR',
        emergencyContactName: 'Clara Mercer',
        emergencyContactPhone: '+1-555-019-1002',
        identificationType: 'Passport',
        identificationNumber: 'P90412',
        privacyConsent: true,
      });
    expect(dupPat.status).toBe(409);

    // Create Patient B profile
    const createPatB = await request(app)
      .post('/api/patients')
      .set('Authorization', `Bearer ${patientBToken}`)
      .send({
        fullName: 'Bob Sterling',
        email: 'bob.sterling@synthetic.carepulse.example',
        phone: '+1-555-019-2002',
        dateOfBirth: '1986-09-20',
        gender: 'Male',
        address: '712 Oak Street, Seattle, WA',
        emergencyContactName: 'Eve Sterling',
        emergencyContactPhone: '+1-555-019-2003',
        identificationType: 'Driver License',
        identificationNumber: 'DL-7721',
        privacyConsent: true,
      });
    expect(createPatB.status).toBe(201);
    patientBId = createPatB.body.patient.id;

    // Patient B cannot read or update Patient A's record (IDOR blocked)
    const idorRead = await request(app)
      .get(`/api/patients/${patientAId}`)
      .set('Authorization', `Bearer ${patientBToken}`);
    expect(idorRead.status).toBe(403);

    const idorPatch = await request(app)
      .patch(`/api/patients/${patientAId}`)
      .set('Authorization', `Bearer ${patientBToken}`)
      .send({ address: 'Hijacked Address 999' });
    expect(idorPatch.status).toBe(403);

    // Patient A can read and update own record; listing /api/patients returns only self
    const ownList = await request(app)
      .get('/api/patients')
      .set('Authorization', `Bearer ${patientAToken}`);
    expect(ownList.status).toBe(200);
    expect(ownList.body.patients).toHaveLength(1);
    expect(ownList.body.patients[0].id).toBe(patientAId);

    const ownPatch = await request(app)
      .patch(`/api/patients/${patientAId}`)
      .set('Authorization', `Bearer ${patientAToken}`)
      .send({ address: '500 Updated Clinic Way, Portland, OR' });
    expect(ownPatch.status).toBe(200);
    expect(ownPatch.body.patient.address).toContain('500 Updated Clinic Way');
  });

  it('prevents double booking through database constraints and supports appointment lifecycle', async () => {
    // Choose a Monday (2026-12-07 is a Monday)
    const bookRes = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${patientAToken}`)
      .send({
        doctorId: 'doc_mei_chen',
        appointmentDate: '2026-12-07',
        appointmentTime: '10:00',
        reason: 'Preventive cardiology consultation',
      });
    expect(bookRes.status).toBe(201);
    appointmentAId = bookRes.body.appointment.id;

    // Duplicate booking for same doctor/date/time fails with 409 Conflict
    const doubleBookRes = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${patientBToken}`)
      .send({
        doctorId: 'doc_mei_chen',
        appointmentDate: '2026-12-07',
        appointmentTime: '10:00',
        reason: 'Conflicting booking attempt',
      });
    expect(doubleBookRes.status).toBe(409);

    // Doctor slot availability reflects booked 10:00 slot
    const docDetail = await request(app).get('/api/doctors/doc_mei_chen?date=2026-12-07');
    expect(docDetail.status).toBe(200);
    const slot1000 = docDetail.body.slots.find((s: { time: string }) => s.time === '10:00');
    expect(slot1000.available).toBe(false);

    // Patient cannot confirm own appointment; Hospital Admin can confirm
    const patConfirm = await request(app)
      .patch(`/api/appointments/${appointmentAId}`)
      .set('Authorization', `Bearer ${patientAToken}`)
      .send({ action: 'confirm' });
    expect(patConfirm.status).toBe(403);

    const adminConfirm = await request(app)
      .patch(`/api/appointments/${appointmentAId}`)
      .set('Authorization', `Bearer ${hospAHospAdminToken}`)
      .send({ action: 'confirm', adminRemarks: 'Confirmed for Suite 204' });
    expect(adminConfirm.status).toBe(200);
    expect(adminConfirm.body.appointment.status).toBe('Confirmed');

    // Patient B cannot cancel Patient A's appointment
    const crossCancel = await request(app)
      .delete(`/api/appointments/${appointmentAId}`)
      .set('Authorization', `Bearer ${patientBToken}`);
    expect(crossCancel.status).toBe(403);
  });

  it('enforces strict cross-hospital tenant isolation while permitting Super Admin governance', async () => {
    // Hospital B Admin tries to read Hospital A Patient A -> 403
    const crossPatRead = await request(app)
      .get(`/api/patients/${patientAId}`)
      .set('Authorization', `Bearer ${hospBAdminToken}`);
    expect(crossPatRead.status).toBe(403);

    // Hospital B Admin tries to query Hospital A dashboard -> 403
    const crossDash = await request(app)
      .get('/api/admin/dashboard?hospitalId=hosp_carepulse_hq')
      .set('Authorization', `Bearer ${hospBAdminToken}`);
    expect(crossDash.status).toBe(403);

    // Patient A in Hospital A tries to book Doctor in Hospital B -> 404/403
    const crossDocBook = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${patientAToken}`)
      .send({
        doctorId: doctorBId,
        appointmentDate: '2026-12-07',
        appointmentTime: '11:00',
        reason: 'Cross-hospital doctor booking attempt',
      });
    expect([403, 404]).toContain(crossDocBook.status);

    // Super Admin CAN inspect Hospital B dashboard and audit logs
    const superDashB = await request(app)
      .get(`/api/admin/dashboard?hospitalId=${hospBId}`)
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(superDashB.status).toBe(200);
    expect(superDashB.body.metrics.totalDoctors).toBe(1);
  });

  it('validates file upload, enforces private document isolation, and records immutable audit logs', async () => {
    const badFile = await request(app)
      .post('/api/documents/upload')
      .set('Authorization', `Bearer ${patientAToken}`)
      .attach('file', Buffer.from('not a pdf'), {
        filename: 'spoof.pdf',
        contentType: 'application/pdf',
      });
    expect(badFile.status).toBe(400);

    const validUpload = await request(app)
      .post('/api/documents/upload')
      .set('Authorization', `Bearer ${patientAToken}`)
      .attach('file', Buffer.from('%PDF-1.5 enterprise report'), {
        filename: 'ecg_report.pdf',
        contentType: 'application/pdf',
      });
    expect(validUpload.status).toBe(201);
    const fileId = validUpload.body.storageFileId as string;

    const crossDownload = await request(app)
      .get(`/api/documents/file/${fileId}/download`)
      .set('Authorization', `Bearer ${patientBToken}`);
    expect(crossDownload.status).toBe(403);

    const ownDownload = await request(app)
      .get(`/api/documents/file/${fileId}/download`)
      .set('Authorization', `Bearer ${patientAToken}`);
    expect(ownDownload.status).toBe(200);

    // Verify audit logs captured auth, patient access, booking, document upload/download, and tenant denials
    const auditRes = await request(app)
      .get('/api/admin/audit-logs?limit=100')
      .set('Authorization', `Bearer ${hospAHospAdminToken}`);
    expect(auditRes.status).toBe(200);
    const actions = (auditRes.body.auditLogs as Array<{ action: string }>).map((a) => a.action);
    expect(actions).toContain('AUTH_REGISTER');
    expect(actions).toContain('AUTH_LOGIN_SUCCESS');
    expect(actions).toContain('PATIENT_CREATED');
    expect(actions).toContain('APPOINTMENT_BOOKED');
    expect(actions).toContain('DOCUMENT_UPLOADED');
    expect(actions).toContain('DOCUMENT_DOWNLOADED');
    expect(actions).toContain('AUTHORIZATION_DENIED');
  });

  it('idempotently imports a read-only Firestore snapshot without duplicating records', () => {
    const snapshot = {
      patients: [
        {
          uid: 'uid_fs_mig_1',
          patientId: 'CP-PT-2025-8801',
          fullName: 'Migrated Patient',
          email: 'migrated.patient@synthetic.carepulse.example',
          phone: '+1-555-019-8801',
          dateOfBirth: '1985-03-22',
          gender: 'Female' as const,
          address: '10 Migration Rd',
          emergencyContactName: 'Emergency One',
          emergencyContactPhone: '+1-555-019-8802',
          identificationType: 'Passport',
          identificationNumber: 'M8801',
          medicalHistory: {
            allergies: 'Latex',
            currentMedications: 'None',
            pastMedicalHistory: 'None',
            familyMedicalHistory: 'None',
            insuranceProvider: 'CarePulse Insure',
            insurancePolicyNumber: 'CPI-8801',
            primaryPhysicianId: 'doc_mei_chen',
          },
          privacyConsent: true,
          createdAt: '2025-11-01T00:00:00.000Z',
          updatedAt: '2025-11-01T00:00:00.000Z',
        },
      ],
    };

    const first = importFirestoreExportNonDestructive(ctx.db, snapshot);
    expect(first.patientsImported).toBe(1);

    const second = importFirestoreExportNonDestructive(ctx.db, snapshot);
    expect(second.patientsImported).toBe(0);
  });
});
