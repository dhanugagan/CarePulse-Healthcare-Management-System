import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { PHASE1_MIGRATIONS } from './migrations/migrations.js';
import {
  DEFAULT_BRANCH_ID,
  DEFAULT_HOSPITAL_ID,
  ENTERPRISE_ROLES,
  PRIVILEGED_ROLES,
  ROLE_PERMISSION_MATRIX,
} from './services/rbacService.js';

const DEFAULT_DEPARTMENTS = [
  { id: 'dept_cardiology', code: 'CARD', name: 'Cardiology', description: 'Cardiovascular medicine & prevention' },
  { id: 'dept_neurology', code: 'NEUR', name: 'Neurology', description: 'Clinical neurology & headache medicine' },
  { id: 'dept_family_medicine', code: 'FAM', name: 'Family Medicine', description: 'Primary care & pediatric wellness' },
  { id: 'dept_orthopedics', code: 'ORTH', name: 'Orthopedics', description: 'Orthopedic surgery & rehabilitation' },
];

const DEFAULT_DOCTORS = [
  {
    id: 'doc_mei_chen',
    doctorCode: 'CP-DOC-1001',
    departmentId: 'dept_cardiology',
    fullName: 'Dr. Mei Chen',
    departmentName: 'Cardiology',
    specialization: 'Interventional Cardiology & Preventive Heart Care',
    availability: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
    contactInfo: 'cardiology@carepulse.clinic · Ext. 4102',
    avatarUrl: '/src/assets/images/doctor_sarah_chen_1795275881273.jpg',
    bio: 'Board-certified cardiologist specializing in hypertension management, echocardiography, and preventive cardiovascular screening.',
    experienceYears: 14,
  },
  {
    id: 'doc_david_okoronkwo',
    doctorCode: 'CP-DOC-1002',
    departmentId: 'dept_neurology',
    fullName: 'Dr. David Okoronkwo',
    departmentName: 'Neurology',
    specialization: 'Clinical Neurology & Migraine Therapy',
    availability: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
    contactInfo: 'neurology@carepulse.clinic · Ext. 4215',
    avatarUrl: '/src/assets/images/doctor_marcus_vance_1795275880644.jpg',
    bio: 'Fellowship-trained neurologist focused on headache medicine, peripheral neuropathy diagnostics, and cognitive health.',
    experienceYears: 16,
  },
  {
    id: 'doc_elena_rostova',
    doctorCode: 'CP-DOC-1003',
    departmentId: 'dept_family_medicine',
    fullName: 'Dr. Elena Rostova',
    departmentName: 'Family Medicine',
    specialization: 'Primary Care & Pediatric Wellness',
    availability: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
    contactInfo: 'familycare@carepulse.clinic · Ext. 4050',
    avatarUrl: '/src/assets/images/doctor_elena_rostova_1795275881034.jpg',
    bio: 'Comprehensive primary care physician providing annual wellness exams, immunizations, and chronic condition coordination.',
    experienceYears: 11,
  },
  {
    id: 'doc_rohan_patel',
    doctorCode: 'CP-DOC-1004',
    departmentId: 'dept_orthopedics',
    fullName: 'Dr. Rohan Patel',
    departmentName: 'Orthopedics',
    specialization: 'Orthopedic Surgery & Sports Rehabilitation',
    availability: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
    contactInfo: 'orthopedics@carepulse.clinic · Ext. 4310',
    avatarUrl: '/src/assets/images/doctor_arjun_patel_1795275881105.jpg',
    bio: 'Orthopedic specialist focused on joint preservation, sports injury recovery, and minimally invasive musculoskeletal care.',
    experienceYears: 12,
  },
];

