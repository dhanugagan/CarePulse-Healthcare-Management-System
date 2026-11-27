import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AppointmentRecord,
  AuthSessionUser,
  DoctorRecord,
  MedicalDocumentRecord,
  PatientRecord,
} from '../../src/types/carepulse';

const mockUseAuth = vi.fn();
const mockShowToast = vi.fn();
const mockListDoctors = vi.fn();
const mockGetDoctorAvailability = vi.fn();
const mockCreatePatientProfile = vi.fn();
const mockBookAppointment = vi.fn();
const mockSubscribeApts = vi.fn();
const mockSubscribeDocs = vi.fn();
const mockSubscribeNotifs = vi.fn();
const mockFetchAdminWorkspace = vi.fn();
const mockSaveDoctorByAdmin = vi.fn();
const mockSaveAdminDoctorApi = vi.fn();
const mockPerformAdminAptActionApi = vi.fn();
const mockGetAdminMonitoringApi = vi.fn();
const mockFetchAuthorizedDocBlob = vi.fn();

vi.mock('../../src/context/AuthContext', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useAuth: () => mockUseAuth(),
}));

vi.mock('../../src/context/ToastContext', () => ({
  ToastProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useToast: () => ({ showToast: mockShowToast }),
}));

vi.mock('../../src/lib/firestoreService', () => ({
  APPOINTMENT_TIME_SLOTS: ['09:00', '09:30', '10:00'],
  firestoreService: {
    listDoctors: (...args: unknown[]) => mockListDoctors(...args),
    getDoctorAvailability: (...args: unknown[]) => mockGetDoctorAvailability(...args),
    createPatientProfile: (...args: unknown[]) => mockCreatePatientProfile(...args),
    bookAppointment: (...args: unknown[]) => mockBookAppointment(...args),
    subscribeToPatientAppointments: (...args: unknown[]) => mockSubscribeApts(...args),
    subscribeToPatientDocuments: (...args: unknown[]) => mockSubscribeDocs(...args),
    subscribeToPatientNotifications: (...args: unknown[]) => mockSubscribeNotifs(...args),
    fetchAdminWorkspaceData: (...args: unknown[]) => mockFetchAdminWorkspace(...args),
    saveDoctorByAdmin: (...args: unknown[]) => mockSaveDoctorByAdmin(...args),
    adminUpdateAppointment: vi.fn(),
  },
}));

vi.mock('../../src/lib/api', () => ({
  ApiError: class ApiError extends Error {
    status = 400;
  },
  carepulseApi: {
    saveAdminDoctor: (...args: unknown[]) => mockSaveAdminDoctorApi(...args),
    performAdminAppointmentAction: (...args: unknown[]) => mockPerformAdminAptActionApi(...args),
    getAdminMonitoring: (...args: unknown[]) => mockGetAdminMonitoringApi(...args),
    validatePatientIntake: vi.fn().mockResolvedValue({ valid: true }),
    reportMonitoringEvent: vi.fn().mockResolvedValue({}),
  },
}));

vi.mock('../../src/lib/storageService', () => ({
  getClientMaxUploadMb: () => 10,
  validateClientMedicalFile: vi.fn().mockResolvedValue({ valid: true }),
  uploadMedicalDocumentSecure: vi.fn(),
  fetchAuthorizedDocumentBlob: (...args: unknown[]) => mockFetchAuthorizedDocBlob(...args),
  deleteAuthorizedStoredDocument: vi.fn(),
}));

import { StatusIndicator } from '../../src/components/ui/StatusIndicator';
import { ConfirmDialog } from '../../src/components/ui/ConfirmDialog';
import { Navbar } from '../../src/components/layout/Navbar';
import { PatientRegisterPage } from '../../src/pages/PatientRegisterPage';
import { PatientLoginPage } from '../../src/pages/PatientLoginPage';
import { AdminLoginPage } from '../../src/pages/AdminLoginPage';
import { BookAppointmentPage } from '../../src/pages/BookAppointmentPage';
import { PatientDashboardPage } from '../../src/pages/PatientDashboardPage';
import { AdminDashboardPage } from '../../src/pages/AdminDashboardPage';

