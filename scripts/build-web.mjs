// Bundles the browser app into dist/web.
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';

rmSync('dist/web', { recursive: true, force: true });
mkdirSync('dist/web', { recursive: true });

await build({
  entryPoints: ['src/web/app.ts'],
  bundle: true,
  minify: true,
  format: 'esm',
  target: 'es2022',
  outfile: 'dist/web/app.js',
});

cpSync('src/web/index.html', 'dist/web/index.html');
cpSync('src/web/styles.css', 'dist/web/styles.css');
console.log('web built -> dist/web');
