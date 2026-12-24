import exifr from 'exifr';

export const MAX_PHOTO_EDGE = 1600;
export const JPEG_QUALITY = 0.82;

export interface RawExifData {
  DateTimeOriginal?: Date | string | null;
  CreateDate?: Date | string | null;
  latitude?: number | null;
  longitude?: number | null;
}

export interface ExtractedPhotoMetadata {
  observedAt: string;
  hasExifDate: boolean;
  lat: number | null;
  lng: number | null;
}

export interface PreparedPhoto {
  blob: Blob;
  contentType: 'image/jpeg';
  sizeBytes: number;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  previewUrl: string;
  metadata: ExtractedPhotoMetadata;
}

export interface DecodedImageSource {
  width: number;
  height: number;
  source: CanvasImageSource;
  cleanup?: () => void;
}

export interface PhotoPrepOptions {
  maxEdge?: number;
  quality?: number;
  now?: () => Date;
  exifParser?: (file: Blob) => Promise<RawExifData | null | undefined>;
  imageDecoder?: (file: Blob) => Promise<DecodedImageSource>;
  canvasFactory?: () => HTMLCanvasElement;
}

export function computeBoundedDimensions(
  width: number,
  height: number,
  maxEdge: number = MAX_PHOTO_EDGE,
): { width: number; height: number } {
  if (width <= 0 || height <= 0) {
    throw new Error('Image dimensions must be positive.');
  }
  const longest = Math.max(width, height);
  if (longest <= maxEdge) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function parseExifDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    // Handle standard EXIF "YYYY:MM:DD HH:MM:SS" strings as well as ISO strings
    const normalized = /^\d{4}:\d{2}:\d{2}\s+\d{2}:\d{2}:\d{2}/.test(trimmed)
      ? trimmed.replace(/^(\d{4}):(\d{2}):(\d{2})\s+/, '$1-$2-$3T')
      : trimmed;
    const parsed = new Date(normalized);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

function isValidLatLng(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export async function parseExifWithGpsFallback(
  file: Blob,
  parseFn: (blob: Blob) => Promise<RawExifData | null | undefined>,
  gpsFn: (blob: Blob) => Promise<{ latitude?: number | null; longitude?: number | null } | null | undefined>,
): Promise<RawExifData | null | undefined> {
  let parsed: RawExifData | null | undefined = null;
  try {
    parsed = await parseFn(file);
  } catch {
    parsed = null;
  }

  // Best-effort secondary GPS extraction when parse() omits valid coordinates.
  if (!isValidLatLng(parsed?.latitude, parsed?.longitude)) {
    try {
      const gps = await gpsFn(file);
      if (isValidLatLng(gps?.latitude, gps?.longitude)) {
        return {
          ...(parsed ?? {}),
          latitude: gps.latitude,
          longitude: gps.longitude,
        };
      }
    } catch {
      // Missing or unsupported GPS blocks must never fail upload.
    }
  }

  return parsed;
}

async function defaultExifParser(file: Blob): Promise<RawExifData | null | undefined> {
  return parseExifWithGpsFallback(
    file,
    (blob) =>
      exifr.parse(blob, {
        gps: true,
        pick: [
          'DateTimeOriginal',
          'CreateDate',
          'GPSLatitude',
          'GPSLatitudeRef',
          'GPSLongitude',
          'GPSLongitudeRef',
        ],
      }) as Promise<RawExifData | null | undefined>,
    (blob) => exifr.gps(blob),
  );
}

export async function extractPhotoExifMetadata(
  file: Blob,
  options: Pick<PhotoPrepOptions, 'now' | 'exifParser'> = {},
): Promise<ExtractedPhotoMetadata> {
  const now = options.now ?? (() => new Date());
  const parser = options.exifParser ?? defaultExifParser;

  let raw: RawExifData | null | undefined = null;
  try {
    raw = await parser(file);
  } catch {
    // Missing or unreadable EXIF metadata must never block upload.
    raw = null;
  }

  const parsedDate = parseExifDate(raw?.DateTimeOriginal) ?? parseExifDate(raw?.CreateDate);
  const hasGps = isValidLatLng(raw?.latitude, raw?.longitude);

  return {
    observedAt: (parsedDate ?? now()).toISOString(),
    hasExifDate: parsedDate !== null,
    lat: hasGps ? Number((raw!.latitude as number).toFixed(6)) : null,
    lng: hasGps ? Number((raw!.longitude as number).toFixed(6)) : null,
  };
}

async function defaultImageDecoder(file: Blob): Promise<DecodedImageSource> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    return {
      width: bitmap.width,
      height: bitmap.height,
      source: bitmap,
      cleanup: () => bitmap.close(),
    };
  }

  return new Promise<DecodedImageSource>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        source: img,
        cleanup: () => URL.revokeObjectURL(url),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode selected image.'));
    };
    img.src = url;
  });
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('Failed to compress image to JPEG.'));
        }
      },
      'image/jpeg',
      quality,
    );
  });
}

export async function preparePhotoForUpload(
  file: Blob,
  options: PhotoPrepOptions = {},
): Promise<PreparedPhoto> {
  const maxEdge = options.maxEdge ?? MAX_PHOTO_EDGE;
  const quality = options.quality ?? JPEG_QUALITY;

  // Extract EXIF from raw file BEFORE canvas compression strips EXIF tags.
  const metadata = await extractPhotoExifMetadata(file, {
    now: options.now,
    exifParser: options.exifParser,
  });

  const decoder = options.imageDecoder ?? defaultImageDecoder;
  const decoded = await decoder(file);

  try {
    const target = computeBoundedDimensions(decoded.width, decoded.height, maxEdge);
    const canvas = (options.canvasFactory ?? (() => document.createElement('canvas')))();
    canvas.width = target.width;
    canvas.height = target.height;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Unable to acquire 2D canvas context for photo compression.');
    }

    ctx.drawImage(decoded.source, 0, 0, target.width, target.height);
    const blob = await canvasToJpegBlob(canvas, quality);
    const previewUrl =
      typeof URL.createObjectURL === 'function' ? URL.createObjectURL(blob) : '';

    return {
      blob,
      contentType: 'image/jpeg',
      sizeBytes: blob.size,
      width: target.width,
      height: target.height,
      originalWidth: decoded.width,
      originalHeight: decoded.height,
      previewUrl,
      metadata,
    };
  } finally {
    decoded.cleanup?.();
  }
}
