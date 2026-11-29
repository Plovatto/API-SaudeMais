const { parentPort, workerData } = require('node:worker_threads');
const { readFileSync } = require('node:fs');
const { readFile } = require('node:fs/promises');
const { join, relative, isAbsolute } = require('node:path');
const { pathToFileURL, fileURLToPath } = require('node:url');
const vm = require('node:vm');

const runtimeDir = workerData.runtimeDir;
const allowedScripts = new Set(['translator-worker.js', 'bergamot-translator-worker.js']);

function insideRuntime(path) {
  const rel = relative(runtimeDir, path);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

function runScript(name) {
  if (!allowedScripts.has(name)) throw new Error(`Unexpected runtime script ${name}`);
  const path = join(runtimeDir, name);
  vm.runInThisContext(readFileSync(path, 'utf8'), { filename: path });
}

globalThis.self = {
  location: pathToFileURL(join(runtimeDir, 'translator-worker.js')),
  addEventListener(eventName, callback) {
    parentPort.on(eventName, (data) => callback({ data }));
  },
  postMessage(message) {
    parentPort.postMessage(message);
  },
  importScripts(...scripts) {
    for (const name of scripts) runScript(name);
  },
  async fetch(url) {
    const path = fileURLToPath(url);
    if (!insideRuntime(path)) throw new Error('Runtime files must stay inside the translator package');
    const buffer = await readFile(path);
    return new Response(buffer, { status: 200, headers: { 'Content-Type': 'application/wasm' } });
  },
};

runScript('translator-worker.js');
