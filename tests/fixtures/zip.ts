import { crc32, deflateRawSync } from "node:zlib";

export type ZipFixtureEntry = {
  name: string;
  text?: string;
  bytes?: Buffer | Buffer[];
  mode?: number;
  deflate?: boolean;
  localName?: string;
  declaredSize?: number;
  checksum?: number;
};

export function fixtureZip(entries: ZipFixtureEntry[]) {
  return Buffer.concat(zipChunks(entries));
}

function zipChunks(entries: ZipFixtureEntry[]) {
  const local: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  let centralSize = 0;
  for (const entry of entries) {
    const bytes = Array.isArray(entry.bytes) ? entry.bytes : [entry.bytes ?? Buffer.from(entry.text ?? "")];
    const name = Buffer.from(entry.name);
    const localName = Buffer.from(entry.localName ?? entry.name);
    const method = entry.deflate ? 8 : 0;
    const packed = entry.deflate ? [deflateRawSync(Buffer.concat(bytes))] : bytes;
    const packedSize = packed.reduce((total, chunk) => total + chunk.length, 0);
    const crc = entry.checksum ?? bytes.reduce((checksum, chunk) => crc32(chunk, checksum), 0);
    const size = entry.declaredSize ?? bytes.reduce((total, chunk) => total + chunk.length, 0);

    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x0800, 6);
    header.writeUInt16LE(method, 8);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(packedSize, 18);
    header.writeUInt32LE(size, 22);
    header.writeUInt16LE(localName.length, 26);
    local.push(header, localName, ...packed);

    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50);
    record.writeUInt16LE(0x0314, 4);
    record.writeUInt16LE(20, 6);
    record.writeUInt16LE(0x0800, 8);
    record.writeUInt16LE(method, 10);
    record.writeUInt32LE(crc, 16);
    record.writeUInt32LE(packedSize, 20);
    record.writeUInt32LE(size, 24);
    record.writeUInt16LE(name.length, 28);
    record.writeUInt32LE(((entry.mode ?? 0o100644) << 16) >>> 0, 38);
    record.writeUInt32LE(offset, 42);
    directory.push(record, name);
    offset += header.length + localName.length + packedSize;
    centralSize += record.length + name.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return [...local, ...directory, end];
}

export const exampleEntries: ZipFixtureEntry[] = [
  { name: "web/index.html", text: '<script type="module" src="./main.js"></script>', deflate: true },
  { name: "web/main.js", text: "import { run } from '../lib/run.js';\nrun();\n", deflate: true },
  { name: "lib/run.js", text: "export function run() { return 1; }\n" },
  { name: "lib/other.rb", text: "puts 'readable source'\nputs 'second line'\n" },
];

export function fixedZipStream(size: number) {
  const emptySize = fixtureZip([...exampleEntries, { name: "padding.bin" }]).length;
  const block = Buffer.alloc(1024 * 1024);
  const padding: Buffer[] = [];
  for (let remaining = size - emptySize; remaining > 0; remaining -= block.length) {
    padding.push(block.subarray(0, Math.min(remaining, block.length)));
  }
  const chunks = zipChunks([...exampleEntries, { name: "padding.bin", bytes: padding }]);
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index === chunks.length) controller.close();
      else controller.enqueue(chunks[index++]);
    },
  });
}
