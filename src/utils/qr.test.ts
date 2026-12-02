import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildTableQrUrl,
  generateNonGuessableQrToken,
  isPrivateAiStudioDevOrigin,
  QR_TOKEN_ALPHABET,
  renderQrCodeDataUrl,
  resolvePublicQrOrigin,
} from './qr.ts';

test('generateNonGuessableQrToken creates unique high-entropy tokens within Firestore bounds', () => {
  const tokens = new Set<string>();
  for (let i = 0; i < 100; i += 1) {
    const token = generateNonGuessableQrToken();
    assert.equal(token.length, 24);
    for (const ch of token) {
      assert.ok(QR_TOKEN_ALPHABET.includes(ch), `Unexpected character ${ch}`);
    }
    tokens.add(token);
  }
  assert.equal(tokens.size, 100);
});

test('buildTableQrUrl formats encoded table links and rejects weak tokens', () => {
  const token = generateNonGuessableQrToken(24);
  const url = buildTableQrUrl('https://bhatti.example.com/', 'rest_123', token);
  assert.equal(url, `https://bhatti.example.com/?r=rest_123&t=${token}`);

  assert.throws(() => buildTableQrUrl('https://bhatti.example.com', 'rest_123', 'short'), /at least 8/);
  assert.throws(() => buildTableQrUrl('', 'rest_123', token), /Origin URL/);
});

test('resolvePublicQrOrigin maps private ais-dev preview URLs to shared ais-pre URLs and honors custom domains', () => {
  const devOrigin = 'https://ais-dev-zeelp5x73mszmv2e46smzz-47752168152.asia-east1.run.app';
  assert.equal(isPrivateAiStudioDevOrigin(devOrigin), true);
  assert.equal(
    resolvePublicQrOrigin(devOrigin),
    'https://ais-pre-zeelp5x73mszmv2e46smzz-47752168152.asia-east1.run.app',
  );
  assert.equal(
    resolvePublicQrOrigin(devOrigin, 'https://menu.bhattihearth.com/'),
    'https://menu.bhattihearth.com',
  );
  assert.equal(isPrivateAiStudioDevOrigin('https://menu.bhattihearth.com'), false);
  assert.throws(() => resolvePublicQrOrigin(devOrigin, 'not-a-url'), /must start with https/);
});

test('renderQrCodeDataUrl generates a scannable PNG data URI', async () => {
  const token = generateNonGuessableQrToken(24);
  const url = buildTableQrUrl('https://bhatti.example.com', 'rest_123', token);
  const dataUrl = await renderQrCodeDataUrl(url, 200);
  assert.ok(dataUrl.startsWith('data:image/png;base64,'));
  assert.ok(dataUrl.length > 200);
});
