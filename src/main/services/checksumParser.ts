import path from 'node:path';

const HEX64_RE = /^[0-9a-f]{64}$/i;

function extractBasename(rawPath: string): string {
  const trimmed = rawPath.trim().replace(/^["']|["']$/g, '');
  const normalized = trimmed.replace(/\\/g, '/');
  return path.posix.basename(normalized).toLowerCase();
}

interface ParsedEntry {
  hash: string;
  filename: string | null;
}

function parsePowerShellBlocks(text: string): ParsedEntry[] | null {
  if (!/^\s*Algorithm\s*:/im.test(text) && !/^\s*Hash\s*:/im.test(text)) {
    return null;
  }

  const blocks = text
    .split(/\r?\n\s*\r?\n+/)
    .map((b) => b.trim())
    .filter(Boolean);

  const entries: ParsedEntry[] = [];
  for (const block of blocks) {
    let algorithm: string | null = null;
    let hash: string | null = null;
    let filePath: string | null = null;

    for (const line of block.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z]+)\s*:\s*(.+?)\s*$/);
      if (!m) continue;
      const key = m[1]!.toLowerCase();
      const val = m[2]!.trim();
      if (key === 'algorithm') algorithm = val.toUpperCase();
      else if (key === 'hash') hash = val;
      else if (key === 'path') filePath = val;
    }

    if (algorithm && algorithm !== 'SHA256' && algorithm !== 'SHA2-256') {
      throw new Error(`Unsupported checksum algorithm "${algorithm}" (expected SHA256).`);
    }
    if (hash) {
      if (!HEX64_RE.test(hash)) {
        throw new Error(`Malformed SHA-256 hash in PowerShell checksum block: "${hash}".`);
      }
      entries.push({
        hash: hash.toLowerCase(),
        filename: filePath ? extractBasename(filePath) : null,
      });
    }
  }

  return entries.length > 0 ? entries : null;
}

/**
 * Parses a SHA-256 checksum response supporting:
 * - PowerShell Get-FileHash Format-List blocks (used by Deno Windows releases)
 * - GNU sha256sum lines (`<hash>  <filename>` or `<hash> *<filename>`)
 * - BSD sha256 lines (`SHA256 (<filename>) = <hash>`)
 * - Bare 64-character hex checksums (used by gyan.dev FFmpeg releases)
 */
export function parseSha256Checksum(rawText: string, expectedFilename?: string): string {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('Checksum response is empty.');
  }

  const psEntries = parsePowerShellBlocks(trimmed);
  const entries: ParsedEntry[] = psEntries ?? [];

  if (!psEntries) {
    const lines = trimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith('#'));

    for (const line of lines) {
      // BSD-style: SHA256 (filename) = <64-hex>
      const bsd = line.match(/^SHA(?:2-?)?256\s*\(([^)]+)\)\s*=\s*([0-9a-fA-F]{64})\s*$/);
      if (bsd) {
        entries.push({
          filename: extractBasename(bsd[1]!),
          hash: bsd[2]!.toLowerCase(),
        });
        continue;
      }

      // GNU-style: <64-hex> [*]<filename>
      const gnu = line.match(/^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$/);
      if (gnu) {
        entries.push({
          hash: gnu[1]!.toLowerCase(),
          filename: extractBasename(gnu[2]!),
        });
        continue;
      }

      // Bare 64-char hex checksum
      if (HEX64_RE.test(line)) {
        entries.push({
          hash: line.toLowerCase(),
          filename: null,
        });
        continue;
      }

      // Line is non-empty and unrecognized
      throw new Error(`Unrecognized SHA-256 checksum line format: "${line.slice(0, 80)}".`);
    }
  }

  if (entries.length === 0) {
    throw new Error('No valid SHA-256 checksum entries found in response.');
  }

  const targetName = expectedFilename ? extractBasename(expectedFilename) : null;
  const hasAnyFilenames = entries.some((e) => e.filename !== null);

  if (targetName && hasAnyFilenames) {
    const matching = entries.filter((e) => e.filename === targetName);
    if (matching.length === 0) {
      throw new Error(`Checksum file does not contain an entry for "${expectedFilename}".`);
    }
    const uniqueHashes = new Set(matching.map((m) => m.hash));
    if (uniqueHashes.size > 1) {
      throw new Error(`Ambiguous checksums: multiple different hashes found for "${expectedFilename}".`);
    }
    return matching[0]!.hash;
  }

  const uniqueAll = new Set(entries.map((e) => e.hash));
  if (uniqueAll.size > 1) {
    throw new Error('Ambiguous checksum response: multiple different SHA-256 hashes without filename match.');
  }

  return entries[0]!.hash;
}
