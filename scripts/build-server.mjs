import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

fs.mkdirSync(distDir, { recursive: true });

// Rename index.html produced by vite-plugin-singlefile -> app.html
const indexHtml = path.join(distDir, 'index.html');
const appHtml = path.join(distDir, 'app.html');
if (fs.existsSync(indexHtml)) {
  fs.copyFileSync(indexHtml, appHtml);
  fs.unlinkSync(indexHtml);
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

console.log('Built dist/server.mjs and dist/app.html successfully.');
