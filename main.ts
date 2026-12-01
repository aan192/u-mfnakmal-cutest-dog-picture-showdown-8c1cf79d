import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Cutest Dog Picture Showdown — entry program.
 *
 * The picture (the teacup dachshund puppy) ships beside this file as dog.jpg:
 * a 1024x1024 baseline JPEG, 128,801 bytes. This program copies those exact
 * bytes into the output directory as entry.png. The gate accepts a whole PNG
 * *or* JPEG at most 1 MiB and at most 1024x1024, so a byte-for-byte copy is
 * both valid and the smallest option (smaller bytes break playoff ties).
 *
 * Nothing here re-encodes the picture: the bytes are the deliverable, and any
 * recompression could only change them. The guards below exist to fail loudly
 * *before* a bad file reaches the gate — they check the byte budget, the
 * container markers, the real frame size read out of the header, and finally
 * the written file against the source.
 */
const SOURCE = "dog.jpg";
const OUTPUT_NAME = "entry.png";
const MAX_BYTES = 1_048_576;
const MAX_SIDE = 1024;
/** The default the harness gives us when it runs the entry in the container. */
const DEFAULT_OUT_DIR = "/output";

type Picture = { format: "JPEG" | "PNG"; width: number; height: number };

/**
 * Walk the JPEG marker segments up to the first start-of-frame, which is the
 * only place the pixel dimensions live. The baseline file here is fully
 * sequential, so the frame header sits near the front, before the scan data.
 */
function readJpegSize(bytes: Buffer): { width: number; height: number } {
  let offset = 2; // skip the SOI marker
  while (offset + 1 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      throw new Error(`${SOURCE}: broken JPEG marker at byte ${offset}`);
    }
    const marker = bytes[offset + 1];
    if (marker === 0xff) {
      offset += 1; // fill byte, no payload
      continue;
    }
    // Standalone markers: TEM and the restart markers carry no length field.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      offset += 2;
      continue;
    }
    if (offset + 4 > bytes.length) break;
    const segmentLength = bytes.readUInt16BE(offset + 2);
    if (segmentLength < 2) {
      throw new Error(`${SOURCE}: bad JPEG segment length at byte ${offset}`);
    }
    // SOF0..SOF15 hold the frame size, except DHT/JPG/DAC which reuse markers.
    const isFrame =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;
    if (isFrame) {
      if (offset + 9 > bytes.length) break;
      return {
        height: bytes.readUInt16BE(offset + 5),
        width: bytes.readUInt16BE(offset + 7),
      };
    }
    if (marker === 0xda) break; // scan data starts; no frame header will follow
    offset += 2 + segmentLength;
  }
  throw new Error(`${SOURCE}: could not read the JPEG frame size`);
}

/** The IHDR chunk always comes first, so the width/height sit at fixed offsets. */
function readPngSize(bytes: Buffer): { width: number; height: number } {
  if (bytes.length < 24 || bytes.toString("latin1", 12, 16) !== "IHDR") {
    throw new Error(`${SOURCE}: PNG is missing its leading IHDR chunk`);
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** Validate the file against the sealed gate and return what we are shipping. */
function inspectPicture(bytes: Buffer): Picture {
  if (bytes.length === 0) {
    throw new Error(`${SOURCE} is empty`);
  }
  if (bytes.length > MAX_BYTES) {
    throw new Error(
      `${SOURCE} is ${bytes.length} bytes, over the ${MAX_BYTES}-byte gate`,
    );
  }

  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
  const isPng =
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47;
  if (!isJpeg && !isPng) {
    throw new Error(`${SOURCE} is not a whole PNG or JPEG file`);
  }

  // Both formats end with a fixed marker, so a truncated file is caught here
  // rather than by a judge scoring a half-decoded picture.
  if (isJpeg) {
    if (!(bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9)) {
      throw new Error(`${SOURCE} looks truncated: missing JPEG end marker`);
    }
    const size = readJpegSize(bytes);
    return { format: "JPEG", ...size };
  }

  if (bytes.toString("latin1", bytes.length - 8, bytes.length - 4) !== "IEND") {
    throw new Error(`${SOURCE} looks truncated: missing PNG IEND chunk`);
  }
  const size = readPngSize(bytes);
  return { format: "PNG", ...size };
}

const scriptDir = dirname(fileURLToPath(import.meta.url));
// An empty variable is as good as an unset one; `??` would let "" through and
// silently write entry.png into the current working directory.
const requestedOutDir = process.env.MAKEFUN_OUTPUT_DIR?.trim();
const outDir = requestedOutDir ? requestedOutDir : DEFAULT_OUT_DIR;
const sourcePath = join(scriptDir, SOURCE);
const outputPath = join(outDir, OUTPUT_NAME);

const picture = readFileSync(sourcePath);
const info = inspectPicture(picture);

if (info.width > MAX_SIDE || info.height > MAX_SIDE) {
  throw new Error(
    `${SOURCE} is ${info.width}x${info.height}, over the ${MAX_SIDE}x${MAX_SIDE} gate`,
  );
}

mkdirSync(outDir, { recursive: true });

// Write beside the target and rename, so a crash can never leave a truncated
// entry.png where the gate expects a whole picture.
const tempPath = join(outDir, `.${OUTPUT_NAME}.${process.pid}.tmp`);
try {
  writeFileSync(tempPath, picture);
  renameSync(tempPath, outputPath);
} catch (error) {
  rmSync(tempPath, { force: true });
  throw error;
}

// Length alone would not catch a corrupted-but-same-size write.
const written = readFileSync(outputPath);
if (!written.equals(picture)) {
  throw new Error(
    `${outputPath} does not match ${SOURCE} byte for byte ` +
      `(${written.length} vs ${picture.length} bytes)`,
  );
}

console.log(
  `wrote ${outputPath} (${written.length} bytes, ${info.format} ` +
    `${info.width}x${info.height}, source ${SOURCE}, ` +
    `gate ${MAX_SIDE}x${MAX_SIDE} / ${MAX_BYTES} B)`,
);
