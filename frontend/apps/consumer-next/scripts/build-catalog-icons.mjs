import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, writeFile, unlink, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Next already installs sharp as an optional dependency for its own image pipeline.
// Resolve from Next's package, not a hoisted workspace dependency (pnpm isolation).
const require = createRequire(import.meta.url);
const requireNext = createRequire(require.resolve("next/package.json"));
const sharp = requireNext("sharp");
sharp.concurrency(1);
sharp.cache(false);

const app = fileURLToPath(new URL("../", import.meta.url));
const sourceRoot = join(app, "public/pal-catalog/icons");
const output = join(sourceRoot, "hashed");
const manifestPath = join(output, "manifest.json");
const iconName = /^[A-Za-z0-9_.-]+\.(?:webp|png)$/;
const hashedName = /^[0-9a-f]{64}\.webp$/;
export const contentHash = (data) => createHash("sha256").update(data).digest("hex");
const digest = contentHash;
const sizes = [160, 320];
const encoder = {
  format: 1,
  sharp: sharp.versions.sharp,
  vips: sharp.versions.vips,
  webp: sharp.versions.webp,
  sizes,
  resize: "contain-lanczos3-transparent",
  quality: 85,
  alphaQuality: 100,
  effort: 4,
};
const encoderKey = JSON.stringify(encoder);
const hashPattern = /^[0-9a-f]{64}$/;

export function encodeCatalogThumbnail(bytes, size) {
  if (!sizes.includes(size)) throw new RangeError("Unsupported catalog thumbnail size");
  return sharp(bytes, { failOn: "error" })
    .resize(size, size, {
      fit: "contain",
      kernel: sharp.kernel.lanczos3,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .webp({ quality: encoder.quality, alphaQuality: encoder.alphaQuality, effort: encoder.effort })
    .toBuffer();
}

async function atomicWrite(path, bytes) {
  const temporary = join(dirname(path), `.writing-${process.pid}-${digest(path)}.tmp`);
  try {
    await writeFile(temporary, bytes);
    await rename(temporary, path);
  } finally {
    await unlink(temporary).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
}

async function main() {
  await mkdir(output, { recursive: true });
  let previous;
  try {
    previous = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
  const compatible = previous && JSON.stringify(previous.encoder) === encoderKey;
  const cached = compatible ? previous.icons : {};
  const checks = new Map();
  function checkHash(hash) {
    if (typeof hash !== "string" || !hashPattern.test(hash)) return Promise.resolve(false);
    if (!checks.has(hash)) {
      checks.set(
        hash,
        readFile(join(output, `${hash}.webp`)).then(
          (bytes) => digest(bytes) === hash,
          (error) => {
            if (error.code === "ENOENT") return false;
            throw error;
          },
        ),
      );
    }
    return checks.get(hash);
  }

  const inputs = [];
  for (const kind of ["items", "pals"]) {
    for (const entry of await readdir(join(sourceRoot, kind), { withFileTypes: true })) {
      if (entry.isFile() && iconName.test(entry.name)) inputs.push({ kind, name: entry.name });
    }
  }
  inputs.sort((a, b) =>
    `${a.kind}/${a.name}` < `${b.kind}/${b.name}`
      ? -1
      : `${a.kind}/${a.name}` > `${b.kind}/${b.name}`
        ? 1
        : 0,
  );

  const entries = Array.from({ length: inputs.length });
  const outputs = new Set();
  const pendingWrites = new Map();
  let hits = 0;
  let changed = 0;
  let skipped = 0;
  let cursor = 0;

  function store(bytes) {
    const hash = digest(bytes);
    if (!pendingWrites.has(hash)) {
      pendingWrites.set(
        hash,
        (async () => {
          if (!(await checkHash(hash))) await atomicWrite(join(output, `${hash}.webp`), bytes);
          checks.set(hash, Promise.resolve(true));
        })(),
      );
    }
    return pendingWrites.get(hash).then(() => hash);
  }

  async function worker() {
    while (cursor < inputs.length) {
      const i = cursor++;
      const { kind, name } = inputs[i];
      const key = `icons/${kind}/${name}`;
      const bytes = await readFile(join(sourceRoot, kind, name));
      const source = digest(bytes);
      const old = cached?.[key];
      if (
        old &&
        old.source === source &&
        (await checkHash(old.small)) &&
        (await checkHash(old.large))
      ) {
        entries[i] = [key, old];
        outputs.add(old.small);
        outputs.add(old.large);
        hits++;
        continue;
      }

      // Decode failures mean this artwork is unavailable, just as a missing original
      // means it is unavailable. Only decode/encode errors are skipped; I/O errors fail
      // the build rather than silently shipping incomplete generated assets.
      let thumbnails;
      try {
        thumbnails = await Promise.all(sizes.map((size) => encodeCatalogThumbnail(bytes, size)));
      } catch (error) {
        skipped++;
        console.warn(`Catalog icon unavailable: ${key} (${error.message})`);
        continue;
      }
      const [small, large] = await Promise.all(thumbnails.map(store));
      entries[i] = [key, { source, small, large }];
      outputs.add(small);
      outputs.add(large);
      changed++;
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(8, availableParallelism(), inputs.length || 1) }, worker),
  );
  const icons = Object.fromEntries(entries.filter(Boolean));
  await atomicWrite(manifestPath, `${JSON.stringify({ encoder, icons })}\n`);
  // Reclaim stale generated content only. Never alter original items/pals, and never
  // remove non-generated names. The Docker build ignores the entire generated tree.
  for (const entry of await readdir(output, { withFileTypes: true })) {
    if (entry.isFile() && hashedName.test(entry.name) && !outputs.has(entry.name.slice(0, -5))) {
      await unlink(join(output, entry.name));
    }
  }
  const totalBytes = (
    await Promise.all([...outputs].map((hash) => stat(join(output, `${hash}.webp`))))
  ).reduce((sum, file) => sum + file.size, 0);
  console.log(
    `Catalog images: ${Object.keys(icons).length}/${inputs.length} icons, ${outputs.size} unique thumbnails, ${Math.round((totalBytes / 1024 / 1024) * 10) / 10} MiB, ${hits} reused, ${changed} encoded, ${skipped} unavailable.`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
