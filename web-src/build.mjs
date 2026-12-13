/* Rebuilds the locally bundled editor and terminal front ends. */
import esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const here = import.meta.dirname;
const vendor = path.resolve(here, '..', 'web', 'vendor');

fs.mkdirSync(vendor, { recursive: true });

esbuild.buildSync({
  entryPoints: [path.join(here, 'editor-entry.js')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: 'es2020',
  outfile: path.join(vendor, 'editor.bundle.js'),
  logLevel: 'info'
});

esbuild.buildSync({
  entryPoints: [path.join(here, 'xterm-entry.js')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: 'es2020',
  outfile: path.join(vendor, 'xterm.bundle.js'),
  logLevel: 'info'
});

fs.copyFileSync(
  path.join(here, 'node_modules', '@xterm', 'xterm', 'css', 'xterm.css'),
  path.join(vendor, 'xterm.css')
);

console.log('Built vendor/editor.bundle.js, vendor/xterm.bundle.js and vendor/xterm.css');
