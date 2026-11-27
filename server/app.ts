import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import path from 'path';
import type Database from 'better-sqlite3';
import { z } from 'zod';
import { createDatabase } from './db.js';
import {
  createAuthMiddlewares,
  type EnterpriseAuthRequest,
  type TokenVerifierFn,
} from './middleware/authMiddleware.js';
import { createAdminRouter } from './routes/adminRoutes.js';
import { createAppointmentsRouter } from './routes/appointmentsRoutes.js';
import { createAuthRouter } from './routes/authRoutes.js';
import { createDoctorsRouter } from './routes/doctorsRoutes.js';
import { createPatientsRouter } from './routes/patientsRoutes.js';
import {
  deleteStoredDocument,
  isAppwriteConfigured,
  retrieveMedicalDocument,
  storeMedicalDocument,
} from './services/appwriteAdapter.js';
import { recordAuditLog } from './services/auditService.js';
import type { MailDispatcherFn } from './services/emailService.js';
import {
  ALLOWED_DOCUMENT_MIME_TYPES,
  getMaxUploadBytes,
  getMaxUploadMb,
  validateMedicalDocumentBuffer,
} from './services/fileValidation.js';
import {
  adminApplyAppointmentActionInFirestore,
  adminUpsertDoctorInFirestore,
  isAdminFirestoreConfigured,
} from './services/firebaseAdminFirestore.js';
import {
  isVerifiedAdminEmail,
  loadFirebaseAppletConfig,
  verifyFirebaseBearerToken,
  type VerifiedFirebaseUser,
} from './services/firebaseTokenVerifier.js';
import { hasAnyRole } from './services/rbacService.js';
import {
  initBackendSentry,
  isSentryConfigured,
  recordMonitoringEvent,
} from './services/sentryService.js';
import { dispatchAppointmentNotification, isTwilioConfigured } from './services/twilioService.js';
import {
  adminAppointmentActionSchema,
  doctorManageSchema,
  monitoringReportSchema,
  patientIntakeValidationSchema,
} from './validation.js';
import type { IntegrationStatusSummary } from '../src/types/carepulse.js';

export type { TokenVerifierFn };

const smsDispatchSchema = z.object({
  patientUid: z.string().trim().min(1).max(128),
  appointmentId: z.string().trim().max(128).nullable().optional(),
  recipientPhone: z.string().trim().min(5).max(30),
  notificationType: z.string().trim().min(1).max(80),
  message: z.string().trim().min(1).max(1000),
  dedupeKey: z.string().trim().max(160).optional(),
});

const serverAdminActionBodySchema = adminAppointmentActionSchema.extend({
  patientUid: z.string().trim().min(1).max(128),
  appointmentCode: z.string().trim().min(4).max(32),
  patientPhone: z.string().trim().min(5).max(30),
  doctorName: z.string().trim().min(2).max(120),
  currentDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/),
  currentTime: z.string().trim().regex(/^\d{2}:\d{2}$/),
});

export interface FirebaseAuthenticatedRequest extends EnterpriseAuthRequest {
  firebaseUser?: VerifiedFirebaseUser;
}

export interface CarePulseAppContext {
  app: express.Express;
  db: Database.Database;
}

