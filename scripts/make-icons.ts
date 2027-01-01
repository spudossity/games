// One-off generator for the committed PNG icons in hub/public/icons (no dependencies).
// Run: npx tsx scripts/make-icons.ts
import { crc32, deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BG = [0x1f, 0x3a, 0x5f];
const FG = [0xff, 0xff, 0xff];

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** Navy square with a white 3x3 grid glyph inside the central 60% (inside the maskable safe zone). */
export function png(size: number): Buffer {
  const rows: Buffer[] = [];
  const lo = Math.round(size * 0.2);
  const hi = size - lo;
  const cell = (hi - lo) / 3;
  const line = Math.max(2, Math.round(size / 64));
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 3);
    for (let x = 0; x < size; x++) {
      let on = false;
      if (x >= lo && x < hi && y >= lo && y < hi) {
        const dx = (x - lo) % cell;
        const dy = (y - lo) % cell;
        const edge = x - lo < line || hi - x <= line || y - lo < line || hi - y <= line;
        on = edge || dx < line || dy < line;
      }
      const c = on ? FG : BG;
      row[1 + x * 3] = c[0]!;
      row[2 + x * 3] = c[1]!;
      row[3 + x * 3] = c[2]!;
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "hub", "public", "icons");
  for (const [name, size] of [
    ["icon-192.png", 192],
    ["icon-512.png", 512],
    ["icon-maskable-512.png", 512],
    ["apple-touch-icon.png", 180],
  ] as const) {
    writeFileSync(path.join(dir, name), png(size));
  }
}
