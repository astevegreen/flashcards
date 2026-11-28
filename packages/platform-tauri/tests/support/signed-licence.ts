import { webcrypto } from 'node:crypto';
import { canonicalLicenseMessage, encodeLicenseKey } from '../../../core/src/license/index.ts';

/** A freshly signed licence key and the public key (hex) that verifies it. */
export async function signedLicence(
  keyId = 'desktop-key-42',
): Promise<{ key: string; publicKeyHex: string }> {
  const pair = (await webcrypto.subtle.generateKey('Ed25519', true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const publicKeyHex = [...new Uint8Array(await webcrypto.subtle.exportKey('raw', pair.publicKey))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const payload = {
    v: 1 as const,
    product: 'flashcards-unlock-v1' as const,
    edition: 'lifetime' as const,
    keyId,
    issuedAt: 1_760_000_000_000,
  };
  const provisional = encodeLicenseKey(payload, new Uint8Array(64));
  const msg = canonicalLicenseMessage(provisional.split('.')[1] ?? '');
  const sig = new Uint8Array(
    await webcrypto.subtle.sign('Ed25519', pair.privateKey, new Uint8Array(msg).buffer),
  );
  return { key: encodeLicenseKey(payload, sig), publicKeyHex };
}
