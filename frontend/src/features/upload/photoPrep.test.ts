import { describe, expect, it, vi } from 'vitest';
import {
  MAX_PHOTO_EDGE,
  computeBoundedDimensions,
  extractPhotoExifMetadata,
  parseExifWithGpsFallback,
  preparePhotoForUpload,
} from './photoPrep';

function makeMockCanvas(blobBytes = 'compressed-jpeg-bytes') {
  const drawImage = vi.fn();
  const toBlob = vi.fn((cb: BlobCallback, mime?: string) => {
    cb(new Blob([blobBytes], { type: mime ?? 'image/jpeg' }));
  });

  const canvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => ({ drawImage })),
    toBlob,
  } as unknown as HTMLCanvasElement;

  return { canvas, drawImage, toBlob };
}

describe('photoPrep utilities', () => {
  it('computeBoundedDimensions clamps landscape and portrait photos to 1600px max edge without upscaling', () => {
    // 4032x3024 iPhone landscape -> 1600x1200
    expect(computeBoundedDimensions(4032, 3024, MAX_PHOTO_EDGE)).toEqual({
      width: 1600,
      height: 1200,
    });

    // 3000x4000 portrait -> 1200x1600
    expect(computeBoundedDimensions(3000, 4000, MAX_PHOTO_EDGE)).toEqual({
      width: 1200,
      height: 1600,
    });

    // Smaller image 1000x750 is NOT upscaled
    expect(computeBoundedDimensions(1000, 750, MAX_PHOTO_EDGE)).toEqual({
      width: 1000,
      height: 750,
    });
  });

  it('extracts DateTimeOriginal and GPS coordinates from EXIF before canvas compression', async () => {
    const file = new File(['raw-iphone-photo'], 'snook.jpg', { type: 'image/jpeg' });
    const callOrder: string[] = [];

    const exifParser = vi.fn(async () => {
      callOrder.push('exif');
      return {
        DateTimeOriginal: new Date('2026-04-10T14:22:00.000Z'),
        latitude: 26.5628537,
        longitude: -81.9495331,
      };
    });

    const { canvas, drawImage, toBlob } = makeMockCanvas();
    const imageDecoder = vi.fn(async () => {
      callOrder.push('decode');
      return {
        width: 4032,
        height: 3024,
        source: {} as CanvasImageSource,
        cleanup: vi.fn(),
      };
    });

    const originalCreateObjectURL = URL.createObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:preview-1');

    try {
      const prepared = await preparePhotoForUpload(file, {
        exifParser,
        imageDecoder,
        canvasFactory: () => canvas,
      });

      expect(callOrder).toEqual(['exif', 'decode']);
      expect(prepared.metadata).toEqual({
        observedAt: '2026-04-10T14:22:00.000Z',
        hasExifDate: true,
        lat: 26.562854,
        lng: -81.949533,
      });
      expect(prepared.width).toBe(1600);
      expect(prepared.height).toBe(1200);
      expect(prepared.originalWidth).toBe(4032);
      expect(prepared.originalHeight).toBe(3024);
      expect(prepared.contentType).toBe('image/jpeg');
      expect(prepared.previewUrl).toBe('blob:preview-1');
      expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1600, 1200);
      expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.82);
    } finally {
      URL.createObjectURL = originalCreateObjectURL;
    }
  });

  it('gracefully handles images without EXIF metadata and defaults to current timestamp', async () => {
    const fixedNow = new Date('2026-05-01T16:00:00.000Z');
    const screenshot = new File(['png-bytes'], 'screenshot.png', { type: 'image/png' });

    const metadata = await extractPhotoExifMetadata(screenshot, {
      now: () => fixedNow,
      exifParser: vi.fn(async () => undefined),
    });

    expect(metadata).toEqual({
      observedAt: '2026-05-01T16:00:00.000Z',
      hasExifDate: false,
      lat: null,
      lng: null,
    });
  });

  it('recovers cleanly when EXIF parser throws on stripped or corrupt headers', async () => {
    const fixedNow = new Date('2026-05-02T08:30:00.000Z');
    const file = new File(['corrupt'], 'stripped.jpg', { type: 'image/jpeg' });

    const metadata = await extractPhotoExifMetadata(file, {
      now: () => fixedNow,
      exifParser: vi.fn(async () => {
        throw new Error('Unsupported EXIF block');
      }),
    });

    expect(metadata).toEqual({
      observedAt: '2026-05-02T08:30:00.000Z',
      hasExifDate: false,
      lat: null,
      lng: null,
    });
  });

  it('extracts both DateTimeOriginal and GPS lat/lng from a real JPEG via default exifr parser', async () => {
    // 2x2 JPEG with EXIF DateTimeOriginal=2026:07:15 08:30:00 and GPS=(26.5629, -81.9495)
    const sampleJpegBase64 =
      '/9j/4AAQSkZJRgABAQAAAQABAAD/4QDaRXhpZgAATU0AKgAAAAgAAwEyAAIAAAAUAAAAModpAAQAAAABAAAARoglAAQAAAABAAAAbAAAAAAyMDI2OjA3OjE1IDA4OjMwOjAwAAABkAMAAgAAABQAAABYAAAAADIwMjY6MDc6MTUgMDg6MzA6MDAAAAQAAQACAAAAAk4AAAAAAgAFAAAAAwAAAKIAAwACAAAAAlcAAAAABAAFAAAAAwAAALoAAAAAAAAAGgAAAAEAAAAhAAAAAQAABIkAAAAZAAAAUQAAAAEAAAA4AAAAAQAAASMAAAAF/9sAQwAGBAUGBQQGBgUGBwcGCAoQCgoJCQoUDg8MEBcUGBgXFBYWGh0lHxobIxwWFiAsICMmJykqKRkfLTAtKDAlKCko/9sAQwEHBwcKCAoTCgoTKBoWGigoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgo/8AAEQgAAgACAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/aAAwDAQACEQMRAD8A5Kiiivpj4Y//2Q==';
    const bytes = Uint8Array.from(atob(sampleJpegBase64), (c) => c.charCodeAt(0));
    const jpegBlob = new Blob([bytes], { type: 'image/jpeg' });

    const metadata = await extractPhotoExifMetadata(jpegBlob);
    expect(metadata.hasExifDate).toBe(true);
    expect(metadata.lat).toBeCloseTo(26.5629, 4);
    expect(metadata.lng).toBeCloseTo(-81.9495, 4);
  });

  it('falls back to exifr.gps() when parse() omits valid GPS coordinates', async () => {
    const file = new File(['photo'], 'snook.jpg', { type: 'image/jpeg' });
    const parseFn = vi.fn(async () => ({
      DateTimeOriginal: new Date('2026-07-20T12:00:00.000Z'),
    }));
    const gpsFn = vi.fn(async () => ({
      latitude: 26.4491234,
      longitude: -82.0684567,
    }));

    const metadata = await extractPhotoExifMetadata(file, {
      exifParser: (blob) => parseExifWithGpsFallback(blob, parseFn, gpsFn),
    });

    expect(parseFn).toHaveBeenCalledTimes(1);
    expect(gpsFn).toHaveBeenCalledTimes(1);
    expect(metadata).toEqual({
      observedAt: '2026-07-20T12:00:00.000Z',
      hasExifDate: true,
      lat: 26.449123,
      lng: -82.068457,
    });
  });

  it('recovers gracefully when both parse() and gps() throw', async () => {
    const fixedNow = new Date('2026-07-21T09:00:00.000Z');
    const file = new File(['broken'], 'broken.jpg', { type: 'image/jpeg' });
    const parseFn = vi.fn(async () => {
      throw new Error('parse failed');
    });
    const gpsFn = vi.fn(async () => {
      throw new Error('gps failed');
    });

    const metadata = await extractPhotoExifMetadata(file, {
      now: () => fixedNow,
      exifParser: (blob) => parseExifWithGpsFallback(blob, parseFn, gpsFn),
    });

    expect(metadata).toEqual({
      observedAt: '2026-07-21T09:00:00.000Z',
      hasExifDate: false,
      lat: null,
      lng: null,
    });
  });
});
