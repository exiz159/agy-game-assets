import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const pluginSourceDir = path.join(rootDir, 'plugin');
const distDir = path.join(rootDir, 'dist');
const releaseDir = path.join(rootDir, 'release');

const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const version = pkg.version || '1.0.0';
const zipName = `game-assets-v${version}.zip`;
const zipPath = path.join(releaseDir, zipName);

function copyRecursive(src, dest) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

const requiredBuildFiles = ['server.mjs', 'app.html', 'card.html'];
for (const file of requiredBuildFiles) {
  const full = path.join(distDir, file);
  if (!fs.existsSync(full)) {
    throw new Error(`Missing build artifact: ${full}. Run "pnpm run build" first.`);
  }
}

const stageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'game-assets-release-'));
const stagePluginDir = path.join(stageRoot, 'game-assets');

try {
  copyRecursive(pluginSourceDir, stagePluginDir);
  const stageDist = path.join(stagePluginDir, 'dist');
  fs.mkdirSync(stageDist, { recursive: true });

  for (const file of requiredBuildFiles) {
    fs.copyFileSync(path.join(distDir, file), path.join(stageDist, file));
  }

  fs.mkdirSync(releaseDir, { recursive: true });
  if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);

  if (process.platform === 'win32') {
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `$ProgressPreference = 'SilentlyContinue'; Compress-Archive -Path '${stagePluginDir}' -DestinationPath '${zipPath}' -Force`,
      ],
      { stdio: 'inherit' },
    );
  } else {
    execFileSync('zip', ['-rq', zipPath, 'game-assets'], {
      cwd: stageRoot,
      stdio: 'inherit',
    });
  }

  const sizeKb = (fs.statSync(zipPath).size / 1024).toFixed(1);
  console.log(`Packed GitHub release archive: ${zipPath} (${sizeKb} KB)`);
} finally {
  fs.rmSync(stageRoot, { recursive: true, force: true });
}
