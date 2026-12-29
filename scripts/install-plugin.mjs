import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const pluginSrcDir = path.join(rootDir, 'plugin');
const distDir = path.join(rootDir, 'dist');
const targetDir = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'game-assets');
const defaultVaultDir =
  process.platform === 'win32' && (fs.existsSync('D:\\Projects\\_game_assets') || fs.existsSync('D:\\Projects'))
    ? 'D:\\Projects\\_game_assets'
    : path.join(os.homedir(), 'GameAssets');

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);
    if (ent.isDirectory()) copyDir(s, d);
    else if (ent.isFile()) fs.copyFileSync(s, d);
  }
}

const requiredFiles = ['server.mjs', 'app.html', 'card.html'];
for (const file of requiredFiles) {
  if (!fs.existsSync(path.join(distDir, file))) {
    console.error(`Missing dist/${file}. Run \`pnpm run build\` first.`);
    process.exit(1);
  }
}

fs.mkdirSync(targetDir, { recursive: true });
copyDir(pluginSrcDir, targetDir);

const targetDist = path.join(targetDir, 'dist');
fs.mkdirSync(targetDist, { recursive: true });
for (const file of requiredFiles) {
  fs.copyFileSync(path.join(distDir, file), path.join(targetDist, file));
}

fs.mkdirSync(defaultVaultDir, { recursive: true });

console.log(`Installed plugin to: ${targetDir}`);
console.log(`Ensured local vault dir: ${defaultVaultDir}`);
