const CFB_SIGNATURE = "d0cf11e0a1b11ae1";
const FREE_SECTOR = 0xffffffff;
const END_OF_CHAIN = 0xfffffffe;
const FAT_SECTOR = 0xfffffffd;
const DIFAT_SECTOR = 0xfffffffc;
const DIRECTORY_ENTRY_SIZE = 128;
const MINI_SECTOR_SIZE = 64;
const DEFAULT_MINI_STREAM_CUTOFF = 4096;

type DirectoryEntryType = 0 | 1 | 2 | 5;

type DirectoryEntry = {
  id: number;
  name: string;
  type: DirectoryEntryType;
  leftSiblingId: number;
  rightSiblingId: number;
  childId: number;
  startSector: number;
  size: number;
  path: string[];
};

type StreamRecord = {
  entry: DirectoryEntry;
  bytes: Uint8Array;
};

type CompoundFile = {
  streams: StreamRecord[];
};

export type OutlookMsgAttachment = {
  filename: string;
  mimeType: string;
  bytes: Uint8Array;
  embeddedMessage?: OutlookMsgExtraction;
};

export type OutlookMsgExtraction = {
  subject: string | null;
  from: string | null;
  to: string | null;
  cc: string | null;
  date: string | null;
  bodyText: string;
  attachments: OutlookMsgAttachment[];
};

type AttachmentBuildState = {
  filename?: string | null;
  mimeType?: string | null;
  data?: Uint8Array;
  embeddedRootPath?: string[];
};

const MAX_EMBEDDED_MSG_DEPTH = 5;

export function extractOutlookMsg(bytes: Uint8Array): OutlookMsgExtraction {
  const compound = parseCompoundFile(bytes);
  return extractOutlookMsgFromStreams(compound.streams, [], 0);
}

function extractOutlookMsgFromStreams(
  streams: StreamRecord[],
  rootPath: string[] = [],
  depth: number
): OutlookMsgExtraction {
  const scopedStreams = scopedMsgStreams(streams, rootPath);
  const streamByPath = new Map(
    scopedStreams.map((stream) => [stream.entry.path.join("/").toLowerCase(), stream])
  );
  const streamByLeaf = new Map<string, StreamRecord[]>();
  for (const stream of scopedStreams) {
    const leaf = stream.entry.name.toLowerCase();
    const bucket = streamByLeaf.get(leaf) ?? [];
    bucket.push(stream);
    streamByLeaf.set(leaf, bucket);
  }

  const subject =
    readFirstMsgString(streamByLeaf, "0037") ??
    readFirstMsgString(streamByLeaf, "0e1d") ??
    readFirstMsgString(streamByLeaf, "0070");
  const from =
    readFirstMsgString(streamByLeaf, "0c1a") ??
    readFirstMsgString(streamByLeaf, "0042") ??
    readFirstMsgString(streamByLeaf, "0c1f") ??
    readFirstMsgString(streamByLeaf, "5d01") ??
    readFirstMsgString(streamByLeaf, "5d02");
  const to = readFirstMsgString(streamByLeaf, "0e04");
  const cc = readFirstMsgString(streamByLeaf, "0e03");
  const date = readFirstMsgFileTime(streamByLeaf, "0e06");
  const plainBody = readFirstMsgString(streamByLeaf, "1000");
  const htmlBody =
    readFirstMsgString(streamByLeaf, "1013") ??
    readFirstMsgBinaryText(streamByLeaf, "1013");
  const rtfBody = readFirstCompressedRtf(streamByLeaf, "1009");
  const bodyText = (plainBody?.trim() || htmlToText(htmlBody ?? "") || rtfToText(rtfBody ?? "")).trim();
  const attachments = extractAttachments(scopedStreams, streamByPath, depth);

  return {
    subject,
    from,
    to,
    cc,
    date,
    bodyText,
    attachments,
  };
}

function scopedMsgStreams(streams: StreamRecord[], rootPath: string[]): StreamRecord[] {
  if (rootPath.length === 0) return streams;
  return streams.flatMap((stream) => {
    if (!pathStartsWith(stream.entry.path, rootPath)) return [];
    const relativePath = stream.entry.path.slice(rootPath.length);
    if (relativePath.length === 0) return [];
    return [
      {
        entry: {
          ...stream.entry,
          path: relativePath,
        },
        bytes: stream.bytes,
      },
    ];
  });
}

