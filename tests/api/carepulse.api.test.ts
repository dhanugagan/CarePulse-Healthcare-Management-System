// @vitest-environment node
import os from 'os';
import path from 'path';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createCarePulseApp, type TokenVerifierFn } from '../../server/app';
import type { VerifiedFirebaseUser } from '../../server/services/firebaseTokenVerifier';

const MOCK_USERS: Record<string, VerifiedFirebaseUser> = {
  'token-patient-a': {
    uid: 'uid_patient_a',
    email: 'alice@synthetic.carepulse.example',
    emailVerified: true,
    name: 'Alice Henderson',
    isAdminClaim: false,
  },
  'token-patient-b': {
    uid: 'uid_patient_b',
    email: 'bob@synthetic.carepulse.example',
    emailVerified: true,
    name: 'Bob Bennett',
    isAdminClaim: false,
  },
  'token-unverified': {
    uid: 'uid_unverified',
    email: 'dhanushudedar@gmail.com',
    emailVerified: false,
    name: 'Unverified Spoof',
    isAdminClaim: false,
  },
  'token-admin': {
    uid: 'uid_admin_primary',
    email: 'dhanushudedar@gmail.com',
    emailVerified: true,
    name: 'CarePulse Admin',
    isAdminClaim: true,
  },
};

const mockVerifier: TokenVerifierFn = async (token: string) => {
  return MOCK_USERS[token] || null;
};

