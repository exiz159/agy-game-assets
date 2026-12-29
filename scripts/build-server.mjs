import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const distCardDir = path.join(rootDir, 'dist-card');

fs.mkdirSync(distDir, { recursive: true });

// 1. Move index.html produced by vite-plugin-singlefile -> dist/app.html
const indexHtml = path.join(distDir, 'index.html');
const appHtml = path.join(distDir, 'app.html');
if (fs.existsSync(indexHtml)) {
  fs.copyFileSync(indexHtml, appHtml);
  fs.unlinkSync(indexHtml);
}

// 2. Move lightweight card.html (zero Three.js) from dist-card/ -> dist/card.html
const builtCardHtml = path.join(distCardDir, 'card.html');
const targetCardHtml = path.join(distDir, 'card.html');
if (fs.existsSync(builtCardHtml)) {
  fs.copyFileSync(builtCardHtml, targetCardHtml);
  fs.rmSync(distCardDir, { recursive: true, force: true });
}

await esbuild.build({
  entryPoints: [path.join(rootDir, 'src', 'server', 'index.ts')],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  outfile: path.join(distDir, 'server.mjs'),
  sourcemap: false,
  minify: false,
  banner: {
    js: [
      "import { createRequire as __createRequire } from 'node:module';",
      'const require = __createRequire(import.meta.url);',
    ].join('\n'),
  },
});

const appKb = fs.existsSync(appHtml) ? (fs.statSync(appHtml).size / 1024).toFixed(1) : '0';
const cardKb = fs.existsSync(targetCardHtml) ? (fs.statSync(targetCardHtml).size / 1024).toFixed(1) : '0';
console.log(`Built dist/server.mjs, dist/app.html (${appKb} KB), and dist/card.html (${cardKb} KB) successfully.`);
