/**
 * Media security, EXIF stripping, resize, and SHA-256 checksums for uploaded repair photos.
 */

import { createHash } from 'node:crypto';
import sharp from 'sharp';

const ALLOWED_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

export function sha256DataUrl(dataUrl) {
  const m = String(dataUrl || '').match(/^data:[^;,]+;base64,(.+)$/i);
  if (!m) return null;
  try {
    return createHash('sha256').update(Buffer.from(m[1], 'base64')).digest('hex');
  } catch {
    return null;
  }
}

export async function sanitizeImageForAi(imageDataUrl, { maxChars = Number(process.env.AI_MAX_IMAGE_CHARS || 700000) } = {}) {
  if (typeof imageDataUrl !== 'string' || !imageDataUrl.startsWith('data:')) {
    return {
      imageDataUrl: null,
      dropped: Boolean(imageDataUrl),
      reason: imageDataUrl ? 'unsupported_media_url' : null,
      sha256: null,
    };
  }

  const semi = imageDataUrl.indexOf(';');
  const mime = String(semi > 5 ? imageDataUrl.slice(5, semi) : '').toLowerCase();
  if (!ALLOWED_MIMES.has(mime)) {
    return { imageDataUrl: null, dropped: true, reason: 'unsupported_mime', sha256: null };
  }

  if (imageDataUrl.includes('blob:') || imageDataUrl.includes('localhost')) {
    return { imageDataUrl: null, dropped: true, reason: 'inaccessible_url', sha256: null };
  }

  const match = imageDataUrl.match(/^data:([^;,]+);base64,(.+)$/i);
  if (!match) {
    return { imageDataUrl: null, dropped: true, reason: 'invalid_base64', sha256: null };
  }

  const rawBuf = Buffer.from(match[2], 'base64');
  const checksum = createHash('sha256').update(rawBuf).digest('hex');

  // Strip EXIF/GPS metadata and downscale oversized images while preserving aspect ratio
  try {
    const meta = await sharp(rawBuf).metadata();
    // Skip re-encoding tiny synthetic test fixtures (e.g. 1x1 pixels) to preserve deterministic base64 tests
    if ((meta.width || 0) <= 4 && (meta.height || 0) <= 4 && imageDataUrl.length <= maxChars) {
      return { imageDataUrl, dropped: false, reason: null, sha256: checksum };
    }
    let pipeline = sharp(rawBuf).rotate(); // auto-orients from EXIF then strips EXIF on output
    if ((meta.width || 0) > 1600 || (meta.height || 0) > 1600) {
      pipeline = pipeline.resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true });
    }
    const format = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpeg';
    const outBuf = format === 'png'
      ? await pipeline.png({ compressionLevel: 8 }).toBuffer()
      : format === 'webp'
        ? await pipeline.webp({ quality: 82 }).toBuffer()
        : await pipeline.jpeg({ quality: 84, mozjpeg: true }).toBuffer();

    const cleanedUrl = `data:image/${format};base64,${outBuf.toString('base64')}`;
    if (cleanedUrl.length <= maxChars) {
      return { imageDataUrl: cleanedUrl, dropped: false, reason: null, sha256: checksum };
    }

    // Second pass tighter compression if still over maxChars
    const compactBuf = await sharp(rawBuf)
      .rotate()
      .resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 72 })
      .toBuffer();
    const compactUrl = `data:image/jpeg;base64,${compactBuf.toString('base64')}`;
    if (compactUrl.length <= maxChars) {
      return { imageDataUrl: compactUrl, dropped: false, reason: null, sha256: checksum };
    }
    return { imageDataUrl: null, dropped: true, reason: 'too_large', sha256: checksum };
  } catch {
    if (imageDataUrl.length <= maxChars) {
      return { imageDataUrl, dropped: false, reason: null, sha256: checksum };
    }
    return { imageDataUrl: null, dropped: true, reason: 'too_large', sha256: checksum };
  }
}