function pathStartsWith(pathParts: string[], prefix: string[]): boolean {
  if (pathParts.length < prefix.length) return false;
  return prefix.every(
    (part, index) => pathParts[index]?.toLowerCase() === part.toLowerCase()
  );
}

function parseCompoundFile(bytes: Uint8Array): CompoundFile {
  if (Buffer.from(bytes.subarray(0, 8)).toString("hex") !== CFB_SIGNATURE) {
    throw new Error("Outlook MSG file is not an OLE compound document.");
  }

  const view = dataView(bytes);
  const sectorSize = 1 << view.getUint16(30, true);
  const miniSectorSize = 1 << view.getUint16(32, true);
  if (sectorSize < 512 || miniSectorSize !== MINI_SECTOR_SIZE) {
    throw new Error("Unsupported Outlook MSG compound file sector size.");
  }

  const fatSectorCount = view.getUint32(44, true);
  const firstDirectorySector = view.getUint32(48, true);
  const miniStreamCutoff = view.getUint32(56, true) || DEFAULT_MINI_STREAM_CUTOFF;
  const firstMiniFatSector = view.getUint32(60, true);
  const miniFatSectorCount = view.getUint32(64, true);
  const firstDifatSector = view.getUint32(68, true);
  const difatSectorCount = view.getUint32(72, true);
  const difat = readDifat({
    bytes,
    view,
    sectorSize,
    fatSectorCount,
    firstDifatSector,
    difatSectorCount,
  });
  const fat = readFat({ bytes, sectorSize, difat });
  const readRegularStream = (startSector: number, size?: number) =>
    readSectorChain({ bytes, sectorSize, fat, startSector, size });
  const directoryBytes = readRegularStream(firstDirectorySector);
  const directory = parseDirectory(directoryBytes);
  const root = directory.find((entry) => entry.type === 5);
  if (!root) throw new Error("Outlook MSG compound file has no root storage.");

  assignDirectoryPaths(directory, root.childId);
  const rootMiniStream = root.size > 0 ? readRegularStream(root.startSector, root.size) : new Uint8Array();
  const miniFat =
    firstMiniFatSector !== END_OF_CHAIN && miniFatSectorCount > 0
      ? uint32Array(readRegularStream(firstMiniFatSector, miniFatSectorCount * sectorSize))
      : [];
  const streams: StreamRecord[] = [];

  for (const entry of directory) {
    if (entry.type !== 2 || entry.name.length === 0 || entry.size <= 0) continue;
    const useMiniStream = entry.size < miniStreamCutoff;
    streams.push({
      entry,
      bytes: useMiniStream
        ? readMiniSectorChain({
            miniStream: rootMiniStream,
            miniFat,
            startSector: entry.startSector,
            size: entry.size,
          })
        : readRegularStream(entry.startSector, entry.size),
    });
  }

  return { streams };
}

function readDifat(input: {
  bytes: Uint8Array;
  view: DataView;
  sectorSize: number;
  fatSectorCount: number;
  firstDifatSector: number;
  difatSectorCount: number;
}): number[] {
  const difat: number[] = [];
  for (let offset = 76; offset < 512; offset += 4) {
    const sector = input.view.getUint32(offset, true);
    if (sector !== FREE_SECTOR) difat.push(sector);
  }

  let nextDifat = input.firstDifatSector;
  for (
    let index = 0;
    index < input.difatSectorCount && nextDifat !== END_OF_CHAIN && nextDifat !== FREE_SECTOR;
    index += 1
  ) {
    const sectorBytes = readSector(input.bytes, input.sectorSize, nextDifat);
    const sectorView = dataView(sectorBytes);
    const entriesPerDifat = input.sectorSize / 4 - 1;
    for (let entryIndex = 0; entryIndex < entriesPerDifat; entryIndex += 1) {
      const sector = sectorView.getUint32(entryIndex * 4, true);
      if (sector !== FREE_SECTOR) difat.push(sector);
    }
    nextDifat = sectorView.getUint32(entriesPerDifat * 4, true);
  }

  return difat.slice(0, input.fatSectorCount);
}

