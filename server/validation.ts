import { z } from 'zod';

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

export const MEDICAL_HISTORY_SCHEMA = z.object({
  allergies: z.string().trim().max(500).default('None reported'),
  currentMedications: z.string().trim().max(500).default('None reported'),
  pastMedicalHistory: z.string().trim().max(1000).default('None reported'),
  familyMedicalHistory: z.string().trim().max(1000).default('None reported'),
  insuranceProvider: z.string().trim().max(120).default(''),
  insurancePolicyNumber: z.string().trim().max(80).default(''),
  primaryPhysicianId: z.string().trim().max(80).default(''),
});

export const patientRegistrationSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters').max(120),
  email: z.string().trim().email('Please provide a valid email address').toLowerCase(),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9\s\-().]{7,20}$/, 'Please provide a valid phone number'),
  dateOfBirth: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date of birth must be in YYYY-MM-DD format'),
  gender: z.enum(['Female', 'Male', 'Non-Binary', 'Prefer Not to Say']),
  address: z.string().trim().min(5, 'Residential address is required').max(250),
  emergencyContactName: z.string().trim().min(2, 'Emergency contact name is required').max(120),
  emergencyContactPhone: z
    .string()
    .trim()
    .regex(/^\+?[0-9\s\-().]{7,20}$/, 'Valid emergency contact phone number is required'),
  identificationType: z.string().trim().min(2, 'Identification type is required').max(80),
  identificationNumber: z.string().trim().min(4, 'Identification number is required').max(80),
  medicalHistory: MEDICAL_HISTORY_SCHEMA,
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters long')
    .max(128),
  privacyConsent: z.boolean().refine((val) => val === true, {
    message: 'You must agree to HIPAA privacy and clinical consent terms',
  }),
});

export const patientUpdateSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9\s\-().]{7,20}$/, 'Please provide a valid phone number')
    .optional(),
  address: z.string().trim().min(5).max(250).optional(),
  emergencyContactName: z.string().trim().min(2).max(120).optional(),
  emergencyContactPhone: z
    .string()
    .trim()
    .regex(/^\+?[0-9\s\-().]{7,20}$/, 'Valid emergency contact phone number is required')
    .optional(),
  medicalHistory: MEDICAL_HISTORY_SCHEMA.partial().optional(),
});

export const patientLoginSchema = z.object({
  email: z.string().trim().email('Valid email is required').toLowerCase(),
  password: z.string().min(1, 'Password is required'),
});

export const adminAuthSchema = z.object({
  passcode: z.string().min(8, 'Administrator passcode must be at least 8 characters').max(128),
});

export const appointmentCreateSchema = z.object({
  doctorId: z.string().trim().min(1, 'Please select a physician'),
  appointmentDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Appointment date must be in YYYY-MM-DD format'),
  appointmentTime: z
    .string()
    .trim()
    .regex(/^\d{2}:\d{2}$/, 'Appointment time must be in HH:MM format'),
  reason: z.string().trim().min(4, 'Please describe the reason for your visit').max(500),
  notes: z.string().trim().max(1000).optional().default(''),
});

export const adminAppointmentActionSchema = z.object({
  action: z.enum(['confirm', 'schedule', 'reschedule', 'cancel', 'complete']),
  appointmentDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  appointmentTime: z
    .string()
    .trim()
    .regex(/^\d{2}:\d{2}$/)
    .optional(),
  adminRemarks: z.string().trim().max(500).optional().default(''),
});

export const documentUploadMetaSchema = z.object({
  documentType: z.enum([
    'Medical Report',
    'Prescription',
    'Test Report',
    'Referral Document',
  ]),
});

export const monitoringReportSchema = z.object({
  level: z.enum(['error', 'warning', 'info']).default('error'),
  message: z.string().trim().min(1).max(1000),
  stack: z.string().max(4000).optional().nullable(),
  route: z.string().max(250).optional().nullable(),
  durationMs: z.number().min(0).max(600000).optional().nullable(),
});