const SAMPLE_DOCTOR: DoctorRecord = {
  id: 'doc_mei_chen',
  doctorName: 'Dr. Mei Chen',
  department: 'Cardiology',
  specialization: 'Preventive Cardiology',
  availability: ['Monday', 'Tuesday'],
  contactInformation: 'cardiology@carepulse.clinic',
  avatarUrl: '/src/assets/images/doctor_sarah_chen_1795275881273.jpg',
  bio: 'Cardiologist',
  experienceYears: 14,
};

const SAMPLE_PATIENT: PatientRecord = {
  uid: 'uid_patient_1',
  patientId: 'CP-PT-2026-1001',
  fullName: 'Jordan Taylor',
  email: 'jordan.taylor@example.com',
  phone: '+1-555-013-9090',
  dateOfBirth: '1988-05-14',
  gender: 'Female',
  address: '100 Clinic Ave, Portland, OR',
  emergencyContactName: 'Morgan Taylor',
  emergencyContactPhone: '+1-555-013-9091',
  identificationType: 'Driver License',
  identificationNumber: 'DL-1234',
  medicalHistory: {
    allergies: 'None',
    currentMedications: 'None',
    pastMedicalHistory: 'Healthy',
    familyMedicalHistory: 'None',
    insuranceProvider: 'CareHealth',
    insurancePolicyNumber: 'CH-100',
    primaryPhysicianId: 'doc_mei_chen',
  },
  privacyConsent: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const SIGNED_IN_UNREGISTERED_USER: AuthSessionUser = {
  uid: 'uid_patient_1',
  email: 'jordan.taylor@example.com',
  emailVerified: true,
  name: 'Jordan Taylor',
  isAdmin: false,
  patient: null,
};

const SIGNED_IN_PATIENT_USER: AuthSessionUser = {
  ...SIGNED_IN_UNREGISTERED_USER,
  patient: SAMPLE_PATIENT,
};

const SIGNED_IN_ADMIN_USER: AuthSessionUser = {
  uid: 'uid_admin_1',
  email: 'dhanushudedar@gmail.com',
  emailVerified: true,
  name: 'CarePulse Admin',
  isAdmin: true,
  patient: null,
};

describe('CarePulse React UI Components & Firebase Pages', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAuth.mockReturnValue({
      user: null,
      authReady: true,
      signInWithGoogle: vi.fn(),
      signInWithEmail: vi.fn(),
      signUpWithEmail: vi.fn(),
      updatePatientInSession: vi.fn(),
      refreshSession: vi.fn(),
      logout: vi.fn(),
    });
    mockListDoctors.mockResolvedValue([SAMPLE_DOCTOR]);
    mockGetDoctorAvailability.mockResolvedValue([
      { time: '09:00', available: true },
      { time: '09:30', available: false },
    ]);
    mockSubscribeApts.mockImplementation((_uid: string, cb: (list: AppointmentRecord[]) => void) => {
      cb([]);
      return vi.fn();
    });
    mockSubscribeDocs.mockImplementation((_uid: string, cb: (list: MedicalDocumentRecord[]) => void) => {
      cb([]);
      return vi.fn();
    });
    mockSubscribeNotifs.mockImplementation((_uid: string, cb: (list: unknown[]) => void) => {
      cb([]);
      return vi.fn();
    });
    mockGetAdminMonitoringApi.mockResolvedValue({
      events: [],
      integrations: {
        firebase: {
          projectId: 'gen-lang-client-0602399629',
          databaseId: 'db',
          authConfigured: true,
          firestoreConnected: true,
          adminSdkConfigured: false,
        },
        storage: { provider: 'local_secure', configured: false },
        sms: { provider: 'development_simulator', configured: false },
        monitoring: { provider: 'development_fallback', configured: false },
      },
    });
    mockFetchAdminWorkspace.mockResolvedValue({
      appointments: [],
      patients: [SAMPLE_PATIENT],
      notifications: [],
      auditLogs: [],
      analytics: {
        totalPatients: 1,
        totalAppointments: 0,
        todaysAppointments: 0,
        pendingCount: 0,
        scheduledCount: 0,
        confirmedCount: 0,
        completedCount: 0,
        cancelledCount: 0,
        byDepartment: [],
        byStatus: [],
      },
    });
  });

  it('renders accessible labels for all appointment statuses', () => {
    const statuses = ['Pending', 'Scheduled', 'Confirmed', 'Completed', 'Cancelled'] as const;
    for (const status of statuses) {
      const { unmount } = render(<StatusIndicator status={status} />);
      expect(screen.getByText(status)).toBeInTheDocument();
      unmount();
    }
  });

  it('handles ConfirmDialog interactions cleanly', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    render(
      <ConfirmDialog
        open={true}
        title="Cancel Visit"
        description="Are you sure?"
        confirmLabel="Confirm Cancel"
        cancelLabel="Keep Visit"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    expect(screen.getByText('Cancel Visit')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Confirm Cancel'));
    expect(onConfirm).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText('Keep Visit'));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('renders Navbar links and triggers navigation or sign-out actions', async () => {
    const onNavigate = vi.fn();
    const mockLogout = vi.fn().mockResolvedValue(undefined);
    mockUseAuth.mockReturnValue({
      user: SIGNED_IN_UNREGISTERED_USER,
      authReady: true,
      logout: mockLogout,
    });

    render(<Navbar currentPath="/" onNavigate={onNavigate} />);

    expect(screen.getByText('CarePulse')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Book Visit'));
    expect(onNavigate).toHaveBeenCalledWith('/book');

    fireEvent.click(screen.getByText('Sign Out'));
    await waitFor(() => expect(mockLogout).toHaveBeenCalledTimes(1));
  });

  it('renders PatientRegisterPage Firebase gate and populates sample clinical data', async () => {
    mockUseAuth.mockReturnValue({
      user: SIGNED_IN_UNREGISTERED_USER,
      authReady: true,
      signInWithGoogle: vi.fn(),
      updatePatientInSession: vi.fn(),
    });

    render(<PatientRegisterPage onNavigate={vi.fn()} />);

    await waitFor(() => expect(mockListDoctors).toHaveBeenCalled());
    expect(screen.getByText(/Verified as/i)).toBeInTheDocument();

    fireEvent.click(screen.getByText('Fill Sample Patient Info'));
    expect(screen.getByLabelText(/Full Legal Name/i)).toHaveValue('Jordan Taylor');
  });

  it('renders PatientLoginPage with Google Auth and toggleable Email/Password form', () => {
    render(<PatientLoginPage onNavigate={vi.fn()} />);

    expect(screen.getByText('Patient Portal Sign In')).toBeInTheDocument();
    expect(screen.getByText('Continue with Google (Firebase Auth)')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Use Email & Password instead'));
    expect(screen.getByLabelText('Email Address')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
  });

  it('renders BookAppointmentPage with Firestore doctor cards and slot availability', async () => {
    render(<BookAppointmentPage onNavigate={vi.fn()} />);

    expect(await screen.findByText('Dr. Mei Chen')).toBeInTheDocument();
    expect(await screen.findByText('09:00')).toBeInTheDocument();
    expect(screen.getByText('09:30')).toBeDisabled();
  });

  it('renders PatientDashboardPage documents vault with PDF/JPG/PNG restriction and authorized View preview', async () => {
    mockUseAuth.mockReturnValue({
      user: SIGNED_IN_PATIENT_USER,
      authReady: true,
      updatePatientInSession: vi.fn(),
    });
    mockSubscribeDocs.mockImplementation((_uid: string, cb: (list: MedicalDocumentRecord[]) => void) => {
      cb([
        {
          id: 'doc_1',
          patientUid: 'uid_patient_1',
          patientCode: 'CP-PT-2026-1001',
          patientName: 'Jordan Taylor',
          documentName: 'blood_panel.pdf',
          documentType: 'Test Report',
          mimeType: 'application/pdf',
          fileSize: 2048,
          storageProvider: 'firebase_storage',
          storageFileId: '1700_blood_panel.pdf',
          storagePath: 'medical-documents/uid_patient_1/1700_blood_panel.pdf',
          uploadedAt: '2026-11-20T10:00:00.000Z',
        },
      ]);
      return vi.fn();
    });
    mockFetchAuthorizedDocBlob.mockResolvedValue(new Blob(['%PDF-1.4'], { type: 'application/pdf' }));
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:mock-preview-url');
    globalThis.URL.revokeObjectURL = vi.fn();

    render(<PatientDashboardPage onNavigate={vi.fn()} />);

    fireEvent.click(screen.getByText('Medical Documents (1)'));
    expect(screen.getByText('blood_panel.pdf')).toBeInTheDocument();
    expect(screen.getByLabelText(/Select File/i)).toHaveAttribute(
      'accept',
      '.pdf,.jpg,.jpeg,.png,application/pdf,image/png,image/jpeg'
    );

    fireEvent.click(screen.getByText('View'));
    await waitFor(() => expect(mockFetchAuthorizedDocBlob).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('renders AdminDashboardPage Doctors & Availability tab and saves specialist via server API + Firestore', async () => {
    mockUseAuth.mockReturnValue({
      user: SIGNED_IN_ADMIN_USER,
      authReady: true,
    });
    mockSaveAdminDoctorApi.mockResolvedValue({
      doctor: SAMPLE_DOCTOR,
      persistedInFirestore: false,
    });
    mockSaveDoctorByAdmin.mockResolvedValue(SAMPLE_DOCTOR);

    render(<AdminDashboardPage onNavigate={vi.fn()} />);

    expect(await screen.findByText(/Doctors & Availability \(1\)/i)).toBeInTheDocument();
    fireEvent.click(screen.getByText(/Doctors & Availability \(1\)/i));

    expect(screen.getByText('Dr. Mei Chen')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Physician Full Name/i), {
      target: { value: 'Dr. Samuel Alvarez' },
    });
    fireEvent.change(screen.getByLabelText(/Specialization/i), {
      target: { value: 'Electrophysiology' },
    });
    fireEvent.change(screen.getByLabelText(/Department Contact Information/i), {
      target: { value: 'cardiology@carepulse.clinic' },
    });
    fireEvent.change(screen.getByLabelText(/Clinical Biography/i), {
      target: { value: 'Cardiac electrophysiologist.' },
    });

    fireEvent.click(screen.getByText('Add Doctor to Roster'));
    await waitFor(() => expect(mockSaveAdminDoctorApi).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mockSaveDoctorByAdmin).toHaveBeenCalledTimes(1));
  });

  it('renders AdminLoginPage and shows role mismatch warning for non-admin users', () => {
    mockUseAuth.mockReturnValue({
      user: SIGNED_IN_UNREGISTERED_USER,
      authReady: true,
      signInWithGoogle: vi.fn(),
      logout: vi.fn(),
    });

    render(<AdminLoginPage onNavigate={vi.fn()} />);

    expect(screen.getByText('Administrator Sign In')).toBeInTheDocument();
    expect(screen.getByText(/Patient role/i)).toBeInTheDocument();
  });

  it('blocks unauthenticated access on PatientDashboardPage and AdminDashboardPage', () => {
    const { unmount } = render(<PatientDashboardPage onNavigate={vi.fn()} />);
    expect(screen.getByText('Patient Portal Sign In Required')).toBeInTheDocument();
    unmount();

    render(<AdminDashboardPage onNavigate={vi.fn()} />);
    expect(screen.getByText('Administrator Authentication Required')).toBeInTheDocument();
  });
});