function readFat(input: {
  bytes: Uint8Array;
  sectorSize: number;
  difat: number[];
}): number[] {
  const fat: number[] = [];
  for (const sector of input.difat) {
    if (sector === FREE_SECTOR || sector === END_OF_CHAIN || sector === FAT_SECTOR || sector === DIFAT_SECTOR) {
      continue;
    }
    fat.push(...uint32Array(readSector(input.bytes, input.sectorSize, sector)));
  }
  return fat;
}

function readSectorChain(input: {
  bytes: Uint8Array;
  sectorSize: number;
  fat: number[];
  startSector: number;
  size?: number;
}): Uint8Array {
  if (input.startSector === END_OF_CHAIN || input.startSector === FREE_SECTOR) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  const seen = new Set<number>();
  let sector = input.startSector;

  while (sector !== END_OF_CHAIN && sector !== FREE_SECTOR) {
    if (seen.has(sector)) break;
    seen.add(sector);
    chunks.push(readSector(input.bytes, input.sectorSize, sector));
    const next = input.fat[sector];
    if (next == null) break;
    sector = next;
  }

  return concatChunks(chunks, input.size);
}

function readMiniSectorChain(input: {
  miniStream: Uint8Array;
  miniFat: number[];
  startSector: number;
  size: number;
}): Uint8Array {
  if (input.startSector === END_OF_CHAIN || input.startSector === FREE_SECTOR) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  const seen = new Set<number>();
  let sector = input.startSector;

  while (sector !== END_OF_CHAIN && sector !== FREE_SECTOR) {
    if (seen.has(sector)) break;
    seen.add(sector);
    const start = sector * MINI_SECTOR_SIZE;
    const end = start + MINI_SECTOR_SIZE;
    if (end > input.miniStream.byteLength) break;
    chunks.push(input.miniStream.subarray(start, end));
    const next = input.miniFat[sector];
    if (next == null) break;
    sector = next;
  }

  return concatChunks(chunks, input.size);
}

function parseDirectory(bytes: Uint8Array): DirectoryEntry[] {
  const entries: DirectoryEntry[] = [];
  const view = dataView(bytes);
  for (let offset = 0; offset + DIRECTORY_ENTRY_SIZE <= bytes.byteLength; offset += DIRECTORY_ENTRY_SIZE) {
    const nameLength = view.getUint16(offset + 64, true);
    const rawNameBytes = Math.max(0, Math.min(64, nameLength > 1 ? nameLength - 2 : 0));
    const name = Buffer.from(bytes.subarray(offset, offset + rawNameBytes)).toString("utf16le");
    const type = view.getUint8(offset + 66) as DirectoryEntryType;
    const size =
      typeof view.getBigUint64 === "function"
        ? Number(view.getBigUint64(offset + 120, true))
        : view.getUint32(offset + 120, true);
    entries.push({
      id: entries.length,
      name,
      type,
      leftSiblingId: view.getUint32(offset + 68, true),
      rightSiblingId: view.getUint32(offset + 72, true),
      childId: view.getUint32(offset + 76, true),
      startSector: view.getUint32(offset + 116, true),
      size,
      path: name ? [name] : [],
    });
  }
  return entries;
}

function assignDirectoryPaths(
  entries: DirectoryEntry[],
  childId: number,
  parentPath: string[] = []
): void {
  for (const entry of directoryTreeEntries(entries, childId)) {
    entry.path = [...parentPath, entry.name].filter(Boolean);
    if ((entry.type === 1 || entry.type === 5) && entry.childId !== FREE_SECTOR) {
      assignDirectoryPaths(entries, entry.childId, entry.path);
    }
  }
}

function directoryTreeEntries(entries: DirectoryEntry[], rootId: number): DirectoryEntry[] {
  if (rootId === FREE_SECTOR || rootId < 0 || rootId >= entries.length) return [];
  const out: DirectoryEntry[] = [];
  const visit = (id: number) => {
    if (id === FREE_SECTOR || id < 0 || id >= entries.length) return;
    const entry = entries[id]!;
    visit(entry.leftSiblingId);
    out.push(entry);
    visit(entry.rightSiblingId);
  };
  visit(rootId);
  return out;
}

