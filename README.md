# CarePulse – Healthcare Management System

CarePulse is a full-stack healthcare management platform built with React 19 (Vite), TypeScript, Tailwind CSS v4, Express, Firebase Authentication, Cloud Firestore, and Firebase Storage, with server-side adapters for Twilio SMS, Appwrite Storage, and PII-scrubbed Sentry error/performance monitoring.

---

## How to Log In First

### 1. Administrator Sign-In (Recommended First Step)
Signing in as the Clinic Administrator first automatically initializes your `/admins/{uid}` role document and seeds the 4 board-certified CarePulse specialists into the Cloud Firestore `/doctors` collection if it is empty:
1. Open **Admin Console** (`/admin/login`) or click **Administrator Sign In** on the home page.
2. Click **Sign in with Google (Admin Access)**.
3. Authenticate with the bootstrapped administrator Google account: `dhanushudedar@gmail.com` (or the email configured via `ADMIN_EMAIL`).
4. Once authenticated, you can confirm/schedule/reschedule/cancel appointments (triggering SMS alerts), add or update doctors & weekly availability, inspect patient charts and documents, and review audit logs & monitoring telemetry.

### 2. Patient Registration & Portal Sign-In
1. Click **Register** (`/register`) or **Sign In** (`/login`).
2. Authenticate using **Sign in with Google** (Firebase Authentication).
   - *Optional Email/Password*: Google Sign-In is enabled by default. To also allow Email/Password login, enable **Email/Password** in Firebase Console → **Authentication → Sign-in method**.
3. Complete the clinical intake form on `/register` (validated both client-side and server-side via Zod at `POST /api/patients/validate`) to save your `/patients/{uid}` profile in Cloud Firestore and receive your `CP-PT-YYYY-XXXX` Patient ID.
4. Once registered, use **Book Visit** (`/book`) to reserve conflict-free 30-minute slots aligned to each doctor's weekly availability, and **Patient Portal** (`/dashboard`) to track appointments, upload/view/download/delete medical documents (`PDF`, `JPG`, `JPEG`, `PNG`), update your medical history, and view SMS notifications.

---

## API Endpoints & Corresponding Firestore Collections

Because CarePulse runs as a Vite SPA + Express backend, authenticated patient profile/appointment CRUD uses Firebase Auth + Cloud Firestore Security Rules directly from the browser (`src/lib/firestoreService.ts`), while privileged server validation, Twilio SMS delivery, private vault streaming, Sentry telemetry, and optional Firebase Admin SDK writes run through Express endpoints (`server/app.ts`):

| Endpoint / Method | Purpose & Authorization | Firestore Collection(s) / Data Store |
| --- | --- | --- |
| `GET /api/health` | Public health & integration status summary (`maxUploadMb`, Firebase, Storage, Twilio, Sentry). | None (reads server config) |
| `POST /api/patients/validate` | Verified Firebase user (`requireFirebaseAuth`). Server-side Zod validation & normalization of patient intake before profile creation. | Pre-write validation for `patients` (patient writes `/patients/{uid}` + `/auditLogs/{id}`) |
| `POST /api/admin/doctors` | Admin-only (`requireFirebaseAuth` + `requireAdminRole`). Server-side Zod validation & upsert of doctor roster & availability. | `doctors`, `auditLogs` (via Firebase Admin SDK when `FIREBASE_CLIENT_EMAIL`/`FIREBASE_PRIVATE_KEY` are set, else validated for client `saveDoctorByAdmin`) |
| `POST /api/admin/appointments/:appointmentId/action` | Admin-only (`requireFirebaseAuth` + `requireAdminRole`). Validates action, checks slot availability, dispatches duplicate-guarded Twilio SMS with appointment code/date/time, and syncs status. | `appointments`, `appointmentSlots`, `notifications`, `auditLogs` (+ SQLite `notifications` delivery log) |
| `POST /api/notifications/sms` | Verified owner (`patientUid === caller.uid`) or Admin. Dispatches Twilio SMS (with 10-minute duplicate guard) or Development SMS Simulator. | Server SQLite `notifications`; caller writes receipt into Firestore `notifications` + `auditLogs` |
| `POST /api/documents/upload` | Verified Firebase user. Enforces `MAX_UPLOAD_MB`, checks `.pdf`/`.jpg`/`.jpeg`/`.png` extension + magic bytes, stores under patient-confined path (`data/uploads/{uid}/...` or Appwrite). | SQLite `document_acl`; client indexes metadata in Firestore `medicalDocuments` + `auditLogs` |
| `GET /api/documents/file/:storageFileId/download` | Verified owner (`acl.ownerUid === caller.uid`) or Admin. Streams file with `Cache-Control: private, no-store`. Also supports direct `firebase_storage` path retrieval via Firebase Storage rules. | Verified against SQLite `document_acl` / Firestore `medicalDocuments` |
| `DELETE /api/documents/file/:storageFileId` | Verified owner or Admin. Deletes stored file + ACL record. | Verified against SQLite `document_acl`; client deletes Firestore `medicalDocuments` + logs `auditLogs` |
| `POST /api/monitoring/report` | Captures PII-scrubbed frontend runtime errors & performance metrics to Sentry + SQLite fallback. | Server SQLite `monitoring_events` + Sentry |
| `GET /api/admin/monitoring` | Admin-only. Returns recent PII-scrubbed monitoring events & integration flags. | Server SQLite `monitoring_events` |