export const doctorManageSchema = z.object({
  id: z
    .string()
    .trim()
    .min(2)
    .max(128)
    .regex(/^[a-zA-Z0-9_-]+$/, 'Doctor ID must contain only letters, digits, underscores, or hyphens'),
  doctorName: z.string().trim().min(2).max(120),
  department: z.string().trim().min(2).max(80),
  specialization: z.string().trim().min(2).max(200),
  availability: z
    .array(
      z.enum(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'])
    )
    .min(1, 'At least one weekday availability is required')
    .max(7),
  contactInformation: z.string().trim().min(3).max(200),
  avatarUrl: z.string().trim().max(400).default('/src/assets/images/doctor_sarah_chen_1795275881273.jpg'),
  bio: z.string().trim().min(5).max(1000),
  experienceYears: z.number().int().min(0).max(80),
});

export const patientIntakeValidationSchema = patientRegistrationSchema.omit({
  password: true,
});

// ---------------- PHASE 1 ENTERPRISE ZOD SCHEMAS ----------------

export const ENTERPRISE_ROLE_ENUM = z.enum([
  'Super Admin',
  'Hospital Admin',
  'Doctor',
  'Nurse',
  'Receptionist',
  'Lab Technician',
  'Pharmacist',
  'Accountant',
  'Patient',
  'Insurance Officer',
]);

export const ACCOUNT_STATUS_ENUM = z.enum([
  'active',
  'pending_verification',
  'locked',
  'suspended',
  'deactivated',
]);

export const strongPasswordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters long')
  .max(128)
  .regex(/[A-Z]/, 'Password must include at least one uppercase letter')
  .regex(/[a-z]/, 'Password must include at least one lowercase letter')
  .regex(/[0-9]/, 'Password must include at least one digit');

export const authRegisterSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name is required').max(120),
  email: z.string().trim().email('Valid email address is required').toLowerCase(),
  password: strongPasswordSchema,
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9\s\-().]{7,20}$/, 'Valid phone number is required')
    .optional()
    .default(''),
  hospitalId: z.string().trim().max(128).optional(),
  autoVerifyEmail: z.boolean().optional(),
});

export const authLoginSchema = z.object({
  email: z.string().trim().email('Valid email address is required').toLowerCase(),
  password: z.string().min(1, 'Password is required').max(128),
  totpCode: z.string().trim().regex(/^\d{6}$/).optional(),
});

export const authForgotPasswordSchema = z.object({
  email: z.string().trim().email('Valid email address is required').toLowerCase(),
});

export const authResetPasswordSchema = z.object({
  token: z.string().trim().min(16, 'Valid recovery token is required').max(256),
  newPassword: strongPasswordSchema,
});

export const authVerifyEmailSchema = z.object({
  token: z.string().trim().min(16, 'Valid verification token is required').max(256),
});

export const authMfaVerifySchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, 'MFA code must be 6 digits'),
  challengeToken: z.string().trim().min(10).max(256).optional(),
});

export const enterprisePatientCreateSchema = z.object({
  hospitalId: z.string().trim().max(128).optional(),
  fullName: z.string().trim().min(2, 'Full name is required').max(120),
  email: z.string().trim().email('Valid email is required').toLowerCase(),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9\s\-().]{7,20}$/, 'Valid phone number is required'),
  dateOfBirth: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date of birth must be YYYY-MM-DD'),
  gender: z.enum(['Female', 'Male', 'Non-Binary', 'Prefer Not to Say']),
  address: z.string().trim().min(5, 'Address is required').max(250),
  bloodGroup: z.string().trim().max(10).optional().default(''),
  emergencyContactName: z.string().trim().min(2, 'Emergency contact name is required').max(120),
  emergencyContactPhone: z
    .string()
    .trim()
    .regex(/^\+?[0-9\s\-().]{7,20}$/, 'Valid emergency contact phone is required'),
  identificationType: z.string().trim().min(2).max(80).default('National ID'),
  identificationNumber: z.string().trim().min(3).max(80),
  primaryPhysicianId: z.string().trim().max(128).optional(),
  allergies: z.string().trim().max(500).optional().default('None reported'),
  currentMedications: z.string().trim().max(500).optional().default('None reported'),
  pastMedicalHistory: z.string().trim().max(1000).optional().default('None reported'),
  familyMedicalHistory: z.string().trim().max(1000).optional().default('None reported'),
  insuranceProvider: z.string().trim().max(120).optional().default(''),
  insurancePolicyNumber: z.string().trim().max(80).optional().default(''),
  privacyConsent: z.boolean().refine((v) => v === true, {
    message: 'Privacy and clinical consent is required',
  }),
});

