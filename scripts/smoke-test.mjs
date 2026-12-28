import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const serverPath = path.join(rootDir, 'dist', 'server.mjs');
const tempDataDir = path.join(os.tmpdir(), `game-assets-smoke-data-${Date.now()}`);
const tempVaultDir = path.join(os.tmpdir(), `game-assets-smoke-vault-${Date.now()}`);

fs.mkdirSync(tempDataDir, { recursive: true });
fs.mkdirSync(tempVaultDir, { recursive: true });

const child = spawn(process.execPath, [serverPath, `--data_dir=${tempDataDir}`], {
  stdio: ['pipe', 'pipe', 'pipe'],
  env: {
    ...process.env,
    GAME_ASSETS_VAULT_DIR: tempVaultDir,
  },
});

let stderr = '';
child.stderr.on('data', (d) => {
  stderr += String(d);
});

const pending = new Map();
let buf = '';
child.stdout.on('data', (chunk) => {
  buf += String(chunk);
  const lines = buf.split(/\r?\n/);
  buf = lines.pop() || '';
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    } catch {
      // ignore non-json
    }
  }
});

let nextId = 1;
function rpc(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Timeout waiting for ${method}`));
    }, 10000);
    pending.set(id, {
      resolve: (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      reject: (e) => {
        clearTimeout(timer);
        reject(e);
      },
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}

try {
  const init = await rpc('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'smoke-test', version: '1.0.0' },
  });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

  const tools = await rpc('tools/list');
  const openTool = tools.tools.find((t) => t.name === 'open_vault');
  if (!openTool) throw new Error('open_vault tool missing');
  const entrypoints = openTool._meta?.['com.google.antigravity/ui']?.entrypoints || [];
  if (entrypoints.length !== 2) throw new Error(`Expected 2 entrypoints, got ${entrypoints.length}`);

  const resources = await rpc('resources/list');
  const appRes = await rpc('resources/read', { uri: 'ui://game-assets/app.html' });
  const html = appRes.contents?.[0]?.text || '';
  const mime = appRes.contents?.[0]?.mimeType || '';
  if (!mime.includes('text/html;profile=mcp-app')) throw new Error(`Unexpected mimeType: ${mime}`);
  if (html.length < 50000) throw new Error(`HTML unexpectedly small: ${html.length}`);

  const opened = await rpc('tools/call', { name: 'open_vault', arguments: {} });
  const bootstrap = opened.structuredContent?.bootstrap;
  if (!bootstrap || bootstrap.settings?.vaultDir !== tempVaultDir) {
    throw new Error(`Unexpected bootstrap vaultDir: ${bootstrap?.settings?.vaultDir}`);
  }
  if (!Array.isArray(bootstrap.assets) || bootstrap.assets.length !== 0) {
    throw new Error(`Expected isolated empty vault (0 assets), got ${bootstrap.assets?.length}`);
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        serverName: init.serverInfo?.name,
        toolCount: tools.tools.length,
        entrypoints: entrypoints.map((e) => `${e.type}:${e.title}`),
        resourceCount: resources.resources.length,
        appHtmlBytes: html.length,
        appMimeType: mime,
        stderr: stderr.trim(),
      },
      null,
      2,
    ),
  );
} finally {
  child.kill();
  fs.rmSync(tempDataDir, { recursive: true, force: true });
  fs.rmSync(tempVaultDir, { recursive: true, force: true });
}
