import { useEffect, useState } from 'react';
import {
  ArrowRight,
  CalendarCheck2,
  FileLock2,
  MessageSquareText,
  ShieldCheck,
  Stethoscope,
} from 'lucide-react';
import { firestoreService } from '../lib/firestoreService';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { DoctorRecord } from '../types/carepulse';
import type { AppRoute } from '../components/layout/Navbar';

interface LandingPageProps {
  onNavigate: (path: AppRoute, options?: { preselectedDoctorId?: string }) => void;
}

export function LandingPage({ onNavigate }: LandingPageProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [doctors, setDoctors] = useState<DoctorRecord[]>([]);
  const [loadingDoctors, setLoadingDoctors] = useState(true);
  const [seedingDoctors, setSeedingDoctors] = useState(false);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  useEffect(() => {
    let mounted = true;
    firestoreService
      .listDoctors()
      .then((list) => {
        if (mounted) setDoctors(list);
      })
      .catch(() => {
        // handled cleanly with empty state
      })
      .finally(() => {
        if (mounted) setLoadingDoctors(false);
      });
    return () => {
      mounted = false;
    };
  }, [user?.isAdmin]);

  const handleSeedDoctors = async () => {
    setSeedingDoctors(true);
    try {
      const seeded = await firestoreService.ensureDoctorsSeededByAdmin();
      setDoctors(seeded);
      showToast({
        variant: 'success',
        title: 'Specialists initialized in Cloud Firestore',
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Initialization failed',
        description: err instanceof Error ? err.message : 'Admin authentication required.',
      });
    } finally {
      setSeedingDoctors(false);
    }
  };

  return (
    <div className="bg-slate-50">
      {/* Split Hero Section */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 pt-10 pb-14 lg:pt-14 lg:pb-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
          <div className="lg:col-span-7 flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-8 sm:p-10">
            <div>
              <p className="text-xs font-medium text-teal-800">
                CarePulse Clinical Network · Firebase-Secured Patient & Scheduling Portal
              </p>
              <h1
                className="mt-4 text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-tight text-slate-900 leading-[1.15]"
                style={{ textWrap: 'balance' }}
              >
                Coordinated clinical care from registration to follow-up.
              </h1>
              <p className="mt-4 text-base text-slate-600 leading-relaxed max-w-2xl">
                Register your clinical profile, schedule specialist visits with atomic Firestore
                slot locking, upload medical records privately, and receive real-time SMS
                appointment confirmations.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                {user?.patient ? (
                  <button
                    type="button"
                    onClick={() => onNavigate('/dashboard')}
                    className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-5 py-3 text-sm font-semibold text-white hover:bg-teal-800 transition-colors"
                  >
                    Open Patient Dashboard
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onNavigate('/register')}
                    className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-5 py-3 text-sm font-semibold text-white hover:bg-teal-800 transition-colors"
                  >
                    Register as Patient
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onNavigate('/book')}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 transition-colors"
                >
                  Book Doctor Appointment
                </button>
              </div>
            </div>

            <div className="mt-10 pt-6 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-5">
              <div className="flex items-start gap-2.5">
                <CalendarCheck2 className="h-4.5 w-4.5 text-teal-700 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">Conflict-Free Booking</p>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Atomic Firestore slot verification per physician
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <FileLock2 className="h-4.5 w-4.5 text-sky-700 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">Private Records</p>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Firebase Auth + zero-trust Firestore rules
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <MessageSquareText className="h-4.5 w-4.5 text-teal-700 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">SMS Confirmations</p>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Twilio notifications on status updates
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 relative overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 min-h-[320px] lg:min-h-full">
            {!heroImgFailed ? (
              <img
                src="/src/assets/images/hero_clinic_care_1795275880663.jpg"
                alt="CarePulse sunlit medical clinic atrium and consultation reception"
                referrerPolicy="no-referrer"
                onError={() => setHeroImgFailed(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-teal-50 to-sky-50 p-8 text-center">
                <Stethoscope className="h-12 w-12 text-teal-700" aria-hidden="true" />
                <p className="mt-3 text-sm font-semibold text-slate-900">
                  CarePulse Outpatient Center
                </p>
              </div>
            )}
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/80 via-slate-950/35 to-transparent p-6 text-white">
              <p className="text-xs font-medium text-teal-200">
                Direct Clinical Access · Mon–Fri 09:00–17:00
              </p>
              <p className="mt-1 text-base font-semibold">
                Same-week consultations across Cardiology, Neurology, Family Care & Orthopedics.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Specialists Directory Strip */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 pb-16">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-slate-900">
              CarePulse Medical Specialists
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Select a board-certified physician to review availability and schedule your visit.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('/admin')}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-sky-700 hover:text-sky-800 whitespace-nowrap shrink-0"
          >
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            Administrator Console
          </button>
        </div>

        {loadingDoctors ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                <div className="h-44 w-full rounded-lg bg-slate-100 animate-pulse" />
                <div className="h-4 w-2/3 rounded bg-slate-200 animate-pulse" />
                <div className="h-3.5 w-full rounded bg-slate-100 animate-pulse" />
              </div>
            ))}
          </div>
        ) : doctors.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
            <Stethoscope className="mx-auto h-9 w-9 text-teal-700" aria-hidden="true" />
            <h3 className="mt-3 text-base font-semibold text-slate-900">
              Specialist Directory Awaits Initialization
            </h3>
            <p className="mt-1 text-sm text-slate-600 max-w-lg mx-auto">
              Sign in as the Clinic Administrator to initialize the CarePulse specialist roster in
              Cloud Firestore.
            </p>
            <div className="mt-5 flex justify-center gap-3">
              {user?.isAdmin ? (
                <button
                  type="button"
                  disabled={seedingDoctors}
                  onClick={handleSeedDoctors}
                  className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  {seedingDoctors ? 'Initializing...' : 'Initialize Specialists in Firestore'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onNavigate('/admin/login')}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
                >
                  Administrator Sign In
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {doctors.map((doctor) => (
              <article
                key={doctor.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white overflow-hidden"
              >
                <div>
                  <div className="aspect-square w-full bg-slate-100 overflow-hidden">
                    <img
                      src={doctor.avatarUrl}
                      alt={doctor.doctorName}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover object-top"
                    />
                  </div>
                  <div className="p-5">
                    <p className="text-xs font-medium text-teal-800">
                      {doctor.department} · {doctor.experienceYears} yrs experience
                    </p>
                    <h3 className="mt-1 text-base font-semibold text-slate-900">
                      {doctor.doctorName}
                    </h3>
                    <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                      {doctor.specialization}
                    </p>
                  </div>
                </div>
                <div className="px-5 pb-5">
                  <button
                    type="button"
                    onClick={() => onNavigate('/book', { preselectedDoctorId: doctor.id })}
                    className="w-full rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 transition-colors"
                  >
                    Schedule Visit
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