export const enterprisePatientUpdateSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9\s\-().]{7,20}$/, 'Valid phone number is required')
    .optional(),
  address: z.string().trim().min(5).max(250).optional(),
  bloodGroup: z.string().trim().max(10).optional(),
  emergencyContactName: z.string().trim().min(2).max(120).optional(),
  emergencyContactPhone: z
    .string()
    .trim()
    .regex(/^\+?[0-9\s\-().]{7,20}$/)
    .optional(),
  currentMedications: z.string().trim().max(500).optional(),
  pastMedicalHistory: z.string().trim().max(1000).optional(),
  familyMedicalHistory: z.string().trim().max(1000).optional(),
  insuranceProvider: z.string().trim().max(120).optional(),
  insurancePolicyNumber: z.string().trim().max(80).optional(),
});

export const enterpriseDoctorCreateSchema = z.object({
  hospitalId: z.string().trim().max(128).optional(),
  fullName: z.string().trim().min(2).max(120),
  departmentName: z.string().trim().min(2).max(80),
  specialization: z.string().trim().min(2).max(200),
  licenseNumber: z.string().trim().max(80).optional().default(''),
  experienceYears: z.number().int().min(0).max(80).default(5),
  contactInfo: z.string().trim().min(3).max(200),
  bio: z.string().trim().min(5).max(1000),
  avatarUrl: z
    .string()
    .trim()
    .max(400)
    .optional()
    .default('/src/assets/images/doctor_sarah_chen_1795275881273.jpg'),
  availability: z
    .array(
      z.enum(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'])
    )
    .min(1)
    .max(7),
});

export const enterpriseAppointmentCreateSchema = z.object({
  hospitalId: z.string().trim().max(128).optional(),
  patientId: z.string().trim().max(128).optional(),
  doctorId: z.string().trim().min(1, 'Doctor ID is required').max(128),
  appointmentDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Appointment date must be YYYY-MM-DD'),
  appointmentTime: z
    .string()
    .trim()
    .regex(/^\d{2}:\d{2}$/, 'Appointment time must be HH:MM'),
  reason: z.string().trim().min(4, 'Reason must be at least 4 characters').max(500),
  notes: z.string().trim().max(1000).optional().default(''),
});

export const enterpriseAppointmentUpdateSchema = z.object({
  action: z.enum(['confirm', 'schedule', 'reschedule', 'checkin', 'complete', 'cancel', 'no_show']),
  appointmentDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  appointmentTime: z
    .string()
    .trim()
    .regex(/^\d{2}:\d{2}$/)
    .optional(),
  adminRemarks: z.string().trim().max(500).optional().default(''),
  cancellationReason: z.string().trim().max(300).optional(),
});

export const adminUserCreateSchema = z.object({
  hospitalId: z.string().trim().max(128).optional(),
  branchId: z.string().trim().max(128).optional(),
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().toLowerCase(),
  password: strongPasswordSchema,
  phone: z.string().trim().max(24).optional().default(''),
  roleName: ENTERPRISE_ROLE_ENUM,
  status: ACCOUNT_STATUS_ENUM.optional().default('active'),
  emailVerified: z.boolean().optional().default(true),
});

export const adminUserUpdateSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(24).optional(),
  roleName: ENTERPRISE_ROLE_ENUM.optional(),
  status: ACCOUNT_STATUS_ENUM.optional(),
  mfaEnabled: z.boolean().optional(),
  branchId: z.string().trim().max(128).nullable().optional(),
});

export const hospitalCreateSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(24)
    .regex(/^[A-Z0-9_-]+$/),
  name: z.string().trim().min(3).max(160),
  timezone: z.string().trim().min(2).max(60).default('UTC'),
  phone: z.string().trim().max(24).optional().default(''),
  address: z.string().trim().max(250).optional().default(''),
});


