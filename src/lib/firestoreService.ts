import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  OperationType,
  db,
  handleFirestoreError,
} from './firebase';
import type {
  AdminAnalyticsSummary,
  AppointmentRecord,
  AppointmentStatus,
  AuditLogRecord,
  DoctorRecord,
  DocumentCategory,
  GenderOption,
  MedicalDocumentRecord,
  MedicalHistoryRecord,
  NotificationDeliveryStatus,
  NotificationRecord,
  PatientRecord,
} from '../types/carepulse';

export const APPOINTMENT_TIME_SLOTS = [
  '09:00',
  '09:30',
  '10:00',
  '10:30',
  '11:00',
  '11:30',
  '13:30',
  '14:00',
  '14:30',
  '15:00',
  '15:30',
  '16:00',
  '16:30',
] as const;

export const CLINIC_SPECIALISTS: DoctorRecord[] = [
  {
    id: 'doc_mei_chen',
    doctorName: 'Dr. Mei Chen',
    department: 'Cardiology',
    specialization: 'Interventional Cardiology & Preventive Heart Care',
    availability: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
    contactInformation: 'cardiology@carepulse.clinic · Ext. 4102',
    avatarUrl: '/src/assets/images/doctor_sarah_chen_1795275881273.jpg',
    bio: 'Board-certified cardiologist specializing in hypertension management, echocardiography, and preventive cardiovascular screening.',
    experienceYears: 14,
  },
  {
    id: 'doc_david_okoronkwo',
    doctorName: 'Dr. David Okoronkwo',
    department: 'Neurology',
    specialization: 'Clinical Neurology & Migraine Therapy',
    availability: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
    contactInformation: 'neurology@carepulse.clinic · Ext. 4215',
    avatarUrl: '/src/assets/images/doctor_marcus_vance_1795275880644.jpg',
    bio: 'Fellowship-trained neurologist focused on headache medicine, peripheral neuropathy diagnostics, and cognitive health.',
    experienceYears: 16,
  },
  {
    id: 'doc_elena_rostova',
    doctorName: 'Dr. Elena Rostova',
    department: 'Family Medicine',
    specialization: 'Primary Care & Pediatric Wellness',
    availability: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
    contactInformation: 'familycare@carepulse.clinic · Ext. 4050',
    avatarUrl: '/src/assets/images/doctor_elena_rostova_1795275881034.jpg',
    bio: 'Comprehensive primary care physician providing annual wellness exams, immunizations, and chronic condition coordination.',
    experienceYears: 11,
  },
  {
    id: 'doc_rohan_patel',
    doctorName: 'Dr. Rohan Patel',
    department: 'Orthopedics',
    specialization: 'Orthopedic Surgery & Sports Rehabilitation',
    availability: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
    contactInformation: 'orthopedics@carepulse.clinic · Ext. 4310',
    avatarUrl: '/src/assets/images/doctor_arjun_patel_1795275881105.jpg',
    bio: 'Orthopedic specialist focused on joint preservation, sports injury recovery, and minimally invasive musculoskeletal care.',
    experienceYears: 12,
  },
];

