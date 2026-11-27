import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const DEFAULT_UPLOADS_DIR = path.resolve(process.cwd(), 'data', 'uploads');

export function isAppwriteConfigured(): boolean {
  return Boolean(
    process.env.APPWRITE_ENDPOINT?.trim() &&
      process.env.APPWRITE_PROJECT_ID?.trim() &&
      process.env.APPWRITE_API_KEY?.trim() &&
      process.env.APPWRITE_BUCKET_ID?.trim()
  );
}

function getUploadsDirectory(): string {
  const dir = process.env.CAREPULSE_UPLOADS_DIR
    ? path.resolve(process.env.CAREPULSE_UPLOADS_DIR)
    : DEFAULT_UPLOADS_DIR;
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function sanitizeSegment(segment: string): string {
  return path.basename(segment).replace(/[^a-zA-Z0-9._-]/g, '');
}

function resolvePatientConfinedPath(patientUid: string, fileName: string): string {
  const safeUid = sanitizeSegment(patientUid);
  const safeName = sanitizeSegment(fileName);
  if (!safeUid || !safeName) {
    throw new Error('Invalid storage path segment');
  }
  const baseDir = getUploadsDirectory();
  const patientDir = path.resolve(baseDir, safeUid);
  if (!patientDir.startsWith(baseDir + path.sep)) {
    throw new Error('Path traversal rejected');
  }
  if (!fs.existsSync(patientDir)) {
    fs.mkdirSync(patientDir, { recursive: true });
  }
  const resolved = path.resolve(patientDir, safeName);
  if (!resolved.startsWith(patientDir + path.sep)) {
    throw new Error('Path traversal rejected');
  }
  return resolved;
}

function resolveLegacyFlatPath(fileId: string): string {
  const safeId = sanitizeSegment(fileId);
  const baseDir = getUploadsDirectory();
  const resolved = path.resolve(baseDir, safeId);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Path traversal rejected');
  }
  return resolved;
}

export async function storeMedicalDocument(params: {
  patientUid: string;
  safeUniqueFileName: string;
  buffer: Buffer;
  originalName: string;
  mimeType: string;
}): Promise<{
  storageProvider: 'appwrite' | 'local_secure';
  storageFileId: string;
  storagePath: string;
}> {
  if (isAppwriteConfigured()) {
    const endpoint = process.env.APPWRITE_ENDPOINT!.trim().replace(/\/+$/, '');
    const projectId = process.env.APPWRITE_PROJECT_ID!.trim();
    const apiKey = process.env.APPWRITE_API_KEY!.trim();
    const bucketId = process.env.APPWRITE_BUCKET_ID!.trim();
    const fileId = `doc_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;

    const formData = new FormData();
    formData.append('fileId', fileId);
    const uint8 = new Uint8Array(params.buffer);
    const blob = new Blob([uint8], { type: params.mimeType });
    formData.append('file', blob, path.basename(params.safeUniqueFileName));

    const res = await fetch(`${endpoint}/storage/buckets/${encodeURIComponent(bucketId)}/files`, {
      method: 'POST',
      headers: {
        'X-Appwrite-Project': projectId,
        'X-Appwrite-Key': apiKey,
      },
      body: formData,
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Appwrite upload failed (${res.status}): ${errText}`);
    }

    const uploaded = (await res.json()) as { $id?: string };
    const storedId = uploaded.$id || fileId;
    return {
      storageProvider: 'appwrite',
      storageFileId: storedId,
      storagePath: `appwrite/${params.patientUid}/${storedId}`,
    };
  }

  const targetPath = resolvePatientConfinedPath(params.patientUid, params.safeUniqueFileName);
  fs.writeFileSync(targetPath, params.buffer);

  return {
    storageProvider: 'local_secure',
    storageFileId: params.safeUniqueFileName,
    storagePath: `medical-documents/${params.patientUid}/${params.safeUniqueFileName}`,
  };
}

export async function retrieveMedicalDocument(params: {
  storageProvider: 'appwrite' | 'local_secure';
  storageFileId: string;
  ownerUid?: string;
}): Promise<Buffer> {
  if (params.storageProvider === 'appwrite') {
    if (!isAppwriteConfigured()) {
      throw new Error('Appwrite credentials missing for stored Appwrite document');
    }
    const endpoint = process.env.APPWRITE_ENDPOINT!.trim().replace(/\/+$/, '');
    const projectId = process.env.APPWRITE_PROJECT_ID!.trim();
    const apiKey = process.env.APPWRITE_API_KEY!.trim();
    const bucketId = process.env.APPWRITE_BUCKET_ID!.trim();

    const res = await fetch(
      `${endpoint}/storage/buckets/${encodeURIComponent(bucketId)}/files/${encodeURIComponent(params.storageFileId)}/download`,
      {
        headers: {
          'X-Appwrite-Project': projectId,
          'X-Appwrite-Key': apiKey,
        },
      }
    );

    if (!res.ok) {
      throw new Error(`Failed to fetch document from Appwrite (${res.status})`);
    }
    const arrayBuf = await res.arrayBuffer();
    return Buffer.from(arrayBuf);
  }

  if (params.ownerUid) {
    const patientPath = resolvePatientConfinedPath(params.ownerUid, params.storageFileId);
    if (fs.existsSync(patientPath)) {
      return fs.readFileSync(patientPath);
    }
  }

  const legacyPath = resolveLegacyFlatPath(params.storageFileId);
  if (fs.existsSync(legacyPath)) {
    return fs.readFileSync(legacyPath);
  }

  throw new Error('Stored document file not found');
}

export async function deleteStoredDocument(params: {
  storageProvider: 'appwrite' | 'local_secure';
  storageFileId: string;
  ownerUid?: string;
}): Promise<void> {
  if (params.storageProvider === 'appwrite' && isAppwriteConfigured()) {
    const endpoint = process.env.APPWRITE_ENDPOINT!.trim().replace(/\/+$/, '');
    const projectId = process.env.APPWRITE_PROJECT_ID!.trim();
    const apiKey = process.env.APPWRITE_API_KEY!.trim();
    const bucketId = process.env.APPWRITE_BUCKET_ID!.trim();

    await fetch(
      `${endpoint}/storage/buckets/${encodeURIComponent(bucketId)}/files/${encodeURIComponent(params.storageFileId)}`,
      {
        method: 'DELETE',
        headers: {
          'X-Appwrite-Project': projectId,
          'X-Appwrite-Key': apiKey,
        },
      }
    );
    return;
  }

  if (params.storageProvider === 'local_secure') {
    if (params.ownerUid) {
      const patientPath = resolvePatientConfinedPath(params.ownerUid, params.storageFileId);
      if (fs.existsSync(patientPath)) {
        fs.unlinkSync(patientPath);
        return;
      }
    }
    const legacyPath = resolveLegacyFlatPath(params.storageFileId);
    if (fs.existsSync(legacyPath)) {
      fs.unlinkSync(legacyPath);
    }
  }
}