describe('CarePulse Firebase-Authenticated Backend API (Supertest)', () => {
  let app: ReturnType<typeof createCarePulseApp>['app'];
  let uploadedFileId = '';

  beforeAll(() => {
    process.env.CAREPULSE_UPLOADS_DIR = path.join(
      os.tmpdir(),
      `carepulse_fb_uploads_${Date.now()}`
    );
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_PHONE_NUMBER;
    delete process.env.FIREBASE_CLIENT_EMAIL;
    delete process.env.FIREBASE_PRIVATE_KEY;

    const ctx = createCarePulseApp({
      dbPath: ':memory:',
      tokenVerifier: mockVerifier,
    });
    app = ctx.app;
  });

  it('reports Firebase, storage, upload limit, Twilio SMS, and Sentry integration status on /api/health', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.maxUploadMb).toBeGreaterThanOrEqual(1);
    expect(res.body.integrations.firebase.authConfigured).toBe(true);
    expect(res.body.integrations.firebase.firestoreConnected).toBe(true);
    expect(res.body.integrations.sms.provider).toBe('development_simulator');
  });

  it('rejects unauthenticated and unverified-email requests on protected routes', async () => {
    const unauthSms = await request(app).post('/api/notifications/sms').send({});
    expect(unauthSms.status).toBe(401);

    const unauthValidate = await request(app).post('/api/patients/validate').send({});
    expect(unauthValidate.status).toBe(401);

    const unverifiedAdmin = await request(app)
      .get('/api/admin/monitoring')
      .set('Authorization', 'Bearer token-unverified');
    expect(unverifiedAdmin.status).toBe(401);

    const invalidToken = await request(app)
      .get('/api/admin/monitoring')
      .set('Authorization', 'Bearer forged-token');
    expect(invalidToken.status).toBe(401);
  });

  it('validates patient intake via Zod at POST /api/patients/validate', async () => {
    const invalidIntake = await request(app)
      .post('/api/patients/validate')
      .set('Authorization', 'Bearer token-patient-a')
      .send({
        fullName: 'A',
        phone: 'invalid',
        privacyConsent: false,
      });
    expect(invalidIntake.status).toBe(400);

    const validIntake = await request(app)
      .post('/api/patients/validate')
      .set('Authorization', 'Bearer token-patient-a')
      .send({
        fullName: 'Alice Henderson',
        phone: '+1-555-014-8821',
        dateOfBirth: '1988-05-14',
        gender: 'Female',
        address: '418 Maple Ridge Ave, Portland, OR',
        emergencyContactName: 'Arthur Henderson',
        emergencyContactPhone: '+1-555-014-8822',
        identificationType: 'Driver License',
        identificationNumber: 'DL-90412',
        medicalHistory: {
          allergies: 'None',
          currentMedications: 'None',
          pastMedicalHistory: 'None',
          familyMedicalHistory: 'None',
          insuranceProvider: 'PacificCare',
          insurancePolicyNumber: 'PCH-88412',
          primaryPhysicianId: 'doc_mei_chen',
        },
        privacyConsent: true,
      });
    expect(validIntake.status).toBe(200);
    expect(validIntake.body.valid).toBe(true);
  });

  it('enforces admin RBAC & Zod validation on POST /api/admin/doctors', async () => {
    const doctorPayload = {
      id: 'doc_samuel_alvarez',
      doctorName: 'Dr. Samuel Alvarez',
      department: 'Cardiology',
      specialization: 'Cardiac Electrophysiology',
      availability: ['Monday', 'Wednesday', 'Friday'],
      contactInformation: 'cardiology@carepulse.clinic · Ext. 4120',
      avatarUrl: '/src/assets/images/doctor_sarah_chen_1795275881273.jpg',
      bio: 'Board-certified cardiologist focusing on arrhythmia evaluation.',
      experienceYears: 11,
    };

    const patientDenied = await request(app)
      .post('/api/admin/doctors')
      .set('Authorization', 'Bearer token-patient-a')
      .send(doctorPayload);
    expect(patientDenied.status).toBe(403);

    const badDoctor = await request(app)
      .post('/api/admin/doctors')
      .set('Authorization', 'Bearer token-admin')
      .send({ ...doctorPayload, availability: [] });
    expect(badDoctor.status).toBe(400);

    const adminSave = await request(app)
      .post('/api/admin/doctors')
      .set('Authorization', 'Bearer token-admin')
      .send(doctorPayload);
    expect(adminSave.status).toBe(200);
    expect(adminSave.body.doctor.id).toBe('doc_samuel_alvarez');
  });

  it('executes admin appointment actions with Zod validation, SMS details, and duplicate SMS suppression', async () => {
    const patientForbidden = await request(app)
      .post('/api/admin/appointments/apt_500/action')
      .set('Authorization', 'Bearer token-patient-a')
      .send({
        action: 'confirm',
        adminRemarks: 'Spoofed',
        patientUid: 'uid_patient_a',
        appointmentCode: 'CP-APT-2026-0500',
        patientPhone: '+1-555-014-8821',
        doctorName: 'Dr. Mei Chen',
        currentDate: '2026-12-20',
        currentTime: '10:00',
      });
    expect(patientForbidden.status).toBe(403);

    const missingRescheduleDate = await request(app)
      .post('/api/admin/appointments/apt_500/action')
      .set('Authorization', 'Bearer token-admin')
      .send({
        action: 'reschedule',
        adminRemarks: 'Moved',
        patientUid: 'uid_patient_a',
        appointmentCode: 'CP-APT-2026-0500',
        patientPhone: '+1-555-014-8821',
        doctorName: 'Dr. Mei Chen',
        currentDate: '2026-12-20',
        currentTime: '10:00',
      });
    expect(missingRescheduleDate.status).toBe(400);

    const firstConfirm = await request(app)
      .post('/api/admin/appointments/apt_500/action')
      .set('Authorization', 'Bearer token-admin')
      .send({
        action: 'confirm',
        adminRemarks: 'Please bring previous ECG.',
        patientUid: 'uid_patient_a',
        appointmentCode: 'CP-APT-2026-0500',
        patientPhone: '+1-555-014-8821',
        doctorName: 'Dr. Mei Chen',
        currentDate: '2026-12-20',
        currentTime: '10:00',
      });
    expect(firstConfirm.status).toBe(200);
    expect(firstConfirm.body.validated).toBe(true);
    expect(firstConfirm.body.notification.deliveryStatus).toBe('simulated_dev');
    expect(firstConfirm.body.notification.message).toContain('CP-APT-2026-0500');
    expect(firstConfirm.body.notification.message).toContain('2026-12-20');
    expect(firstConfirm.body.notification.message).toContain('10:00');
    expect(firstConfirm.body.notification.deduplicated).toBeFalsy();

    const duplicateConfirm = await request(app)
      .post('/api/admin/appointments/apt_500/action')
      .set('Authorization', 'Bearer token-admin')
      .send({
        action: 'confirm',
        adminRemarks: 'Please bring previous ECG.',
        patientUid: 'uid_patient_a',
        appointmentCode: 'CP-APT-2026-0500',
        patientPhone: '+1-555-014-8821',
        doctorName: 'Dr. Mei Chen',
        currentDate: '2026-12-20',
        currentTime: '10:00',
      });
    expect(duplicateConfirm.status).toBe(200);
    expect(duplicateConfirm.body.notification.deduplicated).toBe(true);
  });

  it('dispatches SMS notifications for owner or admin and blocks cross-patient SMS spoofing', async () => {
    const spoofed = await request(app)
      .post('/api/notifications/sms')
      .set('Authorization', 'Bearer token-patient-b')
      .send({
        patientUid: 'uid_patient_a',
        appointmentId: 'apt_101',
        recipientPhone: '+1-555-014-8821',
        notificationType: 'appointment_confirmed',
        message: 'Spoofed confirmation',
      });
    expect(spoofed.status).toBe(403);

    const patientCancelSms = await request(app)
      .post('/api/notifications/sms')
      .set('Authorization', 'Bearer token-patient-a')
      .send({
        patientUid: 'uid_patient_a',
        appointmentId: 'apt_101',
        recipientPhone: '+1-555-014-8821',
        notificationType: 'appointment_cancelled',
        message: 'CarePulse: Appointment cancelled by patient.',
      });
    expect(patientCancelSms.status).toBe(201);
    expect(patientCancelSms.body.notification.deliveryStatus).toBe('simulated_dev');
  });

  it('enforces MIME + magic-byte validation, patient-scoped paths, and owner/admin download/delete access', async () => {
    // Reject unsupported extension/MIME
    const badMime = await request(app)
      .post('/api/documents/upload')
      .set('Authorization', 'Bearer token-patient-a')
      .attach('file', Buffer.from('plain text'), {
        filename: 'notes.txt',
        contentType: 'text/plain',
      });
    expect(badMime.status).toBe(400);

    // Reject spoofed .pdf containing non-PDF bytes
    const spoofedPdf = await request(app)
      .post('/api/documents/upload')
      .set('Authorization', 'Bearer token-patient-a')
      .attach('file', Buffer.from('<html>not a pdf</html>'), {
        filename: 'spoof.pdf',
        contentType: 'application/pdf',
      });
    expect(spoofedPdf.status).toBe(400);

    // Upload valid PDF as Patient A
    const uploadRes = await request(app)
      .post('/api/documents/upload')
      .set('Authorization', 'Bearer token-patient-a')
      .attach('file', Buffer.from('%PDF-1.4 synthetic lab result'), {
        filename: 'lipid_panel.pdf',
        contentType: 'application/pdf',
      });
    expect(uploadRes.status).toBe(201);
    expect(uploadRes.body.storageFileId).toBeTruthy();
    expect(uploadRes.body.storagePath).toContain('uid_patient_a/');
    uploadedFileId = uploadRes.body.storageFileId;

    // Patient B cannot download Patient A's private file (IDOR prevention)
    const crossPatientDownload = await request(app)
      .get(`/api/documents/file/${uploadedFileId}/download`)
      .set('Authorization', 'Bearer token-patient-b');
    expect(crossPatientDownload.status).toBe(403);

    // Patient A can download own file
    const ownerDownload = await request(app)
      .get(`/api/documents/file/${uploadedFileId}/download`)
      .set('Authorization', 'Bearer token-patient-a');
    expect(ownerDownload.status).toBe(200);
    expect(ownerDownload.headers['cache-control']).toBe('private, no-store');

    // Admin can download Patient A's file
    const adminDownload = await request(app)
      .get(`/api/documents/file/${uploadedFileId}/download`)
      .set('Authorization', 'Bearer token-admin');
    expect(adminDownload.status).toBe(200);

    // Patient B cannot delete Patient A's file
    const crossPatientDelete = await request(app)
      .delete(`/api/documents/file/${uploadedFileId}`)
      .set('Authorization', 'Bearer token-patient-b');
    expect(crossPatientDelete.status).toBe(403);

    // Patient A can delete own file
    const ownerDelete = await request(app)
      .delete(`/api/documents/file/${uploadedFileId}`)
      .set('Authorization', 'Bearer token-patient-a');
    expect(ownerDelete.status).toBe(200);
    expect(ownerDelete.body.deleted).toBe(true);
  });

  it('scrubs PII in monitoring telemetry and blocks non-admin access to /api/admin/monitoring', async () => {
    const reportRes = await request(app).post('/api/monitoring/report').send({
      level: 'error',
      message: 'Failed saving for alice@example.com phone +1-555-014-8821 Bearer secretTok123',
      route: '/dashboard',
      durationMs: 14,
    });
    expect(reportRes.status).toBe(201);
    expect(reportRes.body.event.message).not.toContain('alice@example.com');
    expect(reportRes.body.event.message).not.toContain('secretTok123');
    expect(reportRes.body.event.message).toContain('[REDACTED_EMAIL]');

    const patientMonitoring = await request(app)
      .get('/api/admin/monitoring')
      .set('Authorization', 'Bearer token-patient-a');
    expect(patientMonitoring.status).toBe(403);

    const adminMonitoring = await request(app)
      .get('/api/admin/monitoring')
      .set('Authorization', 'Bearer token-admin');
    expect(adminMonitoring.status).toBe(200);
    expect(adminMonitoring.body.events.length).toBeGreaterThanOrEqual(1);
    expect(adminMonitoring.body.integrations.firebase.firestoreConnected).toBe(true);
  });
});

