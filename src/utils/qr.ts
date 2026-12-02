import QRCode from 'qrcode';

export const QR_TOKEN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
export const DEFAULT_QR_TOKEN_LENGTH = 24;

/**
 * Generates a cryptographically random, URL-safe, non-guessable QR token
 * using rejection sampling over `crypto.getRandomValues` to eliminate modulo bias.
 */
export function generateNonGuessableQrToken(length = DEFAULT_QR_TOKEN_LENGTH): string {
  const targetLength = Math.max(16, Math.min(64, Math.trunc(length)));
  if (typeof globalThis.crypto?.getRandomValues !== 'function') {
    throw new Error('Cryptographic random generator is unavailable in this environment.');
  }

  const alphabetLen = QR_TOKEN_ALPHABET.length;
  const maxValidByte = 256 - (256 % alphabetLen);
  const chars: string[] = [];
  const buf = new Uint8Array(targetLength * 2);

  while (chars.length < targetLength) {
    globalThis.crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length && chars.length < targetLength; i += 1) {
      const byte = buf[i];
      if (byte < maxValidByte) {
        chars.push(QR_TOKEN_ALPHABET[byte % alphabetLen]);
      }
    }
  }

  return chars.join('');
}

/**
 * Detects whether an origin is a private AI Studio developer preview URL (`ais-dev-*`),
 * which Google blocks with HTTP 403 for external customer devices.
 */
export function isPrivateAiStudioDevOrigin(origin: string): boolean {
  return /^https:\/\/ais-dev-[^/]+$/i.test(origin.trim().replace(/\/+$/, ''));
}

/**
 * Resolves the public origin to embed inside scannable table QR codes:
 * - Uses an explicit custom public origin (e.g., deployed domain or Cloud Run URL) when provided.
 * - Maps private `ais-dev-*` developer URLs to their `ais-pre-*` Shared App URL automatically.
 */
export function resolvePublicQrOrigin(currentOrigin: string, customOrigin?: string): string {
  const override = (customOrigin || '').trim().replace(/\/+$/, '');
  if (override) {
    if (!/^https?:\/\/[^/\s]+/i.test(override)) {
      throw new Error('Public QR Base URL must start with https:// or http://');
    }
    return override;
  }

  const cleanCurrent = currentOrigin.trim().replace(/\/+$/, '');
  const devMatch = cleanCurrent.match(/^https:\/\/ais-dev-([^/]+)$/i);
  if (devMatch) {
    return `https://ais-pre-${devMatch[1]}`;
  }
  return cleanCurrent;
}

/**
 * Builds the public table self-ordering URL from a restaurant ID and non-guessable QR token.
 */
export function buildTableQrUrl(origin: string, restaurantId: string, qrToken: string): string {
  const cleanOrigin = origin.trim().replace(/\/+$/, '');
  const cleanRestaurantId = restaurantId.trim();
  const cleanToken = qrToken.trim();

  if (!cleanOrigin) {
    throw new Error('Origin URL is required to build a table QR link.');
  }
  if (!cleanRestaurantId) {
    throw new Error('Restaurant ID is required to build a table QR link.');
  }
  if (cleanToken.length < 8) {
    throw new Error('QR token must be at least 8 characters long.');
  }

  return `${cleanOrigin}/?r=${encodeURIComponent(cleanRestaurantId)}&t=${encodeURIComponent(cleanToken)}`;
}

/**
 * Renders a scannable PNG data URL for a table's QR ordering link.
 */
export async function renderQrCodeDataUrl(url: string, width = 240): Promise<string> {
  return QRCode.toDataURL(url, {
    width,
    margin: 1,
    errorCorrectionLevel: 'M',
  });
}

export interface GeneratedTableQr {
  tableId: string;
  tableLabel: string;
  url: string;
  dataUrl: string;
}

export async function generateTableQrAsset(params: {
  origin: string;
  restaurantId: string;
  tableId: string;
  tableLabel: string;
  qrToken: string;
  width?: number;
}): Promise<GeneratedTableQr> {
  const url = buildTableQrUrl(params.origin, params.restaurantId, params.qrToken);
  const dataUrl = await renderQrCodeDataUrl(url, params.width ?? 240);
  return {
    tableId: params.tableId,
    tableLabel: params.tableLabel,
    url,
    dataUrl,
  };
}

export function downloadTableQrPng(tableLabel: string, dataUrl: string): void {
  const safeSlug = tableLabel
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = `${safeSlug || 'table'}-qr-menu.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
