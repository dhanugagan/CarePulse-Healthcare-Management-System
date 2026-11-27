export interface DatabaseMigration {
  version: number;
  name: string;
  sql: string;
}

export const PHASE1_MIGRATIONS: DatabaseMigration[] = [
  {
    version: 1,
    name: '001_phase1_enterprise_foundation',
    sql: `
      CREATE TABLE IF NOT EXISTS hospitals (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        timezone TEXT NOT NULL DEFAULT 'UTC',
        phone TEXT NOT NULL DEFAULT '',
        address TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'suspended')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS branches (
        id TEXT PRIMARY KEY,
        hospital_id TEXT NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        address TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (hospital_id, code)
      );

      CREATE TABLE IF NOT EXISTS departments (
        id TEXT PRIMARY KEY,
        hospital_id TEXT NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
        branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (hospital_id, code)
      );

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        hospital_id TEXT NOT NULL REFERENCES hospitals(id) ON DELETE RESTRICT,
        branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
        firebase_uid TEXT UNIQUE,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT,
        full_name TEXT NOT NULL,
        phone TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending_verification', 'locked', 'suspended', 'deactivated')),
        email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0, 1)),
        mfa_enabled INTEGER NOT NULL DEFAULT 0 CHECK (mfa_enabled IN (0, 1)),
        mfa_secret_encrypted TEXT,
        failed_login_attempts INTEGER NOT NULL DEFAULT 0,
        locked_until TEXT,
        last_login_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_users_hospital_status ON users(hospital_id, status);
      CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

      CREATE TABLE IF NOT EXISTS roles (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        slug TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL,
        is_privileged INTEGER NOT NULL DEFAULT 0 CHECK (is_privileged IN (0, 1)),
        is_system INTEGER NOT NULL DEFAULT 1 CHECK (is_system IN (0, 1)),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS permissions (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        resource TEXT NOT NULL,
        action TEXT NOT NULL,
        description TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS role_permissions (
        role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        permission_id TEXT NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
        PRIMARY KEY (role_id, permission_id)
      );

      CREATE TABLE IF NOT EXISTS user_roles (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
        hospital_id TEXT NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
        branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
        assigned_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        assigned_at TEXT NOT NULL,
        UNIQUE (user_id, role_id, hospital_id)
      );

      CREATE INDEX IF NOT EXISTS idx_user_roles_user ON user_roles(user_id);
      CREATE INDEX IF NOT EXISTS idx_user_roles_hospital ON user_roles(hospital_id);

      CREATE TABLE IF NOT EXISTS user_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        hospital_id TEXT NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        mfa_verified INTEGER NOT NULL DEFAULT 0 CHECK (mfa_verified IN (0, 1)),
        ip_address TEXT,
        user_agent TEXT,
        expires_at TEXT NOT NULL,
        revoked_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_user_sessions_expires ON user_sessions(expires_at);

      CREATE TABLE IF NOT EXISTS auth_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_type TEXT NOT NULL CHECK (token_type IN ('password_reset', 'email_verification', 'mfa_challenge')),
        token_hash TEXT NOT NULL UNIQUE,
        expires_at TEXT NOT NULL,
        consumed_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_auth_tokens_user_type ON auth_tokens(user_id, token_type);

      CREATE TABLE IF NOT EXISTS doctors (
        id TEXT PRIMARY KEY,
        hospital_id TEXT NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
        branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
        department_id TEXT REFERENCES departments(id) ON DELETE SET NULL,
        user_id TEXT UNIQUE REFERENCES users(id) ON DELETE SET NULL,
        doctor_code TEXT NOT NULL UNIQUE,
        full_name TEXT NOT NULL,
        department_name TEXT NOT NULL,
        specialization TEXT NOT NULL,
        license_number TEXT NOT NULL DEFAULT '',
        experience_years INTEGER NOT NULL DEFAULT 0,
        contact_info TEXT NOT NULL DEFAULT '',
        bio TEXT NOT NULL DEFAULT '',
        avatar_url TEXT NOT NULL DEFAULT '',
        availability_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'on_leave', 'inactive')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_doctors_hospital ON doctors(hospital_id, department_name);

      CREATE TABLE IF NOT EXISTS nurses (
        id TEXT PRIMARY KEY,
        hospital_id TEXT NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
        branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
        department_id TEXT REFERENCES departments(id) ON DELETE SET NULL,
        user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
        nurse_code TEXT NOT NULL UNIQUE,
        full_name TEXT NOT NULL,
        license_number TEXT NOT NULL DEFAULT '',
        shift_type TEXT NOT NULL DEFAULT 'day',
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'on_leave', 'inactive')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS patients (
        id TEXT PRIMARY KEY,
        hospital_id TEXT NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
        branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
        user_id TEXT UNIQUE REFERENCES users(id) ON DELETE SET NULL,
        patient_code TEXT NOT NULL UNIQUE,
        full_name TEXT NOT NULL,
        email TEXT NOT NULL,
        phone TEXT NOT NULL,
        date_of_birth TEXT NOT NULL,
        gender TEXT NOT NULL CHECK (gender IN ('Female', 'Male', 'Non-Binary', 'Prefer Not to Say')),
        address TEXT NOT NULL,
        blood_group TEXT NOT NULL DEFAULT '',
        identification_type TEXT NOT NULL DEFAULT '',
        identification_number TEXT NOT NULL DEFAULT '',
        primary_physician_id TEXT REFERENCES doctors(id) ON DELETE SET NULL,
        past_medical_history TEXT NOT NULL DEFAULT 'None reported',
        family_medical_history TEXT NOT NULL DEFAULT 'None reported',
        current_medications TEXT NOT NULL DEFAULT 'None reported',
        insurance_provider TEXT NOT NULL DEFAULT '',
        insurance_policy_number TEXT NOT NULL DEFAULT '',
        privacy_consent INTEGER NOT NULL DEFAULT 1 CHECK (privacy_consent IN (0, 1)),
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'archived')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_patients_hospital_email ON patients(hospital_id, email) WHERE deleted_at IS NULL;
      CREATE INDEX IF NOT EXISTS idx_patients_hospital_name ON patients(hospital_id, full_name);
      CREATE INDEX IF NOT EXISTS idx_patients_hospital_phone ON patients(hospital_id, phone);

      CREATE TABLE IF NOT EXISTS patient_contacts (
        id TEXT PRIMARY KEY,
        hospital_id TEXT NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
        patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
        contact_name TEXT NOT NULL,
        relationship TEXT NOT NULL DEFAULT 'Emergency Contact',
        phone TEXT NOT NULL,
        email TEXT NOT NULL DEFAULT '',
        is_emergency INTEGER NOT NULL DEFAULT 1 CHECK (is_emergency IN (0, 1)),
        is_primary INTEGER NOT NULL DEFAULT 1 CHECK (is_primary IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_patient_contacts_patient ON patient_contacts(patient_id);

      CREATE TABLE IF NOT EXISTS patient_consents (
        id TEXT PRIMARY KEY,
        hospital_id TEXT NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
        patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
        consent_type TEXT NOT NULL,
        purpose TEXT NOT NULL,
        granted INTEGER NOT NULL CHECK (granted IN (0, 1)),
        granted_at TEXT,
        revoked_at TEXT,
        recorded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        version TEXT NOT NULL DEFAULT '1.0',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_patient_consents_patient ON patient_consents(patient_id);

      CREATE TABLE IF NOT EXISTS doctor_schedules (
        id TEXT PRIMARY KEY,
        hospital_id TEXT NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
        doctor_id TEXT NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
        day_of_week TEXT NOT NULL CHECK (day_of_week IN ('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday')),
        start_time TEXT NOT NULL,
        end_time TEXT NOT NULL,
        slot_duration_minutes INTEGER NOT NULL DEFAULT 30,
        is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (doctor_id, day_of_week, start_time)
      );

      CREATE INDEX IF NOT EXISTS idx_doctor_schedules_doctor ON doctor_schedules(doctor_id, is_active);

      CREATE TABLE IF NOT EXISTS appointments (
        id TEXT PRIMARY KEY,
        hospital_id TEXT NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
        branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
        department_id TEXT REFERENCES departments(id) ON DELETE SET NULL,
        appointment_code TEXT NOT NULL UNIQUE,
        patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
        doctor_id TEXT NOT NULL REFERENCES doctors(id) ON DELETE RESTRICT,
        appointment_date TEXT NOT NULL,
        appointment_time TEXT NOT NULL,
        slot_key TEXT NOT NULL,
        reason TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Scheduled', 'Confirmed', 'CheckedIn', 'Completed', 'Cancelled', 'NoShow')),
        admin_remarks TEXT NOT NULL DEFAULT '',
        booked_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        cancelled_at TEXT,
        cancellation_reason TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_appointments_active_slot
        ON appointments(hospital_id, doctor_id, appointment_date, appointment_time)
        WHERE status IN ('Pending', 'Scheduled', 'Confirmed', 'CheckedIn');
      CREATE INDEX IF NOT EXISTS idx_appointments_hospital_date ON appointments(hospital_id, appointment_date);
      CREATE INDEX IF NOT EXISTS idx_appointments_patient ON appointments(patient_id);
      CREATE INDEX IF NOT EXISTS idx_appointments_doctor ON appointments(doctor_id);

      CREATE TABLE IF NOT EXISTS encounters (
        id TEXT PRIMARY KEY,
        hospital_id TEXT NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
        patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
        doctor_id TEXT NOT NULL REFERENCES doctors(id) ON DELETE RESTRICT,
        appointment_id TEXT REFERENCES appointments(id) ON DELETE SET NULL,
        encounter_type TEXT NOT NULL DEFAULT 'outpatient',
        status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'in_progress', 'completed', 'cancelled')),
        chief_complaint TEXT NOT NULL DEFAULT '',
        started_at TEXT,
        ended_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS clinical_notes (
        id TEXT PRIMARY KEY,
        hospital_id TEXT NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
        encounter_id TEXT NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
        patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
        author_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        note_type TEXT NOT NULL DEFAULT 'consultation',
        subjective TEXT NOT NULL DEFAULT '',
        objective TEXT NOT NULL DEFAULT '',
        assessment TEXT NOT NULL DEFAULT '',
        plan TEXT NOT NULL DEFAULT '',
        is_finalized INTEGER NOT NULL DEFAULT 0 CHECK (is_finalized IN (0, 1)),
        finalized_at TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS diagnoses (
        id TEXT PRIMARY KEY,
        hospital_id TEXT NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
        encounter_id TEXT NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
        patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
        icd10_code TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL,
        severity TEXT NOT NULL DEFAULT 'moderate',
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'resolved', 'ruled_out')),
        diagnosed_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        diagnosed_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS allergies (
        id TEXT PRIMARY KEY,
        hospital_id TEXT NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
        patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
        allergen TEXT NOT NULL,
        reaction TEXT NOT NULL DEFAULT '',
        severity TEXT NOT NULL DEFAULT 'moderate' CHECK (severity IN ('mild', 'moderate', 'severe', 'life_threatening')),
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'resolved')),
        recorded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_allergies_patient ON allergies(patient_id);

      CREATE TABLE IF NOT EXISTS vitals (
        id TEXT PRIMARY KEY,
        hospital_id TEXT NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
        encounter_id TEXT REFERENCES encounters(id) ON DELETE SET NULL,
        patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
        recorded_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        systolic_bp INTEGER,
        diastolic_bp INTEGER,
        heart_rate INTEGER,
        temperature_c REAL,
        oxygen_saturation REAL,
        respiratory_rate INTEGER,
        height_cm REAL,
        weight_kg REAL,
        recorded_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS prescriptions (
        id TEXT PRIMARY KEY,
        hospital_id TEXT NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
        encounter_id TEXT REFERENCES encounters(id) ON DELETE SET NULL,
        patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
        doctor_id TEXT NOT NULL REFERENCES doctors(id) ON DELETE RESTRICT,
        prescription_code TEXT NOT NULL UNIQUE,
        medication_summary TEXT NOT NULL,
        instructions TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('draft', 'active', 'dispensed', 'cancelled', 'expired')),
        issued_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS medical_documents (
        id TEXT PRIMARY KEY,
        hospital_id TEXT NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
        patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
        uploaded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        document_name TEXT NOT NULL,
        document_type TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        file_size INTEGER NOT NULL,
        storage_provider TEXT NOT NULL,
        storage_file_id TEXT NOT NULL UNIQUE,
        storage_path TEXT NOT NULL,
        checksum_sha256 TEXT,
        is_private INTEGER NOT NULL DEFAULT 1 CHECK (is_private IN (0, 1)),
        created_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_medical_documents_patient ON medical_documents(patient_id);

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        hospital_id TEXT REFERENCES hospitals(id) ON DELETE SET NULL,
        actor_user_id TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        action TEXT NOT NULL,
        resource_type TEXT NOT NULL,
        resource_id TEXT NOT NULL,
        outcome TEXT NOT NULL DEFAULT 'success' CHECK (outcome IN ('success', 'denied', 'failure')),
        ip_address TEXT,
        user_agent TEXT,
        details TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_audit_logs_hospital_created ON audit_logs(hospital_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs(actor_user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS document_acl (
        storageFileId TEXT PRIMARY KEY,
        ownerUid TEXT NOT NULL,
        hospitalId TEXT NOT NULL DEFAULT 'hosp_carepulse_hq',
        documentName TEXT NOT NULL,
        mimeType TEXT NOT NULL,
        storageProvider TEXT NOT NULL,
        storagePath TEXT,
        createdAt TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        hospitalId TEXT NOT NULL DEFAULT 'hosp_carepulse_hq',
        patientId TEXT NOT NULL,
        userId TEXT,
        appointmentId TEXT,
        recipientPhone TEXT NOT NULL,
        recipientEmail TEXT,
        channel TEXT NOT NULL DEFAULT 'sms',
        message TEXT NOT NULL,
        notificationType TEXT NOT NULL,
        deliveryStatus TEXT NOT NULL CHECK (deliveryStatus IN ('sent', 'simulated_dev', 'failed')),
        providerSid TEXT,
        dedupeKey TEXT,
        createdAt TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS monitoring_events (
        id TEXT PRIMARY KEY,
        source TEXT NOT NULL CHECK (source IN ('frontend', 'backend')),
        level TEXT NOT NULL CHECK (level IN ('error', 'warning', 'info')),
        message TEXT NOT NULL,
        stack TEXT,
        route TEXT,
        durationMs REAL,
        sentryEventId TEXT,
        createdAt TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_monitoring_created ON monitoring_events(createdAt DESC);
    `,
  },
];
