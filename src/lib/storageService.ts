import { deleteObject, getBlob, ref, uploadBytesResumable } from 'firebase/storage';
import { carepulseApi } from './api';
import { firebaseConfig, storage } from './firebase';
import type { MedicalDocumentRecord } from '../types/carepulse';

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.png', '.jpg', '.jpeg']);
const ALLOWED_MIMES = new Set(['application/pdf', 'image/png', 'image/jpeg']);

export function getClientMaxUploadMb(): number {
  const raw = Number(import.meta.env.VITE_MAX_UPLOAD_MB || 10);
  if (!Number.isFinite(raw) || raw < 1) return 10;
  return Math.min(25, Math.floor(raw));
}

export function getClientMaxUploadBytes(): number {
  return getClientMaxUploadMb() * 1024 * 1024;
}

async function detectFileMagicMime(file: File): Promise<'application/pdf' | 'image/png' | 'image/jpeg' | null> {
  const slice = file.slice(0, 8);
  const buffer = new Uint8Array(await slice.arrayBuffer());
  if (buffer.length < 4) return null;

  if (
    buffer.length >= 5 &&
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46 &&
    buffer[4] === 0x2d
  ) {
    return 'application/pdf';
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  return null;
}

export async function validateClientMedicalFile(
  file: File
): Promise<{ valid: true; mimeType: 'application/pdf' | 'image/png' | 'image/jpeg'; safeUniqueName: string } | { valid: false; error: string }> {
  if (!file || file.size === 0) {
    return { valid: false, error: 'Selected file is empty.' };
  }
  const maxBytes = getClientMaxUploadBytes();
  if (file.size > maxBytes) {
    return { valid: false, error: `File exceeds the ${getClientMaxUploadMb()}MB maximum upload limit.` };
  }

  const dotIdx = file.name.lastIndexOf('.');
  const ext = dotIdx >= 0 ? file.name.slice(dotIdx).toLowerCase() : '';
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return { valid: false, error: 'Only PDF, JPG, JPEG, and PNG documents are allowed.' };
  }

  const normalizedMime = file.type === 'image/jpg' ? 'image/jpeg' : file.type;
  if (!ALLOWED_MIMES.has(normalizedMime)) {
    return { valid: false, error: 'Invalid file MIME type. Allowed: PDF, JPG, JPEG, PNG.' };
  }

  const detected = await detectFileMagicMime(file);
  const extToMime: Record<string, string> = {
    '.pdf': 'application/pdf',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
  };

  if (!detected || extToMime[ext] !== detected || normalizedMime !== detected) {
    return {
      valid: false,
      error: 'File content signature does not match the selected PDF, JPG, or PNG extension.',
    };
  }

  const rawBase = (dotIdx >= 0 ? file.name.slice(0, dotIdx) : file.name)
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 60) || 'document';
  const unique =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 10)
      : Math.random().toString(36).slice(2, 10);

  return {
    valid: true,
    mimeType: detected,
    safeUniqueName: `${Date.now()}_${unique}_${rawBase}${ext}`,
  };
}

export async function uploadMedicalDocumentSecure(params: {
  patientUid: string;
  file: File;
  onProgress?: (percent: number) => void;
}): Promise<{
  documentName: string;
  mimeType: string;
  fileSize: number;
  storageProvider: 'firebase_storage' | 'appwrite' | 'local_secure';
  storageFileId: string;
  storagePath: string;
}> {
  const check = await validateClientMedicalFile(params.file);
  if (!check.valid) {
    throw new Error(check.error);
  }

  const useFirebaseStorage =
    Boolean(firebaseConfig.storageBucket) && import.meta.env.VITE_USE_FIREBASE_STORAGE === 'true';

  if (useFirebaseStorage) {
    const storagePath = `medical-documents/${params.patientUid}/${check.safeUniqueName}`;
    const storageRef = ref(storage, storagePath);
    try {
      await new Promise<void>((resolve, reject) => {
        const task = uploadBytesResumable(storageRef, params.file, {
          contentType: check.mimeType,
          customMetadata: {
            patientUid: params.patientUid,
            originalName: params.file.name.slice(0, 160),
          },
        });
        task.on(
          'state_changed',
          (snapshot) => {
            if (snapshot.totalBytes > 0 && params.onProgress) {
              params.onProgress(Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100));
            }
          },
          (err) => reject(err),
          () => resolve()
        );
      });

      return {
        documentName: params.file.name.slice(0, 160),
        mimeType: check.mimeType,
        fileSize: params.file.size,
        storageProvider: 'firebase_storage',
        storageFileId: check.safeUniqueName,
        storagePath,
      };
    } catch {
      // Fallback to authenticated server-side patient-confined vault if Storage bucket isn't provisioned yet
    }
  }

  return carepulseApi.uploadMedicalDocument(params.file, params.onProgress);
}

export async function fetchAuthorizedDocumentBlob(
  docItem: MedicalDocumentRecord
): Promise<Blob> {
  if (docItem.storageProvider === 'firebase_storage' && docItem.storagePath) {
    return getBlob(ref(storage, docItem.storagePath));
  }
  return carepulseApi.downloadDocumentBlob(docItem.storageFileId, false);
}

export async function deleteAuthorizedStoredDocument(docItem: MedicalDocumentRecord): Promise<void> {
  if (docItem.storageProvider === 'firebase_storage' && docItem.storagePath) {
    await deleteObject(ref(storage, docItem.storagePath));
    return;
  }
  await carepulseApi.deleteStoredFile(docItem.storageFileId);
}
