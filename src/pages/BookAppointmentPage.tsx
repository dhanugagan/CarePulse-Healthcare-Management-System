import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, CheckCircle2, Clock, Stethoscope } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { firestoreService } from '../lib/firestoreService';
import { StatusIndicator } from '../components/ui/StatusIndicator';
import type { AppointmentRecord, DoctorRecord } from '../types/carepulse';
import type { AppRoute } from '../components/layout/Navbar';

interface BookAppointmentPageProps {
  preselectedDoctorId?: string | null;
  onNavigate: (path: AppRoute) => void;
}

function getDefaultBookingDate(): string {
  const tomorrow = new Date(Date.now() + 86400000);
  return tomorrow.toISOString().slice(0, 10);
}

export function BookAppointmentPage({
  preselectedDoctorId,
  onNavigate,
}: BookAppointmentPageProps) {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [doctors, setDoctors] = useState<DoctorRecord[]>([]);
  const [loadingDoctors, setLoadingDoctors] = useState(true);
  const [departmentFilter, setDepartmentFilter] = useState('All');
  const [selectedDoctorId, setSelectedDoctorId] = useState(preselectedDoctorId || '');
  const [appointmentDate, setAppointmentDate] = useState(getDefaultBookingDate);
  const [slots, setSlots] = useState<Array<{ time: string; available: boolean }>>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [selectedTime, setSelectedTime] = useState('');
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bookedAppointment, setBookedAppointment] = useState<AppointmentRecord | null>(null);

  useEffect(() => {
    let mounted = true;
    firestoreService
      .listDoctors()
      .then((list) => {
        if (!mounted) return;
        setDoctors(list);
        if (preselectedDoctorId && list.some((d) => d.id === preselectedDoctorId)) {
          setSelectedDoctorId(preselectedDoctorId);
        } else if (list.length > 0 && !selectedDoctorId) {
          setSelectedDoctorId(list[0].id);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (mounted) setLoadingDoctors(false);
      });
    return () => {
      mounted = false;
    };
  }, [preselectedDoctorId]);

  const departments = useMemo(() => {
    const set = new Set(doctors.map((d) => d.department));
    return ['All', ...Array.from(set)];
  }, [doctors]);

  const filteredDoctors = useMemo(() => {
    if (departmentFilter === 'All') return doctors;
    return doctors.filter((d) => d.department === departmentFilter);
  }, [doctors, departmentFilter]);

  const selectedDoctor = doctors.find((d) => d.id === selectedDoctorId) || null;
  const minDate = new Date().toISOString().slice(0, 10);

  useEffect(() => {
    if (!selectedDoctorId || !appointmentDate) return;
    let mounted = true;
    setLoadingSlots(true);
    setSelectedTime('');
    const docObj = doctors.find((d) => d.id === selectedDoctorId);
    firestoreService
      .getDoctorAvailability(selectedDoctorId, appointmentDate, docObj?.availability)
      .then((list) => {
        if (mounted) setSlots(list);
      })
      .catch(() => {
        if (mounted) setSlots([]);
      })
      .finally(() => {
        if (mounted) setLoadingSlots(false);
      });
    return () => {
      mounted = false;
    };
  }, [selectedDoctorId, appointmentDate, doctors]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!user?.patient) {
      setError('Please sign in and complete your Patient Profile before booking an appointment.');
      return;
    }
    if (!selectedDoctor) {
      setError('Please select a physician.');
      return;
    }
    if (!selectedTime) {
      setError('Please select an available time slot.');
      return;
    }

    setSubmitting(true);
    try {
      const created = await firestoreService.bookAppointment({
        patient: user.patient,
        doctor: selectedDoctor,
        appointmentDate,
        appointmentTime: selectedTime,
        reason,
        notes,
      });
      setBookedAppointment(created);
      showToast({
        variant: 'success',
        title: 'Appointment saved to Cloud Firestore',
        description: `Reference ${created.appointmentId}`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to book appointment.';
      setError(msg);
      showToast({ variant: 'error', title: 'Booking failed', description: msg });
    } finally {
      setSubmitting(false);
    }
  };

  if (bookedAppointment) {
    return (
      <div className="mx-auto max-w-2xl px-4 sm:px-6 py-12">
        <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
            <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="mt-5 text-2xl font-bold text-slate-900">
            Appointment Request Submitted
          </h1>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            Your visit slot has been locked in Cloud Firestore. You will receive an SMS
            notification once our clinical coordinator confirms your visit.
          </p>

          <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <p className="text-xs text-slate-500">Appointment Reference</p>
                <p className="font-mono text-base font-semibold text-teal-800 tabular-nums">
                  {bookedAppointment.appointmentId}
                </p>
              </div>
              <StatusIndicator status={bookedAppointment.status} />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-xs text-slate-500">Physician</p>
                <p className="font-semibold text-slate-900">{bookedAppointment.doctorName}</p>
                <p className="text-xs text-slate-600">{bookedAppointment.doctorDepartment}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Requested Date & Time</p>
                <p className="font-mono font-medium text-slate-900 tabular-nums">
                  {bookedAppointment.appointmentDate} · {bookedAppointment.appointmentTime}
                </p>
              </div>
              <div className="sm:col-span-2">
                <p className="text-xs text-slate-500">Reason for Visit</p>
                <p className="text-slate-800">{bookedAppointment.reason}</p>
              </div>
            </div>
          </div>

          <div className="mt-7 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('/dashboard')}
              className="rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 transition-colors"
            >
              View in Patient Dashboard
            </button>
            <button
              type="button"
              onClick={() => {
                setBookedAppointment(null);
                setReason('');
                setNotes('');
                setSelectedTime('');
              }}
              className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 transition-colors"
            >
              Book Another Appointment
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 py-10">
      <div className="mb-8">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
          Book Doctor Appointment
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Choose a CarePulse specialist, select an open clinical time slot, and provide your visit
          details.
        </p>
      </div>

      {!user?.patient && (
        <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl border border-amber-200 bg-amber-50 p-4">
          <div className="text-sm text-amber-950">
            <p className="font-semibold">Patient profile required to confirm booking</p>
            <p className="text-xs text-amber-800 mt-0.5">
              Sign in with Firebase and register your patient profile before submitting an
              appointment.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('/login')}
              className="rounded-lg border border-amber-300 bg-white px-3.5 py-2 text-xs font-semibold text-amber-950 hover:bg-amber-100"
            >
              Patient Sign In
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/register')}
              className="rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800"
            >
              Register Now
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900">1. Select Specialist</h2>
            <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
              {departments.map((dept) => (
                <button
                  key={dept}
                  type="button"
                  onClick={() => setDepartmentFilter(dept)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    departmentFilter === dept
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {dept}
                </button>
              ))}
            </div>
          </div>

          {loadingDoctors ? (
            <div className="space-y-3">
              {Array.from({ length: 3 }).map((_, idx) => (
                <div key={idx} className="h-24 rounded-xl border border-slate-200 bg-white animate-pulse" />
              ))}
            </div>
          ) : filteredDoctors.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-6 text-xs text-slate-600">
              No specialists loaded yet. An administrator must initialize the clinic directory first.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredDoctors.map((doc) => {
                const selected = doc.id === selectedDoctorId;
                return (
                  <button
                    key={doc.id}
                    type="button"
                    onClick={() => setSelectedDoctorId(doc.id)}
                    className={`w-full text-left flex items-start gap-4 rounded-xl border p-4 transition-colors ${
                      selected
                        ? 'border-teal-700 bg-teal-50/40 ring-1 ring-teal-700'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <img
                      src={doc.avatarUrl}
                      alt={doc.doctorName}
                      referrerPolicy="no-referrer"
                      className="h-14 w-14 rounded-lg object-cover object-top shrink-0 bg-slate-100"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-teal-800">
                        {doc.department} · {doc.experienceYears} yrs
                      </p>
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {doc.doctorName}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-600 line-clamp-2">
                        {doc.specialization}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <form
          onSubmit={handleSubmit}
          className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 space-y-6"
        >
          {selectedDoctor && (
            <div className="flex items-center gap-3 pb-4 border-b border-slate-100">
              <Stethoscope className="h-5 w-5 text-teal-700 shrink-0" aria-hidden="true" />
              <div>
                <p className="text-xs text-slate-500">Selected Physician</p>
                <p className="text-sm font-semibold text-slate-900">
                  {selectedDoctor.doctorName} · {selectedDoctor.department}
                </p>
              </div>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
            >
              {error}
            </div>
          )}

          <div>
            <label htmlFor="book-date" className="block text-xs font-semibold text-slate-700 mb-1.5">
              2. Preferred Appointment Date *
            </label>
            <div className="relative max-w-xs">
              <Calendar
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
                aria-hidden="true"
              />
              <input
                id="book-date"
                type="date"
                min={minDate}
                required
                value={appointmentDate}
                onChange={(e) => setAppointmentDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 pl-10 pr-3.5 py-2.5 text-sm font-mono text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-slate-700">
                3. Available Time Slots ({appointmentDate}) *
              </span>
              <span className="text-xs text-slate-500 flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                30-min clinical slots
              </span>
            </div>

            {loadingSlots ? (
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                {Array.from({ length: 10 }).map((_, i) => (
                  <div key={i} className="h-10 rounded-lg bg-slate-100 animate-pulse" />
                ))}
              </div>
            ) : (
              <>
                {slots.length > 0 && slots.every((s) => !s.available) && (
                  <p className="mb-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    No open slots on {appointmentDate} (specialist available:{' '}
                    {selectedDoctor?.availability.join(', ') || 'Mon–Fri'}). Please pick another date.
                  </p>
                )}
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                  {slots.map((slot) => {
                    const isSelected = selectedTime === slot.time;
                    return (
                      <button
                        key={slot.time}
                        type="button"
                        disabled={!slot.available}
                        onClick={() => setSelectedTime(slot.time)}
                        className={`rounded-lg border py-2 px-2 text-xs font-mono font-medium tabular-nums transition-colors ${
                          !slot.available
                            ? 'border-slate-200 bg-slate-100 text-slate-400 line-through cursor-not-allowed'
                            : isSelected
                            ? 'border-teal-700 bg-teal-700 text-white'
                            : 'border-slate-300 bg-white text-slate-800 hover:border-teal-600 hover:bg-teal-50/40'
                        }`}
                      >
                        {slot.time}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          <div>
            <label htmlFor="book-reason" className="block text-xs font-semibold text-slate-700 mb-1.5">
              4. Reason for Appointment *
            </label>
            <input
              id="book-reason"
              type="text"
              required
              minLength={4}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Follow-up blood pressure check and medication review"
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
            />
          </div>

          <div>
            <label htmlFor="book-notes" className="block text-xs font-semibold text-slate-700 mb-1.5">
              5. Additional Clinical Notes (optional)
            </label>
            <textarea
              id="book-notes"
              rows={3}
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Symptoms, duration, or preparation questions for your physician..."
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
            />
          </div>

          <div className="pt-2 flex items-center justify-end gap-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => onNavigate('/dashboard')}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !user?.patient}
              className="rounded-lg bg-teal-700 px-6 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 transition-colors disabled:opacity-50"
            >
              {submitting ? 'Submitting...' : 'Submit Appointment Request'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
