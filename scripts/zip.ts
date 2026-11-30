// Reading Office files (.docx/.xlsx/.pptx are ZIP archives of XML) - only what we need, with hard limits: a "zip
// bomb" (a few KB that inflate to gigabytes) or a huge archive is refused instead of exhausting memory.
import { inflateRawSync } from 'node:zlib';
/** A file that cannot be read as a ZIP archive (an .xlsx is one). */
export class DocumentError extends Error {}

export interface ZipLimits {
  maxEntries: number;
  /** Largest inflated size of one entry, and of all entries read together. */
  maxEntryBytes: number;
  maxTotalBytes: number;
}

export const ZIP_LIMITS: ZipLimits = { maxEntries: 5000, maxEntryBytes: 64 * 1024 * 1024, maxTotalBytes: 256 * 1024 * 1024 };

interface Entry {
  name: string;
  method: number;
  compressed: number;
  size: number;
  offset: number;
}

export class ZipReader {
  private readonly entries = new Map<string, Entry>();
  private inflated = 0;

  constructor(
    private readonly buf: Buffer,
    private readonly limits: ZipLimits = ZIP_LIMITS,
  ) {
    // the end-of-central-directory record is in the last 64 KB
    const min = Math.max(0, buf.length - 65_557);
    let eocd = -1;
    for (let i = buf.length - 22; i >= min; i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new DocumentError('is damaged (its archive structure is missing).');
    const count = buf.readUInt16LE(eocd + 10);
    let p = buf.readUInt32LE(eocd + 16);
    if (count === 0xffff || p === 0xffffffff) throw new DocumentError('is too large to read (a ZIP64 archive).');
    if (count > limits.maxEntries) throw new DocumentError(`has too many parts (${count}) to be a normal document.`);
    for (let i = 0; i < count; i++) {
      if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new DocumentError('is damaged (its file list is broken).');
      const method = buf.readUInt16LE(p + 10);
      const compressed = buf.readUInt32LE(p + 20);
      const size = buf.readUInt32LE(p + 24);
      const nameLen = buf.readUInt16LE(p + 28);
      const extraLen = buf.readUInt16LE(p + 30);
      const commentLen = buf.readUInt16LE(p + 32);
      const offset = buf.readUInt32LE(p + 42);
      if (p + 46 + nameLen > buf.length) throw new DocumentError('is damaged (its file list is broken).');
      const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8').replace(/\\/g, '/');
      this.entries.set(name, { name, method, compressed, size, offset });
      p += 46 + nameLen + extraLen + commentLen;
    }
  }

  names(): string[] {
    return [...this.entries.keys()];
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  /** The entry's bytes, inflated within the limits; null if it isn't in the archive. */
  read(name: string): Buffer | null {
    const e = this.entries.get(name);
    if (!e) return null;
    const room = Math.min(this.limits.maxEntryBytes, this.limits.maxTotalBytes - this.inflated);
    // the declared size can lie; inflation itself is capped too
    if (e.size > room) throw new DocumentError(`has a part (${name}) that is too large to read.`);
    const b = this.buf;
    if (e.offset + 30 > b.length || b.readUInt32LE(e.offset) !== 0x04034b50) throw new DocumentError(`is damaged (part ${name} is broken).`);
    const start = e.offset + 30 + b.readUInt16LE(e.offset + 26) + b.readUInt16LE(e.offset + 28);
    // a cut-off file: its data would be read short (a stored part silently, as part of its text)
    if (start + e.compressed > b.length) throw new DocumentError(`is damaged (part ${name} is cut off).`);
    const data = b.subarray(start, start + e.compressed);
    let out: Buffer;
    if (e.method === 0) out = Buffer.from(data);
    else if (e.method === 8) {
      try {
        out = inflateRawSync(data, { maxOutputLength: Math.max(1, room) });
      } catch (err) {
        if ((err as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw new DocumentError(`has a part (${name}) that expands to more than can be read safely.`);
        throw new DocumentError(`is damaged (part ${name} can't be unpacked).`);
      }
    } else throw new DocumentError(`uses a compression this app can't read (part ${name}).`);
    this.inflated += out.length;
    return out;
  }

  text(name: string): string | null {
    return this.read(name)?.toString('utf8') ?? null;
  }
}