function extractAttachments(
  streams: StreamRecord[],
  streamByPath: Map<string, StreamRecord>,
  depth: number
): OutlookMsgAttachment[] {
  const attachments = new Map<string, AttachmentBuildState>();

  for (const [streamPath, stream] of streamByPath.entries()) {
    const parts = streamPath.split("/");
    const attachmentRootIndex = parts.findIndex((part) => part.startsWith("__attach_version1.0_"));
    if (attachmentRootIndex < 0) continue;
    const attachmentRoot = parts.slice(0, attachmentRootIndex + 1).join("/");
    const leaf = parts.at(-1) ?? "";
    const state = attachments.get(attachmentRoot) ?? {};
    const embeddedRootIndex = parts.findIndex((part) => part === "__substg1.0_3701000d");
    if (embeddedRootIndex > attachmentRootIndex) {
      state.embeddedRootPath = parts.slice(0, embeddedRootIndex + 1);
    }

    if (msgPropertyName(leaf, "3707")) {
      state.filename = readMsgString(stream);
    } else if (!state.filename && msgPropertyName(leaf, "3704")) {
      state.filename = readMsgString(stream);
    } else if (msgPropertyName(leaf, "370e")) {
      state.mimeType = readMsgString(stream);
    } else if (msgPropertyName(leaf, "3701") && leaf.endsWith("0102")) {
      state.data = stream.bytes;
    }

    attachments.set(attachmentRoot, state);
  }

  const out: OutlookMsgAttachment[] = [];
  let fallbackIndex = 1;
  for (const state of attachments.values()) {
    if (!state.data && !state.embeddedRootPath) continue;
    let filename = state.filename?.trim() || `attachment-${fallbackIndex}`;
    fallbackIndex += 1;
    if (state.embeddedRootPath && !/\.(?:msg|eml)$/i.test(filename)) {
      filename = `${filename}.msg`;
    }
    const embeddedMessage =
      state.embeddedRootPath && depth < MAX_EMBEDDED_MSG_DEPTH
        ? extractOutlookMsgFromStreams(streams, state.embeddedRootPath, depth + 1)
        : undefined;
    out.push({
      filename,
      mimeType: state.mimeType?.trim() || (embeddedMessage ? "application/vnd.ms-outlook" : guessMimeType(filename)),
      bytes: state.data ?? new Uint8Array(),
      ...(embeddedMessage ? { embeddedMessage } : {}),
    });
  }
  return out;
}

function readFirstMsgString(streamByLeaf: Map<string, StreamRecord[]>, propertyId: string): string | null {
  for (const stream of msgPropertyStreams(streamByLeaf, propertyId)) {
    const text = readMsgString(stream);
    if (text?.trim() && isMostlyReadableText(text)) return text.trim();
  }
  return null;
}

function readFirstMsgBinaryText(streamByLeaf: Map<string, StreamRecord[]>, propertyId: string): string | null {
  for (const stream of msgPropertyStreams(streamByLeaf, propertyId)) {
    if (!stream.entry.name.toLowerCase().endsWith("0102")) continue;
    const text = decodeBinaryText(stream.bytes);
    if (text.trim() && isMostlyReadableText(text)) return text.trim();
  }
  return null;
}

function readFirstCompressedRtf(streamByLeaf: Map<string, StreamRecord[]>, propertyId: string): string | null {
  for (const stream of msgPropertyStreams(streamByLeaf, propertyId)) {
    if (!stream.entry.name.toLowerCase().endsWith("0102")) continue;
    const text = decompressCompressedRtf(stream.bytes);
    if (text.trim()) return text.trim();
  }
  return null;
}

function readFirstMsgFileTime(streamByLeaf: Map<string, StreamRecord[]>, propertyId: string): string | null {
  for (const stream of msgPropertyStreams(streamByLeaf, propertyId)) {
    if (!stream.entry.name.toLowerCase().endsWith("0040") || stream.bytes.byteLength < 8) continue;
    const view = dataView(stream.bytes);
    const low = view.getUint32(0, true);
    const high = view.getUint32(4, true);
    const fileTime = high * 2 ** 32 + low;
    if (fileTime === 0) continue;
    const unixMs = fileTime / 10_000 - 11_644_473_600_000;
    if (!Number.isFinite(unixMs)) continue;
    return new Date(unixMs).toISOString();
  }
  return null;
}

