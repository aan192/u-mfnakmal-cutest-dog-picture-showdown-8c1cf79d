import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The picture ships with the entry as dog.jpg (1024x1024 JPEG, 128,801 bytes).
// The program copies it to the output directory as entry.png; the gate
// accepts a whole PNG or JPEG file at most 1 MiB and 1024x1024 pixels.
const here = dirname(fileURLToPath(import.meta.url));
const image = readFileSync(join(here, "dog.jpg"));
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "entry.png"), image);
console.log(`wrote entry.png (${image.length} bytes)`);
