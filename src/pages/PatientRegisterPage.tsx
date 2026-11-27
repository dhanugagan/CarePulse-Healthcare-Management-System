import React, { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, ClipboardList, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { carepulseApi } from '../lib/api';
import { firestoreService } from '../lib/firestoreService';
import type { DoctorRecord, GenderOption, PatientRecord } from '../types/carepulse';
import type { AppRoute } from '../components/layout/Navbar';

interface PatientRegisterPageProps {
  onNavigate: (path: AppRoute) => void;
}

export function PatientRegisterPage({ onNavigate }: PatientRegisterPageProps) {
  const { user, signInWithGoogle, updatePatientInSession } = useAuth();
  const { showToast } = useToast();
  const [doctors, setDoctors] = useState<DoctorRecord[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [registeredPatient, setRegisteredPatient] = useState<PatientRecord | null>(null);

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [gender, setGender] = useState<GenderOption>('Female');
  const [address, setAddress] = useState('');
  const [emergencyContactName, setEmergencyContactName] = useState('');
  const [emergencyContactPhone, setEmergencyContactPhone] = useState('');
  const [identificationType, setIdentificationType] = useState('Driver License');
  const [identificationNumber, setIdentificationNumber] = useState('');
  const [allergies, setAllergies] = useState('None reported');
  const [currentMedications, setCurrentMedications] = useState('None reported');
  const [pastMedicalHistory, setPastMedicalHistory] = useState('None reported');
  const [familyMedicalHistory, setFamilyMedicalHistory] = useState('None reported');
  const [insuranceProvider, setInsuranceProvider] = useState('');
  const [insurancePolicyNumber, setInsurancePolicyNumber] = useState('');
  const [primaryPhysicianId, setPrimaryPhysicianId] = useState('');
  const [privacyConsent, setPrivacyConsent] = useState(false);

  useEffect(() => {
    firestoreService
      .listDoctors()
      .then(setDoctors)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (user?.name && !fullName) {
      setFullName(user.name);
    }
  }, [user?.name]);

  const handleGoogleVerify = async () => {
    setFormError(null);
    setSigningIn(true);
    try {
      const signedUser = await signInWithGoogle();
      if (signedUser.patient) {
        showToast({
          variant: 'info',
          title: 'Existing patient profile found',
          description: `Signed in as ${signedUser.patient.patientId}`,
        });
        onNavigate('/dashboard');
        return;
      }
      if (signedUser.name) setFullName(signedUser.name);
      showToast({
        variant: 'success',
        title: 'Firebase identity verified',
        description: signedUser.email,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In failed.';
      setFormError(msg);
    } finally {
      setSigningIn(false);
    }
  };

  const populateSampleInfo = () => {
    const uniqueSuffix = String(Math.floor(1000 + Math.random() * 9000));
    if (!fullName) setFullName('Jordan Taylor');
    setPhone(`+1-555-018-${uniqueSuffix}`);
    setDateOfBirth('1991-06-15');
    setGender('Non-Binary');
    setAddress('1420 Evergreen Way, Apt 4C, Seattle, WA 98104');
    setEmergencyContactName('Morgan Taylor');
    setEmergencyContactPhone('+1-555-018-9901');
    setIdentificationType('Driver License');
    setIdentificationNumber(`SYN-WA-${uniqueSuffix}`);
    setAllergies('Sulfa drugs (mild sensitivity)');
    setCurrentMedications('Vitamin D3 1000 IU daily');
    setPastMedicalHistory('Mild childhood asthma (resolved)');
    setFamilyMedicalHistory('Hypertension (paternal)');
    setInsuranceProvider('PacificCare Health');
    setInsurancePolicyNumber(`PCH-${uniqueSuffix}02`);
    if (doctors[0]) setPrimaryPhysicianId(doctors[0].id);
    setPrivacyConsent(true);
    showToast({
      variant: 'info',
      title: 'Sample clinical details populated',
      description: 'Review details and submit to save your Firestore profile.',
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!user || !user.emailVerified) {
      setFormError('Please sign in with Firebase Authentication before completing registration.');
      return;
    }

    if (!/^\+?[0-9\s\-().]{7,24}$/.test(phone.trim())) {
      setFormError('Please enter a valid mobile phone number.');
      return;
    }

    if (!privacyConsent) {
      setFormError('Please confirm HIPAA privacy and clinical treatment consent.');
      return;
    }

    setSubmitting(true);
    try {
      const intakePayload = {
        fullName,
        email: user.email,
        phone,
        dateOfBirth,
        gender,
        address,
        emergencyContactName,
        emergencyContactPhone,
        identificationType,
        identificationNumber,
        medicalHistory: {
          allergies,
          currentMedications,
          pastMedicalHistory,
          familyMedicalHistory,
          insuranceProvider,
          insurancePolicyNumber,
          primaryPhysicianId,
        },
        privacyConsent: true,
      };

      await carepulseApi.validatePatientIntake(intakePayload);
      const created = await firestoreService.createPatientProfile(user.uid, intakePayload);

      updatePatientInSession(created);
      setRegisteredPatient(created);
      showToast({
        variant: 'success',
        title: 'Patient profile saved to Firestore',
        description: `Assigned Patient ID: ${created.patientId}`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save patient profile.';
      setFormError(msg);
      showToast({ variant: 'error', title: 'Registration error', description: msg });
    } finally {
      setSubmitting(false);
    }
  };

  if (registeredPatient) {
    return (
      <div className="mx-auto max-w-2xl px-4 sm:px-6 py-12">
        <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
            <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="mt-5 text-2xl font-bold text-slate-900">
            Patient Registration Confirmed
          </h1>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            Your clinical profile is stored in Cloud Firestore and protected by Firebase Auth
            access rules.
          </p>

          <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-5 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <span className="text-xs font-medium text-slate-500">Assigned Patient ID</span>
              <span className="font-mono text-base font-semibold text-teal-800 tabular-nums">
                {registeredPatient.patientId}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div>
                <p className="text-xs text-slate-500">Patient Name</p>
                <p className="font-medium text-slate-900">{registeredPatient.fullName}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Verified Email</p>
                <p className="font-medium text-slate-900">{registeredPatient.email}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Phone Number</p>
                <p className="font-mono text-slate-900 tabular-nums">{registeredPatient.phone}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Date of Birth</p>
                <p className="font-mono text-slate-900 tabular-nums">
                  {registeredPatient.dateOfBirth}
                </p>
              </div>
            </div>
          </div>

          <div className="mt-7 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('/book')}
              className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 transition-colors"
            >
              Book First Appointment
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/dashboard')}
              className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 transition-colors"
            >
              Open Patient Dashboard
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (user?.patient) {
    return (
      <div className="mx-auto max-w-xl px-4 py-14 text-center">
        <div className="rounded-2xl border border-slate-200 bg-white p-8">
          <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-700" aria-hidden="true" />
          <h1 className="mt-4 text-xl font-bold text-slate-900">
            Patient Profile Already Registered
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Your Firebase account is linked to Patient ID{' '}
            <span className="font-mono font-semibold text-teal-800">{user.patient.patientId}</span>.
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('/dashboard')}
              className="rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800"
            >
              Open Patient Dashboard
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/book')}
              className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50"
            >
              Book Appointment
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-4 sm:px-6 py-10">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Patient Registration
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Authenticate with Firebase and complete your clinical intake profile.
          </p>
        </div>
        <button
          type="button"
          onClick={populateSampleInfo}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
        >
          <ClipboardList className="h-4 w-4 text-teal-700" aria-hidden="true" />
          Fill Sample Patient Info
        </button>
      </div>

      {/* Step 0: Firebase Authentication Gate */}
      <div className="mb-6 rounded-2xl border border-slate-200 bg-white p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold text-teal-800">
              Step 01 · Firebase Account Verification
            </p>
            {user ? (
              <p className="mt-1 text-sm text-slate-900 font-medium">
                Verified as <span className="font-semibold">{user.email}</span> (UID:{' '}
                <span className="font-mono text-xs text-slate-500">{user.uid.slice(0, 10)}...</span>)
              </p>
            ) : (
              <p className="mt-1 text-sm text-slate-600">
                Sign in with Google to verify your identity before submitting your clinical record.
              </p>
            )}
          </div>
          {!user && (
            <button
              type="button"
              disabled={signingIn}
              onClick={handleGoogleVerify}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {signingIn ? 'Verifying...' : 'Sign in with Google'}
            </button>
          )}
        </div>
      </div>

      {formError && (
        <div
          role="alert"
          className="mb-6 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          {formError}
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="space-y-8 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8"
      >
        <div>
          <h2 className="text-base font-semibold text-slate-900 border-b border-slate-100 pb-2.5">
            02. Personal & Contact Information
          </h2>
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="reg-fullName" className="block text-xs font-medium text-slate-700 mb-1">
                Full Legal Name *
              </label>
              <input
                id="reg-fullName"
                type="text"
                required
                minLength={2}
                maxLength={120}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Jordan Taylor"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
              />
            </div>
            <div>
              <label htmlFor="reg-email" className="block text-xs font-medium text-slate-700 mb-1">
                Verified Email Address
              </label>
              <input
                id="reg-email"
                type="email"
                disabled
                value={user?.email || 'Sign in with Google above'}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-600"
              />
            </div>
            <div>
              <label htmlFor="reg-phone" className="block text-xs font-medium text-slate-700 mb-1">
                Mobile Phone (for SMS alerts) *
              </label>
              <input
                id="reg-phone"
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+1-555-010-1234"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
              />
            </div>
            <div>
              <label htmlFor="reg-dob" className="block text-xs font-medium text-slate-700 mb-1">
                Date of Birth *
              </label>
              <input
                id="reg-dob"
                type="date"
                required
                value={dateOfBirth}
                onChange={(e) => setDateOfBirth(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
              />
            </div>
            <div>
              <label htmlFor="reg-gender" className="block text-xs font-medium text-slate-700 mb-1">
                Gender *
              </label>
              <select
                id="reg-gender"
                value={gender}
                onChange={(e) => setGender(e.target.value as GenderOption)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
              >
                <option value="Female">Female</option>
                <option value="Male">Male</option>
                <option value="Non-Binary">Non-Binary</option>
                <option value="Prefer Not to Say">Prefer Not to Say</option>
              </select>
            </div>
            <div>
              <label htmlFor="reg-address" className="block text-xs font-medium text-slate-700 mb-1">
                Residential Address *
              </label>
              <input
                id="reg-address"
                type="text"
                required
                minLength={5}
                maxLength={250}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Street address, City, State, Postal Code"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
              />
            </div>
          </div>
        </div>

        <div>
          <h2 className="text-base font-semibold text-slate-900 border-b border-slate-100 pb-2.5">
            03. Emergency Contact & Identification
          </h2>
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="reg-emName" className="block text-xs font-medium text-slate-700 mb-1">
                Emergency Contact Name *
              </label>
              <input
                id="reg-emName"
                type="text"
                required
                minLength={2}
                value={emergencyContactName}
                onChange={(e) => setEmergencyContactName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900"
              />
            </div>
            <div>
              <label htmlFor="reg-emPhone" className="block text-xs font-medium text-slate-700 mb-1">
                Emergency Contact Phone *
              </label>
              <input
                id="reg-emPhone"
                type="tel"
                required
                value={emergencyContactPhone}
                onChange={(e) => setEmergencyContactPhone(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900"
              />
            </div>
            <div>
              <label htmlFor="reg-idType" className="block text-xs font-medium text-slate-700 mb-1">
                Identification Document Type *
              </label>
              <select
                id="reg-idType"
                value={identificationType}
                onChange={(e) => setIdentificationType(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900"
              >
                <option value="Driver License">Driver License</option>
                <option value="Passport">Passport</option>
                <option value="National ID">National ID</option>
                <option value="Health Insurance Card">Health Insurance Card</option>
              </select>
            </div>
            <div>
              <label htmlFor="reg-idNum" className="block text-xs font-medium text-slate-700 mb-1">
                Identification Number *
              </label>
              <input
                id="reg-idNum"
                type="text"
                required
                minLength={4}
                value={identificationNumber}
                onChange={(e) => setIdentificationNumber(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900"
              />
            </div>
          </div>
        </div>

        <div>
          <h2 className="text-base font-semibold text-slate-900 border-b border-slate-100 pb-2.5">
            04. Medical History & Coverage
          </h2>
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="reg-physician" className="block text-xs font-medium text-slate-700 mb-1">
                Preferred Primary Physician
              </label>
              <select
                id="reg-physician"
                value={primaryPhysicianId}
                onChange={(e) => setPrimaryPhysicianId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900"
              >
                <option value="">No preference</option>
                {doctors.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    {doc.doctorName} ({doc.department})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="reg-insProvider" className="block text-xs font-medium text-slate-700 mb-1">
                Insurance Provider
              </label>
              <input
                id="reg-insProvider"
                type="text"
                value={insuranceProvider}
                onChange={(e) => setInsuranceProvider(e.target.value)}
                placeholder="Optional"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900"
              />
            </div>
            <div>
              <label htmlFor="reg-insPolicy" className="block text-xs font-medium text-slate-700 mb-1">
                Insurance Policy Number
              </label>
              <input
                id="reg-insPolicy"
                type="text"
                value={insurancePolicyNumber}
                onChange={(e) => setInsurancePolicyNumber(e.target.value)}
                placeholder="Optional"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900"
              />
            </div>
            <div>
              <label htmlFor="reg-allergies" className="block text-xs font-medium text-slate-700 mb-1">
                Known Allergies
              </label>
              <input
                id="reg-allergies"
                type="text"
                value={allergies}
                onChange={(e) => setAllergies(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900"
              />
            </div>
            <div>
              <label htmlFor="reg-meds" className="block text-xs font-medium text-slate-700 mb-1">
                Current Medications
              </label>
              <textarea
                id="reg-meds"
                rows={2}
                value={currentMedications}
                onChange={(e) => setCurrentMedications(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900"
              />
            </div>
            <div>
              <label htmlFor="reg-pastHistory" className="block text-xs font-medium text-slate-700 mb-1">
                Past & Family Medical History
              </label>
              <textarea
                id="reg-pastHistory"
                rows={2}
                value={pastMedicalHistory}
                onChange={(e) => setPastMedicalHistory(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900"
              />
            </div>
          </div>

          <label className="mt-5 flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 cursor-pointer">
            <input
              type="checkbox"
              checked={privacyConsent}
              onChange={(e) => setPrivacyConsent(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
            />
            <span className="text-xs text-slate-700 leading-relaxed">
              I consent to CarePulse storing my clinical profile and medical documents securely in
              Cloud Firestore under HIPAA privacy safeguards, and sending appointment SMS alerts.
            </span>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-100">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <ShieldCheck className="h-4 w-4 text-teal-700" aria-hidden="true" />
            Protected by Firebase Authentication & Zero-Trust Firestore Rules
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('/login')}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors"
            >
              Already Registered? Sign In
            </button>
            <button
              type="submit"
              disabled={submitting || !user}
              className="rounded-lg bg-teal-700 px-6 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 transition-colors disabled:opacity-50"
            >
              {submitting ? 'Saving to Firestore...' : 'Complete Registration'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