function timestampToIso(value: unknown): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (value && typeof value === 'object' && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

function clampString(val: string | undefined | null, maxLen: number): string {
  return (val || '').trim().slice(0, maxLen);
}

function makeClientId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  return `${prefix}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

export function makeSlotKey(doctorId: string, appointmentDate: string, appointmentTime: string): string {
  return `${doctorId}_${appointmentDate}_${appointmentTime.replace(':', '')}`.replace(
    /[^a-zA-Z0-9_-]/g,
    ''
  );
}

function mapPatientSnapshot(data: Record<string, unknown>, uid: string): PatientRecord {
  const mh = (data.medicalHistory as Record<string, unknown>) || {};
  return {
    uid: String(data.uid || uid),
    patientId: String(data.patientId || ''),
    fullName: String(data.fullName || ''),
    email: String(data.email || ''),
    phone: String(data.phone || ''),
    dateOfBirth: String(data.dateOfBirth || ''),
    gender: (data.gender as GenderOption) || 'Prefer Not to Say',
    address: String(data.address || ''),
    emergencyContactName: String(data.emergencyContactName || ''),
    emergencyContactPhone: String(data.emergencyContactPhone || ''),
    identificationType: String(data.identificationType || ''),
    identificationNumber: String(data.identificationNumber || ''),
    medicalHistory: {
      allergies: String(mh.allergies || 'None reported'),
      currentMedications: String(mh.currentMedications || 'None reported'),
      pastMedicalHistory: String(mh.pastMedicalHistory || 'None reported'),
      familyMedicalHistory: String(mh.familyMedicalHistory || 'None reported'),
      insuranceProvider: String(mh.insuranceProvider || ''),
      insurancePolicyNumber: String(mh.insurancePolicyNumber || ''),
      primaryPhysicianId: String(mh.primaryPhysicianId || ''),
    },
    privacyConsent: Boolean(data.privacyConsent),
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
  };
}

function mapAppointmentSnapshot(data: Record<string, unknown>, id: string): AppointmentRecord {
  return {
    id: String(data.id || id),
    appointmentId: String(data.appointmentId || ''),
    patientUid: String(data.patientUid || ''),
    patientCode: String(data.patientCode || ''),
    patientName: String(data.patientName || ''),
    patientPhone: String(data.patientPhone || ''),
    patientEmail: String(data.patientEmail || ''),
    doctorId: String(data.doctorId || ''),
    doctorName: String(data.doctorName || ''),
    doctorDepartment: String(data.doctorDepartment || ''),
    doctorSpecialization: data.doctorSpecialization ? String(data.doctorSpecialization) : undefined,
    doctorAvatarUrl: data.doctorAvatarUrl ? String(data.doctorAvatarUrl) : undefined,
    appointmentDate: String(data.appointmentDate || ''),
    appointmentTime: String(data.appointmentTime || ''),
    slotKey: String(data.slotKey || ''),
    reason: String(data.reason || ''),
    notes: String(data.notes || ''),
    status: (data.status as AppointmentStatus) || 'Pending',
    adminRemarks: String(data.adminRemarks || ''),
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
  };
}

function mapDocumentSnapshot(data: Record<string, unknown>, id: string): MedicalDocumentRecord {
  return {
    id: String(data.id || id),
    patientUid: String(data.patientUid || ''),
    patientCode: data.patientCode ? String(data.patientCode) : undefined,
    patientName: data.patientName ? String(data.patientName) : undefined,
    documentName: String(data.documentName || ''),
    documentType: (data.documentType as DocumentCategory) || 'Medical Report',
    mimeType: String(data.mimeType || 'application/pdf'),
    fileSize: Number(data.fileSize || 0),
    storageProvider:
      (data.storageProvider as 'firebase_storage' | 'appwrite' | 'local_secure') || 'local_secure',
    storageFileId: String(data.storageFileId || ''),
    storagePath: data.storagePath ? String(data.storagePath) : undefined,
    uploadedAt: timestampToIso(data.uploadedAt),
  };
}

function mapNotificationSnapshot(data: Record<string, unknown>, id: string): NotificationRecord {
  return {
    id: String(data.id || id),
    patientUid: String(data.patientUid || ''),
    patientName: data.patientName ? String(data.patientName) : undefined,
    appointmentId: data.appointmentId ? String(data.appointmentId) : null,
    appointmentCode: data.appointmentCode ? String(data.appointmentCode) : null,
    recipientPhone: String(data.recipientPhone || ''),
    message: String(data.message || ''),
    notificationType: String(data.notificationType || ''),
    deliveryStatus: (data.deliveryStatus as NotificationDeliveryStatus) || 'simulated_dev',
    providerSid: data.providerSid ? String(data.providerSid) : null,
    createdAt: timestampToIso(data.createdAt),
  };
}

function mapAuditSnapshot(data: Record<string, unknown>, id: string): AuditLogRecord {
  return {
    id: String(data.id || id),
    actorUid: String(data.actorUid || ''),
    userRole: (data.userRole as AuditLogRecord['userRole']) || 'system',
    action: String(data.action || ''),
    resourceType: String(data.resourceType || ''),
    resourceId: String(data.resourceId || ''),
    details: String(data.details || ''),
    timestamp: timestampToIso(data.timestamp),
  };
}

export const firestoreService = {
  async listDoctors(department?: string): Promise<DoctorRecord[]> {
    const path = 'doctors';
    try {
      const q = department && department !== 'All'
        ? query(collection(db, path), where('department', '==', department))
        : collection(db, path);
      const snap = await getDocs(q);
      const list = snap.docs.map((d) => d.data() as DoctorRecord);
      return list.sort((a, b) => a.doctorName.localeCompare(b.doctorName));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async ensureDoctorsSeededByAdmin(): Promise<DoctorRecord[]> {
    const path = 'doctors';
    try {
      const snap = await getDocs(collection(db, path));
      if (!snap.empty) {
        return snap.docs
          .map((d) => d.data() as DoctorRecord)
          .sort((a, b) => a.doctorName.localeCompare(b.doctorName));
      }
      const batch = writeBatch(db);
      for (const doctor of CLINIC_SPECIALISTS) {
        batch.set(doc(db, path, doctor.id), doctor);
      }
      await batch.commit();
      return CLINIC_SPECIALISTS;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  async saveDoctorByAdmin(adminUid: string, doctor: DoctorRecord): Promise<DoctorRecord> {
    const path = `doctors/${doctor.id}`;
    try {
      const cleanDoctor: DoctorRecord = {
        id: clampString(doctor.id, 128),
        doctorName: clampString(doctor.doctorName, 120),
        department: clampString(doctor.department, 80),
        specialization: clampString(doctor.specialization, 200),
        availability: doctor.availability.slice(0, 7),
        contactInformation: clampString(doctor.contactInformation, 200),
        avatarUrl: clampString(
          doctor.avatarUrl || '/src/assets/images/doctor_sarah_chen_1795275881273.jpg',
          400
        ),
        bio: clampString(doctor.bio, 1000),
        experienceYears: Math.max(0, Math.min(80, Math.round(doctor.experienceYears))),
      };
      const logId = makeClientId('aud');
      const batch = writeBatch(db);
      batch.set(doc(db, 'doctors', cleanDoctor.id), cleanDoctor, { merge: true });
      batch.set(doc(db, 'auditLogs', logId), {
        id: logId,
        actorUid: adminUid,
        userRole: 'admin',
        action: 'ADMIN_UPSERT_DOCTOR',
        resourceType: 'doctor',
        resourceId: cleanDoctor.id,
        details: clampString(
          `Saved specialist ${cleanDoctor.doctorName} (${cleanDoctor.department})`,
          500
        ),
        timestamp: serverTimestamp(),
      });
      await batch.commit();
      return cleanDoctor;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  async ensureAdminRoleDoc(uid: string, email: string): Promise<void> {
    const path = `admins/${uid}`;
    try {
      const ref = doc(db, 'admins', uid);
      const existing = await getDoc(ref);
      if (!existing.exists()) {
        await setDoc(ref, {
          uid,
          email: clampString(email, 160),
          role: 'admin',
          grantedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  async checkIsAdminDoc(uid: string): Promise<boolean> {
    const path = `admins/${uid}`;
    try {
      const snap = await getDoc(doc(db, 'admins', uid));
      return snap.exists();
    } catch {
      return false;
    }
  },

  async getPatientByUid(uid: string): Promise<PatientRecord | null> {
    const path = `patients/${uid}`;
    try {
      const snap = await getDoc(doc(db, 'patients', uid));
      if (!snap.exists()) return null;
      return mapPatientSnapshot(snap.data() as Record<string, unknown>, snap.id);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  },

  async createPatientProfile(
    uid: string,
    input: {
      fullName: string;
      email: string;
      phone: string;
      dateOfBirth: string;
      gender: GenderOption;
      address: string;
      emergencyContactName: string;
      emergencyContactPhone: string;
      identificationType: string;
      identificationNumber: string;
      medicalHistory: MedicalHistoryRecord;
      privacyConsent: boolean;
    }
  ): Promise<PatientRecord> {
    const path = `patients/${uid}`;
    try {
      const existing = await getDoc(doc(db, 'patients', uid));
      if (existing.exists()) {
        throw new Error('A patient profile is already registered for this account.');
      }

      const year = new Date().getFullYear();
      const randomDigits = String(Math.floor(1000 + Math.random() * 9000));
      const patientCode = `CP-PT-${year}-${randomDigits}`;

      const payload = {
        uid,
        patientId: patientCode,
        fullName: clampString(input.fullName, 120),
        email: clampString(input.email, 160).toLowerCase(),
        phone: clampString(input.phone, 24),
        dateOfBirth: clampString(input.dateOfBirth, 10),
        gender: input.gender,
        address: clampString(input.address, 250),
        emergencyContactName: clampString(input.emergencyContactName, 120),
        emergencyContactPhone: clampString(input.emergencyContactPhone, 24),
        identificationType: clampString(input.identificationType, 80),
        identificationNumber: clampString(input.identificationNumber, 80),
        medicalHistory: {
          allergies: clampString(input.medicalHistory.allergies || 'None reported', 500),
          currentMedications: clampString(
            input.medicalHistory.currentMedications || 'None reported',
            500
          ),
          pastMedicalHistory: clampString(
            input.medicalHistory.pastMedicalHistory || 'None reported',
            1000
          ),
          familyMedicalHistory: clampString(
            input.medicalHistory.familyMedicalHistory || 'None reported',
            1000
          ),
          insuranceProvider: clampString(input.medicalHistory.insuranceProvider, 120),
          insurancePolicyNumber: clampString(input.medicalHistory.insurancePolicyNumber, 80),
          primaryPhysicianId: clampString(input.medicalHistory.primaryPhysicianId, 80),
        },
        privacyConsent: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      const logId = makeClientId('aud');
      const batch = writeBatch(db);
      batch.set(doc(db, 'patients', uid), payload);
      batch.set(doc(db, 'auditLogs', logId), {
        id: logId,
        actorUid: uid,
        userRole: 'patient',
        action: 'PATIENT_REGISTERED',
        resourceType: 'patient',
        resourceId: patientCode,
        details: clampString(`Created patient clinical profile for ${payload.fullName}`, 500),
        timestamp: serverTimestamp(),
      });
      await batch.commit();

      const created = await getDoc(doc(db, 'patients', uid));
      return mapPatientSnapshot(created.data() as Record<string, unknown>, uid);
    } catch (error) {
      if (error instanceof Error && error.message.includes('already registered')) {
        throw error;
      }
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  },

  async updatePatientProfile(
    uid: string,
    patientCode: string,
    updates: {
      fullName?: string;
      phone: string;
      address: string;
      emergencyContactName: string;
      emergencyContactPhone: string;
      medicalHistory: Partial<MedicalHistoryRecord>;
    },
    currentHistory: MedicalHistoryRecord
  ): Promise<PatientRecord> {
    const path = `patients/${uid}`;
    try {
      const mergedHistory: MedicalHistoryRecord = {
        allergies: clampString(updates.medicalHistory.allergies ?? currentHistory.allergies, 500),
        currentMedications: clampString(
          updates.medicalHistory.currentMedications ?? currentHistory.currentMedications,
          500
        ),
        pastMedicalHistory: clampString(
          updates.medicalHistory.pastMedicalHistory ?? currentHistory.pastMedicalHistory,
          1000
        ),
        familyMedicalHistory: clampString(
          updates.medicalHistory.familyMedicalHistory ?? currentHistory.familyMedicalHistory,
          1000
        ),
        insuranceProvider: clampString(
          updates.medicalHistory.insuranceProvider ?? currentHistory.insuranceProvider,
          120
        ),
        insurancePolicyNumber: clampString(
          updates.medicalHistory.insurancePolicyNumber ?? currentHistory.insurancePolicyNumber,
          80
        ),
        primaryPhysicianId: clampString(
          updates.medicalHistory.primaryPhysicianId ?? currentHistory.primaryPhysicianId,
          80
        ),
      };

      const logId = makeClientId('aud');
      const batch = writeBatch(db);
      batch.update(doc(db, 'patients', uid), {
        ...(updates.fullName ? { fullName: clampString(updates.fullName, 120) } : {}),
        phone: clampString(updates.phone, 24),
        address: clampString(updates.address, 250),
        emergencyContactName: clampString(updates.emergencyContactName, 120),
        emergencyContactPhone: clampString(updates.emergencyContactPhone, 24),
        medicalHistory: mergedHistory,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'auditLogs', logId), {
        id: logId,
        actorUid: uid,
        userRole: 'patient',
        action: 'PATIENT_PROFILE_UPDATED',
        resourceType: 'patient',
        resourceId: patientCode,
        details: 'Updated contact details and medical history.',
        timestamp: serverTimestamp(),
      });
      await batch.commit();

      const refreshed = await getDoc(doc(db, 'patients', uid));
      return mapPatientSnapshot(refreshed.data() as Record<string, unknown>, uid);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async getDoctorAvailability(
    doctorId: string,
    date: string,
    doctorAvailabilityDays?: string[]
  ): Promise<Array<{ time: string; available: boolean }>> {
    const path = 'appointmentSlots';
    try {
      if (doctorAvailabilityDays && doctorAvailabilityDays.length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
        const [y, m, d] = date.split('-').map(Number);
        const weekday = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
          weekday: 'long',
          timeZone: 'UTC',
        });
        if (!doctorAvailabilityDays.includes(weekday)) {
          return APPOINTMENT_TIME_SLOTS.map((time) => ({ time, available: false }));
        }
      }

      const q = query(
        collection(db, path),
        where('doctorId', '==', doctorId),
        where('appointmentDate', '==', date)
      );
      const snap = await getDocs(q);
      const bookedTimes = new Set<string>();
      for (const d of snap.docs) {
        const data = d.data() as { appointmentTime?: string; status?: string };
        if (
          data.appointmentTime &&
          (data.status === 'Pending' || data.status === 'Scheduled' || data.status === 'Confirmed')
        ) {
          bookedTimes.add(data.appointmentTime);
        }
      }
      return APPOINTMENT_TIME_SLOTS.map((time) => ({
        time,
        available: !bookedTimes.has(time),
      }));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async bookAppointment(params: {
    patient: PatientRecord;
    doctor: DoctorRecord;
    appointmentDate: string;
    appointmentTime: string;
    reason: string;
    notes: string;
  }): Promise<AppointmentRecord> {
    const { patient, doctor, appointmentDate, appointmentTime, reason, notes } = params;
    const slotKey = makeSlotKey(doctor.id, appointmentDate, appointmentTime);
    const aptDocId = makeClientId('apt');
    const year = new Date().getFullYear();
    const aptCode = `CP-APT-${year}-${String(Math.floor(1000 + Math.random() * 9000))}`;
    const logId = makeClientId('aud');

    try {
      const slotRef = doc(db, 'appointmentSlots', slotKey);
      const slotSnap = await getDoc(slotRef);
      if (slotSnap.exists()) {
        const existingSlot = slotSnap.data() as { status?: string };
        if (existingSlot.status !== 'Cancelled') {
          throw new Error(
            'This time slot is already reserved for the selected physician. Please choose another time.'
          );
        }
      }

      const batch = writeBatch(db);
      batch.set(doc(db, 'appointments', aptDocId), {
        id: aptDocId,
        appointmentId: aptCode,
        patientUid: patient.uid,
        patientCode: clampString(patient.patientId, 32),
        patientName: clampString(patient.fullName, 120),
        patientPhone: clampString(patient.phone, 24),
        patientEmail: clampString(patient.email, 160),
        doctorId: doctor.id,
        doctorName: clampString(doctor.doctorName, 120),
        doctorDepartment: clampString(doctor.department, 80),
        doctorSpecialization: clampString(doctor.specialization, 200),
        doctorAvatarUrl: clampString(doctor.avatarUrl, 400),
        appointmentDate,
        appointmentTime,
        slotKey,
        reason: clampString(reason, 500),
        notes: clampString(notes, 1000),
        status: 'Pending',
        adminRemarks: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(slotRef, {
        slotKey,
        doctorId: doctor.id,
        appointmentDate,
        appointmentTime,
        appointmentId: aptDocId,
        status: 'Pending',
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(db, 'auditLogs', logId), {
        id: logId,
        actorUid: patient.uid,
        userRole: 'patient',
        action: 'APPOINTMENT_BOOKED',
        resourceType: 'appointment',
        resourceId: aptCode,
        details: clampString(
          `Booked ${doctor.doctorName} on ${appointmentDate} at ${appointmentTime}`,
          500
        ),
        timestamp: serverTimestamp(),
      });

      await batch.commit();

      const created = await getDoc(doc(db, 'appointments', aptDocId));
      return mapAppointmentSnapshot(created.data() as Record<string, unknown>, aptDocId);
    } catch (error) {
      if (error instanceof Error && error.message.includes('already reserved')) {
        throw error;
      }
      handleFirestoreError(error, OperationType.CREATE, `appointments/${aptDocId}`);
    }
  },

  subscribeToPatientAppointments(
    uid: string,
    onData: (appointments: AppointmentRecord[]) => void
  ): Unsubscribe {
    const path = 'appointments';
    const q = query(collection(db, path), where('patientUid', '==', uid));
    return onSnapshot(
      q,
      (snap) => {
        const items = snap.docs
          .map((d) => mapAppointmentSnapshot(d.data() as Record<string, unknown>, d.id))
          .sort((a, b) =>
            `${b.appointmentDate} ${b.appointmentTime}`.localeCompare(
              `${a.appointmentDate} ${a.appointmentTime}`
            )
          );
        onData(items);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, path)
    );
  },

  subscribeToPatientDocuments(
    uid: string,
    onData: (documents: MedicalDocumentRecord[]) => void
  ): Unsubscribe {
    const path = 'medicalDocuments';
    const q = query(collection(db, path), where('patientUid', '==', uid));
    return onSnapshot(
      q,
      (snap) => {
        const items = snap.docs
          .map((d) => mapDocumentSnapshot(d.data() as Record<string, unknown>, d.id))
          .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
        onData(items);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, path)
    );
  },

  subscribeToPatientNotifications(
    uid: string,
    onData: (notifications: NotificationRecord[]) => void
  ): Unsubscribe {
    const path = 'notifications';
    const q = query(collection(db, path), where('patientUid', '==', uid));
    return onSnapshot(
      q,
      (snap) => {
        const items = snap.docs
          .map((d) => mapNotificationSnapshot(d.data() as Record<string, unknown>, d.id))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        onData(items);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, path)
    );
  },

  async cancelPatientAppointment(
    apt: AppointmentRecord,
    smsResult: { deliveryStatus: NotificationDeliveryStatus; providerSid: string | null; message: string }
  ): Promise<void> {
    const path = `appointments/${apt.id}`;
    const notifId = makeClientId('notif');
    const logId = makeClientId('aud');

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'appointments', apt.id), {
        status: 'Cancelled',
        adminRemarks: 'Cancelled by patient via portal',
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'appointmentSlots', apt.slotKey), {
        status: 'Cancelled',
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'notifications', notifId), {
        id: notifId,
        patientUid: apt.patientUid,
        patientName: clampString(apt.patientName, 120),
        appointmentId: apt.id,
        appointmentCode: apt.appointmentId,
        recipientPhone: clampString(apt.patientPhone, 24),
        message: clampString(smsResult.message, 1000),
        notificationType: 'appointment_cancelled',
        deliveryStatus: smsResult.deliveryStatus,
        providerSid: smsResult.providerSid,
        createdAt: serverTimestamp(),
      });
      batch.set(doc(db, 'auditLogs', logId), {
        id: logId,
        actorUid: apt.patientUid,
        userRole: 'patient',
        action: 'PATIENT_CANCELLED_APPOINTMENT',
        resourceType: 'appointment',
        resourceId: apt.appointmentId,
        details: 'Patient cancelled appointment from portal.',
        timestamp: serverTimestamp(),
      });
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async createMedicalDocumentMetadata(params: {
    patient: PatientRecord;
    documentName: string;
    documentType: DocumentCategory;
    mimeType: string;
    fileSize: number;
    storageProvider: 'firebase_storage' | 'appwrite' | 'local_secure';
    storageFileId: string;
    storagePath?: string;
  }): Promise<MedicalDocumentRecord> {
    const docId = makeClientId('doc');
    const logId = makeClientId('aud');
    const path = `medicalDocuments/${docId}`;
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'medicalDocuments', docId), {
        id: docId,
        patientUid: params.patient.uid,
        patientCode: clampString(params.patient.patientId, 32),
        patientName: clampString(params.patient.fullName, 120),
        documentName: clampString(params.documentName, 200),
        documentType: params.documentType,
        mimeType: params.mimeType,
        fileSize: params.fileSize,
        storageProvider: params.storageProvider,
        storageFileId: clampString(params.storageFileId, 200),
        ...(params.storagePath ? { storagePath: clampString(params.storagePath, 300) } : {}),
        uploadedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'auditLogs', logId), {
        id: logId,
        actorUid: params.patient.uid,
        userRole: 'patient',
        action: 'MEDICAL_DOCUMENT_UPLOADED',
        resourceType: 'medical_document',
        resourceId: docId,
        details: clampString(
          `Uploaded ${params.documentType} (${params.documentName}) via ${params.storageProvider}`,
          500
        ),
        timestamp: serverTimestamp(),
      });
      await batch.commit();
      const created = await getDoc(doc(db, 'medicalDocuments', docId));
      return mapDocumentSnapshot(created.data() as Record<string, unknown>, docId);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  },

  async deleteMedicalDocumentMetadata(docId: string, actorUid: string, userRole: 'patient' | 'admin'): Promise<void> {
    const path = `medicalDocuments/${docId}`;
    try {
      await deleteDoc(doc(db, 'medicalDocuments', docId));
      const logId = makeClientId('aud');
      await setDoc(doc(db, 'auditLogs', logId), {
        id: logId,
        actorUid,
        userRole,
        action: 'MEDICAL_DOCUMENT_DELETED',
        resourceType: 'medical_document',
        resourceId: docId,
        details: 'Deleted medical document record.',
        timestamp: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  },

  // ---------------- ADMIN FIRESTORE OPERATIONS ----------------

  async fetchAdminWorkspaceData(): Promise<{
    appointments: AppointmentRecord[];
    patients: PatientRecord[];
    notifications: NotificationRecord[];
    auditLogs: AuditLogRecord[];
    analytics: AdminAnalyticsSummary;
  }> {
    try {
      const [aptSnap, patSnap, notifSnap, audSnap] = await Promise.all([
        getDocs(query(collection(db, 'appointments'), limit(250))),
        getDocs(query(collection(db, 'patients'), limit(250))),
        getDocs(query(collection(db, 'notifications'), orderBy('createdAt', 'desc'), limit(100))),
        getDocs(query(collection(db, 'auditLogs'), orderBy('timestamp', 'desc'), limit(120))),
      ]);

      const appointments = aptSnap.docs
        .map((d) => mapAppointmentSnapshot(d.data() as Record<string, unknown>, d.id))
        .sort((a, b) =>
          `${b.appointmentDate} ${b.appointmentTime}`.localeCompare(
            `${a.appointmentDate} ${a.appointmentTime}`
          )
        );
      const patients = patSnap.docs
        .map((d) => mapPatientSnapshot(d.data() as Record<string, unknown>, d.id))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const notifications = notifSnap.docs.map((d) =>
        mapNotificationSnapshot(d.data() as Record<string, unknown>, d.id)
      );
      const auditLogs = audSnap.docs.map((d) =>
        mapAuditSnapshot(d.data() as Record<string, unknown>, d.id)
      );

      const today = new Date().toISOString().slice(0, 10);
      const statusCounts = new Map<AppointmentStatus, number>();
      const deptCounts = new Map<string, number>();

      for (const apt of appointments) {
        statusCounts.set(apt.status, (statusCounts.get(apt.status) || 0) + 1);
        deptCounts.set(
          apt.doctorDepartment || 'General',
          (deptCounts.get(apt.doctorDepartment || 'General') || 0) + 1
        );
      }

      const allStatuses: AppointmentStatus[] = [
        'Pending',
        'Scheduled',
        'Confirmed',
        'Completed',
        'Cancelled',
      ];

      const analytics: AdminAnalyticsSummary = {
        totalPatients: patients.length,
        totalAppointments: appointments.length,
        todaysAppointments: appointments.filter((a) => a.appointmentDate === today).length,
        pendingCount: statusCounts.get('Pending') || 0,
        scheduledCount: statusCounts.get('Scheduled') || 0,
        confirmedCount: statusCounts.get('Confirmed') || 0,
        completedCount: statusCounts.get('Completed') || 0,
        cancelledCount: statusCounts.get('Cancelled') || 0,
        byDepartment: Array.from(deptCounts.entries())
          .map(([department, count]) => ({ department, count }))
          .sort((a, b) => b.count - a.count),
        byStatus: allStatuses.map((status) => ({
          status,
          count: statusCounts.get(status) || 0,
        })),
      };

      return { appointments, patients, notifications, auditLogs, analytics };
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'admin_workspace');
    }
  },

  async fetchDocumentsForPatient(patientUid: string): Promise<MedicalDocumentRecord[]> {
    const path = 'medicalDocuments';
    try {
      const snap = await getDocs(
        query(collection(db, path), where('patientUid', '==', patientUid))
      );
      return snap.docs
        .map((d) => mapDocumentSnapshot(d.data() as Record<string, unknown>, d.id))
        .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async adminUpdateAppointment(params: {
    adminUid: string;
    appointment: AppointmentRecord;
    action: 'confirm' | 'schedule' | 'reschedule' | 'complete' | 'cancel';
    nextDate: string;
    nextTime: string;
    adminRemarks: string;
    smsResult?: {
      deliveryStatus: NotificationDeliveryStatus;
      providerSid: string | null;
      message: string;
      notificationType: string;
    } | null;
  }): Promise<void> {
    const { adminUid, appointment, action, nextDate, nextTime, adminRemarks, smsResult } = params;
    const statusMap: Record<typeof action, AppointmentStatus> = {
      confirm: 'Confirmed',
      schedule: 'Scheduled',
      reschedule: 'Scheduled',
      complete: 'Completed',
      cancel: 'Cancelled',
    };
    const nextStatus = statusMap[action];
    const nextSlotKey = makeSlotKey(appointment.doctorId, nextDate, nextTime);
    const slotChanged = nextSlotKey !== appointment.slotKey;

    try {
      if (slotChanged && (action === 'reschedule' || action === 'schedule')) {
        const targetSlotSnap = await getDoc(doc(db, 'appointmentSlots', nextSlotKey));
        if (targetSlotSnap.exists()) {
          const data = targetSlotSnap.data() as { status?: string };
          if (data.status !== 'Cancelled') {
            throw new Error('The target date and time slot is already booked for this physician.');
          }
        }
      }

      const batch = writeBatch(db);
      batch.update(doc(db, 'appointments', appointment.id), {
        appointmentDate: nextDate,
        appointmentTime: nextTime,
        slotKey: nextSlotKey,
        status: nextStatus,
        adminRemarks: clampString(adminRemarks, 500),
        updatedAt: serverTimestamp(),
      });

      if (slotChanged) {
        batch.update(doc(db, 'appointmentSlots', appointment.slotKey), {
          status: 'Cancelled',
          updatedAt: serverTimestamp(),
        });
      }

      batch.set(doc(db, 'appointmentSlots', nextSlotKey), {
        slotKey: nextSlotKey,
        doctorId: appointment.doctorId,
        appointmentDate: nextDate,
        appointmentTime: nextTime,
        appointmentId: appointment.id,
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });

      if (smsResult) {
        const notifId = makeClientId('notif');
        batch.set(doc(db, 'notifications', notifId), {
          id: notifId,
          patientUid: appointment.patientUid,
          patientName: clampString(appointment.patientName, 120),
          appointmentId: appointment.id,
          appointmentCode: appointment.appointmentId,
          recipientPhone: clampString(appointment.patientPhone, 24),
          message: clampString(smsResult.message, 1000),
          notificationType: smsResult.notificationType,
          deliveryStatus: smsResult.deliveryStatus,
          providerSid: smsResult.providerSid,
          createdAt: serverTimestamp(),
        });
      }

      const logId = makeClientId('aud');
      batch.set(doc(db, 'auditLogs', logId), {
        id: logId,
        actorUid: adminUid,
        userRole: 'admin',
        action: `ADMIN_APPOINTMENT_${action.toUpperCase()}`,
        resourceType: 'appointment',
        resourceId: appointment.appointmentId,
        details: clampString(
          `Updated status to ${nextStatus} (${nextDate} ${nextTime}). ${adminRemarks}`,
          500
        ),
        timestamp: serverTimestamp(),
      });

      await batch.commit();
    } catch (error) {
      if (error instanceof Error && error.message.includes('already booked')) {
        throw error;
      }
      handleFirestoreError(error, OperationType.UPDATE, `appointments/${appointment.id}`);
    }
  },

  async logAdminChartAccess(adminUid: string, resourceType: 'patient' | 'appointment', resourceId: string): Promise<void> {
    const logId = makeClientId('aud');
    try {
      await setDoc(doc(db, 'auditLogs', logId), {
        id: logId,
        actorUid: adminUid,
        userRole: 'admin',
        action: resourceType === 'patient' ? 'ADMIN_VIEW_PATIENT_CHART' : 'ADMIN_VIEW_APPOINTMENT_DETAIL',
        resourceType,
        resourceId,
        details: `Administrator accessed ${resourceType} record ${resourceId}.`,
        timestamp: serverTimestamp(),
      });
    } catch {
      // non-fatal audit write
    }
  },
};