---

## Integration Status

| Integration | Status | Notes |
| --- | --- | --- |
| **Firebase Authentication** | Connected | Project `gen-lang-client-0602399629` configured via `firebase-applet-config.json`. Google Sign-In active (`email_verified == true` enforced). |
| **Cloud Firestore & Rules** | Connected | Database `ai-studio-carepulsehealthc-8ef81565-177b-4e74-bb20-fd9c616b0ad1` active with default-deny `firestore.rules` deployed and linted. |
| **Firebase Storage & Vault** | Ready / Confined Fallback | Strict `storage.rules` written for `/medical-documents/{uid}/{fileName}`. Set `VITE_USE_FIREBASE_STORAGE=true` after enabling Storage and deploying `storage.rules`; otherwise uses the patient-confined backend vault (`/api/documents/upload`). |
| **Twilio SMS** | Development Fallback | Runs in **Development SMS Simulator** (`simulated_dev`) with 10-minute duplicate suppression until `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_PHONE_NUMBER` are set. |
| **Sentry Monitoring** | Development Fallback | Scrubs emails, phone numbers, Bearer tokens, passwords, and medical history before sending to Sentry (`SENTRY_DSN`, `VITE_SENTRY_DSN`) or SQLite telemetry fallback. |

---

## Where to Configure Secrets

Never put private API secrets into frontend `VITE_*` variables or commit `.env` files to version control. Note that this app uses Vite (`VITE_*` public env vars + `firebase-applet-config.json`), not Next.js (`NEXT_PUBLIC_*`).

1. **In AI Studio**: Open the **Secrets** panel in project settings and add the server keys below.
2. **Locally**: Copy `.env.example` to `.env` (`cp .env.example .env`) and fill in values:

| Variable | Where Used | Purpose |
| --- | --- | --- |
| `ADMIN_EMAIL` | Server (`verifyFirebaseBearerToken` / `isVerifiedAdminEmail`) | Override default administrator email (`dhanushudedar@gmail.com`). Also update `firestore.rules` / `storage.rules` or add the UID to `/admins/{uid}`. |
| `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | Server only (`server/services/firebaseTokenVerifier.ts`) | Optional Firebase Admin SDK service account enabling server-side Admin SDK Firestore writes in `/api/admin/*`. |
| `MAX_UPLOAD_MB` / `VITE_MAX_UPLOAD_MB` | Server & Client | Configurable upload size cap in MB (default `10`, max `25`). |
| `VITE_USE_FIREBASE_STORAGE` | Client (`src/lib/storageService.ts`) | Set to `true` after enabling Firebase Storage in Firebase Console and deploying `storage.rules`. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` | Server only (`server/services/twilioService.ts`) | Live Twilio REST API SMS delivery for appointment confirmation, rescheduling, and cancellation. |
| `SENTRY_DSN`, `SENTRY_AUTH_TOKEN` | Server / CI | Backend Sentry error & performance monitoring + source maps. |
| `VITE_SENTRY_DSN` | Client (`src/lib/monitoring.ts`) | Public Sentry ingest DSN for browser React error boundary & runtime monitoring. |

---

## Reviewing & Deploying Firestore & Storage Security Rules

1. **Review the rules files** in the repository root:
   - `firestore.rules`: Default-deny access; strict PII ownership on `/patients/{uid}`; immutable patient IDs & roles; slot reservation locks in `/appointmentSlots`; terminal-state locking; append-only `/auditLogs`.
   - `storage.rules`: Default-deny access; patient-scoped `/medical-documents/{uid}/{fileName}`; `email_verified == true`; read/list/delete limited to owner or verified admin; create limited to owner, `<= 25MB`, PDF/PNG/JPEG `contentType`, and safe filename pattern.
2. **Lint Firestore rules**:
   ```bash
   npx eslint firestore.rules
   ```
3. **Enable & Deploy Firebase Storage Rules** (already registered in `firebase.json`):
   - In Firebase Console, open **Storage → Get started** to initialize the default bucket if not yet enabled.
   - Deploy rules with Firebase CLI:
     ```bash
     firebase deploy --only firestore,storage
     ```
   - Or paste `storage.rules` directly into **Firebase Console → Storage → Rules** and click **Publish**.

### Firebase Emulator Suite Rules Tests
Requires Java (JDK 11+) and `firebase-tools` installed locally or in CI:
```bash
# Runs tests/rules/firestore.rules.test.ts and tests/rules/storage.rules.test.ts
npm run test:rules:emulator
```
*Note: When running `npm test` without emulators (`FIRESTORE_EMULATOR_HOST` / `FIREBASE_STORAGE_EMULATOR_HOST` unset), the emulator rules suites explicitly skip rather than faking results.*

---

## Automated Testing & Build Verification

```bash
# TypeScript type checking
npm run lint

# Vite production bundle
npm run build

# Unit, Supertest API, React Testing Library UI, and Rules tests (+ coverage)
npm run test:coverage

# Playwright E2E browser tests
npm run test:e2e
```

