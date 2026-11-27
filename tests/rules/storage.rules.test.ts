// @vitest-environment node
import fs from 'fs';
import path from 'path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteObject, getBytes, listAll, ref, uploadBytes } from 'firebase/storage';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

const storageEmulatorAvailable = Boolean(process.env.FIREBASE_STORAGE_EMULATOR_HOST);

describe.skipIf(!storageEmulatorAvailable)(
  'CarePulse Firebase Storage Security Rules (Emulator Suite)',
  () => {
    let testEnv: RulesTestEnvironment;

    beforeAll(async () => {
      const rules = fs.readFileSync(path.resolve(process.cwd(), 'storage.rules'), 'utf8');
      const [host, portStr] = (
        process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199'
      ).split(':');
      testEnv = await initializeTestEnvironment({
        projectId: 'carepulse-rules-test',
        storage: {
          host,
          port: Number(portStr || 9199),
          rules,
        },
      });
    });

    beforeEach(async () => {
      await testEnv.clearStorage();
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const storage = ctx.storage();
        await uploadBytes(
          ref(storage, 'medical-documents/uid_alice/170000_lab_panel.pdf'),
          Buffer.from('%PDF-1.4 seeded lab'),
          { contentType: 'application/pdf' }
        );
      });
    });

    afterAll(async () => {
      await testEnv?.cleanup();
    });

    it('denies unauthenticated and unverified-email storage reads and writes', async () => {
      const unauthStorage = testEnv.unauthenticatedContext().storage();
      await assertFails(
        getBytes(ref(unauthStorage, 'medical-documents/uid_alice/170000_lab_panel.pdf'))
      );
      await assertFails(
        uploadBytes(
          ref(unauthStorage, 'medical-documents/uid_alice/unauth.pdf'),
          Buffer.from('%PDF-1.4'),
          { contentType: 'application/pdf' }
        )
      );

      const unverifiedStorage = testEnv
        .authenticatedContext('uid_alice', {
          email: 'alice@example.com',
          email_verified: false,
        })
        .storage();
      await assertFails(
        getBytes(ref(unverifiedStorage, 'medical-documents/uid_alice/170000_lab_panel.pdf'))
      );
    });

    it('enforces patient isolation and rejects disallowed content types or outside paths', async () => {
      const aliceStorage = testEnv
        .authenticatedContext('uid_alice', {
          email: 'alice@example.com',
          email_verified: true,
        })
        .storage();
      const bobStorage = testEnv
        .authenticatedContext('uid_bob', {
          email: 'bob@example.com',
          email_verified: true,
        })
        .storage();

      // Cross-patient read/list/write/delete denied
      await assertFails(
        getBytes(ref(bobStorage, 'medical-documents/uid_alice/170000_lab_panel.pdf'))
      );
      await assertFails(listAll(ref(bobStorage, 'medical-documents/uid_alice')));
      await assertFails(
        deleteObject(ref(bobStorage, 'medical-documents/uid_alice/170000_lab_panel.pdf'))
      );
      await assertFails(
        uploadBytes(
          ref(bobStorage, 'medical-documents/uid_alice/spoof.pdf'),
          Buffer.from('%PDF-1.4'),
          { contentType: 'application/pdf' }
        )
      );

      // Disallowed contentType (webp / plain text) rejected even in owner path
      await assertFails(
        uploadBytes(
          ref(aliceStorage, 'medical-documents/uid_alice/notes.txt'),
          Buffer.from('plain'),
          { contentType: 'text/plain' }
        )
      );

      // Public / un-scoped path rejected by default-deny
      await assertFails(
        uploadBytes(ref(aliceStorage, 'public/avatar.png'), Buffer.from('png'), {
          contentType: 'image/png',
        })
      );
    });

    it('allows owner upload/read/delete and verified admin read/delete', async () => {
      const aliceStorage = testEnv
        .authenticatedContext('uid_alice', {
          email: 'alice@example.com',
          email_verified: true,
        })
        .storage();

      await assertSucceeds(
        uploadBytes(
          ref(aliceStorage, 'medical-documents/uid_alice/170001_report.png'),
          Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
          { contentType: 'image/png' }
        )
      );

      await assertSucceeds(
        getBytes(ref(aliceStorage, 'medical-documents/uid_alice/170000_lab_panel.pdf'))
      );

      const adminStorage = testEnv
        .authenticatedContext('uid_admin', {
          email: 'dhanushudedar@gmail.com',
          email_verified: true,
        })
        .storage();

      await assertSucceeds(
        getBytes(ref(adminStorage, 'medical-documents/uid_alice/170000_lab_panel.pdf'))
      );
      await assertSucceeds(
        deleteObject(ref(aliceStorage, 'medical-documents/uid_alice/170001_report.png'))
      );
    });
  }
);
