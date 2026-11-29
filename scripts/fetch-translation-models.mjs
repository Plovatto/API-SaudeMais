import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const manifestUrl = new URL('../src/translation/bergamot/translation-models.manifest.json', import.meta.url);
const manifest = JSON.parse(await readFile(manifestUrl, 'utf8'));
const target = resolve(process.argv[2] ?? process.env.TRANSLATION_MODELS_DIR ?? 'translation-models');

if (new URL(manifest.baseUrl).protocol !== 'https:') throw new Error('The models base URL must use https');
for (const [pair, entry] of Object.entries(manifest.pairs)) {
  if (!/^[a-z]{2}-[a-z]{2}$/.test(pair)) throw new Error(`Invalid model pair ${pair}`);
  for (const file of Object.values(entry.files)) {
    if (!/^[\w.-]+$/.test(file.name)) throw new Error(`Invalid model file name ${file.name}`);
    if (!/^[0-9a-f]{64}$/.test(file.sha256)) throw new Error(`Invalid checksum for ${file.name}`);
  }
}
const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

async function alreadyVerified(path, file) {
  try {
    const content = await readFile(path);
    return content.length === file.size && sha256(content) === file.sha256;
  } catch {
    return false;
  }
}

async function download(url, file) {
  const response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!response.ok) throw new Error(`Download failed with HTTP ${response.status}: ${url}`);
  const content = Buffer.from(await response.arrayBuffer());
  if (content.length !== file.size || sha256(content) !== file.sha256) {
    throw new Error(`Checksum mismatch for ${file.name}`);
  }
  return content;
}

for (const [pair, entry] of Object.entries(manifest.pairs)) {
  const folder = join(target, pair);
  await mkdir(folder, { recursive: true });
  for (const file of Object.values(entry.files)) {
    const path = join(folder, file.name);
    if (await alreadyVerified(path, file)) {
      console.log(`${pair} ${file.name} already verified`);
      continue;
    }
    const partial = `${path}.part`;
    const url = new URL(file.path, manifest.baseUrl);
    if (url.origin !== new URL(manifest.baseUrl).origin) throw new Error(`Model file ${file.name} must come from the pinned host`);
    const content = await download(url, file);
    await writeFile(partial, content);
    await rm(path, { force: true });
    await rename(partial, path);
    console.log(`${pair} ${file.name} ${content.length} bytes verified`);
  }
}

console.log(`Translation models ready in ${target}`);
