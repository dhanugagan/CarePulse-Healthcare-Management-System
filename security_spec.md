# CarePulse Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Default-Deny Catch-All**: All unspecified Firestore paths are denied (`allow read, write: if false;`).
2. **PII Isolation**: Patient demographic and medical history records (`/patients/{uid}`) are readable and writable ONLY by the owning verified Firebase Auth user (`request.auth.uid == uid`) or a verified CarePulse Administrator (`isAdmin()`).
3. **No Self-Assigned Admin Roles**: Patients cannot create or modify `/admins/{uid}` documents or inject `role`/`isAdmin` shadow fields into `/patients/{uid}`.
4. **Appointment Ownership & Atomicity**: An appointment cannot be created without an existing `/doctors/{doctorId}` and `/patients/{request.auth.uid}` record, and must pair atomically with `/appointmentSlots/{slotKey}` (`existsAfter`) to prevent double-booking without exposing patient PII in slot checks.
5. **Terminal State Locking**: Once an appointment reaches `Completed` or `Cancelled`, patients cannot alter it; only verified Administrators can perform administrative corrections.
6. **Immutable Audit Logs**: `/auditLogs/{logId}` entries cannot be updated or deleted by any client.
7. **Server Timestamps**: `createdAt`, `updatedAt`, `uploadedAt`, and `timestamp` must match `request.time`.

## 2. "Dirty Dozen" Adversarial Payloads (Must Return `PERMISSION_DENIED`)
1. **Unauthenticated Patient Read**: `get(/patients/uid_alice)` with `auth = null`.
2. **Cross-Patient PII Read**: `get(/patients/uid_alice)` authenticated as `uid_bob`.
3. **Patient Blanket List**: `list(/patients)` authenticated as `uid_bob` without owner filter.
4. **Privilege Escalation Shadow Field**: `create(/patients/uid_bob, { ..., isAdmin: true })`.
5. **Self-Granted Admin Document**: `create(/admins/uid_bob, { uid: 'uid_bob', role: 'admin', ... })`.
6. **Email Spoofing Without Verification**: `read(/patients/uid_alice)` with `token.email = 'dhanushudedar@gmail.com'` and `token.email_verified = false`.
7. **ID Poisoning (>128 chars or invalid chars)**: `create(/appointments/invalid$id..., ...)` or 1KB ID.
8. **Appointment Ownership Spoofing**: `create(/appointments/apt_1, { patientUid: 'uid_alice', ... })` signed in as `uid_bob`.
9. **State Shortcutting on Create**: `create(/appointments/apt_1, { status: 'Confirmed', ... })` signed in as patient `uid_bob`.
10. **Terminal State Mutation**: `update(/appointments/apt_completed, { status: 'Pending' })` signed in as patient `uid_bob`.
11. **Value Poisoning / Unbounded String**: `update(/patients/uid_bob, { fullName: <2KB string> })`.
12. **Audit Log Tampering**: `update` or `delete(/auditLogs/log_1)` signed in as patient or admin.
