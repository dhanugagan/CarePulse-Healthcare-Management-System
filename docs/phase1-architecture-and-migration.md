# CarePulse Enterprise – Phase 1 Architecture & Firestore Migration Strategy

## 1. Non-Destructive Database Architecture Decision
CarePulse currently operates with:
- **Firebase Authentication** for verified identity tokens (Google Sign-In and Firebase Email/Password).
- **Cloud Firestore** (`ai-studio-carepulsehealthc-8ef81565-177b-4e74-bb20-fd9c616b0ad1`) storing the existing client portal collections (`admins`, `doctors`, `patients`, `appointments`, `appointmentSlots`, `medicalDocuments`, `notifications`, `auditLogs`).
- **Server-side SQLite (`better-sqlite3`, WAL mode, foreign keys enforced)** storing operational tables (`document_acl`, `notifications`, `monitoring_events`) and now expanded via versioned SQL migrations (`server/migrations/migrations.ts`) to power the CarePulse Enterprise transactional relational schema.

### Source-of-Truth Rule (No Competing Duplicate Writes)
To prevent split-brain data between the existing client-side Firestore portal and the new Enterprise REST APIs:
1. **Existing client-side CarePulse routes (`/`, `/register`, `/login`, `/dashboard`, `/book`, `/admin`)** remain connected to Firebase Auth + Cloud Firestore and continue operating without disruption.
2. **CarePulse Enterprise Phase 1 REST APIs (`/api/auth/*`, `/api/patients`, `/api/doctors`, `/api/appointments`, `/api/admin/*`)** treat the transactional relational SQL database as their single authoritative store, enforcing relational foreign keys, multi-hospital tenant isolation, 10-role RBAC, MFA, and database-level double-booking constraints (`idx_appointments_active_slot`).
3. **PostgreSQL Target Parity**: All 23 Phase 1 relational tables and constraints are modeled with standard ANSI/PostgreSQL-compatible DDL conventions (normalized tables, explicit foreign keys, partial unique indexes, composite indexes, and immutable audit logs) so promoting to a managed PostgreSQL/Cloud SQL cluster with billing enabled requires only swapping the connection/migration adapter.

---

## 2. Existing Firestore Collections Audited
| Firestore Collection | Key Fields | Enterprise Relational Target Table(s) |
| :--- | :--- | :--- |
| `admins` | `uid`, `email`, `role`, `grantedAt` | `users`, `user_roles` (`Super Admin` / `Hospital Admin`) |
| `doctors` | `id`, `doctorName`, `department`, `specialization`, `availability`, `contactInformation`, `bio`, `experienceYears` | `departments`, `doctors`, `doctor_schedules` |
| `patients` | `uid`, `patientId`, `fullName`, `email`, `phone`, `dateOfBirth`, `gender`, `address`, `emergencyContactName/Phone`, `identificationType/Number`, `medicalHistory`, `privacyConsent` | `users`, `patients`, `patient_contacts`, `patient_consents`, `allergies` |
| `appointments` | `id`, `appointmentId`, `patientUid`, `doctorId`, `appointmentDate`, `appointmentTime`, `slotKey`, `reason`, `notes`, `status`, `adminRemarks` | `appointments` |
| `appointmentSlots` | `slotKey`, `doctorId`, `appointmentDate`, `appointmentTime`, `status` | Enforced via partial unique index `idx_appointments_active_slot` on `appointments(hospital_id, doctor_id, appointment_date, appointment_time)` |
| `medicalDocuments` | `id`, `patientUid`, `documentName`, `documentType`, `mimeType`, `fileSize`, `storageProvider`, `storageFileId`, `storagePath` | `medical_documents` + `document_acl` |
| `notifications` | `id`, `patientUid`, `appointmentId`, `recipientPhone`, `message`, `notificationType`, `deliveryStatus`, `providerSid` | `notifications` |
| `auditLogs` | `id`, `actorUid`, `userRole`, `action`, `resourceType`, `resourceId`, `details`, `timestamp` | `audit_logs` |

---

## 3. Safe 5-Step Firestore-to-Relational Migration Procedure
Use `server/services/firestoreMigrationService.ts` (`importFirestoreExportNonDestructive`) when migrating live clinic data:
1. **Export Snapshot (Read-Only)**: Export Firestore collections for target `hospitalId` via Firebase Console / Admin SDK JSON export without altering Firestore documents.
2. **Dry-Run Validation**: Validate exported records against Phase 1 Zod schemas and verify uniqueness of `email`, `patientCode`, `doctorCode`, and active `(doctorId, appointmentDate, appointmentTime)` slots.
3. **Transactional Idempotent Import**: Run `importFirestoreExportNonDestructive(db, exportPayload)` inside an atomic SQL transaction (`ON CONFLICT DO NOTHING` / deterministic IDs) mapping `admins` -> `user_roles`, `doctors` -> `departments` + `doctors` + `doctor_schedules`, `patients` -> `users` + `patients` + `patient_contacts` + `patient_consents` + `allergies`, `appointments` -> `appointments`, `medicalDocuments` -> `medical_documents`, `notifications` -> `notifications`, and `auditLogs` -> `audit_logs`.
4. **Parity Verification**: Compare record counts and checksums between Firestore snapshot and relational tables before switching frontend endpoints.
5. **Single-Writer Cutover**: Once verified, update `firestore.rules` to read-only archive mode for migrated collections so only the backend API writes clinical mutations.

---

## 4. Phase 1 RBAC Role & Tenant Isolation Matrix
All non-`Super Admin` identities are strictly bound to their assigned `hospital_id`. Any cross-hospital request returns `HTTP 403` and writes an `AUTHORIZATION_TENANT_DENIED` entry to `audit_logs`.

| Role | Scope | Permitted Phase 1 Capabilities |
| :--- | :--- | :--- |
| `Super Admin` | Multi-hospital platform | Manage hospitals, branches, users, roles, doctors, patients, appointments, analytics, audit logs |
| `Hospital Admin` | Single hospital | Manage hospital users, roles (except Super Admin), departments, doctors, patients, appointments, dashboard, audit logs |
| `Doctor` | Single hospital | Read hospital patients & histories, manage assigned/hospital appointments |
| `Nurse` | Single hospital | Read hospital patients & care info, view/update check-in appointments |
| `Receptionist` | Single hospital | Register/update patients, view doctors, book/reschedule/cancel/check-in appointments |
| `Lab Technician` | Single hospital | Read permitted patient identifiers & visit context for lab ordering |
| `Pharmacist` | Single hospital | Read permitted patient allergies/medication context for dispensing |
| `Accountant` | Single hospital | View hospital billing/appointment dashboard metrics (no clinical edit) |
| `Patient` | Own records only | Read/update own patient profile, book/view/cancel own appointments, upload/download own documents |
| `Insurance Officer` | Single hospital | Read permitted patient insurance & visit records for claim verification |
