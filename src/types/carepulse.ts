export type AppointmentStatus =
  | 'Pending'
  | 'Scheduled'
  | 'Confirmed'
  | 'Cancelled'
  | 'Completed';

export type GenderOption = 'Female' | 'Male' | 'Non-Binary' | 'Prefer Not to Say';

export type DocumentCategory =
  | 'Medical Report'
  | 'Prescription'
  | 'Test Report'
  | 'Referral Document';

export type NotificationDeliveryStatus = 'sent' | 'simulated_dev' | 'failed';

export type UserRole = 'patient' | 'admin';

export interface MedicalHistoryRecord {
  allergies: string;
  currentMedications: string;
  pastMedicalHistory: string;
  familyMedicalHistory: string;
  insuranceProvider: string;
  insurancePolicyNumber: string;
  primaryPhysicianId: string;
}

export interface PatientRecord {
  uid: string;
  patientId: string;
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
  createdAt: string;
  updatedAt: string;
}

export interface DoctorRecord {
  id: string;
  doctorName: string;
  department: string;
  specialization: string;
  availability: string[];
  contactInformation: string;
  avatarUrl: string;
  bio: string;
  experienceYears: number;
}

export interface AppointmentRecord {
  id: string;
  appointmentId: string;
  patientUid: string;
  patientCode: string;
  patientName: string;
  patientPhone: string;
  patientEmail: string;
  doctorId: string;
  doctorName: string;
  doctorDepartment: string;
  doctorSpecialization?: string;
  doctorAvatarUrl?: string;
  appointmentDate: string;
  appointmentTime: string;
  slotKey: string;
  reason: string;
  notes: string;
  status: AppointmentStatus;
  adminRemarks: string;
  createdAt: string;
  updatedAt: string;
}

export interface MedicalDocumentRecord {
  id: string;
  patientUid: string;
  patientCode?: string;
  patientName?: string;
  documentName: string;
  documentType: DocumentCategory;
  mimeType: string;
  fileSize: number;
  storageProvider: 'firebase_storage' | 'appwrite' | 'local_secure';
  storageFileId: string;
  storagePath?: string;
  uploadedAt: string;
}

export interface NotificationRecord {
  id: string;
  patientUid: string;
  patientName?: string;
  appointmentId: string | null;
  appointmentCode?: string | null;
  recipientPhone: string;
  message: string;
  notificationType: string;
  deliveryStatus: NotificationDeliveryStatus;
  providerSid: string | null;
  createdAt: string;
}

export interface AuditLogRecord {
  id: string;
  actorUid: string;
  userRole: 'patient' | 'admin' | 'system';
  action: string;
  resourceType: string;
  resourceId: string;
  details: string;
  timestamp: string;
}

export interface MonitoringEventRecord {
  id: string;
  source: 'frontend' | 'backend';
  level: 'error' | 'warning' | 'info';
  message: string;
  stack: string | null;
  route: string | null;
  durationMs: number | null;
  sentryEventId: string | null;
  createdAt: string;
}

export interface AdminAnalyticsSummary {
  totalPatients: number;
  totalAppointments: number;
  todaysAppointments: number;
  pendingCount: number;
  scheduledCount: number;
  confirmedCount: number;
  completedCount: number;
  cancelledCount: number;
  byDepartment: Array<{ department: string; count: number }>;
  byStatus: Array<{ status: AppointmentStatus; count: number }>;
}

export interface IntegrationStatusSummary {
  firebase: {
    projectId: string;
    databaseId: string;
    authConfigured: boolean;
    firestoreConnected: boolean;
    adminSdkConfigured?: boolean;
  };
  storage: { provider: 'firebase_storage' | 'appwrite' | 'local_secure'; configured: boolean };
  sms: { provider: 'twilio' | 'development_simulator'; configured: boolean };
  monitoring: { provider: 'sentry' | 'development_fallback'; configured: boolean };
}

export interface AuthSessionUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
  isAdmin: boolean;
  patient: PatientRecord | null;
}
