import type {
  DoctorRecord,
  IntegrationStatusSummary,
  MonitoringEventRecord,
  NotificationDeliveryStatus,
} from '../types/carepulse';

// Firebase ID token held strictly in JS memory (never localStorage or sessionStorage)
let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && !(init.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }

  const response = await fetch(path, {
    ...init,
    headers,
  });

  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await response.json() : null;

  if (!response.ok) {
    const message =
      (data && typeof data.error === 'string' && data.error) || `Request failed (${response.status})`;
    throw new ApiError(message, response.status);
  }

  return data as T;
}

export const carepulseApi = {
  getHealth: () =>
    request<{
      status: string;
      timestamp: string;
      maxUploadMb?: number;
      integrations: IntegrationStatusSummary;
    }>('/api/health'),

  validatePatientIntake: (payload: Record<string, unknown>) =>
    request<{ valid: boolean }>('/api/patients/validate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  saveAdminDoctor: (doctor: DoctorRecord) =>
    request<{ doctor: DoctorRecord; persistedInFirestore: boolean }>('/api/admin/doctors', {
      method: 'POST',
      body: JSON.stringify(doctor),
    }),

  performAdminAppointmentAction: (
    appointmentDocId: string,
    payload: {
      action: 'confirm' | 'schedule' | 'reschedule' | 'complete' | 'cancel';
      appointmentDate?: string;
      appointmentTime?: string;
      adminRemarks: string;
      patientUid: string;
      appointmentCode: string;
      patientPhone: string;
      doctorName: string;
      currentDate: string;
      currentTime: string;
    }
  ) =>
    request<{
      validated: boolean;
      action: string;
      nextDate: string;
      nextTime: string;
      persistedInFirestore: boolean;
      notification: {
        deliveryStatus: NotificationDeliveryStatus;
        providerSid: string | null;
        message: string;
        notificationType: string;
        deduplicated?: boolean;
      } | null;
    }>(`/api/admin/appointments/${encodeURIComponent(appointmentDocId)}/action`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  dispatchSms: (payload: {
    patientUid: string;
    appointmentId?: string | null;
    recipientPhone: string;
    notificationType: string;
    message: string;
    dedupeKey?: string;
  }) =>
    request<{
      notification: {
        deliveryStatus: NotificationDeliveryStatus;
        providerSid: string | null;
        message: string;
        deduplicated?: boolean;
        twilioConfigured: boolean;
      };
    }>('/api/notifications/sms', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  uploadMedicalDocument: (
    file: File,
    onProgress?: (percent: number) => void
  ): Promise<{
    documentName: string;
    mimeType: string;
    fileSize: number;
    storageProvider: 'appwrite' | 'local_secure';
    storageFileId: string;
    storagePath: string;
  }> => {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/documents/upload');
      if (inMemoryToken) {
        xhr.setRequestHeader('Authorization', `Bearer ${inMemoryToken}`);
      }
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && onProgress) {
          onProgress(Math.round((event.loaded / event.total) * 100));
        }
      };
      xhr.onload = () => {
        try {
          const parsed = JSON.parse(xhr.responseText || '{}');
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(parsed);
          } else {
            reject(new ApiError(parsed.error || 'Upload failed', xhr.status));
          }
        } catch {
          reject(new ApiError('Invalid server response during upload', xhr.status));
        }
      };
      xhr.onerror = () => reject(new ApiError('Network error during file upload', 0));
      const formData = new FormData();
      formData.append('file', file);
      xhr.send(formData);
    });
  },

  downloadDocumentBlob: async (storageFileId: string, inline = false): Promise<Blob> => {
    const headers = new Headers();
    if (inMemoryToken) {
      headers.set('Authorization', `Bearer ${inMemoryToken}`);
    }
    const res = await fetch(
      `/api/documents/file/${encodeURIComponent(storageFileId)}/download${inline ? '?inline=true' : ''}`,
      { headers }
    );
    if (!res.ok) {
      let msg = `Download failed (${res.status})`;
      try {
        const data = await res.json();
        if (data?.error) msg = data.error;
      } catch {
        // ignore
      }
      throw new ApiError(msg, res.status);
    }
    return res.blob();
  },

  deleteStoredFile: (storageFileId: string) =>
    request<{ deleted: boolean }>(`/api/documents/file/${encodeURIComponent(storageFileId)}`, {
      method: 'DELETE',
    }),

  getAdminMonitoring: () =>
    request<{ events: MonitoringEventRecord[]; integrations: IntegrationStatusSummary }>(
      '/api/admin/monitoring'
    ),

  reportMonitoringEvent: (payload: {
    level: 'error' | 'warning' | 'info';
    message: string;
    stack?: string | null;
    route?: string | null;
    durationMs?: number | null;
  }) =>
    request<{ event: MonitoringEventRecord }>('/api/monitoring/report', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
