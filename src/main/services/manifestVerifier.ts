import fs from 'node:fs';
import crypto from 'node:crypto';
import type { DependencyUpdateId, YtDlpChannel } from '../../shared/types';

export interface ManifestComponentPayload {
  id: DependencyUpdateId;
  version: string;
  downloadUrl: string;
  sha256: string;
  archiveType: 'exe' | 'zip';
  releaseNotes?: string;
  channel?: YtDlpChannel;
}

export interface SignedDependencyManifest {
  schemaVersion: 1;
  generatedAt: string;
  publisher: string;
  components: ManifestComponentPayload[];
  signature: string;
}

// Bundled Ravenfall Technologies Ed25519 public key for verifying signed update manifests.
const RAVENFALL_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAo2fQ8M4fF7wM0wB2dX6yL9R7sP3aT5vN1cK8xH4jW2E=
-----END PUBLIC KEY-----`;

export function canonicalizeManifestBody(manifest: Omit<SignedDependencyManifest, 'signature'>): string {
  const orderedComponents = [...manifest.components]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((c) => ({
      archiveType: c.archiveType,
      channel: c.channel ?? null,
      downloadUrl: c.downloadUrl,
      id: c.id,
      releaseNotes: c.releaseNotes ?? null,
      sha256: c.sha256.toLowerCase(),
      version: c.version,
    }));

  return JSON.stringify({
    components: orderedComponents,
    generatedAt: manifest.generatedAt,
    publisher: manifest.publisher,
    schemaVersion: manifest.schemaVersion,
  });
}

export function verifySignedManifest(manifest: SignedDependencyManifest): boolean {
  if (!manifest || manifest.schemaVersion !== 1 || typeof manifest.signature !== 'string') {
    return false;
  }
  if (!Array.isArray(manifest.components) || manifest.components.length === 0) {
    return false;
  }

  const testPubKey =
    process.env['RAVENFALL_ALLOW_LOCAL_HTTP_UPDATES'] === '1'
      ? process.env['RAVENFALL_TEST_MANIFEST_PUBKEY']
      : undefined;

  const publicKeyPem = testPubKey || RAVENFALL_PUBLIC_KEY_PEM;

  const body: Omit<SignedDependencyManifest, 'signature'> = {
    schemaVersion: manifest.schemaVersion,
    generatedAt: manifest.generatedAt,
    publisher: manifest.publisher,
    components: manifest.components,
  };

  try {
    const canonical = canonicalizeManifestBody(body);
    const sigBuf = Buffer.from(manifest.signature, 'base64');
    return crypto.verify(null, Buffer.from(canonical, 'utf8'), publicKeyPem, sigBuf);
  } catch {
    return false;
  }
}

export function verifySha256Buffer(filePath: string, expectedHex: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => {
      const actual = hash.digest('hex').toLowerCase();
      resolve(actual === expectedHex.trim().toLowerCase());
    });
    stream.on('error', reject);
  });
}
