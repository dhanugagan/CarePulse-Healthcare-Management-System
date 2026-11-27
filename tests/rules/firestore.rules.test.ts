// @vitest-environment node
import fs from 'fs';
import path from 'path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc, deleteDoc, writeBatch } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

const emulatorAvailable = Boolean(process.env.FIRESTORE_EMULATOR_HOST);

function buildPatientDoc(uid: string, overrides: Record<string, unknown> = {}) {
  return {
    uid,
    patientId: 'CP-PT-2026-1001',
    fullName: 'Alice Henderson',
    email: 'alice@example.com',
    phone: '+1-555-014-8821',
    dateOfBirth: '1988-05-14',
    gender: 'Female',
    address: '418 Maple Ridge Ave, Portland, OR',
    emergencyContactName: 'Arthur Henderson',
    emergencyContactPhone: '+1-555-014-8822',
    identificationType: 'Driver License',
    identificationNumber: 'DL-90412',
    medicalHistory: {
      allergies: 'None reported',
      currentMedications: 'None reported',
      pastMedicalHistory: 'None reported',
      familyMedicalHistory: 'None reported',
      insuranceProvider: 'PacificCare',
      insurancePolicyNumber: 'PCH-88412',
      primaryPhysicianId: 'doc_mei_chen',
    },
    privacyConsent: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

describe.skipIf(!emulatorAvailable)('CarePulse Firestore Security Rules (Emulator Suite)', () => {
  let testEnv: RulesTestEnvironment;

  beforeAll(async () => {
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    const [host, portStr] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
    testEnv = await initializeTestEnvironment({
      projectId: 'carepulse-rules-test',
      firestore: {
        host,
        port: Number(portStr || 8080),
        rules,
      },
    });
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adminDb = ctx.firestore();
      await setDoc(doc(adminDb, 'doctors', 'doc_mei_chen'), {
        id: 'doc_mei_chen',
        doctorName: 'Dr. Mei Chen',
        department: 'Cardiology',
        specialization: 'Preventive Cardiology',
        availability: ['Monday', 'Tuesday'],
        contactInformation: 'cardiology@carepulse.clinic',
        avatarUrl: '/img.jpg',
        bio: 'Cardiologist',
        experienceYears: 14,
      });
      await setDoc(doc(adminDb, 'patients', 'uid_alice'), buildPatientDoc('uid_alice'));
      await setDoc(doc(adminDb, 'appointments', 'apt_completed'), {
        id: 'apt_completed',
        appointmentId: 'CP-APT-2026-0001',
        patientUid: 'uid_alice',
        patientCode: 'CP-PT-2026-1001',
        patientName: 'Alice Henderson',
        patientPhone: '+1-555-014-8821',
        patientEmail: 'alice@example.com',
        doctorId: 'doc_mei_chen',
        doctorName: 'Dr. Mei Chen',
        doctorDepartment: 'Cardiology',
        appointmentDate: '2026-12-01',
        appointmentTime: '09:00',
        slotKey: 'doc_mei_chen_2026-12-01_0900',
        reason: 'Follow-up check',
        notes: '',
        status: 'Completed',
        adminRemarks: 'Done',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(adminDb, 'auditLogs', 'log_1'), {
        id: 'log_1',
        actorUid: 'uid_admin',
        userRole: 'admin',
        action: 'CONFIRM_APPOINTMENT',
        resourceType: 'appointment',
        resourceId: 'apt_completed',
        details: 'Confirmed',
        timestamp: serverTimestamp(),
      });
    });
  });

  afterAll(async () => {
    await testEnv?.cleanup();
  });

  it('blocks Dirty Dozen #1 & #2: unauthenticated and cross-patient PII reads', async () => {
    const unauthDb = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(unauthDb, 'patients', 'uid_alice')));

    const bobDb = testEnv.authenticatedContext('uid_bob', {
      email: 'bob@example.com',
      email_verified: true,
    }).firestore();
    await assertFails(getDoc(doc(bobDb, 'patients', 'uid_alice')));
  });

  it('blocks Dirty Dozen #4 & #5: privilege escalation shadow fields and self-granted admin docs', async () => {
    const bobDb = testEnv.authenticatedContext('uid_bob', {
      email: 'bob@example.com',
      email_verified: true,
    }).firestore();

    await assertFails(
      setDoc(doc(bobDb, 'patients', 'uid_bob'), buildPatientDoc('uid_bob', { isAdmin: true }))
    );

    await assertFails(
      setDoc(doc(bobDb, 'admins', 'uid_bob'), {
        uid: 'uid_bob',
        email: 'bob@example.com',
        role: 'admin',
        grantedAt: serverTimestamp(),
      })
    );
  });

  it('blocks Dirty Dozen #6: admin email spoofing without email_verified == true', async () => {
    const spoofAdminDb = testEnv.authenticatedContext('uid_spoof', {
      email: 'dhanushudedar@gmail.com',
      email_verified: false,
    }).firestore();

    await assertFails(getDoc(doc(spoofAdminDb, 'patients', 'uid_alice')));
  });

  it('blocks Dirty Dozen #7, #8, #9: ID poisoning, appointment spoofing, and status shortcutting', async () => {
    const aliceDb = testEnv.authenticatedContext('uid_alice', {
      email: 'alice@example.com',
      email_verified: true,
    }).firestore();

    await assertFails(
      setDoc(doc(aliceDb, 'appointments', 'bad$id'), {
        id: 'bad$id',
      })
    );

    const batch = writeBatch(aliceDb);
    batch.set(doc(aliceDb, 'appointments', 'apt_2'), {
      id: 'apt_2',
      appointmentId: 'CP-APT-2026-0002',
      patientUid: 'uid_bob', // spoofed owner
      patientCode: 'CP-PT-2026-1001',
      patientName: 'Alice Henderson',
      patientPhone: '+1-555-014-8821',
      patientEmail: 'alice@example.com',
      doctorId: 'doc_mei_chen',
      doctorName: 'Dr. Mei Chen',
      doctorDepartment: 'Cardiology',
      appointmentDate: '2026-12-10',
      appointmentTime: '10:00',
      slotKey: 'doc_mei_chen_2026-12-10_1000',
      reason: 'Cardiac consult',
      notes: '',
      status: 'Confirmed', // shortcutting status
      adminRemarks: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(aliceDb, 'appointmentSlots', 'doc_mei_chen_2026-12-10_1000'), {
      slotKey: 'doc_mei_chen_2026-12-10_1000',
      doctorId: 'doc_mei_chen',
      appointmentDate: '2026-12-10',
      appointmentTime: '10:00',
      appointmentId: 'apt_2',
      status: 'Pending',
      updatedAt: serverTimestamp(),
    });
    await assertFails(batch.commit());
  });

  it('blocks Dirty Dozen #10, #11, #12: terminal state mutation, oversized strings, audit log tampering', async () => {
    const aliceDb = testEnv.authenticatedContext('uid_alice', {
      email: 'alice@example.com',
      email_verified: true,
    }).firestore();

    await assertFails(
      updateDoc(doc(aliceDb, 'appointments', 'apt_completed'), {
        status: 'Cancelled',
        adminRemarks: 'Cancelled by patient via portal',
        updatedAt: serverTimestamp(),
      })
    );

    await assertFails(
      updateDoc(doc(aliceDb, 'patients', 'uid_alice'), {
        fullName: 'X'.repeat(300),
        updatedAt: serverTimestamp(),
      })
    );

    const adminDb = testEnv.authenticatedContext('uid_admin', {
      email: 'dhanushudedar@gmail.com',
      email_verified: true,
    }).firestore();

    await assertFails(updateDoc(doc(adminDb, 'auditLogs', 'log_1'), { action: 'TAMPERED' }));
    await assertFails(deleteDoc(doc(adminDb, 'auditLogs', 'log_1')));
  });

  it('allows valid owner profile read/update, atomic appointment booking, and verified admin reads', async () => {
    const aliceDb = testEnv.authenticatedContext('uid_alice', {
      email: 'alice@example.com',
      email_verified: true,
    }).firestore();

    await assertSucceeds(getDoc(doc(aliceDb, 'patients', 'uid_alice')));

    const validBatch = writeBatch(aliceDb);
    validBatch.set(doc(aliceDb, 'appointments', 'apt_valid_1'), {
      id: 'apt_valid_1',
      appointmentId: 'CP-APT-2026-0099',
      patientUid: 'uid_alice',
      patientCode: 'CP-PT-2026-1001',
      patientName: 'Alice Henderson',
      patientPhone: '+1-555-014-8821',
      patientEmail: 'alice@example.com',
      doctorId: 'doc_mei_chen',
      doctorName: 'Dr. Mei Chen',
      doctorDepartment: 'Cardiology',
      appointmentDate: '2026-12-20',
      appointmentTime: '11:00',
      slotKey: 'doc_mei_chen_2026-12-20_1100',
      reason: 'Annual cardiac check',
      notes: '',
      status: 'Pending',
      adminRemarks: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    validBatch.set(doc(aliceDb, 'appointmentSlots', 'doc_mei_chen_2026-12-20_1100'), {
      slotKey: 'doc_mei_chen_2026-12-20_1100',
      doctorId: 'doc_mei_chen',
      appointmentDate: '2026-12-20',
      appointmentTime: '11:00',
      appointmentId: 'apt_valid_1',
      status: 'Pending',
      updatedAt: serverTimestamp(),
    });
    await assertSucceeds(validBatch.commit());

    const adminDb = testEnv.authenticatedContext('uid_admin', {
      email: 'dhanushudedar@gmail.com',
      email_verified: true,
    }).firestore();
    await assertSucceeds(getDoc(doc(adminDb, 'patients', 'uid_alice')));
  });
});