function msgPropertyStreams(streamByLeaf: Map<string, StreamRecord[]>, propertyId: string): StreamRecord[] {
  const normalized = propertyId.toLowerCase();
  return [...streamByLeaf.entries()]
    .filter(([leaf]) => msgPropertyName(leaf, normalized))
    .flatMap(([, streams]) => streams)
    .filter((stream) => stream.entry.path.length === 1);
}

function msgPropertyName(leaf: string, propertyId: string): boolean {
  return leaf.toLowerCase().startsWith(`__substg1.0_${propertyId.toLowerCase()}`);
}

function readMsgString(stream: StreamRecord): string | null {
  const leaf = stream.entry.name.toLowerCase();
  if (leaf.endsWith("001f")) return decodeUtf16(stream.bytes);
  if (leaf.endsWith("001e")) return decodeWindows1252(stream.bytes);
  if (leaf.endsWith("0102")) return decodeBinaryText(stream.bytes);
  return null;
}

function decodeUtf16(bytes: Uint8Array): string {
  return Buffer.from(trimTrailingNulls(bytes, 2)).toString("utf16le").replace(/\0+$/g, "");
}

function decodeWindows1252(bytes: Uint8Array): string {
  return new TextDecoder("windows-1252", { fatal: false })
    .decode(trimTrailingNulls(bytes, 1))
    .replace(/\0+$/g, "");
}

function decodeBinaryText(bytes: Uint8Array): string {
  const raw = trimTrailingNulls(bytes, 1);
  const utf8 = new TextDecoder("utf-8", { fatal: false }).decode(raw);
  return /<html|<body|<table|<p\b|<br\b/i.test(utf8) ? utf8 : decodeWindows1252(raw);
}

function decompressCompressedRtf(bytes: Uint8Array): string {
  if (bytes.byteLength < 16) return "";
  const view = dataView(bytes);
  const uncompressedSize = view.getUint32(4, true);
  const magic = view.getUint32(8, true);
  const payload = bytes.subarray(16);

  if (magic === 0x414c454d) return decodeWindows1252(payload.subarray(0, uncompressedSize));
  if (magic !== 0x75465a4c) return "";

  const dictionary = new Uint8Array(4096);
  const initial = Buffer.from(RTF_COMPRESSION_DICTIONARY, "ascii");
  dictionary.set(initial.subarray(0, dictionary.byteLength), 0);
  let dictionaryPosition = initial.byteLength % dictionary.byteLength;
  const output: number[] = [];
  let cursor = 0;

  while (cursor < payload.byteLength && output.length < uncompressedSize) {
    const flags = payload[cursor++];
    for (let bit = 0; bit < 8 && cursor < payload.byteLength && output.length < uncompressedSize; bit += 1) {
      if ((flags & (1 << bit)) === 0) {
        writeRtfByte(payload[cursor++]);
        continue;
      }

      if (cursor + 1 >= payload.byteLength) break;
      const first = payload[cursor++];
      const second = payload[cursor++];
      let referenceOffset = ((second & 0xf0) << 4) | first;
      const referenceLength = (second & 0x0f) + 2;

      for (let index = 0; index < referenceLength && output.length < uncompressedSize; index += 1) {
        writeRtfByte(dictionary[referenceOffset]);
        referenceOffset = (referenceOffset + 1) % dictionary.byteLength;
      }
    }
  }

  return decodeWindows1252(new Uint8Array(output));

  function writeRtfByte(byte: number | undefined) {
    if (byte == null) return;
    output.push(byte);
    dictionary[dictionaryPosition] = byte;
    dictionaryPosition = (dictionaryPosition + 1) % dictionary.byteLength;
  }
}

const RTF_COMPRESSION_DICTIONARY =
  "{\\rtf1\\ansi\\mac\\deff0\\deftab720{\\fonttbl;}{\\f0\\fnil \\froman \\fswiss \\fmodern \\fscript \\fdecor MS Sans SerifSymbolArialTimes New RomanCourier{\\colortbl\\red0\\green0\\blue0\n\r\\par \\pard\\plain\\f0\\fs20\\b\\i\\u\\tab\\tx";

