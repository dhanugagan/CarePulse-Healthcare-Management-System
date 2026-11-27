import React, { useEffect, useState } from 'react';
import {
  Bell,
  CalendarPlus,
  Download,
  Eye,
  FileText,
  Trash2,
  UploadCloud,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { ApiError, carepulseApi } from '../lib/api';
import { firestoreService } from '../lib/firestoreService';
import {
  deleteAuthorizedStoredDocument,
  fetchAuthorizedDocumentBlob,
  getClientMaxUploadMb,
  uploadMedicalDocumentSecure,
  validateClientMedicalFile,
} from '../lib/storageService';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { CardListSkeleton } from '../components/ui/Skeletons';
import { StatusIndicator } from '../components/ui/StatusIndicator';
import type {
  AppointmentRecord,
  DocumentCategory,
  MedicalDocumentRecord,
  NotificationRecord,
} from '../types/carepulse';
import type { AppRoute } from '../components/layout/Navbar';

interface PatientDashboardPageProps {
  onNavigate: (path: AppRoute) => void;
}

type DashboardTab = 'appointments' | 'profile' | 'documents' | 'notifications';

export function PatientDashboardPage({ onNavigate }: PatientDashboardPageProps) {
  const { user, authReady, updatePatientInSession } = useAuth();
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState<DashboardTab>('appointments');
  const [appointments, setAppointments] = useState<AppointmentRecord[]>([]);
  const [documents, setDocuments] = useState<MedicalDocumentRecord[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const [cancelTarget, setCancelTarget] = useState<AppointmentRecord | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const [docCategory, setDocCategory] = useState<DocumentCategory>('Medical Report');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [deleteDocTarget, setDeleteDocTarget] = useState<MedicalDocumentRecord | null>(null);
  const [deletingDoc, setDeletingDoc] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<{
    doc: MedicalDocumentRecord;
    url: string;
  } | null>(null);
  const [docBusyId, setDocBusyId] = useState<string | null>(null);

  const maxUploadMb = getClientMaxUploadMb();

  const patient = user?.patient || null;
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [emergencyContactName, setEmergencyContactName] = useState('');
  const [emergencyContactPhone, setEmergencyContactPhone] = useState('');
  const [allergies, setAllergies] = useState('');
  const [currentMedications, setCurrentMedications] = useState('');
  const [pastMedicalHistory, setPastMedicalHistory] = useState('');
  const [insuranceProvider, setInsuranceProvider] = useState('');
  const [insurancePolicyNumber, setInsurancePolicyNumber] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  useEffect(() => {
    if (patient) {
      setPhone(patient.phone);
      setAddress(patient.address);
      setEmergencyContactName(patient.emergencyContactName);
      setEmergencyContactPhone(patient.emergencyContactPhone);
      setAllergies(patient.medicalHistory.allergies);
      setCurrentMedications(patient.medicalHistory.currentMedications);
      setPastMedicalHistory(patient.medicalHistory.pastMedicalHistory);
      setInsuranceProvider(patient.medicalHistory.insuranceProvider);
      setInsurancePolicyNumber(patient.medicalHistory.insurancePolicyNumber);
    }
  }, [patient]);

  useEffect(() => {
    if (!authReady || !user || !patient) {
      setLoading(false);
      return;
    }

    setLoading(true);
    const unsubApts = firestoreService.subscribeToPatientAppointments(user.uid, (list) => {
      setAppointments(list);
      setLoading(false);
    });
    const unsubDocs = firestoreService.subscribeToPatientDocuments(user.uid, (list) => {
      setDocuments(list);
    });
    const unsubNotifs = firestoreService.subscribeToPatientNotifications(user.uid, (list) => {
      setNotifications(list);
    });

    return () => {
      unsubApts();
      unsubDocs();
      unsubNotifs();
    };
  }, [authReady, user?.uid, Boolean(patient)]);

  useEffect(() => {
    return () => {
      if (previewDoc?.url) {
        URL.revokeObjectURL(previewDoc.url);
      }
    };
  }, [previewDoc]);

  const today = new Date().toISOString().slice(0, 10);
  const upcomingAppointments = appointments.filter(
    (a) =>
      a.appointmentDate >= today &&
      (a.status === 'Pending' || a.status === 'Scheduled' || a.status === 'Confirmed')
  );
  const previousAppointments = appointments.filter(
    (a) =>
      a.appointmentDate < today || a.status === 'Completed' || a.status === 'Cancelled'
  );

  const handleConfirmCancel = async () => {
    if (!cancelTarget) return;
    setCancelling(true);
    try {
      const smsMsg = `CarePulse: Your appointment ${cancelTarget.appointmentId} with ${cancelTarget.doctorName} on ${cancelTarget.appointmentDate} at ${cancelTarget.appointmentTime} has been cancelled as requested.`;
      const smsRes = await carepulseApi.dispatchSms({
        patientUid: cancelTarget.patientUid,
        appointmentId: cancelTarget.id,
        recipientPhone: cancelTarget.patientPhone,
        notificationType: 'appointment_cancelled',
        message: smsMsg,
        dedupeKey: `${cancelTarget.patientUid}:${cancelTarget.id}:appointment_cancelled:${cancelTarget.appointmentDate}:${cancelTarget.appointmentTime}`,
      });

      await firestoreService.cancelPatientAppointment(cancelTarget, {
        deliveryStatus: smsRes.notification.deliveryStatus,
        providerSid: smsRes.notification.providerSid,
        message: smsRes.notification.message,
      });

      showToast({
        variant: 'info',
        title: 'Appointment cancelled',
        description: `${cancelTarget.appointmentId} has been cancelled.`,
      });
      setCancelTarget(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to cancel appointment.';
      showToast({ variant: 'error', title: 'Cancellation failed', description: msg });
    } finally {
      setCancelling(false);
    }
  };

  const handleProfileSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!patient) return;
    setSavingProfile(true);
    try {
      const updated = await firestoreService.updatePatientProfile(
        patient.uid,
        patient.patientId,
        {
          phone,
          address,
          emergencyContactName,
          emergencyContactPhone,
          medicalHistory: {
            allergies,
            currentMedications,
            pastMedicalHistory,
            insuranceProvider,
            insurancePolicyNumber,
          },
        },
        patient.medicalHistory
      );
      updatePatientInSession(updated);
      showToast({
        variant: 'success',
        title: 'Profile updated in Firestore',
        description: 'Your contact and medical history have been saved.',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save profile.';
      showToast({ variant: 'error', title: 'Update failed', description: msg });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setUploadError(null);
    const file = e.target.files?.[0] || null;
    if (!file) {
      setSelectedFile(null);
      return;
    }
    const validation = await validateClientMedicalFile(file);
    if (!validation.valid) {
      setUploadError(validation.error);
      setSelectedFile(null);
      return;
    }
    setSelectedFile(file);
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!patient) return;
    if (!selectedFile) {
      setUploadError('Please choose a valid PDF, JPG, JPEG, or PNG document to upload.');
      return;
    }
    setUploadError(null);
    setUploading(true);
    setUploadProgress(0);

    try {
      const stored = await uploadMedicalDocumentSecure({
        patientUid: patient.uid,
        file: selectedFile,
        onProgress: (pct) => setUploadProgress(pct),
      });

      await firestoreService.createMedicalDocumentMetadata({
        patient,
        documentName: stored.documentName,
        documentType: docCategory,
        mimeType: stored.mimeType,
        fileSize: stored.fileSize,
        storageProvider: stored.storageProvider,
        storageFileId: stored.storageFileId,
        storagePath: stored.storagePath,
      });

      setSelectedFile(null);
      const providerLabel =
        stored.storageProvider === 'firebase_storage'
          ? 'Firebase Storage'
          : stored.storageProvider === 'appwrite'
          ? 'Appwrite Storage'
          : 'Private Vault';
      showToast({
        variant: 'success',
        title: 'Document uploaded securely',
        description: `${stored.documentName} (${providerLabel})`,
      });
    } catch (err) {
      const msg =
        err instanceof ApiError || err instanceof Error ? err.message : 'Document upload failed.';
      setUploadError(msg);
      showToast({ variant: 'error', title: 'Upload failed', description: msg });
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  };

  const handleViewDocument = async (docItem: MedicalDocumentRecord) => {
    setDocBusyId(docItem.id);
    try {
      const blob = await fetchAuthorizedDocumentBlob(docItem);
      const url = URL.createObjectURL(blob);
      setPreviewDoc((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url);
        return { doc: docItem, url };
      });
    } catch (err) {
      const msg =
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Unable to open document preview.';
      showToast({ variant: 'error', title: 'Preview failed', description: msg });
    } finally {
      setDocBusyId(null);
    }
  };

  const handleDownloadDocument = async (docItem: MedicalDocumentRecord) => {
    setDocBusyId(docItem.id);
    try {
      const blob = await fetchAuthorizedDocumentBlob(docItem);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = docItem.documentName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (err) {
      const msg =
        err instanceof ApiError || err instanceof Error ? err.message : 'Unable to download document.';
      showToast({ variant: 'error', title: 'Download failed', description: msg });
    } finally {
      setDocBusyId(null);
    }
  };

  const handleDeleteDocument = async () => {
    if (!deleteDocTarget || !patient) return;
    setDeletingDoc(true);
    try {
      await deleteAuthorizedStoredDocument(deleteDocTarget);
      await firestoreService.deleteMedicalDocumentMetadata(
        deleteDocTarget.id,
        patient.uid,
        'patient'
      );
      if (previewDoc?.doc.id === deleteDocTarget.id) {
        setPreviewDoc(null);
      }
      showToast({ variant: 'info', title: 'Document removed' });
      setDeleteDocTarget(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to delete document.';
      showToast({ variant: 'error', title: 'Deletion failed', description: msg });
    } finally {
      setDeletingDoc(false);
    }
  };

  if (!authReady) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12">
        <CardListSkeleton count={3} />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <div className="rounded-2xl border border-slate-200 bg-white p-8">
          <h1 className="text-xl font-bold text-slate-900">Patient Portal Sign In Required</h1>
          <p className="mt-2 text-sm text-slate-600">
            Sign in with Firebase Authentication to view your protected clinical profile,
            appointments, and medical documents.
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('/login')}
              className="rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800"
            >
              Patient Sign In
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/register')}
              className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50"
            >
              Register
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!patient) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <div className="rounded-2xl border border-slate-200 bg-white p-8">
          <h1 className="text-xl font-bold text-slate-900">Complete Your Patient Registration</h1>
          <p className="mt-2 text-sm text-slate-600">
            You are signed in as <strong>{user.email}</strong>, but your clinical patient record has
            not been created yet.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('/register')}
            className="mt-6 rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800"
          >
            Complete Patient Intake
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 py-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-slate-200">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Patient ID <span className="font-mono text-teal-800">{patient.patientId}</span> ·{' '}
            <span>{patient.email}</span>
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            Welcome, {patient.fullName}
          </h1>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('/book')}
          className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0"
        >
          <CalendarPlus className="h-4 w-4" aria-hidden="true" />
          Book New Appointment
        </button>
      </div>

      <div className="mt-6 flex flex-wrap gap-1.5 border-b border-slate-200 pb-3">
        {(
          [
            { id: 'appointments', label: `Appointments (${appointments.length})` },
            { id: 'profile', label: 'Profile & Medical History' },
            { id: 'documents', label: `Medical Documents (${documents.length})` },
            { id: 'notifications', label: `Notifications (${notifications.length})` },
          ] as Array<{ id: DashboardTab; label: string }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`rounded-lg px-3.5 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
              activeTab === tab.id
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="mt-6">
        {loading ? (
          <CardListSkeleton count={3} />
        ) : (
          <>
            {activeTab === 'appointments' && (
              <div className="space-y-8">
                <div>
                  <h2 className="text-base font-semibold text-slate-900 mb-3">
                    Upcoming Appointments
                  </h2>
                  {upcomingAppointments.length === 0 ? (
                    <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
                      <p className="text-sm font-medium text-slate-900">
                        No upcoming appointments scheduled
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        Book a consultation with a CarePulse specialist at a time that works for you.
                      </p>
                      <button
                        type="button"
                        onClick={() => onNavigate('/book')}
                        className="mt-4 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
                      >
                        Book Appointment
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {upcomingAppointments.map((apt) => (
                        <div
                          key={apt.id}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5"
                        >
                          <div className="flex items-start gap-4">
                            {apt.doctorAvatarUrl && (
                              <img
                                src={apt.doctorAvatarUrl}
                                alt={apt.doctorName || 'Physician'}
                                referrerPolicy="no-referrer"
                                className="h-12 w-12 rounded-lg object-cover object-top shrink-0 bg-slate-100"
                              />
                            )}
                            <div>
                              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                                <span className="font-mono font-medium text-slate-700 tabular-nums">
                                  {apt.appointmentId}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">
                                  {apt.appointmentDate} at {apt.appointmentTime}
                                </span>
                                <span aria-hidden="true">·</span>
                                <StatusIndicator status={apt.status} />
                              </div>
                              <p className="mt-1 text-sm font-semibold text-slate-900">
                                {apt.doctorName} · {apt.doctorDepartment}
                              </p>
                              <p className="mt-0.5 text-xs text-slate-600">{apt.reason}</p>
                              {apt.adminRemarks && (
                                <p className="mt-1.5 text-xs text-sky-800 bg-sky-50 rounded-md px-2.5 py-1 inline-block">
                                  Clinic Note: {apt.adminRemarks}
                                </p>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => setCancelTarget(apt)}
                              className="rounded-lg border border-rose-200 bg-white px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 transition-colors"
                            >
                              Cancel Visit
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <h2 className="text-base font-semibold text-slate-900 mb-3">
                    Previous & Closed Appointments
                  </h2>
                  {previousAppointments.length === 0 ? (
                    <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">
                      No past or cancelled appointments yet.
                    </div>
                  ) : (
                    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                      <table className="w-full text-left text-sm">
                        <thead className="bg-slate-50 text-xs font-semibold text-slate-600 border-b border-slate-200">
                          <tr>
                            <th className="px-4 py-3">Reference</th>
                            <th className="px-4 py-3">Physician</th>
                            <th className="px-4 py-3">Date & Time</th>
                            <th className="px-4 py-3">Reason</th>
                            <th className="px-4 py-3">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {previousAppointments.map((apt) => (
                            <tr key={apt.id} className="hover:bg-slate-50/70">
                              <td className="px-4 py-3 font-mono text-xs text-slate-700 tabular-nums">
                                {apt.appointmentId}
                              </td>
                              <td className="px-4 py-3">
                                <p className="font-medium text-slate-900">{apt.doctorName}</p>
                                <p className="text-xs text-slate-500">{apt.doctorDepartment}</p>
                              </td>
                              <td className="px-4 py-3 font-mono text-xs text-slate-700 tabular-nums">
                                {apt.appointmentDate} · {apt.appointmentTime}
                              </td>
                              <td className="px-4 py-3 text-xs text-slate-600 max-w-xs truncate">
                                {apt.reason}
                              </td>
                              <td className="px-4 py-3">
                                <StatusIndicator status={apt.status} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}

            {activeTab === 'profile' && (
              <form
                onSubmit={handleProfileSave}
                className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 space-y-6"
              >
                <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                  <div className="flex items-center gap-2.5">
                    <UserCheck className="h-5 w-5 text-teal-700" aria-hidden="true" />
                    <div>
                      <h2 className="text-base font-semibold text-slate-900">
                        Clinical Profile & Medical History
                      </h2>
                      <p className="text-xs text-slate-500">
                        DOB: {patient.dateOfBirth} · Gender: {patient.gender} · ID:{' '}
                        {patient.identificationType} ({patient.identificationNumber})
                      </p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="prof-phone" className="block text-xs font-medium text-slate-700 mb-1">
                      Phone Number
                    </label>
                    <input
                      id="prof-phone"
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="prof-address" className="block text-xs font-medium text-slate-700 mb-1">
                      Address
                    </label>
                    <input
                      id="prof-address"
                      type="text"
                      required
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="prof-emName" className="block text-xs font-medium text-slate-700 mb-1">
                      Emergency Contact Name
                    </label>
                    <input
                      id="prof-emName"
                      type="text"
                      required
                      value={emergencyContactName}
                      onChange={(e) => setEmergencyContactName(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="prof-emPhone" className="block text-xs font-medium text-slate-700 mb-1">
                      Emergency Contact Phone
                    </label>
                    <input
                      id="prof-emPhone"
                      type="tel"
                      required
                      value={emergencyContactPhone}
                      onChange={(e) => setEmergencyContactPhone(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="prof-insProv" className="block text-xs font-medium text-slate-700 mb-1">
                      Insurance Provider
                    </label>
                    <input
                      id="prof-insProv"
                      type="text"
                      value={insuranceProvider}
                      onChange={(e) => setInsuranceProvider(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="prof-insPol" className="block text-xs font-medium text-slate-700 mb-1">
                      Insurance Policy Number
                    </label>
                    <input
                      id="prof-insPol"
                      type="text"
                      value={insurancePolicyNumber}
                      onChange={(e) => setInsurancePolicyNumber(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="prof-allergies" className="block text-xs font-medium text-slate-700 mb-1">
                      Allergies
                    </label>
                    <input
                      id="prof-allergies"
                      type="text"
                      value={allergies}
                      onChange={(e) => setAllergies(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="prof-meds" className="block text-xs font-medium text-slate-700 mb-1">
                      Current Medications
                    </label>
                    <textarea
                      id="prof-meds"
                      rows={3}
                      value={currentMedications}
                      onChange={(e) => setCurrentMedications(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="prof-past" className="block text-xs font-medium text-slate-700 mb-1">
                      Past Medical History
                    </label>
                    <textarea
                      id="prof-past"
                      rows={3}
                      value={pastMedicalHistory}
                      onChange={(e) => setPastMedicalHistory(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm"
                    />
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    {savingProfile ? 'Saving Changes...' : 'Save Profile Updates'}
                  </button>
                </div>
              </form>
            )}

            {activeTab === 'documents' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <form
                  onSubmit={handleUploadSubmit}
                  className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-6 space-y-4 h-fit"
                >
                  <div className="flex items-center gap-2.5">
                    <UploadCloud className="h-5 w-5 text-teal-700" aria-hidden="true" />
                    <h2 className="text-base font-semibold text-slate-900">
                      Upload Medical Document
                    </h2>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Files are stored under your patient-scoped private path in Firebase Storage or
                    confined server vault, indexed in Cloud Firestore, and restricted to you and
                    authorized administrators. Allowed: PDF, JPG, JPEG, PNG (max {maxUploadMb}MB).
                  </p>

                  {uploadError && (
                    <div
                      role="alert"
                      className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800"
                    >
                      {uploadError}
                    </div>
                  )}

                  <div>
                    <label htmlFor="doc-category" className="block text-xs font-medium text-slate-700 mb-1">
                      Document Category
                    </label>
                    <select
                      id="doc-category"
                      value={docCategory}
                      onChange={(e) => setDocCategory(e.target.value as DocumentCategory)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
                    >
                      <option value="Medical Report">Medical Report</option>
                      <option value="Prescription">Prescription</option>
                      <option value="Test Report">Test Report</option>
                      <option value="Referral Document">Referral Document</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="doc-file" className="block text-xs font-medium text-slate-700 mb-1">
                      Select File (PDF, JPG, JPEG, PNG)
                    </label>
                    <input
                      id="doc-file"
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/png,image/jpeg"
                      onChange={(e) => {
                        void handleFileChange(e);
                      }}
                      className="block w-full text-xs text-slate-600 file:mr-3 file:rounded-lg file:border file:border-slate-300 file:bg-slate-50 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-slate-700 hover:file:bg-slate-100"
                    />
                  </div>

                  {uploading && (
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs text-slate-600">
                        <span>Validating & uploading securely...</span>
                        <span className="font-mono tabular-nums">{uploadProgress}%</span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className="h-full bg-teal-700 transition-all"
                          style={{ width: `${uploadProgress}%` }}
                        />
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={uploading || !selectedFile}
                    className="w-full rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    {uploading ? 'Uploading...' : 'Upload Document'}
                  </button>
                </form>

                <div className="lg:col-span-7 space-y-3">
                  <h2 className="text-base font-semibold text-slate-900">
                    Your Encrypted Record Vault
                  </h2>
                  {documents.length === 0 ? (
                    <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
                      <FileText className="mx-auto h-8 w-8 text-slate-300" aria-hidden="true" />
                      <p className="mt-2 text-sm font-medium text-slate-900">
                        No medical documents uploaded
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        Upload lab results, referrals, or prescriptions on the left for your doctor.
                      </p>
                    </div>
                  ) : (
                    documents.map((docItem) => (
                      <div
                        key={docItem.id}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 truncate">
                            {docItem.documentName}
                          </p>
                          <p className="mt-0.5 text-xs text-slate-500">
                            {docItem.documentType} ·{' '}
                            <span className="font-mono tabular-nums">
                              {(docItem.fileSize / 1024).toFixed(1)} KB
                            </span>{' '}
                            ·{' '}
                            {docItem.storageProvider === 'firebase_storage'
                              ? 'Firebase Storage'
                              : docItem.storageProvider === 'appwrite'
                              ? 'Appwrite Storage'
                              : 'Private Vault'}{' '}
                            · {docItem.uploadedAt.slice(0, 10)}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={docBusyId === docItem.id}
                            onClick={() => handleViewDocument(docItem)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                          >
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            View
                          </button>
                          <button
                            type="button"
                            disabled={docBusyId === docItem.id}
                            onClick={() => handleDownloadDocument(docItem)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            Download
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteDocTarget(docItem)}
                            aria-label={`Delete ${docItem.documentName}`}
                            className="rounded-lg border border-rose-200 bg-white p-1.5 text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {activeTab === 'notifications' && (
              <div className="space-y-3">
                <h2 className="text-base font-semibold text-slate-900">
                  SMS & Appointment Notifications
                </h2>
                {notifications.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
                    <Bell className="mx-auto h-8 w-8 text-slate-300" aria-hidden="true" />
                    <p className="mt-2 text-sm font-medium text-slate-900">No notifications yet</p>
                    <p className="mt-1 text-xs text-slate-500">
                      SMS updates will appear here whenever an appointment is confirmed, rescheduled,
                      or cancelled.
                    </p>
                  </div>
                ) : (
                  notifications.map((notif) => (
                    <div
                      key={notif.id}
                      className="rounded-xl border border-slate-200 bg-white p-4 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                        <span>
                          To <span className="font-mono text-slate-700">{notif.recipientPhone}</span>{' '}
                          ·{' '}
                          {notif.deliveryStatus === 'sent'
                            ? 'Twilio SMS Delivered'
                            : notif.deliveryStatus === 'simulated_dev'
                            ? 'Development SMS Simulator (Twilio unconfigured)'
                            : 'Delivery Failed'}
                        </span>
                        <span className="font-mono tabular-nums">
                          {notif.createdAt.replace('T', ' ').slice(0, 16)}
                        </span>
                      </div>
                      <p className="text-sm text-slate-800 leading-relaxed">{notif.message}</p>
                    </div>
                  ))
                )}
              </div>
            )}
          </>
        )}
      </div>

      {previewDoc && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Preview ${previewDoc.doc.documentName}`}
        >
          <div className="w-full max-w-4xl rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-3.5">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900 truncate">
                  {previewDoc.doc.documentName}
                </p>
                <p className="text-xs text-slate-500">
                  {previewDoc.doc.documentType} · {previewDoc.doc.mimeType}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleDownloadDocument(previewDoc.doc)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  Download
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewDoc(null)}
                  aria-label="Close document preview"
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 bg-slate-100 p-4 overflow-auto flex items-center justify-center min-h-[420px]">
              {previewDoc.doc.mimeType === 'application/pdf' ? (
                <iframe
                  title={previewDoc.doc.documentName}
                  src={previewDoc.url}
                  className="w-full h-[68vh] rounded-lg border border-slate-200 bg-white"
                />
              ) : (
                <img
                  src={previewDoc.url}
                  alt={previewDoc.doc.documentName}
                  className="max-h-[68vh] max-w-full rounded-lg border border-slate-200 object-contain bg-white"
                />
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title="Cancel Appointment?"
        description={
          cancelTarget
            ? `Are you sure you want to cancel ${cancelTarget.appointmentId} with ${cancelTarget.doctorName} on ${cancelTarget.appointmentDate} at ${cancelTarget.appointmentTime}?`
            : ''
        }
        confirmLabel="Cancel Appointment"
        cancelLabel="Keep Appointment"
        destructive
        busy={cancelling}
        onConfirm={handleConfirmCancel}
        onCancel={() => setCancelTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(deleteDocTarget)}
        title="Delete Medical Document?"
        description={
          deleteDocTarget
            ? `Permanently remove "${deleteDocTarget.documentName}" from your CarePulse vault?`
            : ''
        }
        confirmLabel="Delete Document"
        cancelLabel="Keep"
        destructive
        busy={deletingDoc}
        onConfirm={handleDeleteDocument}
        onCancel={() => setDeleteDocTarget(null)}
      />
    </div>
  );
}
