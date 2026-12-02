export const MAX_LOGO_FILE_BYTES = 5 * 1024 * 1024; // 5 MB raw upload cap
export const MAX_LOGO_DATA_URL_LENGTH = 140_000; // Safe margin inside Firestore 150k rule & 1MB doc limit
export const ALLOWED_LOGO_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/svg+xml',
] as const;

export function validateLogoFileMeta(file: { type: string; size: number; name?: string }): void {
  const mime = file.type.toLowerCase();
  const isAllowedMime = (ALLOWED_LOGO_MIME_TYPES as readonly string[]).includes(mime);
  const hasAllowedExt =
    typeof file.name === 'string' && /\.(png|jpe?g|webp|gif|svg)$/i.test(file.name.trim());

  if (!isAllowedMime && !hasAllowedExt) {
    throw new Error('Please upload a PNG, JPG, WebP, GIF, or SVG logo image.');
  }
  if (file.size <= 0) {
    throw new Error('Selected logo file is empty.');
  }
  if (file.size > MAX_LOGO_FILE_BYTES) {
    throw new Error('Logo image must be smaller than 5 MB.');
  }
}

export function isValidLogoUrl(value: string): boolean {
  if (!value) return true;
  if (value.length > 150_000) return false;
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(value)) {
    return true;
  }
  if (/^https:\/\/[^\s]+$/.test(value)) {
    return true;
  }
  return false;
}

export function computeContainedDimensions(
  srcWidth: number,
  srcHeight: number,
  maxDimension: number,
): { width: number; height: number } {
  const safeW = Math.max(1, Math.round(srcWidth));
  const safeH = Math.max(1, Math.round(srcHeight));
  const longest = Math.max(safeW, safeH);
  if (longest <= maxDimension) {
    return { width: safeW, height: safeH };
  }
  const scale = maxDimension / longest;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  };
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not decode the selected image file.'));
    };
    img.src = objectUrl;
  });
}

/**
 * Resizes and rasterizes any uploaded logo image (including SVG) into a bounded
 * PNG/WebP data URL suitable for Firestore storage and fast rendering.
 */
export async function processLogoFileToDataUrl(file: File): Promise<string> {
  validateLogoFileMeta(file);
  const img = await loadImageFromFile(file);
  const srcWidth = img.naturalWidth || img.width || 192;
  const srcHeight = img.naturalHeight || img.height || 192;

  const sizesToTry = [192, 144, 112];
  for (const maxDim of sizesToTry) {
    const { width, height } = computeContainedDimensions(srcWidth, srcHeight, maxDim);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser canvas is unavailable for logo processing.');
    }
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const pngUrl = canvas.toDataURL('image/png');
    if (pngUrl.length <= MAX_LOGO_DATA_URL_LENGTH && isValidLogoUrl(pngUrl)) {
      return pngUrl;
    }

    for (const quality of [0.85, 0.72, 0.55]) {
      const webpUrl = canvas.toDataURL('image/webp', quality);
      if (webpUrl.length <= MAX_LOGO_DATA_URL_LENGTH && isValidLogoUrl(webpUrl)) {
        return webpUrl;
      }
      const jpegUrl = canvas.toDataURL('image/jpeg', quality);
      if (jpegUrl.length <= MAX_LOGO_DATA_URL_LENGTH && isValidLogoUrl(jpegUrl)) {
        return jpegUrl;
      }
    }
  }

  throw new Error('Logo image is too complex to compress under size limits. Please choose a simpler logo.');
}
