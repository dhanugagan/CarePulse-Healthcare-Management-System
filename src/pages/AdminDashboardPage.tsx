import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  Eye,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Stethoscope,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { ApiError, carepulseApi } from '../lib/api';
import { APPOINTMENT_TIME_SLOTS, firestoreService } from '../lib/firestoreService';
import { fetchAuthorizedDocumentBlob } from '../lib/storageService';
import { captureFrontendEvent } from '../lib/monitoring';
import { TableSkeleton } from '../components/ui/Skeletons';
import { StatusIndicator } from '../components/ui/StatusIndicator';
import type {
  AdminAnalyticsSummary,
  AppointmentRecord,
  AuditLogRecord,
  DoctorRecord,
  IntegrationStatusSummary,
  MedicalDocumentRecord,
  MonitoringEventRecord,
  NotificationRecord,
  PatientRecord,
} from '../types/carepulse';
import type { AppRoute } from '../components/layout/Navbar';

interface AdminDashboardPageProps {
  onNavigate: (path: AppRoute) => void;
}

type AdminTab = 'appointments' | 'patients' | 'doctors' | 'notifications' | 'monitoring';
const PAGE_SIZE = 8;
const WEEKDAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;

export function AdminDashboardPage({ onNavigate }: AdminDashboardPageProps) {
  const { user, authReady } = useAuth();
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState<AdminTab>('appointments');
  const [loading, setLoading] = useState(true);
  const [analytics, setAnalytics] = useState<AdminAnalyticsSummary | null>(null);
  const [integrations, setIntegrations] = useState<IntegrationStatusSummary | null>(null);

  const [allAppointments, setAllAppointments] = useState<AppointmentRecord[]>([]);
  const [allPatients, setAllPatients] = useState<PatientRecord[]>([]);
  const [doctors, setDoctors] = useState<DoctorRecord[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [monitoringEvents, setMonitoringEvents] = useState<MonitoringEventRecord[]>([]);

  // Filtering & pagination
  const [aptSearch, setAptSearch] = useState('');
  const [aptStatusFilter, setAptStatusFilter] = useState('All');
  const [aptDateFilter, setAptDateFilter] = useState('');
  const [aptPage, setAptPage] = useState(1);

  const [patSearch, setPatSearch] = useState('');
  const [patPage, setPatPage] = useState(1);

  // Doctor Management Form
  const [editingDoctorId, setEditingDoctorId] = useState<string | null>(null);
  const [docName, setDocName] = useState('');
  const [docDept, setDocDept] = useState('Cardiology');
  const [docSpec, setDocSpec] = useState('');
  const [docExp, setDocExp] = useState(8);
  const [docContact, setDocContact] = useState('');
  const [docBio, setDocBio] = useState('');
  const [docDays, setDocDays] = useState<string[]>([
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
  ]);
  const [savingDoctor, setSavingDoctor] = useState(false);

  // Document preview
  const [previewDoc, setPreviewDoc] = useState<{
    doc: MedicalDocumentRecord;
    url: string;
  } | null>(null);

  // Appointment Action Modal
  const [selectedAptDetail, setSelectedAptDetail] = useState<{
    appointment: AppointmentRecord;
    patient: PatientRecord | null;
    documents: MedicalDocumentRecord[];
  } | null>(null);
  const [actionType, setActionType] = useState<
    'confirm' | 'schedule' | 'reschedule' | 'complete' | 'cancel'
  >('confirm');
  const [actionDate, setActionDate] = useState('');
  const [actionTime, setActionTime] = useState('');
  const [actionRemarks, setActionRemarks] = useState('');
  const [submittingAction, setSubmittingAction] = useState(false);

  // Patient Chart Modal
  const [selectedPatientDetail, setSelectedPatientDetail] = useState<{
    patient: PatientRecord;
    appointments: AppointmentRecord[];
    documents: MedicalDocumentRecord[];
  } | null>(null);

  const loadWorkspace = useCallback(async () => {
    if (!user?.isAdmin) return;
    setLoading(true);
    try {
      const [workspace, monRes, doctorList] = await Promise.all([
        firestoreService.fetchAdminWorkspaceData(),
        carepulseApi.getAdminMonitoring(),
        firestoreService.listDoctors(),
      ]);
      setAllAppointments(workspace.appointments);
      setAllPatients(workspace.patients);
      setNotifications(workspace.notifications);
      setAuditLogs(workspace.auditLogs);
      setAnalytics(workspace.analytics);
      setMonitoringEvents(monRes.events);
      setIntegrations(monRes.integrations);
      setDoctors(doctorList);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load admin workspace.';
      showToast({ variant: 'error', title: 'Load failed', description: msg });
    } finally {
      setLoading(false);
    }
  }, [user?.isAdmin, showToast]);

  useEffect(() => {
    if (authReady && user?.isAdmin) {
      void loadWorkspace();
    }
  }, [authReady, user?.isAdmin, loadWorkspace]);

  useEffect(() => {
    return () => {
      if (previewDoc?.url) {
        URL.revokeObjectURL(previewDoc.url);
      }
    };
  }, [previewDoc]);

  const filteredAppointments = useMemo(() => {
    const q = aptSearch.trim().toLowerCase();
    return allAppointments.filter((apt) => {
      if (aptStatusFilter !== 'All' && apt.status !== aptStatusFilter) return false;
      if (aptDateFilter && apt.appointmentDate !== aptDateFilter) return false;
      if (q) {
        const hay = `${apt.appointmentId} ${apt.patientName} ${apt.patientCode} ${apt.doctorName} ${apt.reason}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allAppointments, aptSearch, aptStatusFilter, aptDateFilter]);

  const aptTotalPages = Math.max(1, Math.ceil(filteredAppointments.length / PAGE_SIZE));
  const pagedAppointments = filteredAppointments.slice(
    (aptPage - 1) * PAGE_SIZE,
    aptPage * PAGE_SIZE
  );

  const filteredPatients = useMemo(() => {
    const q = patSearch.trim().toLowerCase();
    if (!q) return allPatients;
    return allPatients.filter((pat) =>
      `${pat.patientId} ${pat.fullName} ${pat.email} ${pat.phone}`.toLowerCase().includes(q)
    );
  }, [allPatients, patSearch]);

  const patTotalPages = Math.max(1, Math.ceil(filteredPatients.length / PAGE_SIZE));
  const pagedPatients = filteredPatients.slice((patPage - 1) * PAGE_SIZE, patPage * PAGE_SIZE);

  const openAppointmentModal = async (apt: AppointmentRecord) => {
    if (!user) return;
    try {
      const [patient, docs] = await Promise.all([
        firestoreService.getPatientByUid(apt.patientUid),
        firestoreService.fetchDocumentsForPatient(apt.patientUid),
      ]);
      void firestoreService.logAdminChartAccess(user.uid, 'appointment', apt.appointmentId);
      setSelectedAptDetail({ appointment: apt, patient, documents: docs });
      setActionDate(apt.appointmentDate);
      setActionTime(apt.appointmentTime);
      setActionRemarks(apt.adminRemarks || '');
      setActionType(apt.status === 'Pending' ? 'confirm' : 'reschedule');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to open appointment details.';
      showToast({ variant: 'error', title: 'Error', description: msg });
    }
  };

  const openPatientModal = async (pat: PatientRecord) => {
    if (!user) return;
    try {
      const docs = await firestoreService.fetchDocumentsForPatient(pat.uid);
      const apts = allAppointments.filter((a) => a.patientUid === pat.uid);
      void firestoreService.logAdminChartAccess(user.uid, 'patient', pat.patientId);
      setSelectedPatientDetail({ patient: pat, appointments: apts, documents: docs });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to open patient chart.';
      showToast({ variant: 'error', title: 'Error', description: msg });
    }
  };

  const handlePerformAppointmentAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAptDetail || !user) return;
    const apt = selectedAptDetail.appointment;
    const nextDate =
      actionType === 'reschedule' || actionType === 'schedule' ? actionDate : apt.appointmentDate;
    const nextTime =
      actionType === 'reschedule' || actionType === 'schedule' ? actionTime : apt.appointmentTime;

    setSubmittingAction(true);
    try {
      const actionRes = await carepulseApi.performAdminAppointmentAction(apt.id, {
        action: actionType,
        appointmentDate: nextDate,
        appointmentTime: nextTime,
        adminRemarks: actionRemarks,
        patientUid: apt.patientUid,
        appointmentCode: apt.appointmentId,
        patientPhone: apt.patientPhone,
        doctorName: apt.doctorName,
        currentDate: apt.appointmentDate,
        currentTime: apt.appointmentTime,
      });

      if (!actionRes.persistedInFirestore) {
        await firestoreService.adminUpdateAppointment({
          adminUid: user.uid,
          appointment: apt,
          action: actionType,
          nextDate: actionRes.nextDate,
          nextTime: actionRes.nextTime,
          adminRemarks: actionRemarks,
          smsResult: actionRes.notification
            ? {
                deliveryStatus: actionRes.notification.deliveryStatus,
                providerSid: actionRes.notification.providerSid,
                message: actionRes.notification.message,
                notificationType: actionRes.notification.notificationType,
              }
            : null,
        });
      }

      const notice = actionRes.notification
        ? actionRes.notification.deduplicated
          ? 'Duplicate SMS suppressed (sent recently).'
          : actionRes.notification.deliveryStatus === 'sent'
          ? 'Twilio SMS delivered to patient.'
          : 'Development SMS simulator logged notification.'
        : 'Appointment marked completed.';

      showToast({
        variant: 'success',
        title: 'Appointment updated in Firestore',
        description: notice,
      });

      setSelectedAptDetail(null);
      await loadWorkspace();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to update appointment.';
      showToast({ variant: 'error', title: 'Action failed', description: msg });
    } finally {
      setSubmittingAction(false);
    }
  };

  const handleResetDoctorForm = () => {
    setEditingDoctorId(null);
    setDocName('');
    setDocDept('Cardiology');
    setDocSpec('');
    setDocExp(8);
    setDocContact('');
    setDocBio('');
    setDocDays(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']);
  };

  const handleEditDoctor = (doctor: DoctorRecord) => {
    setEditingDoctorId(doctor.id);
    setDocName(doctor.doctorName);
    setDocDept(doctor.department);
    setDocSpec(doctor.specialization);
    setDocExp(doctor.experienceYears);
    setDocContact(doctor.contactInformation);
    setDocBio(doctor.bio);
    setDocDays(doctor.availability);
  };

  const handleToggleDoctorDay = (day: string) => {
    setDocDays((prev) =>
      prev.includes(day) ? prev.filter((item) => item !== day) : [...prev, day]
    );
  };

  const handleSaveDoctor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (docDays.length === 0) {
      showToast({
        variant: 'error',
        title: 'Select availability',
        description: 'Choose at least one weekday when this doctor accepts appointments.',
      });
      return;
    }

    const generatedId =
      editingDoctorId ||
      `doc_${docName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 40) || Date.now()}`;

    const existingDoc = doctors.find((d) => d.id === generatedId);
    const doctorPayload: DoctorRecord = {
      id: generatedId,
      doctorName: docName.trim(),
      department: docDept.trim(),
      specialization: docSpec.trim(),
      availability: docDays,
      contactInformation: docContact.trim(),
      avatarUrl:
        existingDoc?.avatarUrl || '/src/assets/images/doctor_sarah_chen_1795275881273.jpg',
      bio: docBio.trim(),
      experienceYears: Number(docExp) || 0,
    };

    setSavingDoctor(true);
    try {
      const serverRes = await carepulseApi.saveAdminDoctor(doctorPayload);
      if (!serverRes.persistedInFirestore) {
        await firestoreService.saveDoctorByAdmin(user.uid, doctorPayload);
      }
      showToast({
        variant: 'success',
        title: editingDoctorId ? 'Specialist updated' : 'Specialist added',
        description: `${doctorPayload.doctorName} (${doctorPayload.department}) saved to Firestore.`,
      });
      handleResetDoctorForm();
      await loadWorkspace();
    } catch (err) {
      const msg =
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Unable to save doctor profile.';
      showToast({ variant: 'error', title: 'Save failed', description: msg });
    } finally {
      setSavingDoctor(false);
    }
  };

  const handleViewProtectedDoc = async (docItem: MedicalDocumentRecord) => {
    try {
      const blob = await fetchAuthorizedDocumentBlob(docItem);
      const url = URL.createObjectURL(blob);
      setPreviewDoc((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url);
        return { doc: docItem, url };
      });
    } catch (err) {
      const msg =
        err instanceof ApiError || err instanceof Error ? err.message : 'Unable to view document.';
      showToast({ variant: 'error', title: 'Preview failed', description: msg });
    }
  };

  const handleDownloadProtectedDoc = async (docItem: MedicalDocumentRecord) => {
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
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Unable to download document.';
      showToast({ variant: 'error', title: 'Download failed', description: msg });
    }
  };

  const handleTriggerTestTelemetry = async () => {
    await captureFrontendEvent({
      level: 'info',
      message: 'Administrator triggered diagnostic monitoring verification event',
      route: '/admin',
      durationMs: 12,
    });
    showToast({
      variant: 'success',
      title: 'Telemetry event recorded',
      description: 'Sentry / monitoring pipeline verified.',
    });
    await loadWorkspace();
  };

  if (!authReady) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-12">
        <TableSkeleton rows={5} columns={5} />
      </div>
    );
  }

  if (!user || !user.isAdmin) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <div className="rounded-2xl border border-slate-200 bg-white p-8">
          <ShieldCheck className="mx-auto h-10 w-10 text-sky-700" aria-hidden="true" />
          <h1 className="mt-4 text-xl font-bold text-slate-900">
            Administrator Authentication Required
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Sign in with your verified CarePulse Administrator Firebase account to access clinic
            analytics, appointment controls, and patient records.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('/admin/login')}
            className="mt-6 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
          >
            Go to Admin Sign In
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
            CarePulse Clinical Administration · Signed in as {user.email}
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            Clinic Operations & Appointment Console
          </h1>
        </div>
        <button
          type="button"
          onClick={() => void loadWorkspace()}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Refresh Firestore Data
        </button>
      </div>

      {analytics && (
        <div className="mt-6 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {[
            { label: 'Total Patients', value: analytics.totalPatients, tone: 'text-slate-900' },
            { label: 'Total Visits', value: analytics.totalAppointments, tone: 'text-slate-900' },
            { label: "Today's Visits", value: analytics.todaysAppointments, tone: 'text-sky-700' },
            { label: 'Pending Review', value: analytics.pendingCount, tone: 'text-amber-700' },
            {
              label: 'Confirmed / Sched',
              value: analytics.confirmedCount + analytics.scheduledCount,
              tone: 'text-emerald-700',
            },
            { label: 'Cancelled', value: analytics.cancelledCount, tone: 'text-rose-700' },
          ].map((stat) => (
            <div key={stat.label} className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">{stat.label}</p>
              <p className={`mt-1 text-2xl font-bold font-mono tabular-nums ${stat.tone}`}>
                {stat.value}
              </p>
            </div>
          ))}
        </div>
      )}

      <div className="mt-6 flex flex-wrap gap-1.5 border-b border-slate-200 pb-3">
        {(
          [
            { id: 'appointments', label: 'Appointments & Analytics' },
            { id: 'patients', label: `Patient Records (${allPatients.length})` },
            { id: 'doctors', label: `Doctors & Availability (${doctors.length})` },
            { id: 'notifications', label: `SMS & Notifications (${notifications.length})` },
            { id: 'monitoring', label: 'Audit Logs & Integrations' },
          ] as Array<{ id: AdminTab; label: string }>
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

      {/* TAB 1: APPOINTMENTS & ANALYTICS */}
      {activeTab === 'appointments' && (
        <div className="mt-6 space-y-6">
          {analytics && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <h2 className="text-sm font-semibold text-slate-900 mb-3">
                  Appointments by Status
                </h2>
                <div className="space-y-2.5">
                  {analytics.byStatus.map((item) => {
                    const pct =
                      analytics.totalAppointments > 0
                        ? Math.round((item.count / analytics.totalAppointments) * 100)
                        : 0;
                    return (
                      <div key={item.status} className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <StatusIndicator status={item.status} />
                          <span className="font-mono text-slate-600 tabular-nums">
                            {item.count} ({pct}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div className="h-full bg-teal-700" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <h2 className="text-sm font-semibold text-slate-900 mb-3">
                  Volume by Department
                </h2>
                {analytics.byDepartment.length === 0 ? (
                  <p className="text-xs text-slate-500">No appointment volume recorded yet.</p>
                ) : (
                  <div className="space-y-2.5">
                    {analytics.byDepartment.map((dept) => {
                      const pct =
                        analytics.totalAppointments > 0
                          ? Math.round((dept.count / analytics.totalAppointments) * 100)
                          : 0;
                      return (
                        <div key={dept.department} className="space-y-1">
                          <div className="flex justify-between text-xs text-slate-700">
                            <span className="font-medium">{dept.department}</span>
                            <span className="font-mono text-slate-600 tabular-nums">
                              {dept.count} visits
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                            <div className="h-full bg-sky-600" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
            <div className="relative flex-1 max-w-md">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={aptSearch}
                onChange={(e) => {
                  setAptSearch(e.target.value);
                  setAptPage(1);
                }}
                placeholder="Search by appointment ID, patient, doctor, or reason..."
                className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter by status"
                value={aptStatusFilter}
                onChange={(e) => {
                  setAptStatusFilter(e.target.value);
                  setAptPage(1);
                }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700"
              >
                <option value="All">All Statuses</option>
                <option value="Pending">Pending</option>
                <option value="Scheduled">Scheduled</option>
                <option value="Confirmed">Confirmed</option>
                <option value="Completed">Completed</option>
                <option value="Cancelled">Cancelled</option>
              </select>

              <input
                type="date"
                aria-label="Filter by appointment date"
                value={aptDateFilter}
                onChange={(e) => {
                  setAptDateFilter(e.target.value);
                  setAptPage(1);
                }}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono text-slate-700"
              />

              {(aptSearch || aptStatusFilter !== 'All' || aptDateFilter) && (
                <button
                  type="button"
                  onClick={() => {
                    setAptSearch('');
                    setAptStatusFilter('All');
                    setAptDateFilter('');
                    setAptPage(1);
                  }}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  Clear Filters
                </button>
              )}
            </div>
          </div>

          {loading ? (
            <TableSkeleton rows={5} columns={6} />
          ) : pagedAppointments.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
              <p className="text-sm font-semibold text-slate-900">
                No appointments found in Cloud Firestore
              </p>
              <p className="mt-1 text-xs text-slate-500">
                New patient appointments booked through the portal will appear here immediately.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs font-semibold text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3">Appointment</th>
                    <th className="px-4 py-3">Patient</th>
                    <th className="px-4 py-3">Physician</th>
                    <th className="px-4 py-3">Schedule</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedAppointments.map((apt) => (
                    <tr key={apt.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <p className="font-mono text-xs font-semibold text-slate-800 tabular-nums">
                          {apt.appointmentId}
                        </p>
                        <p className="text-xs text-slate-500 max-w-[200px] truncate">
                          {apt.reason}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900">{apt.patientName}</p>
                        <p className="font-mono text-xs text-slate-500 tabular-nums">
                          {apt.patientCode}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900">{apt.doctorName}</p>
                        <p className="text-xs text-slate-500">{apt.doctorDepartment}</p>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                        {apt.appointmentDate} · {apt.appointmentTime}
                      </td>
                      <td className="px-4 py-3">
                        <StatusIndicator status={apt.status} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => openAppointmentModal(apt)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          Manage
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
                <span className="font-mono tabular-nums">
                  Page {aptPage} of {aptTotalPages} ({filteredAppointments.length} matching)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={aptPage <= 1}
                    onClick={() => setAptPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 hover:bg-slate-50 disabled:opacity-40"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" /> Prev
                  </button>
                  <button
                    type="button"
                    disabled={aptPage >= aptTotalPages}
                    onClick={() => setAptPage((p) => Math.min(aptTotalPages, p + 1))}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 hover:bg-slate-50 disabled:opacity-40"
                  >
                    Next <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: PATIENT RECORDS */}
      {activeTab === 'patients' && (
        <div className="mt-6 space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="relative max-w-md">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={patSearch}
                onChange={(e) => {
                  setPatSearch(e.target.value);
                  setPatPage(1);
                }}
                placeholder="Search patients by ID, name, email, or phone..."
                className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
              />
            </div>
          </div>

          {pagedPatients.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              No registered patients match your query.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs font-semibold text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3">Patient ID</th>
                    <th className="px-4 py-3">Full Name</th>
                    <th className="px-4 py-3">Contact</th>
                    <th className="px-4 py-3">DOB / Gender</th>
                    <th className="px-4 py-3 text-right">Chart</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedPatients.map((pat) => (
                    <tr key={pat.uid} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-teal-800 tabular-nums">
                        {pat.patientId}
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-900">{pat.fullName}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        <p>{pat.email}</p>
                        <p className="font-mono tabular-nums">{pat.phone}</p>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        <span className="font-mono tabular-nums">{pat.dateOfBirth}</span> ·{' '}
                        {pat.gender}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => openPatientModal(pat)}
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          View Chart
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
                <span className="font-mono tabular-nums">
                  Page {patPage} of {patTotalPages} ({filteredPatients.length} patients)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={patPage <= 1}
                    onClick={() => setPatPage((p) => Math.max(1, p - 1))}
                    className="rounded-md border border-slate-300 px-2.5 py-1 disabled:opacity-40"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={patPage >= patTotalPages}
                    onClick={() => setPatPage((p) => Math.min(patTotalPages, p + 1))}
                    className="rounded-md border border-slate-300 px-2.5 py-1 disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2.5: DOCTORS & AVAILABILITY */}
      {activeTab === 'doctors' && (
        <div className="mt-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleSaveDoctor}
            className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-6 space-y-4 h-fit"
          >
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                {editingDoctorId ? (
                  <Edit3 className="h-4 w-4 text-teal-700" aria-hidden="true" />
                ) : (
                  <Plus className="h-4 w-4 text-teal-700" aria-hidden="true" />
                )}
                <h2 className="text-base font-semibold text-slate-900">
                  {editingDoctorId ? 'Edit Specialist & Schedule' : 'Add Specialist & Schedule'}
                </h2>
              </div>
              {editingDoctorId && (
                <button
                  type="button"
                  onClick={handleResetDoctorForm}
                  className="text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Cancel Edit
                </button>
              )}
            </div>

            <div>
              <label htmlFor="doc-name" className="block text-xs font-medium text-slate-700 mb-1">
                Physician Full Name
              </label>
              <input
                id="doc-name"
                type="text"
                required
                minLength={3}
                value={docName}
                onChange={(e) => setDocName(e.target.value)}
                placeholder="Dr. Samuel Alvarez"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="doc-dept" className="block text-xs font-medium text-slate-700 mb-1">
                  Department
                </label>
                <input
                  id="doc-dept"
                  type="text"
                  required
                  value={docDept}
                  onChange={(e) => setDocDept(e.target.value)}
                  placeholder="Cardiology"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="doc-exp" className="block text-xs font-medium text-slate-700 mb-1">
                  Years of Experience
                </label>
                <input
                  id="doc-exp"
                  type="number"
                  min={0}
                  max={80}
                  required
                  value={docExp}
                  onChange={(e) => setDocExp(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>

            <div>
              <label htmlFor="doc-spec" className="block text-xs font-medium text-slate-700 mb-1">
                Specialization
              </label>
              <input
                id="doc-spec"
                type="text"
                required
                value={docSpec}
                onChange={(e) => setDocSpec(e.target.value)}
                placeholder="Non-invasive Cardiac Imaging"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label htmlFor="doc-contact" className="block text-xs font-medium text-slate-700 mb-1">
                Department Contact Information
              </label>
              <input
                id="doc-contact"
                type="text"
                required
                value={docContact}
                onChange={(e) => setDocContact(e.target.value)}
                placeholder="cardiology@carepulse.clinic · Ext. 4120"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <span className="block text-xs font-medium text-slate-700 mb-1.5">
                Weekly Clinic Availability
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {WEEKDAYS.map((day) => {
                  const checked = docDays.includes(day);
                  return (
                    <label
                      key={day}
                      className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs cursor-pointer ${
                        checked
                          ? 'border-teal-700 bg-teal-50 text-teal-900 font-medium'
                          : 'border-slate-200 bg-white text-slate-600'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => handleToggleDoctorDay(day)}
                        className="accent-teal-700"
                      />
                      <span>{day.slice(0, 3)}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div>
              <label htmlFor="doc-bio" className="block text-xs font-medium text-slate-700 mb-1">
                Clinical Biography
              </label>
              <textarea
                id="doc-bio"
                rows={3}
                required
                value={docBio}
                onChange={(e) => setDocBio(e.target.value)}
                placeholder="Board certifications, training, and clinical focus..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={savingDoctor}
              className="w-full rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
            >
              {savingDoctor
                ? 'Validating & Saving...'
                : editingDoctorId
                ? 'Update Doctor in Firestore'
                : 'Add Doctor to Roster'}
            </button>
          </form>

          <div className="lg:col-span-7 space-y-3">
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Stethoscope className="h-4 w-4 text-teal-700" aria-hidden="true" />
              Active Clinical Roster ({doctors.length})
            </h2>
            {doctors.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                No specialists found in Cloud Firestore. Add your first doctor on the left.
              </div>
            ) : (
              doctors.map((doctor) => (
                <div
                  key={doctor.id}
                  className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-4"
                >
                  <div className="flex items-start gap-3.5 min-w-0">
                    {doctor.avatarUrl && (
                      <img
                        src={doctor.avatarUrl}
                        alt={doctor.doctorName}
                        referrerPolicy="no-referrer"
                        className="h-12 w-12 rounded-lg object-cover object-top shrink-0 bg-slate-100"
                      />
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900">{doctor.doctorName}</p>
                      <p className="text-xs text-teal-800 font-medium">
                        {doctor.department} · {doctor.specialization}
                      </p>
                      <p className="mt-1 text-xs text-slate-600">{doctor.bio}</p>
                      <p className="mt-1.5 text-xs text-slate-500">
                        Available:{' '}
                        <span className="font-medium text-slate-700">
                          {doctor.availability.join(', ')}
                        </span>{' '}
                        · {doctor.experienceYears} yrs exp · {doctor.contactInformation}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleEditDoctor(doctor)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 shrink-0"
                  >
                    <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                    Edit
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 3: SMS & NOTIFICATIONS */}
      {activeTab === 'notifications' && (
        <div className="mt-6 space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-900">
              Twilio SMS Gateway:{' '}
              {integrations?.sms.configured ? (
                <span className="text-emerald-700">Live Twilio API Configured</span>
              ) : (
                <span className="text-amber-700">
                  Development SMS Simulator (configure TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN,
                  TWILIO_PHONE_NUMBER on server)
                </span>
              )}
            </span>
          </div>

          {notifications.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              No SMS notifications dispatched yet.
            </div>
          ) : (
            <div className="space-y-3">
              {notifications.map((n) => (
                <div key={n.id} className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                    <span>
                      <strong className="text-slate-800">{n.patientName || n.patientUid}</strong> ·{' '}
                      <span className="font-mono">{n.recipientPhone}</span> ·{' '}
                      {n.deliveryStatus === 'sent'
                        ? `Twilio Sent (${n.providerSid || 'SID'})`
                        : n.deliveryStatus === 'simulated_dev'
                        ? 'Development Simulator'
                        : 'Delivery Failed'}
                    </span>
                    <span className="font-mono tabular-nums">
                      {n.createdAt.replace('T', ' ').slice(0, 16)}
                    </span>
                  </div>
                  <p className="mt-1.5 text-sm text-slate-800">{n.message}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: AUDIT LOGS & INTEGRATION STATUS */}
      {activeTab === 'monitoring' && (
        <div className="mt-6 space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Firebase Auth & Cloud Firestore</p>
              <p className="mt-1 text-sm font-semibold text-emerald-700">
                {integrations?.firebase.authConfigured
                  ? `Connected (${integrations.firebase.projectId})`
                  : 'Checking config...'}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {integrations?.firebase.adminSdkConfigured
                  ? 'Admin SDK service account active'
                  : 'ID token verification + strict rules'}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Medical Document Storage</p>
              <p className="mt-1 text-sm font-semibold text-slate-900">
                {integrations?.storage.provider === 'appwrite'
                  ? 'Appwrite Storage Connected'
                  : integrations?.storage.provider === 'firebase_storage'
                  ? 'Firebase Storage Bucket Ready'
                  : 'Private Confined Vault'}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">SMS Gateway (Twilio)</p>
              <p className="mt-1 text-sm font-semibold text-slate-900">
                {integrations?.sms.configured ? 'Twilio Live Active' : 'Development Simulator'}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 flex items-center justify-between">
              <div>
                <p className="text-xs text-slate-500">Monitoring (Sentry)</p>
                <p className="mt-1 text-sm font-semibold text-slate-900">
                  {integrations?.monitoring.configured ? 'Sentry DSN Live' : 'Local Telemetry Fallback'}
                </p>
              </div>
              <button
                type="button"
                onClick={handleTriggerTestTelemetry}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Test Event
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3">
                <Activity className="h-4 w-4 text-teal-700" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-slate-900">
                  Error & Performance Events ({monitoringEvents.length})
                </h2>
              </div>
              <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
                {monitoringEvents.length === 0 ? (
                  <p className="p-6 text-xs text-slate-500">
                    No runtime errors or diagnostic events recorded yet.
                  </p>
                ) : (
                  monitoringEvents.map((ev) => (
                    <div key={ev.id} className="p-3.5 text-xs space-y-1">
                      <div className="flex justify-between text-slate-500">
                        <span className="font-semibold text-slate-800">
                          {ev.source.toUpperCase()} · {ev.level.toUpperCase()} · {ev.route || '/'}
                        </span>
                        <span className="font-mono tabular-nums">
                          {ev.createdAt.replace('T', ' ').slice(0, 19)}
                        </span>
                      </div>
                      <p className="text-slate-700">{ev.message}</p>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3">
                <ShieldCheck className="h-4 w-4 text-sky-700" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-slate-900">
                  Firestore HIPAA Audit Trail ({auditLogs.length})
                </h2>
              </div>
              <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
                {auditLogs.length === 0 ? (
                  <p className="p-6 text-xs text-slate-500">No audit events logged yet.</p>
                ) : (
                  auditLogs.map((log) => (
                    <div key={log.id} className="p-3.5 text-xs space-y-1">
                      <div className="flex justify-between text-slate-500">
                        <span className="font-mono font-semibold text-slate-800">
                          {log.action} · {log.resourceId}
                        </span>
                        <span className="font-mono tabular-nums">
                          {log.timestamp.replace('T', ' ').slice(0, 19)}
                        </span>
                      </div>
                      <p className="text-slate-600">
                        Role: {log.userRole} · {log.details}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* APPOINTMENT DETAIL & ACTION MODAL */}
      {selectedAptDetail && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-xl my-8">
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <p className="font-mono text-xs text-teal-800">
                  {selectedAptDetail.appointment.appointmentId}
                </p>
                <h2 className="mt-1 text-lg font-bold text-slate-900">
                  Manage Appointment · {selectedAptDetail.appointment.patientName}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAptDetail(null)}
                aria-label="Close appointment dialog"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs bg-slate-50 rounded-xl p-4 border border-slate-200">
              <div>
                <p className="text-slate-500">Patient ID & Contact</p>
                <p className="font-semibold text-slate-900 mt-0.5">
                  {selectedAptDetail.appointment.patientCode} ·{' '}
                  {selectedAptDetail.appointment.patientPhone}
                </p>
                <p className="text-slate-600">{selectedAptDetail.appointment.patientEmail}</p>
              </div>
              <div>
                <p className="text-slate-500">Physician & Current Status</p>
                <p className="font-semibold text-slate-900 mt-0.5">
                  {selectedAptDetail.appointment.doctorName} (
                  {selectedAptDetail.appointment.doctorDepartment})
                </p>
                <div className="mt-1">
                  <StatusIndicator status={selectedAptDetail.appointment.status} />
                </div>
              </div>
              <div className="sm:col-span-2">
                <p className="text-slate-500">Clinical Reason & Allergies</p>
                <p className="text-slate-800 mt-0.5">{selectedAptDetail.appointment.reason}</p>
                {selectedAptDetail.patient && (
                  <p className="text-rose-700 mt-1">
                    Allergies: {selectedAptDetail.patient.medicalHistory.allergies}
                  </p>
                )}
              </div>
            </div>

            {selectedAptDetail.documents.length > 0 && (
              <div className="mt-4">
                <p className="text-xs font-semibold text-slate-700 mb-2">
                  Patient Uploaded Documents ({selectedAptDetail.documents.length})
                </p>
                <div className="flex flex-wrap gap-2">
                  {selectedAptDetail.documents.map((docItem) => (
                    <div
                      key={docItem.id}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700"
                    >
                      <button
                        type="button"
                        onClick={() => handleViewProtectedDoc(docItem)}
                        className="inline-flex items-center gap-1 text-teal-800 hover:underline"
                      >
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        View
                      </button>
                      <span aria-hidden="true" className="text-slate-300">
                        |
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDownloadProtectedDoc(docItem)}
                        className="inline-flex items-center gap-1 hover:underline"
                      >
                        <Download className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
                        {docItem.documentName}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <form onSubmit={handlePerformAppointmentAction} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Clinical Action
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: 'confirm', label: 'Confirm' },
                      { id: 'schedule', label: 'Schedule' },
                      { id: 'reschedule', label: 'Reschedule' },
                      { id: 'complete', label: 'Mark Completed' },
                      { id: 'cancel', label: 'Cancel' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setActionType(opt.id)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold border transition-colors ${
                        actionType === opt.id
                          ? opt.id === 'cancel'
                            ? 'border-rose-700 bg-rose-700 text-white'
                            : 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {(actionType === 'schedule' || actionType === 'reschedule') && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="admin-apt-date"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Appointment Date
                    </label>
                    <input
                      id="admin-apt-date"
                      type="date"
                      required
                      value={actionDate}
                      onChange={(e) => setActionDate(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="admin-apt-time"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Time Slot
                    </label>
                    <select
                      id="admin-apt-time"
                      value={actionTime}
                      onChange={(e) => setActionTime(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono"
                    >
                      {APPOINTMENT_TIME_SLOTS.map((slot) => (
                        <option key={slot} value={slot}>
                          {slot}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              <div>
                <label
                  htmlFor="admin-apt-remarks"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Administrator Remarks / Patient SMS Instructions
                </label>
                <textarea
                  id="admin-apt-remarks"
                  rows={2}
                  value={actionRemarks}
                  onChange={(e) => setActionRemarks(e.target.value)}
                  placeholder="Instructions included in patient SMS notification..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-3 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setSelectedAptDetail(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={submittingAction}
                  className={`rounded-lg px-5 py-2 text-xs font-semibold text-white disabled:opacity-50 ${
                    actionType === 'cancel'
                      ? 'bg-rose-600 hover:bg-rose-700'
                      : 'bg-teal-700 hover:bg-teal-800'
                  }`}
                >
                  {submittingAction ? 'Updating & Sending SMS...' : 'Apply & Notify Patient'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PATIENT CHART DETAIL MODAL */}
      {selectedPatientDetail && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-xl my-8 space-y-5">
            <div className="flex items-start justify-between border-b border-slate-100 pb-4">
              <div>
                <p className="font-mono text-xs text-teal-800">
                  {selectedPatientDetail.patient.patientId}
                </p>
                <h2 className="mt-1 text-lg font-bold text-slate-900">
                  {selectedPatientDetail.patient.fullName}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPatientDetail(null)}
                aria-label="Close patient chart"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50 p-4 rounded-xl border border-slate-200">
              <div>
                <p className="text-slate-500">Email & Phone</p>
                <p className="font-medium text-slate-900">{selectedPatientDetail.patient.email}</p>
                <p className="font-mono text-slate-700">{selectedPatientDetail.patient.phone}</p>
              </div>
              <div>
                <p className="text-slate-500">Emergency Contact</p>
                <p className="font-medium text-slate-900">
                  {selectedPatientDetail.patient.emergencyContactName}
                </p>
                <p className="font-mono text-slate-700">
                  {selectedPatientDetail.patient.emergencyContactPhone}
                </p>
              </div>
              <div className="sm:col-span-2">
                <p className="text-slate-500">Medical History & Allergies</p>
                <p className="text-slate-800 mt-0.5">
                  Allergies: {selectedPatientDetail.patient.medicalHistory.allergies} · Meds:{' '}
                  {selectedPatientDetail.patient.medicalHistory.currentMedications}
                </p>
                <p className="text-slate-600 mt-0.5">
                  History: {selectedPatientDetail.patient.medicalHistory.pastMedicalHistory}
                </p>
              </div>
            </div>

            <div>
              <h3 className="text-xs font-semibold text-slate-700 mb-2">
                Uploaded Medical Documents ({selectedPatientDetail.documents.length})
              </h3>
              {selectedPatientDetail.documents.length === 0 ? (
                <p className="text-xs text-slate-500">No medical documents uploaded by patient.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {selectedPatientDetail.documents.map((docItem) => (
                    <div
                      key={docItem.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700"
                    >
                      <button
                        type="button"
                        onClick={() => handleViewProtectedDoc(docItem)}
                        className="inline-flex items-center gap-1 text-teal-800 hover:underline"
                      >
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        View
                      </button>
                      <span aria-hidden="true" className="text-slate-300">
                        |
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDownloadProtectedDoc(docItem)}
                        className="inline-flex items-center gap-1 hover:underline"
                      >
                        <Download className="h-3.5 w-3.5 text-teal-700" />
                        {docItem.documentName} ({docItem.documentType})
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h3 className="text-xs font-semibold text-slate-700 mb-2">
                Appointment History ({selectedPatientDetail.appointments.length})
              </h3>
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {selectedPatientDetail.appointments.map((apt) => (
                  <div
                    key={apt.id}
                    className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs"
                  >
                    <div>
                      <span className="font-mono font-medium text-slate-800">
                        {apt.appointmentId}
                      </span>{' '}
                      · {apt.doctorName} · {apt.appointmentDate} {apt.appointmentTime}
                    </div>
                    <StatusIndicator status={apt.status} />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {previewDoc && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 p-4"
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
                  onClick={() => handleDownloadProtectedDoc(previewDoc.doc)}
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
    </div>
  );
}
