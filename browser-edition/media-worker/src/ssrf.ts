import dns from 'node:dns/promises';

export function isBlockedIpAddress(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!ip) return true;
  if (ip.startsWith('::ffff:')) {
    return isBlockedIpAddress(ip.slice(7));
  }

  const ipv4Parts = ip.split('.');
  if (ipv4Parts.length === 4 && ipv4Parts.every((p) => /^\d+$/.test(p))) {
    const octets = ipv4Parts.map(Number);
    if (octets.some((n) => n < 0 || n > 255)) return true;
    const a = octets[0] ?? 0;
    const b = octets[1] ?? 0;
    const c = octets[2] ?? 0;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 192 && b === 0 && c === 0) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a >= 224) return true;
    return false;
  }

  if (ip.includes(':')) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true;
    if (/^fe[89ab]/.test(ip)) return true;
    if (ip.startsWith('ff')) return true;
    return false;
  }

  return false;
}

export async function assertSafePublicUrlWithDns(
  rawUrl: string,
  resolveFn: (hostname: string) => Promise<Array<{ address: string }>> = (h) =>
    dns.lookup(h, { all: true }),
  maxRedirects = 5,
): Promise<{ safeUrl: string; resolvedAddresses: string[] }> {
  let current = rawUrl.trim();
  const visited = new Set<string>();

  for (let hop = 0; hop <= maxRedirects; hop++) {
    let parsed: URL;
    try {
      parsed = new URL(current);
    } catch {
      throw new Error('Invalid URL format.');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Only http:// and https:// URLs are supported.');
    }
    if (parsed.username || parsed.password) {
      throw new Error('URLs with embedded credentials are blocked.');
    }

    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      isBlockedIpAddress(host)
    ) {
      throw new Error(`SSRF blocked: private or internal host (${host}).`);
    }

    const records = await resolveFn(host);
    if (!records || records.length === 0) {
      throw new Error(`DNS resolution failed for host (${host}).`);
    }
    for (const rec of records) {
      if (isBlockedIpAddress(rec.address)) {
        throw new Error(`SSRF blocked: host (${host}) resolved to private IP (${rec.address}).`);
      }
    }

    // Re-check redirect targets without following them blindly
    if (visited.has(parsed.toString())) {
      throw new Error('Redirect loop detected.');
    }
    visited.add(parsed.toString());

    return {
      safeUrl: parsed.toString(),
      resolvedAddresses: records.map((r) => r.address),
    };
  }

  throw new Error('Too many redirects.');
}
