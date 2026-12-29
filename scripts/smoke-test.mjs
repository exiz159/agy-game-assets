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
const tempSrcDir = path.join(os.tmpdir(), `game-assets-smoke-src-${Date.now()}`);
const tempExportDir = path.join(os.tmpdir(), `game-assets-smoke-godot-${Date.now()}`);

fs.mkdirSync(tempDataDir, { recursive: true });
fs.mkdirSync(tempVaultDir, { recursive: true });
fs.mkdirSync(tempSrcDir, { recursive: true });
fs.mkdirSync(tempExportDir, { recursive: true });

// Build a minimal valid PNG buffer with custom width & height in IHDR
function makeMinimalPng(width, height) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(13, 0);
  const typeBuf = Buffer.from('IHDR');
  const crcBuf = Buffer.alloc(4);
  return Buffer.concat([sig, lenBuf, typeBuf, ihdr, crcBuf]);
}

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
    clientInfo: { name: 'smoke-test', version: '1.2.0' },
  });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

  const tools = await rpc('tools/list');
  const openTool = tools.tools.find((t) => t.name === 'open_vault');
  if (!openTool) throw new Error('open_vault tool missing');
  const entrypoints = openTool._meta?.['com.google.antigravity/ui']?.entrypoints || [];
  if (entrypoints.length !== 2) throw new Error(`Expected 2 entrypoints, got ${entrypoints.length}`);
  if (!tools.tools.find((t) => t.name === 'export_to_project')) throw new Error('export_to_project tool missing');
  if (!tools.tools.find((t) => t.name === 'manage_collection')) throw new Error('manage_collection tool missing');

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

  // Test v1.1 features: save_asset with collections, spec, per-file spriteMap, file roles, batch organize & export_to_project
  const previewHtml = path.join(tempSrcDir, 'gun_preview.html');
  const coverPng = path.join(tempSrcDir, 'gun_cover.png');
  const firePng = path.join(tempSrcDir, 'gun_fire_576x32.png');
  const maskPng = path.join(tempSrcDir, 'mask_fx.png');
  const shaderFile = path.join(tempSrcDir, 'gun_glow.gdshader');
  const scriptFile = path.join(tempSrcDir, 'build_gun.py');
  fs.writeFileSync(previewHtml, '<html><body>preview</body></html>', 'utf8');
  fs.writeFileSync(coverPng, makeMinimalPng(640, 320));
  fs.writeFileSync(firePng, makeMinimalPng(576, 32));
  fs.writeFileSync(maskPng, makeMinimalPng(64, 32));
  fs.writeFileSync(shaderFile, 'shader_type canvas_item;\n', 'utf8');
  fs.writeFileSync(scriptFile, 'print("ok")\n', 'utf8');
  fs.writeFileSync(path.join(tempExportDir, 'project.godot'), 'config_version=5\n', 'utf8');

  const saved = await rpc('tools/call', {
    name: 'save_asset',
    arguments: {
      paths: [previewHtml, coverPng, firePng, maskPng, shaderFile, scriptFile],
      name: 'Smoke Test Pulse Rifle',
      category: 'pixel',
      collections: ['科幻枪械包'],
      usage_tags: ['武器/装备'],
      style_tags: ['像素风', '科幻/赛博'],
      spec: { baseSize: '64x32', perspective: '横版侧面', facing: '朝右', engineTarget: 'Godot 4' },
      sprite_map: {
        'gun_fire_576x32.png': { enabled: true, cols: 6, rows: 1, fps: 14, pixelated: true },
      },
    },
  });
  const created = saved.structuredContent?.asset;
  if (!created || created.collections?.[0] !== '科幻枪械包') throw new Error('Collection not persisted');

  // Verify role classification: preview/cover/fire -> showcase; mask/shader -> engine; py -> source
  const roleByName = Object.fromEntries(created.files.map((f) => [f.name, f.role]));
  if (roleByName['gun_fire_576x32.png'] !== 'showcase') throw new Error(`Bad role for fire png: ${roleByName['gun_fire_576x32.png']}`);
  if (roleByName['mask_fx.png'] !== 'engine') throw new Error(`Bad role for mask png: ${roleByName['mask_fx.png']}`);
  if (roleByName['gun_glow.gdshader'] !== 'engine') throw new Error(`Bad role for shader: ${roleByName['gun_glow.gdshader']}`);
  if (roleByName['build_gun.py'] !== 'source') throw new Error(`Bad role for py: ${roleByName['build_gun.py']}`);

  // Verify per-file spriteMap isolation: fire png enabled=true, cover png enabled=false!
  if (created.spriteMap['gun_fire_576x32.png']?.enabled !== true) throw new Error('Fire sheet spriteMap should be enabled');
  if (created.spriteMap['gun_cover.png']?.enabled !== false) throw new Error('Cover png spriteMap MUST stay disabled');

  // Verify per-file sprite update tool
  const updSprite = await rpc('tools/call', {
    name: 'app_update_file_sprite',
    arguments: {
      id: created.id,
      relPath: 'gun_fire_576x32.png',
      sprite: { enabled: true, cols: 6, rows: 1, fps: 16, pixelated: true },
    },
  });
  if (updSprite.structuredContent?.asset?.spriteMap?.['gun_fire_576x32.png']?.fps !== 16) {
    throw new Error('app_update_file_sprite failed to update fps');
  }
  if (updSprite.structuredContent?.asset?.spriteMap?.['gun_cover.png']?.enabled !== false) {
    throw new Error('app_update_file_sprite leaked enabled state to cover image');
  }

  // Verify collection search & live facet counts
  const searched = await rpc('tools/call', {
    name: 'search_assets',
    arguments: { collection: '科幻枪械包' },
  });
  if (searched.structuredContent?.count !== 1) throw new Error('search_assets by collection failed');

  // Verify batch collection update
  const batched = await rpc('tools/call', {
    name: 'app_batch_update_assets',
    arguments: { ids: [created.id], addCollection: '主角装备' },
  });
  if (batched.structuredContent?.updatedCount !== 1) throw new Error('app_batch_update_assets failed');
  const bsAfter = batched.structuredContent?.bootstrap;
  if (bsAfter?.collectionCounts?.['主角装备'] !== 1 || bsAfter?.styleCounts?.['像素风'] !== 1) {
    throw new Error('Live facet counts missing or incorrect');
  }

  // Verify export_to_project into Godot project (skips html, py, cover; keeps fire png, mask png, gdshader!)
  const exp = await rpc('tools/call', {
    name: 'export_to_project',
    arguments: { asset_id: created.id, target_dir: tempExportDir },
  });
  const expRes = exp.structuredContent;
  if (!expRes?.isGodotProject) throw new Error('Failed to detect Godot project');
  if (!expRes.copiedFiles.includes('gun_fire_576x32.png') || !expRes.copiedFiles.includes('gun_glow.gdshader')) {
    throw new Error(`Missing expected engine files in export: ${JSON.stringify(expRes.copiedFiles)}`);
  }
  if (expRes.copiedFiles.includes('gun_preview.html') || expRes.copiedFiles.includes('build_gun.py')) {
    throw new Error(`Preview/source leaked into engine export: ${JSON.stringify(expRes.copiedFiles)}`);
  }

  // Verify v1.2 features: collection create / rename / merge / safe delete, atomic asset move,
  // large HTML (>600KB) no truncation, and preview health diagnostics!
  const createdCol = await rpc('tools/call', {
    name: 'app_manage_collection',
    arguments: { action: 'create', name: '待合并合集' },
  });
  if (!createdCol.structuredContent?.bootstrap?.allCollections?.includes('待合并合集')) {
    throw new Error('Failed to create empty collection');
  }

  // Atomic move from 科幻枪械包 -> 待合并合集
  const moved = await rpc('tools/call', {
    name: 'app_batch_update_assets',
    arguments: {
      ids: [created.id],
      moveFromCollection: '科幻枪械包',
      moveToCollection: '待合并合集',
    },
  });
  const movedAsset = moved.structuredContent?.bootstrap?.assets?.find((a) => a.id === created.id);
  if (!movedAsset?.collections?.includes('待合并合集') || movedAsset?.collections?.includes('科幻枪械包')) {
    throw new Error(`Atomic move failed: ${JSON.stringify(movedAsset?.collections)}`);
  }

  // Rename collection (and preserve assets)
  const renamed = await rpc('tools/call', {
    name: 'app_manage_collection',
    arguments: { action: 'rename', name: '待合并合集', newName: '脉冲武器库' },
  });
  if (renamed.structuredContent?.updatedAssets !== 1) throw new Error('Collection rename did not update asset');
  if (!renamed.structuredContent?.bootstrap?.allCollections?.includes('脉冲武器库')) {
    throw new Error('Renamed collection missing from bootstrap');
  }
  if (renamed.structuredContent?.bootstrap?.allCollections?.includes('待合并合集')) {
    throw new Error('Old collection name still present after rename');
  }

  // Delete collection safely (assets must survive, tag must vanish from both taxonomy and asset!)
  const deletedCol = await rpc('tools/call', {
    name: 'app_manage_collection',
    arguments: { action: 'delete', name: '脉冲武器库' },
  });
  if (deletedCol.structuredContent?.updatedAssets !== 1) throw new Error('Collection delete did not detach asset');
  if (deletedCol.structuredContent?.bootstrap?.allCollections?.includes('脉冲武器库')) {
    throw new Error('Deleted collection still present in bootstrap');
  }
  const survivingAsset = deletedCol.structuredContent?.bootstrap?.assets?.find((a) => a.id === created.id);
  if (!survivingAsset || survivingAsset.collections.includes('脉冲武器库')) {
    throw new Error('Asset deleted or kept deleted collection tag');
  }

  // Large HTML (>600KB) must NOT truncate via app_read_file_data(asText: true),
  // square strip auto-detects spriteMap, and non-square unconfigured wide strip triggers previewHints!
  const largeHtmlPath = path.join(tempSrcDir, 'large_preview.html');
  const autoStripPath = path.join(tempSrcDir, 'auto_strip.png');
  const unconfiguredWidePath = path.join(tempSrcDir, 'rifle_anim_raw.png');
  const hugeComment = 'x'.repeat(650 * 1024);
  fs.writeFileSync(largeHtmlPath, `<!doctype html><html><body><div>static</div><!-- ${hugeComment} --></body></html>`, 'utf8');
  fs.writeFileSync(autoStripPath, makeMinimalPng(1024, 64));
  fs.writeFileSync(unconfiguredWidePath, makeMinimalPng(576, 32));

  const savedV12 = await rpc('tools/call', {
    name: 'save_asset',
    arguments: {
      paths: [largeHtmlPath, autoStripPath, unconfiguredWidePath],
      name: 'Preview Health Test',
      category: 'pixel',
    },
  });
  if (savedV12.structuredContent?.asset?.spriteMap?.['auto_strip.png']?.cols !== 16) {
    throw new Error('Expected auto_strip.png (1024x64) to auto-detect 16 cols');
  }
  const healthHints = savedV12.structuredContent?.previewHints || [];
  if (healthHints.length < 2) {
    throw new Error(`Expected preview health warnings for wide strip & non-responsive HTML, got: ${JSON.stringify(healthHints)}`);
  }
  const largeHtmlRead = await rpc('tools/call', {
    name: 'app_read_file_data',
    arguments: {
      assetId: savedV12.structuredContent.asset.id,
      relPath: 'large_preview.html',
      asText: true,
    },
  });
  if (largeHtmlRead.structuredContent?.truncated !== false) {
    throw new Error('Large HTML (>600KB) was unexpectedly truncated!');
  }

  // Verify Live2D pack (rig.json + parts/*.png + runtime/*.mjs) auto-detection & role separation
  const live2dDir = path.join(tempSrcDir, 'live2d_demo');
  fs.mkdirSync(path.join(live2dDir, 'parts'), { recursive: true });
  fs.mkdirSync(path.join(live2dDir, 'runtime'), { recursive: true });
  fs.writeFileSync(path.join(live2dDir, 'rig.json'), '{"schema":2,"parts":[]}', 'utf8');
  fs.writeFileSync(path.join(live2dDir, 'preview.png'), makeMinimalPng(512, 512));
  fs.writeFileSync(path.join(live2dDir, 'parts', 'face_base.png'), makeMinimalPng(256, 256));
  fs.writeFileSync(path.join(live2dDir, 'runtime', 'player.mjs'), 'export const ok = true;\n', 'utf8');
  const savedLive2d = await rpc('tools/call', {
    name: 'save_asset',
    arguments: { paths: [live2dDir], name: 'Live2D Smoke Char' },
  });
  const l2dAsset = savedLive2d.structuredContent?.asset;
  if (!l2dAsset || l2dAsset.category !== 'live2d') {
    throw new Error(`Expected live2d auto-category, got: ${l2dAsset?.category}`);
  }
  const l2dRoles = Object.fromEntries(l2dAsset.files.map((f) => [f.relPath, f.role]));
  if (l2dRoles['parts/face_base.png'] !== 'engine' || l2dRoles['rig.json'] !== 'engine' || l2dRoles['runtime/player.mjs'] !== 'source') {
    throw new Error(`Bad Live2D file roles: ${JSON.stringify(l2dRoles)}`);
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        serverName: init.serverInfo?.name,
        serverVersion: init.serverInfo?.version,
        toolCount: tools.tools.length,
        entrypoints: entrypoints.map((e) => `${e.type}:${e.title}`),
        resourceCount: resources.resources.length,
        appHtmlBytes: html.length,
        appMimeType: mime,
        verifiedV12: {
          roles: roleByName,
          spriteMapIsolated: true,
          collectionCrudAndMoveOk: true,
          largeHtmlUntruncated: true,
          previewHealthHintsCount: healthHints.length,
          exportedGodotFiles: expRes.copiedFiles,
        },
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
  fs.rmSync(tempSrcDir, { recursive: true, force: true });
  fs.rmSync(tempExportDir, { recursive: true, force: true });
}