export function createDatabase(dbPath?: string): Database.Database {
  const resolvedPath =
    dbPath || process.env.CAREPULSE_DB_PATH || path.resolve(process.cwd(), 'data', 'carepulse.db');

  if (resolvedPath !== ':memory:') {
    const dir = path.dirname(resolvedPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new Database(resolvedPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  runMigrations(db);
  ensureOperationalUpgrades(db);
  seedEnterpriseFoundation(db);

  return db;
}

function runMigrations(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = new Set(
    (db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>).map(
      (r) => r.version
    )
  );

  for (const migration of PHASE1_MIGRATIONS) {
    if (applied.has(migration.version)) {
      continue;
    }
    const tx = db.transaction(() => {
      db.exec(migration.sql);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        migration.version,
        migration.name,
        new Date().toISOString()
      );
    });
    tx();
  }
}

function ensureOperationalUpgrades(db: Database.Database): void {
  const notifCols = db.prepare('PRAGMA table_info(notifications)').all() as Array<{ name: string }>;
  if (!notifCols.some((c) => c.name === 'dedupeKey')) {
    db.exec('ALTER TABLE notifications ADD COLUMN dedupeKey TEXT');
  }
  if (!notifCols.some((c) => c.name === 'hospitalId')) {
    db.exec(`ALTER TABLE notifications ADD COLUMN hospitalId TEXT NOT NULL DEFAULT '${DEFAULT_HOSPITAL_ID}'`);
  }
  if (!notifCols.some((c) => c.name === 'userId')) {
    db.exec('ALTER TABLE notifications ADD COLUMN userId TEXT');
  }
  if (!notifCols.some((c) => c.name === 'channel')) {
    db.exec("ALTER TABLE notifications ADD COLUMN channel TEXT NOT NULL DEFAULT 'sms'");
  }
  if (!notifCols.some((c) => c.name === 'recipientEmail')) {
    db.exec('ALTER TABLE notifications ADD COLUMN recipientEmail TEXT');
  }

  const aclCols = db.prepare('PRAGMA table_info(document_acl)').all() as Array<{ name: string }>;
  if (!aclCols.some((c) => c.name === 'storagePath')) {
    db.exec('ALTER TABLE document_acl ADD COLUMN storagePath TEXT');
  }
  if (!aclCols.some((c) => c.name === 'hospitalId')) {
    db.exec(`ALTER TABLE document_acl ADD COLUMN hospitalId TEXT NOT NULL DEFAULT '${DEFAULT_HOSPITAL_ID}'`);
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_notifications_patient ON notifications(patientId);
    CREATE INDEX IF NOT EXISTS idx_notifications_dedupe ON notifications(dedupeKey, createdAt);
  `);
}

function seedEnterpriseFoundation(db: Database.Database): void {
  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT OR IGNORE INTO hospitals (id, code, name, timezone, phone, address, status, created_at, updated_at)
       VALUES (?, 'CP-HQ', 'CarePulse Enterprise Medical Center', 'America/Los_Angeles', '+1-800-555-0199', '400 CarePulse Plaza, Seattle, WA 98101', 'active', ?, ?)`
    ).run(DEFAULT_HOSPITAL_ID, now, now);

    db.prepare(
      `INSERT OR IGNORE INTO branches (id, hospital_id, code, name, address, phone, is_primary, status, created_at, updated_at)
       VALUES (?, ?, 'HQ-MAIN', 'Main Campus', '400 CarePulse Plaza, Seattle, WA 98101', '+1-800-555-0199', 1, 'active', ?, ?)`
    ).run(DEFAULT_BRANCH_ID, DEFAULT_HOSPITAL_ID, now, now);

    for (const dept of DEFAULT_DEPARTMENTS) {
      db.prepare(
        `INSERT OR IGNORE INTO departments (id, hospital_id, branch_id, code, name, description, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`
      ).run(
        dept.id,
        DEFAULT_HOSPITAL_ID,
        DEFAULT_BRANCH_ID,
        dept.code,
        dept.name,
        dept.description,
        now,
        now
      );
    }

    const allPermCodes = new Set<string>();
    for (const roleName of ENTERPRISE_ROLES) {
      for (const perm of ROLE_PERMISSION_MATRIX[roleName]) {
        allPermCodes.add(perm);
      }
    }

    for (const code of allPermCodes) {
      const [resource, ...rest] = code.split(':');
      const action = rest.join(':') || 'access';
      db.prepare(
        `INSERT OR IGNORE INTO permissions (id, code, resource, action, description, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(`perm_${code.replace(/[^a-zA-Z0-9]+/g, '_')}`, code, resource, action, `Permission ${code}`, now);
    }

    for (const roleName of ENTERPRISE_ROLES) {
      const slug = roleName.toLowerCase().replace(/\s+/g, '_');
      const roleId = `role_${slug}`;
      const isPrivileged = PRIVILEGED_ROLES.has(roleName) ? 1 : 0;

      db.prepare(
        `INSERT OR IGNORE INTO roles (id, name, slug, description, is_privileged, is_system, created_at)
         VALUES (?, ?, ?, ?, ?, 1, ?)`
      ).run(roleId, roleName, slug, `${roleName} role`, isPrivileged, now);

      for (const permCode of ROLE_PERMISSION_MATRIX[roleName]) {
        const permId = `perm_${permCode.replace(/[^a-zA-Z0-9]+/g, '_')}`;
        db.prepare(
          `INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)`
        ).run(roleId, permId);
      }
    }

    const docCount = db.prepare('SELECT COUNT(*) as c FROM doctors').get() as { c: number };
    if (docCount.c === 0) {
      for (const doc of DEFAULT_DOCTORS) {
        db.prepare(
          `INSERT OR IGNORE INTO doctors (
            id, hospital_id, branch_id, department_id, doctor_code, full_name, department_name,
            specialization, experience_years, contact_info, bio, avatar_url, availability_json, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`
        ).run(
          doc.id,
          DEFAULT_HOSPITAL_ID,
          DEFAULT_BRANCH_ID,
          doc.departmentId,
          doc.doctorCode,
          doc.fullName,
          doc.departmentName,
          doc.specialization,
          doc.experienceYears,
          doc.contactInfo,
          doc.bio,
          doc.avatarUrl,
          JSON.stringify(doc.availability),
          now,
          now
        );

        for (const day of doc.availability) {
          db.prepare(
            `INSERT OR IGNORE INTO doctor_schedules (
              id, hospital_id, doctor_id, day_of_week, start_time, end_time, slot_duration_minutes, is_active, created_at, updated_at
            ) VALUES (?, ?, ?, ?, '09:00', '17:00', 30, 1, ?, ?)`
          ).run(`sch_${doc.id}_${day.toLowerCase()}`, DEFAULT_HOSPITAL_ID, doc.id, day, now, now);
        }
      }
    }
  });

  tx();
}
