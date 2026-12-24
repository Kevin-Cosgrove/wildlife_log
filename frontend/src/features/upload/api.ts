import { apiFetch } from '../../lib/api';
import type {
  CreateSightingPayload,
  CreateSightingResponse,
  IdentifyResponse,
  PresignResponse,
} from './types';

export async function requestPresignedUpload(
  token: string,
  params: { content_type: string; content_length: number },
): Promise<PresignResponse> {
  return apiFetch<PresignResponse>('/uploads/presign', token, {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function uploadBlobToS3(
  uploadUrl: string,
  blob: Blob,
  contentType: string,
  onProgress?: (percent: number) => void,
): Promise<void> {
  if (typeof XMLHttpRequest !== 'undefined') {
    await new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', uploadUrl);
      xhr.setRequestHeader('Content-Type', contentType);

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) {
          onProgress?.(Math.min(100, Math.round((event.loaded / event.total) * 100)));
        }
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          onProgress?.(100);
          resolve();
        } else {
          reject(new Error(`Photo upload failed with status ${xhr.status}.`));
        }
      };

      xhr.onerror = () => reject(new Error('Network error while uploading photo to storage.'));
      xhr.send(blob);
    });
    return;
  }

  const response = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    body: blob,
  });
  if (!response.ok) {
    throw new Error(`Photo upload failed with status ${response.status}.`);
  }
  onProgress?.(100);
}

export async function identifyWildlifePhoto(
  regionId: string,
  uploadKey: string,
  token: string,
): Promise<IdentifyResponse> {
  return apiFetch<IdentifyResponse>(
    `/regions/${encodeURIComponent(regionId)}/identify`,
    token,
    {
      method: 'POST',
      body: JSON.stringify({ upload_key: uploadKey }),
    },
  );
}

export async function createSighting(
  regionId: string,
  payload: CreateSightingPayload,
  token: string,
): Promise<CreateSightingResponse> {
  return apiFetch<CreateSightingResponse>(
    `/regions/${encodeURIComponent(regionId)}/sightings`,
    token,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
}
