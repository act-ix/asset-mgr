import { apiDelete, apiGet, apiPost } from '@/lib/api';

/** Metadata row per attachment-dtos.ts — the S3 key never reaches clients. */
export interface AttachmentMeta {
  id: string;
  assetId: string;
  originalFilename: string;
  contentType: string;
  sizeBytes: number;
  scanStatus: 'PENDING' | 'CLEAN' | 'INFECTED' | 'FAILED';
  context: 'ASSET' | 'DECOMMISSION';
  uploadedBy: string;
  createdAt: string;
}

/** POST /assets/{id}/attachments response (D§12 step 1). */
export interface UploadIntent {
  attachment: AttachmentMeta;
  upload: {
    url: string;
    method: 'PUT';
    expiresInSeconds: number;
    headers: { 'Content-Type': string };
  };
}

export async function fetchAttachments(assetId: string): Promise<AttachmentMeta[]> {
  const res = await apiGet<{ items: AttachmentMeta[] }>(`/api/v1/assets/${assetId}/attachments`);
  return res.items;
}

export function createAttachment(
  assetId: string,
  body: {
    filename: string;
    contentType: string;
    sizeBytes: number;
    /** DECOMMISSION marks receipts/certificates from the P8-02 workflow. */
    context?: 'ASSET' | 'DECOMMISSION';
  },
): Promise<UploadIntent> {
  return apiPost<UploadIntent>(`/api/v1/assets/${assetId}/attachments`, body);
}

export function fetchDownloadUrl(id: string): Promise<{ url: string; expiresInSeconds: number }> {
  return apiPost<{ url: string; expiresInSeconds: number }>(
    `/api/v1/attachments/${id}/download-url`,
    {},
  );
}

export function deleteAttachment(id: string): Promise<void> {
  return apiDelete(`/api/v1/attachments/${id}`);
}

/**
 * Direct browser→S3 PUT against the presigned URL (D§12 step 2). XHR rather
 * than fetch for upload progress events. Only the signed Content-Type header
 * is sent — no cookies, no CSRF header (S3 is a different origin; the CSP
 * connect-src includes the bucket for exactly this call).
 */
export function uploadToS3(
  url: string,
  file: File,
  contentType: string,
  onProgress: (fraction: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`Upload failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error('Upload failed (network error)'));
    xhr.send(file);
  });
}