export function createCarePulseApp(options?: {
  dbPath?: string;
  tokenVerifier?: TokenVerifierFn;
  mailDispatcher?: MailDispatcherFn;
}): CarePulseAppContext {
  initBackendSentry();
  const db = createDatabase(options?.dbPath);
  const verifyToken = options?.tokenVerifier || verifyFirebaseBearerToken;
  const app = express();

  app.set('trust proxy', 1);

  // Security headers compatible with AI Studio iframe
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  app.use('/api', (req, res, next) => {
    const start = performance.now();
    res.on('finish', () => {
      const durationMs = Math.round((performance.now() - start) * 100) / 100;
      if (res.statusCode >= 500) {
        recordMonitoringEvent(db, {
          source: 'backend',
          level: 'error',
          message: `HTTP ${res.statusCode} on ${req.method} ${req.originalUrl}`,
          route: req.originalUrl,
          durationMs,
        });
      }
    });
    next();
  });

  const isTestEnv = process.env.NODE_ENV === 'test' || process.env.VITEST === 'true';

  const sensitiveLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: isTestEnv ? 10000 : 60,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Rate limit exceeded. Please try again shortly.' },
  });

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: isTestEnv ? 10000 : 40,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many authentication attempts. Please try again shortly.' },
  });

  const { requireAuth } = createAuthMiddlewares({
    db,
    verifyFirebaseToken: verifyToken,
  });

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: getMaxUploadBytes() },
    fileFilter: (_req, file, cb) => {
      const normalized = file.mimetype === 'image/jpg' ? 'image/jpeg' : file.mimetype;
      if (!ALLOWED_DOCUMENT_MIME_TYPES.has(normalized)) {
        cb(new Error('Unsupported file type. Allowed: PDF, JPG, JPEG, PNG.'));
        return;
      }
      cb(null, true);
    },
  });

  async function requireFirebaseAuth(
    req: FirebaseAuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Firebase authentication required.' });
      return;
    }
    const token = header.slice(7).trim();
    if (!token) {
      res.status(401).json({ error: 'Invalid Authorization header.' });
      return;
    }
    if (token.startsWith('cp_sess_')) {
      return requireAuth(req, res, next);
    }
    const verified = await verifyToken(token);
    if (!verified || !verified.emailVerified) {
      res.status(401).json({ error: 'Invalid or unverified Firebase session token.' });
      return;
    }
    req.firebaseUser = verified;
    next();
  }

  function requireAdminRole(
    req: FirebaseAuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): void {
    const isFbAdmin = req.firebaseUser && isVerifiedAdminEmail(req.firebaseUser);
    const isEnterpriseAdmin =
      req.auth && hasAnyRole(req.auth, ['Super Admin', 'Hospital Admin']);
    if (!isFbAdmin && !isEnterpriseAdmin) {
      res.status(403).json({ error: 'Administrator privileges required.' });
      return;
    }
    next();
  }

  function getIntegrationSummary(): IntegrationStatusSummary {
    const fbCfg = loadFirebaseAppletConfig();
    return {
      firebase: {
        projectId: fbCfg.projectId,
        databaseId: fbCfg.firestoreDatabaseId,
        authConfigured: Boolean(fbCfg.projectId && fbCfg.projectId !== 'remixed-project-id'),
        firestoreConnected: Boolean(fbCfg.projectId && fbCfg.firestoreDatabaseId),
        adminSdkConfigured: isAdminFirestoreConfigured(),
      },
      storage: {
        provider: isAppwriteConfigured()
          ? 'appwrite'
          : fbCfg.storageBucket
          ? 'firebase_storage'
          : 'local_secure',
        configured: isAppwriteConfigured() || Boolean(fbCfg.storageBucket),
      },
      sms: {
        provider: isTwilioConfigured() ? 'twilio' : 'development_simulator',
        configured: isTwilioConfigured(),
      },
      monitoring: {
        provider: isSentryConfigured() ? 'sentry' : 'development_fallback',
        configured: isSentryConfigured(),
      },
    };
  }

  // ---------------- HEALTH & INTEGRATION STATUS ----------------

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      maxUploadMb: getMaxUploadMb(),
      integrations: getIntegrationSummary(),
    });
  });

  // ---------------- PHASE 1 ENTERPRISE REST ROUTES ----------------

  app.use(
    '/api/auth',
    createAuthRouter({
      db,
      requireAuth,
      authLimiter,
      mailDispatcher: options?.mailDispatcher,
    })
  );

  // Preserve existing /api/patients/validate before mounting /api/patients/:id
  app.post(
    '/api/patients/validate',
    sensitiveLimiter,
    requireFirebaseAuth,
    (req: FirebaseAuthenticatedRequest, res) => {
      const callerEmail = req.firebaseUser?.email || req.auth?.email || '';
      const parsed = patientIntakeValidationSchema.safeParse({
        ...req.body,
        email: callerEmail,
      });
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid patient intake data.',
        });
        return;
      }
      res.json({ valid: true, normalized: parsed.data });
    }
  );

  app.use(
    '/api/patients',
    createPatientsRouter({
      db,
      requireAuth,
      sensitiveLimiter,
    })
  );

  app.use(
    '/api/doctors',
    createDoctorsRouter({
      db,
      requireAuth,
      sensitiveLimiter,
    })
  );

  app.use(
    '/api/appointments',
    createAppointmentsRouter({
      db,
      requireAuth,
      sensitiveLimiter,
    })
  );

  app.use(
    '/api/admin',
    createAdminRouter({
      db,
      requireAuth,
      sensitiveLimiter,
    })
  );

  // ---------------- LEGACY COMPATIBILITY: ADMIN DOCTOR & APPOINTMENT ACTIONS ----------------

  app.post(
    '/api/admin/doctors',
    sensitiveLimiter,
    requireFirebaseAuth,
    requireAdminRole,
    async (req: FirebaseAuthenticatedRequest, res) => {
      const parsed = doctorManageSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid doctor profile payload.',
        });
        return;
      }

      try {
        const adminUid = req.firebaseUser?.uid || req.auth!.userId;
        const result = await adminUpsertDoctorInFirestore({
          adminUid,
          doctor: parsed.data,
        });
        res.status(200).json({
          doctor: parsed.data,
          persistedInFirestore: result.persistedInFirestore,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to save doctor record';
        recordMonitoringEvent(db, {
          source: 'backend',
          level: 'error',
          message,
          route: '/api/admin/doctors',
        });
        res.status(500).json({ error: message });
      }
    }
  );

  app.post(
    '/api/admin/appointments/:appointmentId/action',
    sensitiveLimiter,
    requireFirebaseAuth,
    requireAdminRole,
    async (req: FirebaseAuthenticatedRequest, res) => {
      const appointmentDocId = path.basename(req.params.appointmentId);
      const parsed = serverAdminActionBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid appointment action payload.',
        });
        return;
      }

      const data = parsed.data;
      if (
        (data.action === 'reschedule' || data.action === 'schedule') &&
        (!data.appointmentDate || !data.appointmentTime)
      ) {
        res.status(400).json({
          error: 'Target appointment date and time are required when scheduling or rescheduling.',
        });
        return;
      }

      const nextDate = data.appointmentDate || data.currentDate;
      const nextTime = data.appointmentTime || data.currentTime;

      try {
        let smsResult: {
          deliveryStatus: 'sent' | 'simulated_dev' | 'failed';
          providerSid: string | null;
          message: string;
          notificationType: string;
          deduplicated?: boolean;
        } | null = null;

        if (data.action !== 'complete') {
          const verbMap = {
            confirm: 'Confirmed',
            schedule: 'Scheduled',
            reschedule: 'Rescheduled',
            cancel: 'Cancelled',
          } as const;
          const smsText = `CarePulse: Appointment ${data.appointmentCode} with ${data.doctorName} is ${verbMap[data.action]} for ${nextDate} at ${nextTime}. ${
            data.adminRemarks ? `Note: ${data.adminRemarks}` : ''
          }`.trim();

          const notificationType = `appointment_${data.action}`;
          const dedupeKey = `${data.patientUid}:${appointmentDocId}:${notificationType}:${nextDate}:${nextTime}`;
          const dispatched = await dispatchAppointmentNotification(db, {
            patientId: data.patientUid,
            appointmentId: appointmentDocId,
            recipientPhone: data.patientPhone,
            notificationType,
            message: smsText,
            dedupeKey,
          });

          smsResult = {
            deliveryStatus: dispatched.deliveryStatus,
            providerSid: dispatched.providerSid,
            message: dispatched.message,
            notificationType,
            deduplicated: dispatched.deduplicated,
          };
        }

        const adminUid = req.firebaseUser?.uid || req.auth!.userId;
        const adminDbRes = await adminApplyAppointmentActionInFirestore({
          adminUid,
          appointmentDocId,
          action: data.action,
          nextDate,
          nextTime,
          adminRemarks: data.adminRemarks || '',
          smsResult,
        });

        res.status(200).json({
          validated: true,
          action: data.action,
          nextDate,
          nextTime,
          persistedInFirestore: adminDbRes.persistedInFirestore,
          notification: smsResult,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to process appointment action';
        const status = message.includes('already booked') ? 409 : message.includes('not found') ? 404 : 500;
        recordMonitoringEvent(db, {
          source: 'backend',
          level: 'error',
          message,
          route: `/api/admin/appointments/${appointmentDocId}/action`,
        });
        res.status(status).json({ error: message });
      }
    }
  );

  // ---------------- TWILIO SMS GATEWAY (AUTH PROTECTED) ----------------

  app.post(
    '/api/notifications/sms',
    sensitiveLimiter,
    requireFirebaseAuth,
    async (req: FirebaseAuthenticatedRequest, res) => {
      const parsed = smsDispatchSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid SMS payload' });
        return;
      }

      const callerUid = req.firebaseUser?.uid || req.auth!.userId;
      const isAdmin =
        (req.firebaseUser && isVerifiedAdminEmail(req.firebaseUser)) ||
        (req.auth && hasAnyRole(req.auth, ['Super Admin', 'Hospital Admin', 'Receptionist']));

      if (!isAdmin && parsed.data.patientUid !== callerUid) {
        res.status(403).json({ error: 'Unauthorized SMS dispatch request.' });
        return;
      }

      const result = await dispatchAppointmentNotification(db, {
        patientId: parsed.data.patientUid,
        appointmentId: parsed.data.appointmentId ?? null,
        recipientPhone: parsed.data.recipientPhone,
        notificationType: parsed.data.notificationType,
        message: parsed.data.message,
        dedupeKey: parsed.data.dedupeKey,
      });

      res.status(201).json({
        notification: {
          deliveryStatus: result.deliveryStatus,
          providerSid: result.providerSid,
          message: result.message,
          deduplicated: Boolean(result.deduplicated),
          twilioConfigured: isTwilioConfigured(),
        },
      });
    }
  );

  // ---------------- SECURE DOCUMENT STORAGE (PATIENT-CONFINED VAULT + AUDIT LOGS) ----------------

  app.post(
    '/api/documents/upload',
    sensitiveLimiter,
    requireAuth,
    (req: FirebaseAuthenticatedRequest, res, next) => {
      upload.single('file')(req, res, (err) => {
        if (err) {
          if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
            res.status(400).json({
              error: `File exceeds the configured ${getMaxUploadMb()}MB maximum allowed size.`,
            });
            return;
          }
          res.status(400).json({ error: err.message || 'Invalid file upload.' });
          return;
        }
        next();
      });
    },
    async (req: FirebaseAuthenticatedRequest, res) => {
      try {
        if (!req.file) {
          res.status(400).json({ error: 'Please select a document file to upload.' });
          return;
        }

        const validation = validateMedicalDocumentBuffer({
          originalName: req.file.originalname,
          declaredMimeType: req.file.mimetype,
          buffer: req.file.buffer,
        });

        if (!validation.valid) {
          res.status(400).json({ error: validation.error });
          return;
        }

        const actor = req.auth!;
        const ownerKey = actor.firebaseUid || actor.userId;
        const safeOriginalName = path
          .basename(req.file.originalname)
          .replace(/[^\w.\s-]/g, '_')
          .slice(0, 160);

        const stored = await storeMedicalDocument({
          patientUid: ownerKey,
          safeUniqueFileName: validation.safeUniqueFileName,
          buffer: req.file.buffer,
          originalName: safeOriginalName,
          mimeType: validation.mimeType,
        });

        db.prepare(`
          INSERT INTO document_acl (storageFileId, ownerUid, hospitalId, documentName, mimeType, storageProvider, storagePath, createdAt)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          stored.storageFileId,
          ownerKey,
          actor.hospitalId,
          safeOriginalName,
          validation.mimeType,
          stored.storageProvider,
          stored.storagePath,
          new Date().toISOString()
        );

        recordAuditLog(db, {
          hospitalId: actor.hospitalId,
          actorUserId: actor.userId,
          actorRole: actor.roles[0] || 'Patient',
          action: 'DOCUMENT_UPLOADED',
          resourceType: 'medical_document',
          resourceId: stored.storageFileId,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
          details: `Uploaded private medical document (${validation.mimeType}).`,
        });

        res.status(201).json({
          documentName: safeOriginalName,
          mimeType: validation.mimeType,
          fileSize: req.file.size,
          storageProvider: stored.storageProvider,
          storageFileId: stored.storageFileId,
          storagePath: stored.storagePath,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Document storage failed';
        recordMonitoringEvent(db, {
          source: 'backend',
          level: 'error',
          message,
          stack: err instanceof Error ? err.stack : null,
          route: '/api/documents/upload',
        });
        res.status(500).json({ error: 'Unable to store medical document safely.' });
      }
    }
  );

  app.get(
    '/api/documents/file/:storageFileId/download',
    sensitiveLimiter,
    requireAuth,
    async (req: FirebaseAuthenticatedRequest, res) => {
      try {
        const storageFileId = path.basename(req.params.storageFileId);
        const acl = db
          .prepare('SELECT * FROM document_acl WHERE storageFileId = ?')
          .get(storageFileId) as
          | {
              storageFileId: string;
              ownerUid: string;
              hospitalId?: string;
              documentName: string;
              mimeType: string;
              storageProvider: 'appwrite' | 'local_secure';
            }
          | undefined;

        if (!acl) {
          res.status(404).json({ error: 'Document not found.' });
          return;
        }

        const actor = req.auth!;
        const isSuper = hasAnyRole(actor, ['Super Admin']);
        const isHospitalStaff =
          hasAnyRole(actor, ['Hospital Admin', 'Doctor', 'Nurse', 'Lab Technician']) &&
          (!acl.hospitalId || acl.hospitalId === actor.hospitalId);
        const isOwner = acl.ownerUid === actor.userId || (actor.firebaseUid && acl.ownerUid === actor.firebaseUid);

        if (!isSuper && !isHospitalStaff && !isOwner) {
          recordAuditLog(db, {
            hospitalId: actor.hospitalId,
            actorUserId: actor.userId,
            actorRole: actor.roles[0] || 'Patient',
            action: 'AUTHORIZATION_DENIED',
            resourceType: 'medical_document',
            resourceId: storageFileId,
            outcome: 'denied',
            ipAddress: req.ip,
            details: 'Denied unauthorized medical document download attempt.',
          });
          res.status(403).json({ error: 'Access denied to private medical document.' });
          return;
        }

        const fileBuffer = await retrieveMedicalDocument({
          storageProvider: acl.storageProvider,
          storageFileId: acl.storageFileId,
          ownerUid: acl.ownerUid,
        });

        recordAuditLog(db, {
          hospitalId: acl.hospitalId || actor.hospitalId,
          actorUserId: actor.userId,
          actorRole: actor.roles[0] || 'Patient',
          action: 'DOCUMENT_DOWNLOADED',
          resourceType: 'medical_document',
          resourceId: storageFileId,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
          details: 'Authorized medical document download.',
        });

        const disposition = req.query.inline === 'true' ? 'inline' : 'attachment';
        const cleanName = acl.documentName.replace(/"/g, '');
        res.setHeader('Content-Type', acl.mimeType);
        res.setHeader('Content-Disposition', `${disposition}; filename="${cleanName}"`);
        res.setHeader('Cache-Control', 'private, no-store');
        res.send(fileBuffer);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Download failed';
        recordMonitoringEvent(db, {
          source: 'backend',
          level: 'error',
          message,
          route: `/api/documents/file/${req.params.storageFileId}/download`,
        });
        res.status(500).json({ error: 'Unable to retrieve medical document.' });
      }
    }
  );

  app.delete(
    '/api/documents/file/:storageFileId',
    sensitiveLimiter,
    requireAuth,
    async (req: FirebaseAuthenticatedRequest, res) => {
      const storageFileId = path.basename(req.params.storageFileId);
      const acl = db
        .prepare('SELECT * FROM document_acl WHERE storageFileId = ?')
        .get(storageFileId) as
        | {
            storageFileId: string;
            ownerUid: string;
            hospitalId?: string;
            storageProvider: 'appwrite' | 'local_secure';
          }
        | undefined;

      if (!acl) {
        res.status(404).json({ error: 'Document not found.' });
        return;
      }

      const actor = req.auth!;
      const isSuper = hasAnyRole(actor, ['Super Admin']);
      const isHospitalAdmin =
        hasAnyRole(actor, ['Hospital Admin']) &&
        (!acl.hospitalId || acl.hospitalId === actor.hospitalId);
      const isOwner = acl.ownerUid === actor.userId || (actor.firebaseUid && acl.ownerUid === actor.firebaseUid);

      if (!isSuper && !isHospitalAdmin && !isOwner) {
        res.status(403).json({ error: 'Access denied.' });
        return;
      }

      await deleteStoredDocument({
        storageProvider: acl.storageProvider,
        storageFileId: acl.storageFileId,
        ownerUid: acl.ownerUid,
      });
      db.prepare('DELETE FROM document_acl WHERE storageFileId = ?').run(storageFileId);

      recordAuditLog(db, {
        hospitalId: acl.hospitalId || actor.hospitalId,
        actorUserId: actor.userId,
        actorRole: actor.roles[0] || 'Patient',
        action: 'DOCUMENT_DELETED',
        resourceType: 'medical_document',
        resourceId: storageFileId,
        ipAddress: req.ip,
        details: 'Deleted private medical document.',
      });

      res.json({ deleted: true });
    }
  );

  // ---------------- MONITORING & TELEMETRY (PII SCRUBBED) ----------------

  app.post('/api/monitoring/report', sensitiveLimiter, (req, res) => {
    const parsed = monitoringReportSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid monitoring payload' });
      return;
    }

    const event = recordMonitoringEvent(db, {
      source: 'frontend',
      level: parsed.data.level,
      message: parsed.data.message,
      stack: parsed.data.stack,
      route: parsed.data.route,
      durationMs: parsed.data.durationMs,
    });

    res.status(201).json({ event });
  });

  app.get(
    '/api/admin/monitoring',
    requireFirebaseAuth,
    requireAdminRole,
    (_req: FirebaseAuthenticatedRequest, res) => {
      const events = db
        .prepare('SELECT * FROM monitoring_events ORDER BY createdAt DESC LIMIT 100')
        .all();
      res.json({
        events,
        integrations: getIntegrationSummary(),
      });
    }
  );

  // Global Express Error Handler
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const message = err instanceof Error ? err.message : 'Internal server error';
    recordMonitoringEvent(db, {
      source: 'backend',
      level: 'error',
      message,
      stack: err instanceof Error ? err.stack : null,
      route: req.originalUrl,
    });
    res.status(500).json({ error: 'An unexpected clinical service error occurred.' });
  });

  return { app, db };
}
