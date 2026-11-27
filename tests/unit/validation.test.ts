import { describe, expect, it } from 'vitest';
import {
  adminAppointmentActionSchema,
  appointmentCreateSchema,
  doctorManageSchema,
  documentUploadMetaSchema,
  monitoringReportSchema,
  patientIntakeValidationSchema,
  patientRegistrationSchema,
  patientUpdateSchema,
} from '../../server/validation';
import { validateMedicalDocumentBuffer } from '../../server/services/fileValidation';
import { scrubSensitiveRecord, scrubSensitiveText } from '../../server/services/sentryService';
import { isVerifiedAdminEmail } from '../../server/services/firebaseTokenVerifier';
import { makeSlotKey } from '../../src/lib/firestoreService';

describe('CarePulse Validation, File Inspection, PII Scrubbing & Admin Role Logic', () => {
  it('validates a complete patient registration payload and patient intake schema', () => {
    const basePayload = {
      fullName: 'Alice Mercer',
      email: 'alice.mercer@example.com',
      phone: '+1-555-013-2201',
      dateOfBirth: '1988-05-14',
      gender: 'Female' as const,
      address: '100 Clinic Ave, Portland, OR',
      emergencyContactName: 'Bob Mercer',
      emergencyContactPhone: '+1-555-013-2202',
      identificationType: 'Passport',
      identificationNumber: 'P901234',
      medicalHistory: {
        allergies: 'None',
        currentMedications: 'None',
        pastMedicalHistory: 'Healthy',
        familyMedicalHistory: 'None',
        insuranceProvider: 'CareHealth',
        insurancePolicyNumber: 'CH-1102',
        primaryPhysicianId: 'doc_mei_chen',
      },
      privacyConsent: true,
    };

    expect(
      patientRegistrationSchema.safeParse({
        ...basePayload,
        password: 'SecurePassword123',
      }).success
    ).toBe(true);

    expect(patientIntakeValidationSchema.safeParse(basePayload).success).toBe(true);
  });

  it('rejects patient registration without privacy consent or invalid phone/DOB', () => {
    const result = patientRegistrationSchema.safeParse({
      fullName: 'A',
      email: 'bad-email',
      phone: '123',
      dateOfBirth: '14-05-1988',
      gender: 'Female',
      address: '10',
      emergencyContactName: 'B',
      emergencyContactPhone: '123',
      identificationType: 'ID',
      identificationNumber: '12',
      medicalHistory: {},
      password: 'short',
      privacyConsent: false,
    });

    expect(result.success).toBe(false);
  });

  it('validates partial patient profile updates and rejects invalid phone formats', () => {
    expect(
      patientUpdateSchema.safeParse({
        phone: '+1-555-222-3344',
        address: '418 Maple Ridge Ave, Portland, OR',
      }).success
    ).toBe(true);

    expect(
      patientUpdateSchema.safeParse({
        phone: 'invalid',
      }).success
    ).toBe(false);
  });

  it('validates appointment creation, admin action, doctor management, document metadata, and monitoring payloads', () => {
    expect(
      appointmentCreateSchema.safeParse({
        doctorId: 'doc_mei_chen',
        appointmentDate: '2026-12-01',
        appointmentTime: '10:30',
        reason: 'Annual cardiology screening',
        notes: 'Fasting lipids',
      }).success
    ).toBe(true);

    expect(
      adminAppointmentActionSchema.safeParse({
        action: 'confirm',
        adminRemarks: 'Confirmed for Suite 4',
      }).success
    ).toBe(true);

    expect(
      doctorManageSchema.safeParse({
        id: 'doc_samuel_alvarez',
        doctorName: 'Dr. Samuel Alvarez',
        department: 'Cardiology',
        specialization: 'Non-invasive Cardiac Imaging',
        availability: ['Monday', 'Wednesday', 'Friday'],
        contactInformation: 'cardiology@carepulse.clinic · Ext. 4120',
        bio: 'Board-certified imaging cardiologist.',
        experienceYears: 12,
      }).success
    ).toBe(true);

    expect(
      doctorManageSchema.safeParse({
        id: '../bad id',
        doctorName: 'X',
        department: 'Cardiology',
        specialization: 'Care',
        availability: [],
        contactInformation: 'x',
        bio: 'short',
        experienceYears: -1,
      }).success
    ).toBe(false);

    expect(
      documentUploadMetaSchema.safeParse({
        documentType: 'Test Report',
      }).success
    ).toBe(true);

    expect(
      monitoringReportSchema.safeParse({
        level: 'warning',
        message: 'Slow slot query',
        route: '/book',
        durationMs: 420,
      }).success
    ).toBe(true);
  });

  it('enforces PDF/JPG/JPEG/PNG magic-byte inspection, rejects spoofed or unsupported files, and generates unique safe filenames', () => {
    const validPdf = validateMedicalDocumentBuffer({
      originalName: '../../my lab result!.pdf',
      declaredMimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.7 test content'),
    });
    expect(validPdf.valid).toBe(true);
    if (validPdf.valid) {
      expect(validPdf.mimeType).toBe('application/pdf');
      expect(validPdf.safeUniqueFileName).toMatch(/^\d+_[a-f0-9]+_[a-zA-Z0-9_-]+\.pdf$/);
    }

    const validPng = validateMedicalDocumentBuffer({
      originalName: 'xray.png',
      declaredMimeType: 'image/png',
      buffer: Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
    });
    expect(validPng.valid).toBe(true);

    const validJpg = validateMedicalDocumentBuffer({
      originalName: 'scan.jpg',
      declaredMimeType: 'image/jpg',
      buffer: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00]),
    });
    expect(validJpg.valid).toBe(true);

    // Spoofed extension/MIME: plain text pretending to be PDF
    const spoofedPdf = validateMedicalDocumentBuffer({
      originalName: 'malware.pdf',
      declaredMimeType: 'application/pdf',
      buffer: Buffer.from('<script>alert(1)</script>'),
    });
    expect(spoofedPdf.valid).toBe(false);

    // Unsupported WEBP rejected
    const webpRejected = validateMedicalDocumentBuffer({
      originalName: 'scan.webp',
      declaredMimeType: 'image/webp',
      buffer: Buffer.from('RIFFxxxxWEBP'),
    });
    expect(webpRejected.valid).toBe(false);
  });

  it('scrubs PII and auth tokens before Sentry or monitoring persistence', () => {
    const scrubbedText = scrubSensitiveText(
      'Auth failed for alice@example.com phone +1-555-014-8821 Bearer eyJhbGciOi.payload.sig'
    );
    expect(scrubbedText).not.toContain('alice@example.com');
    expect(scrubbedText).not.toContain('555-014-8821');
    expect(scrubbedText).not.toContain('eyJhbGciOi');
    expect(scrubbedText).toContain('[REDACTED_EMAIL]');
    expect(scrubbedText).toContain('[REDACTED_PHONE]');
    expect(scrubbedText).toContain('Bearer [REDACTED]');

    const scrubbedObj = scrubSensitiveRecord({
      route: '/register',
      password: 'MySecretPassword',
      medicalHistory: { allergies: 'Penicillin' },
      email: 'patient@example.com',
      safeMetric: 42,
    }) as Record<string, unknown>;
    expect(scrubbedObj.password).toBe('[REDACTED]');
    expect(scrubbedObj.medicalHistory).toBe('[REDACTED]');
    expect(scrubbedObj.email).toBe('[REDACTED]');
    expect(scrubbedObj.safeMetric).toBe(42);
  });

  it('generates deterministic, rule-compliant Firestore appointment slot keys', () => {
    const key = makeSlotKey('doc_mei_chen', '2026-12-15', '09:30');
    expect(key).toBe('doc_mei_chen_2026-12-15_0930');
    expect(key).toMatch(/^[a-zA-Z0-9_-]+$/);
  });

  it('enforces verified email on administrator role checks', () => {
    expect(
      isVerifiedAdminEmail({
        uid: 'adm_1',
        email: 'dhanushudedar@gmail.com',
        emailVerified: true,
        name: 'Clinic Admin',
        isAdminClaim: true,
      })
    ).toBe(true);

    expect(
      isVerifiedAdminEmail({
        uid: 'adm_unverified',
        email: 'dhanushudedar@gmail.com',
        emailVerified: false,
        name: 'Spoofed Unverified',
        isAdminClaim: true,
      })
    ).toBe(false);

    expect(
      isVerifiedAdminEmail({
        uid: 'pat_1',
        email: 'patient@example.com',
        emailVerified: true,
        name: 'Regular Patient',
        isAdminClaim: false,
      })
    ).toBe(false);
  });
});