function trimTrailingNulls(bytes: Uint8Array, width: 1 | 2): Uint8Array {
  let end = bytes.byteLength;
  if (width === 2) {
    while (end >= 2 && bytes[end - 1] === 0 && bytes[end - 2] === 0) end -= 2;
  } else {
    while (end >= 1 && bytes[end - 1] === 0) end -= 1;
  }
  return bytes.subarray(0, end);
}

function htmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(
      /<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
      (_match, href, label) => {
        const cleanLabel = String(label).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        const cleanHref = decodeHtmlEntities(String(href).trim());
        if (!cleanHref) return cleanLabel;
        return cleanLabel ? `${cleanLabel} ${cleanHref}` : cleanHref;
      }
    )
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<\/tr>/gi, "\n")
    .replace(/<\/t[dh]>/gi, "\t")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z0-9#]+;/gi, (entity) => decodeHtmlEntities(entity))
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s+/g, "\n")
    .trim();
}

function rtfToText(rtf: string): string {
  return decodeHtmlEntities(
    rtf
      .replace(/\\'[0-9a-f]{2}/gi, (match) => decodeWindows1252(new Uint8Array([parseInt(match.slice(2), 16)])))
      .replace(/\\u(-?\d+)\??/g, (_match, value: string) => {
        const codePoint = Number(value);
        if (!Number.isFinite(codePoint)) return "";
        return String.fromCharCode(codePoint < 0 ? codePoint + 65536 : codePoint);
      })
      .replace(/\\(?:par|line)\b/g, "\n")
      .replace(/\\tab\b/g, "\t")
      .replace(/\{\\\*[^{}]*\}/g, " ")
      .replace(/\{\\(?:fonttbl|colortbl|stylesheet|info)[\s\S]*?\}/gi, " ")
      .replace(/\\[a-z]+-?\d* ?/gi, " ")
      .replace(/\\[^a-z]/gi, "")
      .replace(/[{}]/g, " ")
      .replace(/[ \t]+/g, " ")
      .replace(/\n\s+/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex) =>
      String.fromCharCode(Number.parseInt(String(hex), 16))
    )
    .replace(/&#(\d+);/g, (_match, raw) =>
      String.fromCharCode(Number.parseInt(String(raw), 10))
    );
}

function isMostlyReadableText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const controlCharacters = [...trimmed].filter((char) => {
    const code = char.charCodeAt(0);
    return code < 32 && char !== "\n" && char !== "\r" && char !== "\t";
  }).length;
  return controlCharacters / trimmed.length < 0.05;
}

function guessMimeType(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".csv")) return "text/csv";
  if (lower.endsWith(".tsv")) return "text/tab-separated-values";
  if (lower.endsWith(".txt")) return "text/plain";
  if (lower.endsWith(".htm") || lower.endsWith(".html")) return "text/html";
  if (lower.endsWith(".eml")) return "message/rfc822";
  if (lower.endsWith(".msg")) return "application/vnd.ms-outlook";
  return "application/octet-stream";
}

function readSector(bytes: Uint8Array, sectorSize: number, sector: number): Uint8Array {
  const start = (sector + 1) * sectorSize;
  const end = start + sectorSize;
  if (start < 0 || end > bytes.byteLength) {
    throw new Error("Outlook MSG compound file has an invalid sector chain.");
  }
  return bytes.subarray(start, end);
}

function uint32Array(bytes: Uint8Array): number[] {
  const view = dataView(bytes);
  const out: number[] = [];
  for (let offset = 0; offset + 4 <= bytes.byteLength; offset += 4) {
    out.push(view.getUint32(offset, true));
  }
  return out;
}

function concatChunks(chunks: Uint8Array[], size?: number): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const out = new Uint8Array(size == null ? total : Math.min(size, total));
  let offset = 0;
  for (const chunk of chunks) {
    if (offset >= out.byteLength) break;
    out.set(chunk.subarray(0, out.byteLength - offset), offset);
    offset += chunk.byteLength;
  }
  return out;
}

function dataView(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
