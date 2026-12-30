import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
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
const tempWebExportDir = path.join(os.tmpdir(), `game-assets-smoke-web-${Date.now()}`);

fs.mkdirSync(tempDataDir, { recursive: true });
fs.mkdirSync(tempVaultDir, { recursive: true });
fs.mkdirSync(tempSrcDir, { recursive: true });
fs.mkdirSync(tempExportDir, { recursive: true });
fs.mkdirSync(tempWebExportDir, { recursive: true });

function makeMinimalPng(width, height, markerByte = 0) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = markerByte;
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(13, 0);
  const typeBuf = Buffer.from('IHDR');
  const crcBuf = Buffer.alloc(4);
  return Buffer.concat([sig, lenBuf, typeBuf, ihdr, crcBuf]);
}

function httpGetRaw(urlStr) {
  return new Promise((resolve, reject) => {
    http
      .get(urlStr, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({ statusCode: res.statusCode, body: Buffer.concat(chunks).toString('utf8') });
        });
      })
      .on('error', reject);
  });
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
    clientInfo: { name: 'smoke-test', version: '1.3.0' },
  });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

  const tools = await rpc('tools/list');
  const requiredTools = [
    'open_vault',
    'show_asset_card',
    'search_assets',
    'get_asset_detail',
    'save_asset',
    'update_asset',
    'rollback_asset',
    'manage_collection',
    'export_to_project',
    'scan_vault',
  ];
  for (const tName of requiredTools) {
    if (!tools.tools.find((t) => t.name === tName)) {
      throw new Error(`Missing expected model tool: ${tName}`);
    }
  }

  // Verify separate lightweight card.html (< 450 KB, zero Three.js) vs full app.html
  const appRes = await rpc('resources/read', { uri: 'ui://game-assets/app.html' });
  const cardRes = await rpc('resources/read', { uri: 'ui://game-assets/card.html' });
  const appHtml = appRes.contents?.[0]?.text || '';
  const cardHtml = cardRes.contents?.[0]?.text || '';
  if (appHtml.length < 50000) throw new Error(`app.html unexpectedly small: ${appHtml.length}`);
  if (cardHtml.length < 10000 || cardHtml.length > 600000) {
    throw new Error(`card.html should be lightweight (<600KB without Three.js), got: ${cardHtml.length}`);
  }
  if (cardHtml.length >= appHtml.length * 0.5) {
    throw new Error(`card.html (${cardHtml.length}) was not stripped of Three.js vs app.html (${appHtml.length})`);
  }

  const opened = await rpc('tools/call', { name: 'open_vault', arguments: {} });
  const bootstrap = opened.structuredContent?.bootstrap;
  const previewBaseUrl = opened.structuredContent?.previewBaseUrl || '';
  if (!bootstrap || bootstrap.settings?.vaultDir !== tempVaultDir) {
    throw new Error(`Unexpected bootstrap vaultDir: ${bootstrap?.settings?.vaultDir}`);
  }
  if (!previewBaseUrl.includes('/t/')) {
    throw new Error(`Expected session-token protected previewBaseUrl (/t/<token>), got: ${previewBaseUrl}`);
  }

  // Verify preview HTTP security: /health must NOT leak vaultDir; unauthenticated /files/... must 403
  const parsedBase = new URL(previewBaseUrl);
  const originOnly = `${parsedBase.protocol}//${parsedBase.host}`;
  const healthResp = await httpGetRaw(`${originOnly}/health`);
  if (healthResp.body.includes(tempVaultDir) || healthResp.body.includes('vaultDir')) {
    throw new Error(`Security regression: /health leaked local filesystem path: ${healthResp.body}`);
  }
  const unauthResp = await httpGetRaw(`${originOnly}/files/any/test.png`);
  if (unauthResp.statusCode !== 403) {
    throw new Error(`Expected 403 for unauthenticated /files/ request, got ${unauthResp.statusCode}`);
  }

  // 1. Test Pixel Rifle Pack with 10x upscaled non-cover-named poster + Godot .tres generation + clean slug
  const previewHtml = path.join(tempSrcDir, 'gun_preview.html');
  const basePng = path.join(tempSrcDir, 'silver_rifle_64x32.png');
  const upscaledPosterPng = path.join(tempSrcDir, 'silver_rifle_640x320.png');
  const firePng = path.join(tempSrcDir, 'gun_fire_576x32.png');
  const maskPng = path.join(tempSrcDir, 'mask_fx.png');
  const shaderFile = path.join(tempSrcDir, 'gun_glow.gdshader');
  const scriptFile = path.join(tempSrcDir, 'build_gun.py');
  fs.writeFileSync(previewHtml, '<html><body><div style="width: 100%">preview</div></body></html>', 'utf8');
  fs.writeFileSync(basePng, makeMinimalPng(64, 32));
  fs.writeFileSync(upscaledPosterPng, makeMinimalPng(640, 320));
  fs.writeFileSync(firePng, makeMinimalPng(576, 32));
  fs.writeFileSync(maskPng, makeMinimalPng(64, 32));
  fs.writeFileSync(shaderFile, 'shader_type canvas_item;\n', 'utf8');
  fs.writeFileSync(scriptFile, 'print("ok")\n', 'utf8');
  fs.writeFileSync(path.join(tempExportDir, 'project.godot'), 'config_version=5\n', 'utf8');

  const saved = await rpc('tools/call', {
    name: 'save_asset',
    arguments: {
      paths: [previewHtml, basePng, upscaledPosterPng, firePng, maskPng, shaderFile, scriptFile],
      name: '银蓝脉冲步枪（静态 + 开火序列帧）',
      slug: 'silver_pulse_rifle',
      category: 'pixel',
      collections: ['科幻枪械包'],
      usage_tags: ['武器'], // tests synonym -> '武器/装备'
      style_tags: ['像素', '科幻'], // tests synonyms -> '像素风', '科幻/赛博'
      source_project_path: tempSrcDir,
      spec: { baseSize: '64x32', perspective: '横版侧面', facing: '朝右', engineTarget: 'Godot 4' },
      sprite_map: {
        'gun_fire_576x32.png': { enabled: true, cols: 6, rows: 1, fps: 14, pixelated: true },
      },
    },
  });
  const created = saved.structuredContent?.asset;
  if (!created || created.id !== 'silver_pulse_rifle' || created.slug !== 'silver_pulse_rifle') {
    throw new Error(`Expected clean ASCII slug folder id 'silver_pulse_rifle', got id=${created?.id} slug=${created?.slug}`);
  }
  if (!created.styleTags.includes('科幻/赛博') || !created.usageTags.includes('武器/装备')) {
    throw new Error(`Synonym normalization failed: style=${JSON.stringify(created.styleTags)}, usage=${JSON.stringify(created.usageTags)}`);
  }

  // Verify 4-role classification:
  // basePng & firePng -> deliverable; maskPng & shader -> engine; previewHtml & 10x upscaledPosterPng -> preview; py -> source
  const roleByName = Object.fromEntries(created.files.map((f) => [f.name, f.role]));
  if (roleByName['silver_rifle_64x32.png'] !== 'deliverable') throw new Error(`Bad role for base png: ${roleByName['silver_rifle_64x32.png']}`);
  if (roleByName['gun_fire_576x32.png'] !== 'deliverable') throw new Error(`Bad role for fire png: ${roleByName['gun_fire_576x32.png']}`);
  if (roleByName['silver_rifle_640x320.png'] !== 'preview') throw new Error(`10x upscaled poster should be preview, got: ${roleByName['silver_rifle_640x320.png']}`);
  if (roleByName['gun_preview.html'] !== 'preview') throw new Error(`HTML should be preview, got: ${roleByName['gun_preview.html']}`);
  if (roleByName['mask_fx.png'] !== 'engine') throw new Error(`Bad role for mask png: ${roleByName['mask_fx.png']}`);
  if (roleByName['gun_glow.gdshader'] !== 'engine') throw new Error(`Bad role for shader: ${roleByName['gun_glow.gdshader']}`);
  if (roleByName['build_gun.py'] !== 'source') throw new Error(`Bad role for py: ${roleByName['build_gun.py']}`);

  // Verify standard v2.0 package layout normalization on save_asset:
  // main/ -> deliverables, engine/ -> mask & shader, gallery/ -> 10x poster, source/ -> .py, root -> .html
  const relByName = Object.fromEntries(created.files.map((f) => [f.name, f.relPath]));
  if (relByName['silver_rifle_64x32.png'] !== 'main/silver_rifle_64x32.png') {
    throw new Error(`Expected main/silver_rifle_64x32.png, got: ${relByName['silver_rifle_64x32.png']}`);
  }
  if (relByName['gun_glow.gdshader'] !== 'engine/gun_glow.gdshader') {
    throw new Error(`Expected engine/gun_glow.gdshader, got: ${relByName['gun_glow.gdshader']}`);
  }
  if (relByName['silver_rifle_640x320.png'] !== 'gallery/silver_rifle_640x320.png') {
    throw new Error(`Expected gallery/silver_rifle_640x320.png, got: ${relByName['silver_rifle_640x320.png']}`);
  }
  if (relByName['build_gun.py'] !== 'source/build_gun.py') {
    throw new Error(`Expected source/build_gun.py, got: ${relByName['build_gun.py']}`);
  }
  if (relByName['gun_preview.html'] !== 'gun_preview.html') {
    throw new Error(`Expected root gun_preview.html, got: ${relByName['gun_preview.html']}`);
  }
  if (!created.spriteMap?.['main/gun_fire_576x32.png']?.enabled) {
    throw new Error(`Expected basename sprite_map key to remap to main/gun_fire_576x32.png, got: ${JSON.stringify(created.spriteMap)}`);
  }

  // Verify authenticated preview URL serves 200 for normalized nested path
  const authResp = await httpGetRaw(`${previewBaseUrl}/files/${encodeURIComponent(created.id)}/main/silver_rifle_64x32.png`);
  if (authResp.statusCode !== 200) {
    throw new Error(`Expected 200 for token-authenticated preview file request, got ${authResp.statusCode}`);
  }

  // Verify HTML HTTP preview bridge injects WebGL preserveDrawingBuffer, VaultControls, capture-cover & wheel bridge!
  const htmlBridgeResp = await httpGetRaw(
    `${previewBaseUrl}/files/${encodeURIComponent(created.id)}/gun_preview.html?vault_preview=1`,
  );
  if (
    htmlBridgeResp.statusCode !== 200 ||
    !htmlBridgeResp.body.includes('data-vault-head-bridge="1"') ||
    !htmlBridgeResp.body.includes('preserveDrawingBuffer') ||
    !htmlBridgeResp.body.includes('window.VaultControls') ||
    !htmlBridgeResp.body.includes('vault:capture-cover') ||
    !htmlBridgeResp.body.includes('vault:iframe-wheel')
  ) {
    throw new Error(`HTML HTTP preview bridge missing expected hooks: status=${htmlBridgeResp.statusCode}`);
  }

  // Verify removed dead setting godotPath is not exposed
  if ('godotPath' in (bootstrap.settings || {})) {
    throw new Error('Dead setting godotPath should have been removed from VaultSettings');
  }

  // Verify PNG metadata cache persisted to dataDir
  if (!fs.existsSync(path.join(tempDataDir, 'png-meta-cache.json'))) {
    throw new Error('Expected png-meta-cache.json to be persisted in dataDir');
  }

  // Verify show_asset_card omits bloated full-vault bootstrap!
  const cardCall = await rpc('tools/call', {
    name: 'show_asset_card',
    arguments: { asset_ids: [created.id] },
  });
  if (cardCall.structuredContent?.bootstrap !== undefined) {
    throw new Error('show_asset_card must NOT embed full vault bootstrap in CallToolResult');
  }
  if (cardCall.structuredContent?.cardAssets?.length !== 1) {
    throw new Error('show_asset_card failed to return matched cardAssets');
  }

  // Verify tokenized multi-word search & substring tag search!
  const multiWordSearch = await rpc('tools/call', {
    name: 'search_assets',
    arguments: { query: '脉冲步枪 开火', style_tag: '科幻', usage_tag: '武器' },
  });
  if (multiWordSearch.structuredContent?.count !== 1) {
    throw new Error(`Multi-word + substring tag search failed: ${JSON.stringify(multiWordSearch.structuredContent)}`);
  }

  // Verify update_asset: append new animation strip + sync modified shader from source project without creating _2!
  const reloadPng = path.join(tempSrcDir, 'gun_reload_512x48.png');
  fs.writeFileSync(reloadPng, makeMinimalPng(512, 48));
  // Modify shaderFile in tempSrcDir with newer content & mtime
  const updatedShaderText = 'shader_type canvas_item;\nuniform float glow = 2.0;\n';
  fs.writeFileSync(shaderFile, updatedShaderText, 'utf8');
  const futureTime = new Date(Date.now() + 5000);
  fs.utimesSync(shaderFile, futureTime, futureTime);

  const updatedRes = await rpc('tools/call', {
    name: 'update_asset',
    arguments: {
      asset_id: 'silver_pulse_rifle',
      add_paths: [reloadPng],
      sync_from_source: true,
      append_notes: '新增 8 帧换弹序列帧',
      sprite_map: {
        'gun_reload_512x48.png': { enabled: true, cols: 8, rows: 1, fps: 9, pixelated: true },
      },
    },
  });
  if (!updatedRes.structuredContent?.addedFiles?.includes('gun_reload_512x48.png')) {
    throw new Error('update_asset failed to add gun_reload_512x48.png');
  }
  if (!updatedRes.structuredContent?.syncedFiles?.includes('engine/gun_glow.gdshader')) {
    throw new Error(`update_asset failed to sync modified shader: ${JSON.stringify(updatedRes.structuredContent)}`);
  }
  const vaultShaderOnDisk = fs.readFileSync(
    path.join(tempVaultDir, 'silver_pulse_rifle', 'engine', 'gun_glow.gdshader'),
    'utf8',
  );
  if (!vaultShaderOnDisk.includes('glow = 2.0')) {
    throw new Error('Synced shader content did not update on disk');
  }

  // Verify export_to_project on Pixel Rifle with generate_godot_tres: true
  const expPixel = await rpc('tools/call', {
    name: 'export_to_project',
    arguments: { asset_id: created.id, target_dir: tempExportDir, generate_godot_tres: true },
  });
  const expPixelRes = expPixel.structuredContent;
  if (
    !expPixelRes.copiedFiles.includes('silver_rifle_64x32.png') ||
    !expPixelRes.copiedFiles.includes('gun_fire_576x32.png') ||
    !expPixelRes.copiedFiles.includes('gun_reload_512x48.png') ||
    !expPixelRes.copiedFiles.includes('gun_glow.gdshader')
  ) {
    throw new Error(`Missing expected pixel engine files: ${JSON.stringify(expPixelRes.copiedFiles)}`);
  }
  if (
    expPixelRes.copiedFiles.includes('silver_rifle_640x320.png') ||
    expPixelRes.copiedFiles.includes('gun_preview.html') ||
    expPixelRes.copiedFiles.includes('build_gun.py')
  ) {
    throw new Error(`Preview/10x-poster/source leaked into Godot export: ${JSON.stringify(expPixelRes.copiedFiles)}`);
  }
  if (!expPixelRes.generatedFiles?.includes('silver_pulse_rifle_frames.tres')) {
    throw new Error(`Expected silver_pulse_rifle_frames.tres generation, got: ${JSON.stringify(expPixelRes.generatedFiles)}`);
  }
  const tresText = fs.readFileSync(path.join(expPixelRes.exportedDir, 'silver_pulse_rifle_frames.tres'), 'utf8');
  if (!tresText.includes('type="SpriteFrames"') || !tresText.includes('res://assets/silver_pulse_rifle/gun_fire_576x32.png')) {
    throw new Error(`Invalid Godot 4 SpriteFrames .tres output:\n${tresText}`);
  }

  // 2. Test 3D Model Pack: .blend + Cycles hero/strip renders + *_showcase_3d.glb MUST NOT leak into Godot export!
  const model3dSrc = path.join(tempSrcDir, 'rifle_3d_src');
  fs.mkdirSync(model3dSrc, { recursive: true });
  fs.writeFileSync(path.join(model3dSrc, 'pulse_rifle_3d.glb'), 'glTF-mock-binary', 'utf8');
  fs.writeFileSync(path.join(model3dSrc, 'pulse_rifle_showcase_3d.glb'), 'glTF-diorama', 'utf8');
  fs.writeFileSync(path.join(model3dSrc, 'pulse_rifle_3d.blend'), 'BLENDER-mock', 'utf8');
  fs.writeFileSync(path.join(model3dSrc, '02_hero_front_3q.png'), makeMinimalPng(1280, 720));
  fs.writeFileSync(path.join(model3dSrc, 'anim_fire_strip.png'), makeMinimalPng(1500, 600));
  fs.writeFileSync(path.join(model3dSrc, 'build_rifle_3d.py'), 'import bpy\n', 'utf8');

  const saved3d = await rpc('tools/call', {
    name: 'save_asset',
    arguments: { paths: [model3dSrc], name: '银蓝脉冲步枪 3D（含开火/换弹动画）' },
  });
  const asset3d = saved3d.structuredContent?.asset;
  // Verify inferred clean ASCII slug from pulse_rifle_3d.glb even when Chinese name was used without explicit slug!
  if (asset3d.slug !== 'pulse_rifle_3d') {
    throw new Error(`Expected inferred ASCII slug 'pulse_rifle_3d', got '${asset3d.slug}'`);
  }
  // Verify multi-GLB pack defaults preview3dFile to showcase diorama while export skips showcase!
  if (!asset3d.preview3dFile.endsWith('pulse_rifle_showcase_3d.glb')) {
    throw new Error(`Expected multi-GLB preview3dFile to prefer showcase GLB, got '${asset3d.preview3dFile}'`);
  }
  const exp3d = await rpc('tools/call', {
    name: 'export_to_project',
    arguments: { asset_id: asset3d.id, target_dir: tempExportDir },
  });
  const exp3dRes = exp3d.structuredContent;
  if (exp3dRes.copiedFiles.length !== 1 || exp3dRes.copiedFiles[0] !== 'pulse_rifle_3d.glb') {
    throw new Error(`3D Godot export should copy ONLY pulse_rifle_3d.glb, got: ${JSON.stringify(exp3dRes.copiedFiles)}`);
  }
  if (!exp3dRes.exportedDir.endsWith(path.join('assets', 'pulse_rifle_3d'))) {
    throw new Error(`Expected clean ASCII Godot export dir assets/pulse_rifle_3d, got: ${exp3dRes.exportedDir}`);
  }

  // 3. Test Live2D Pack: Web export keeps runtime/player.mjs & skips avatar.png; Godot export warns & skips .mjs!
  const live2dDir = path.join(tempSrcDir, 'live2d_demo');
  fs.mkdirSync(path.join(live2dDir, 'parts'), { recursive: true });
  fs.mkdirSync(path.join(live2dDir, 'runtime'), { recursive: true });
  fs.writeFileSync(path.join(live2dDir, 'rig.json'), '{"schema":2,"parts":[]}', 'utf8');
  fs.writeFileSync(path.join(live2dDir, 'preview.png'), makeMinimalPng(512, 512));
  fs.writeFileSync(path.join(live2dDir, 'avatar.png'), makeMinimalPng(256, 256));
  fs.writeFileSync(path.join(live2dDir, 'parts', 'face_base.png'), makeMinimalPng(256, 256));
  fs.writeFileSync(path.join(live2dDir, 'runtime', 'player.mjs'), 'export const ok = true;\n', 'utf8');
  fs.writeFileSync(path.join(live2dDir, 'LICENSE.md'), 'MIT\n', 'utf8');

  const savedLive2d = await rpc('tools/call', {
    name: 'save_asset',
    arguments: { paths: [live2dDir], name: '赛拉 Cyra Live2D', slug: 'cyra_live2d' },
  });
  const l2dAsset = savedLive2d.structuredContent?.asset;

  const expL2dWeb = await rpc('tools/call', {
    name: 'export_to_project',
    arguments: { asset_id: l2dAsset.id, target_dir: tempWebExportDir },
  });
  if (
    !expL2dWeb.structuredContent.copiedFiles.includes('runtime/player.mjs') ||
    !expL2dWeb.structuredContent.copiedFiles.includes('rig.json') ||
    expL2dWeb.structuredContent.copiedFiles.includes('avatar.png') ||
    expL2dWeb.structuredContent.copiedFiles.includes('LICENSE.md')
  ) {
    throw new Error(`Unexpected Live2D Web export files: ${JSON.stringify(expL2dWeb.structuredContent.copiedFiles)}`);
  }

  const expL2dGodot = await rpc('tools/call', {
    name: 'export_to_project',
    arguments: { asset_id: l2dAsset.id, target_dir: tempExportDir },
  });
  if (
    expL2dGodot.structuredContent.warnings.length === 0 ||
    expL2dGodot.structuredContent.copiedFiles.includes('runtime/player.mjs')
  ) {
    throw new Error(`Expected Godot compatibility warning & skipped .mjs on banana-live2d export: ${JSON.stringify(expL2dGodot.structuredContent)}`);
  }

  // 4. Verify collection create / rename / delete lifecycle still works with incremental cache!
  await rpc('tools/call', {
    name: 'app_manage_collection',
    arguments: { action: 'create', name: '待合并合集' },
  });
  await rpc('tools/call', {
    name: 'app_batch_update_assets',
    arguments: { ids: [created.id], moveFromCollection: '科幻枪械包', moveToCollection: '待合并合集' },
  });
  const renamed = await rpc('tools/call', {
    name: 'app_manage_collection',
    arguments: { action: 'rename', name: '待合并合集', newName: '脉冲武器库' },
  });
  if (renamed.structuredContent?.updatedAssets !== 1) throw new Error('Collection rename failed');
  const deletedCol = await rpc('tools/call', {
    name: 'app_manage_collection',
    arguments: { action: 'delete', name: '脉冲武器库' },
  });
  if (deletedCol.structuredContent?.updatedAssets !== 1) throw new Error('Collection delete failed');

  // 5. Verify Scheme B: Legacy messy folder diagnostics + One-Click Standardization & Format Repair!
  const legacyDirName = '旧版血肉狙击_3D（散乱测试）';
  const legacyDir = path.join(tempVaultDir, legacyDirName);
  fs.mkdirSync(legacyDir, { recursive: true });
  fs.writeFileSync(path.join(legacyDir, 'legacy_sniper_3d.glb'), 'glTF-main', 'utf8');
  fs.writeFileSync(path.join(legacyDir, 'legacy_sniper_showcase_3d.glb'), 'glTF-show', 'utf8');
  fs.writeFileSync(path.join(legacyDir, 'vein_pulse.gdshader'), 'shader_type spatial;\n', 'utf8');
  fs.writeFileSync(path.join(legacyDir, '02_hero_front_3q.png'), makeMinimalPng(1280, 720));
  fs.writeFileSync(path.join(legacyDir, 'anim_reload_strip.png'), makeMinimalPng(1440, 720));
  fs.writeFileSync(path.join(legacyDir, 'legacy_sniper.blend'), 'BLENDER-src', 'utf8');
  fs.writeFileSync(
    path.join(legacyDir, 'asset.json'),
    JSON.stringify(
      {
        name: '旧版血肉狙击 3D',
        category: 'model3d',
        primaryFile: 'legacy_sniper_3d.glb',
        preview3dFile: 'legacy_sniper_3d.glb',
        fileRoles: {
          '"02_hero_front_3q.png"': 'preview',
        },
        spriteMap: {
          'anim_reload_strip.png': { enabled: true, cols: 4, rows: 1, fps: 8 },
        },
      },
      null,
      2,
    ),
    'utf8',
  );

  await rpc('tools/call', { name: 'scan_vault', arguments: {} });
  const diagRes = await rpc('tools/call', {
    name: 'app_diagnose_asset',
    arguments: { id: legacyDirName },
  });
  const diagReport = diagRes.structuredContent?.report;
  const detectedCodes = (diagReport?.issues || []).map((i) => i.code);
  for (const expectedCode of [
    'flat_unorganized_layout',
    'non_ascii_folder_name',
    'quoted_or_stale_meta_keys',
    'misconfigured_preview_sprite',
  ]) {
    if (!detectedCodes.includes(expectedCode)) {
      throw new Error(`Expected diagnose issue '${expectedCode}', got: ${JSON.stringify(detectedCodes)}`);
    }
  }

  const repairRes = await rpc('tools/call', {
    name: 'app_repair_asset',
    arguments: {
      id: legacyDirName,
      normalizeLayout: true,
      renameFolderToSlug: true,
    },
  });
  const repairedAsset = repairRes.structuredContent?.asset;
  const postReport = repairRes.structuredContent?.report;
  if (!repairedAsset || repairedAsset.id !== 'legacy_sniper_3d') {
    throw new Error(`Expected legacy folder renamed to 'legacy_sniper_3d', got: ${repairedAsset?.id}`);
  }
  if (!postReport?.isStandardLayout || postReport.issues.length !== 0) {
    throw new Error(`Expected 0 issues after full repair, got: ${JSON.stringify(postReport)}`);
  }
  if (!fs.existsSync(path.join(tempVaultDir, 'legacy_sniper_3d', 'main', 'legacy_sniper_3d.glb'))) {
    throw new Error('Expected main/legacy_sniper_3d.glb on disk after normalization');
  }

  // Verify One-Click Whole-Vault Batch Diagnose & Batch Repair (`app_diagnose_all_assets` + `app_batch_repair_assets`)
  const legacyDir2 = path.join(tempVaultDir, '旧版像素特效_2（批量测试）');
  fs.mkdirSync(legacyDir2, { recursive: true });
  fs.writeFileSync(path.join(legacyDir2, 'slash_fx_6f.png'), makeMinimalPng(384, 64));
  fs.writeFileSync(path.join(legacyDir2, 'build_fx.py'), 'print(1)\n', 'utf8');
  await rpc('tools/call', { name: 'scan_vault', arguments: {} });

  const allDiag = await rpc('tools/call', { name: 'app_diagnose_all_assets', arguments: {} });
  if ((allDiag.structuredContent?.summary?.assetsWithIssues || 0) < 1) {
    throw new Error(`Expected app_diagnose_all_assets to detect messy legacyDir2, got: ${JSON.stringify(allDiag.structuredContent)}`);
  }

  const batchRep = await rpc('tools/call', {
    name: 'app_batch_repair_assets',
    arguments: { normalizeLayout: true, renameFolderToSlug: true, fixFormatIssues: true },
  });
  if ((batchRep.structuredContent?.processedAssets || 0) < 1) {
    throw new Error(`Expected app_batch_repair_assets to process legacyDir2, got: ${JSON.stringify(batchRep.structuredContent)}`);
  }

  // 6. Verify Recolor Variant Saving (`app_save_variant_asset`)!
  const variantRes = await rpc('tools/call', {
    name: 'app_save_variant_asset',
    arguments: {
      sourceAssetId: created.id,
      name: '银蓝脉冲步枪 · 猩红血能版',
      slug: 'silver_pulse_rifle_crimson',
      files: [
        {
          relPath: 'main/silver_rifle_64x32.png',
          base64: makeMinimalPng(64, 32, 1).toString('base64'),
        },
        {
          relPath: 'main/gun_fire_576x32.png',
          base64: makeMinimalPng(576, 32, 1).toString('base64'),
        },
      ],
      palette: ['#101420', '#B80A14', '#FF1C26'],
      notesAppend: '自动化测试换色变体',
    },
  });
  const variantAsset = variantRes.structuredContent?.asset;
  if (
    !variantAsset ||
    variantAsset.id !== 'silver_pulse_rifle_crimson' ||
    !variantAsset.spriteMap?.['main/gun_fire_576x32.png']?.enabled
  ) {
    throw new Error(`Variant asset creation failed to preserve spriteMap: ${JSON.stringify(variantAsset)}`);
  }

  // 7. Verify v2.1 Automatic Pre-Write Snapshots (`_versions/`) & Safe One-Click Rollback (`rollback_asset`)!
  const versionsBefore = await rpc('tools/call', {
    name: 'rollback_asset',
    arguments: { action: 'list', asset_id: 'silver_pulse_rifle' },
  });
  const snapList = versionsBefore.structuredContent?.versions || [];
  if (snapList.length < 1) {
    throw new Error(`Expected automatic pre-write snapshot in _versions/ after update_asset, got: ${JSON.stringify(snapList)}`);
  }
  // Ensure `_versions/` NEVER leaks into asset.files or Godot export!
  const detailCheck = await rpc('tools/call', {
    name: 'get_asset_detail',
    arguments: { asset_id: 'silver_pulse_rifle' },
  });
  if ((detailCheck.structuredContent?.asset?.files || []).some((f) => f.relPath.includes('_versions'))) {
    throw new Error('_versions snapshot directory leaked into asset.files!');
  }
  const targetSnapId = snapList[snapList.length - 1].id;
  const rollbackRes = await rpc('tools/call', {
    name: 'rollback_asset',
    arguments: { action: 'restore', asset_id: 'silver_pulse_rifle', version_id: targetSnapId },
  });
  if (!rollbackRes.structuredContent?.safetyBackup?.id) {
    throw new Error('rollback_asset should create a safetyBackup snapshot before restoring');
  }
  const restoredShader = fs.readFileSync(
    path.join(tempVaultDir, 'silver_pulse_rifle', 'engine', 'gun_glow.gdshader'),
    'utf8',
  );
  if (restoredShader.includes('glow = 2.0')) {
    throw new Error(`Expected shader content to roll back to pre-sync state, got:\n${restoredShader}`);
  }

  // 8. Verify v2.1 Companion Asset Relations (`relations`), Batch Binding & Linked Export (`include_related: true`)!
  const ammoPng = path.join(tempSrcDir, 'em_127mm_bolt_16x8.png');
  fs.writeFileSync(ammoPng, makeMinimalPng(16, 8));
  const savedAmmo = await rpc('tools/call', {
    name: 'save_asset',
    arguments: {
      paths: [ammoPng],
      name: '12.7mm 电磁穿甲弹',
      slug: 'em_127mm_ammo',
      category: 'pixel',
    },
  });
  const ammoAsset = savedAmmo.structuredContent?.asset;

  // Batch-bind 1 ammo asset to multiple weapons at once
  await rpc('tools/call', {
    name: 'app_batch_update_assets',
    arguments: {
      ids: ['silver_pulse_rifle', 'silver_pulse_rifle_crimson'],
      addRelation: { targetId: ammoAsset.id, role: 'ammo_projectile', note: '标准配发穿甲弹' },
    },
  });
  const expWithRel = await rpc('tools/call', {
    name: 'export_to_project',
    arguments: {
      asset_id: 'silver_pulse_rifle',
      target_dir: tempExportDir,
      include_related: true,
    },
  });
  if (
    !expWithRel.structuredContent?.exportedRelated?.some((r) => r.slug === 'em_127mm_ammo') ||
    !fs.existsSync(path.join(tempExportDir, 'assets', 'em_127mm_ammo', 'em_127mm_bolt_16x8.png'))
  ) {
    throw new Error(`include_related export failed to export linked ammo: ${JSON.stringify(expWithRel.structuredContent)}`);
  }

  // 9. Verify v2.1 Long Static Weapon (`112x44`, ratio 2.55) is NOT mis-detected as 3x1 strip,
  //    AND previously mis-sliced 112x44 static images are diagnosed & auto-repaired cleanly!
  const longGunDir = path.join(tempVaultDir, 'em_long_spear_test');
  fs.mkdirSync(path.join(longGunDir, 'main'), { recursive: true });
  fs.writeFileSync(path.join(longGunDir, 'main', 'spear_firearm_112x44.png'), makeMinimalPng(112, 44));
  fs.writeFileSync(path.join(longGunDir, 'main', 'spear_melee_112x44.png'), makeMinimalPng(112, 44));
  fs.writeFileSync(path.join(longGunDir, 'main', 'spear_fire_672x44.png'), makeMinimalPng(672, 44));
  fs.writeFileSync(
    path.join(longGunDir, 'asset.json'),
    JSON.stringify(
      {
        name: '电磁变形长矛步枪（静态误切测试）',
        slug: 'em_long_spear_test',
        category: 'pixel',
        spec: { baseSize: '112x44' },
        spriteMap: {
          'main/spear_firearm_112x44.png': { enabled: true, cols: 3, rows: 1, fps: 12, pixelated: true },
          'main/spear_fire_672x44.png': { enabled: true, cols: 6, rows: 1, fps: 12, pixelated: true },
        },
      },
      null,
      2,
    ),
    'utf8',
  );
  await rpc('tools/call', { name: 'scan_vault', arguments: {} });
  const spearDiag = await rpc('tools/call', {
    name: 'app_diagnose_asset',
    arguments: { id: 'em_long_spear_test' },
  });
  const spearIssues = spearDiag.structuredContent?.report?.issues || [];
  if (!spearIssues.some((i) => i.code === 'misconfigured_static_base_sprite' && i.targetRelPath === 'main/spear_firearm_112x44.png')) {
    throw new Error(`Expected misconfigured_static_base_sprite for 112x44 static firearm, got: ${JSON.stringify(spearIssues)}`);
  }
  if (spearIssues.some((i) => i.code === 'unconfigured_pixel_strip' && i.targetRelPath === 'main/spear_melee_112x44.png')) {
    throw new Error(`Regression: 112x44 static melee image falsely flagged as unconfigured_pixel_strip: ${JSON.stringify(spearIssues)}`);
  }
  const spearRep = await rpc('tools/call', {
    name: 'app_repair_asset',
    arguments: { id: 'em_long_spear_test' },
  });
  if (spearRep.structuredContent?.asset?.spriteMap?.['main/spear_firearm_112x44.png']?.enabled !== false) {
    throw new Error('Expected misconfigured_static_base_sprite repair to disable slicing on 112x44 static firearm');
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        serverVersion: init.serverInfo?.version,
        toolCount: tools.tools.length,
        appHtmlKB: Number((appHtml.length / 1024).toFixed(1)),
        cardHtmlKB: Number((cardHtml.length / 1024).toFixed(1)),
        verifiedV21: {
          tokenProtectedPreviewHttp: true,
          pngMetaCachePersisted: true,
          cardPayloadOmitsFullBootstrap: true,
          pixelExportFiles: expPixelRes.copiedFiles,
          generatedGodotTres: expPixelRes.generatedFiles,
          model3dExportFiles: exp3dRes.copiedFiles,
          live2dWebExportFiles: expL2dWeb.structuredContent.copiedFiles,
          live2dGodotWarnings: expL2dGodot.structuredContent.warnings.length,
          updateAssetAndSourceSyncOk: true,
          multiTokenAndFuzzyTagSearchOk: true,
          autoSnapshotAndRollbackOk: true,
          companionRelationsAndLinkedExportOk: true,
          staticLongWeaponProtectionAndRepairOk: true,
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
  fs.rmSync(tempWebExportDir, { recursive: true, force: true });
}
