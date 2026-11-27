import crypto from 'crypto';
import path from 'path';

export const ALLOWED_DOCUMENT_EXTENSIONS = new Set(['.pdf', '.png', '.jpg', '.jpeg']);
export const ALLOWED_DOCUMENT_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
]);

export function getMaxUploadMb(): number {
  const raw = Number(process.env.MAX_UPLOAD_MB || 10);
  if (!Number.isFinite(raw) || raw < 1) return 10;
  return Math.min(25, Math.floor(raw));
}

export function getMaxUploadBytes(): number {
  return getMaxUploadMb() * 1024 * 1024;
}

/**
 * Inspects leading file bytes (magic numbers) to confirm the true file format
 * regardless of client-provided filename extension or Content-Type header.
 */
export function detectMagicMimeType(buffer: Uint8Array): 'application/pdf' | 'image/png' | 'image/jpeg' | null {
  if (!buffer || buffer.length < 4) return null;

  // PDF: "%PDF-" (25 50 44 46 2D)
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

  // PNG: 89 50 4E 47 0D 0A 1A 0A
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

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  return null;
}

export function validateMedicalDocumentBuffer(params: {
  originalName: string;
  declaredMimeType: string;
  buffer: Uint8Array;
}):
  | {
      valid: true;
      extension: string;
      mimeType: 'application/pdf' | 'image/png' | 'image/jpeg';
      safeUniqueFileName: string;
    }
  | { valid: false; error: string } {
  const maxBytes = getMaxUploadBytes();
  if (!params.buffer || params.buffer.length === 0) {
    return { valid: false, error: 'Uploaded file is empty.' };
  }
  if (params.buffer.length > maxBytes) {
    return {
      valid: false,
      error: `File exceeds the configured ${getMaxUploadMb()}MB maximum upload limit.`,
    };
  }

  const ext = path.extname(params.originalName).toLowerCase();
  if (!ALLOWED_DOCUMENT_EXTENSIONS.has(ext)) {
    return {
      valid: false,
      error: 'Unsupported file extension. Allowed formats: PDF, JPG, JPEG, PNG.',
    };
  }

  const normalizedMime =
    params.declaredMimeType === 'image/jpg' ? 'image/jpeg' : params.declaredMimeType;
  if (!ALLOWED_DOCUMENT_MIME_TYPES.has(normalizedMime)) {
    return {
      valid: false,
      error: 'Unsupported MIME type. Allowed types: application/pdf, image/jpeg, image/png.',
    };
  }

  const detected = detectMagicMimeType(params.buffer);
  if (!detected) {
    return {
      valid: false,
      error: 'File content signature does not match a valid PDF, JPEG, or PNG document.',
    };
  }

  const extToMime: Record<string, string> = {
    '.pdf': 'application/pdf',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
  };

  if (extToMime[ext] !== detected || normalizedMime !== detected) {
    return {
      valid: false,
      error: 'File extension, MIME type, and binary content signature do not match.',
    };
  }

  const baseName = path
    .basename(params.originalName, path.extname(params.originalName))
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 64) || 'document';

  const uniqueToken = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  const safeUniqueFileName = `${Date.now()}_${uniqueToken}_${baseName}${ext}`;

  return {
    valid: true,
    extension: ext,
    mimeType: detected,
    safeUniqueFileName,
  };
}
