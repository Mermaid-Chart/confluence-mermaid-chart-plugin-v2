import resolve from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';
import terser from '@rollup/plugin-terser';
import postcss from 'rollup-plugin-postcss';
import copy from 'rollup-plugin-copy';
import replace from '@rollup/plugin-replace';

// Build reads .env like `npm start` does (real env vars still win); no .env is fine, e.g. in CI.
try { process.loadEnvFile(); } catch { /* no .env */ }

const production = process.env.NODE_ENV === 'production' || !process.env.ROLLUP_WATCH;

// The viewer builds the Share link from this and never calls our server. Same default as the
// remote server (api/index.js); build with MC_BASE_URL set for staging or production.
const MC_BASE_URL = (process.env.MC_BASE_URL || 'https://mermaid.ai').replace(/\/+$/, '');

const forgeViewer = {
  input: 'src/forge/viewer/main.js',
  // Not inlined into one file: the Mermaid library (theme switch in full screen) is large, so it
  // stays in lazy chunks and only the full-screen view downloads it. The page view stays small.
  output: {
    format: 'es',
    dir: 'static/viewer',
    entryFileNames: 'viewer.js',
    chunkFileNames: 'chunks/[name]-[hash].js'
  },
  plugins: [
    replace({
      preventAssignment: true,
      values: { __MC_BASE_URL__: JSON.stringify(MC_BASE_URL) }
    }),
    copy({
      targets: [
        { src: 'src/forge/viewer/index.html', dest: 'static/viewer' },
        { src: 'public/icon_80x80.png', dest: 'static/viewer' },
        { src: 'public/mermaid-icon.svg', dest: 'static/viewer' },
        { src: 'public/insert-mermaid-icon.svg', dest: 'static/viewer' },
        { src: 'public/mermaid-icon-256.png', dest: 'static/viewer' }
      ]
    }),
    postcss({
      extract: 'viewer.css',
      minimize: production,
      config: false
    }),
    resolve({ browser: true }),
    commonjs(),
    production && terser()
  ]
};

const forgeEditor = {
  input: 'src/forge/editor/main.js',
  // Mermaid (drawing the diagram on Save) stays in lazy chunks, as in the viewer: the editor opens
  // without downloading it.
  output: {
    format: 'es',
    dir: 'static/editor',
    entryFileNames: 'editor.js',
    chunkFileNames: 'chunks/[name]-[hash].js'
  },
  plugins: [
    copy({
      targets: [
        { src: 'src/forge/editor/index.html', dest: 'static/editor' },
        { src: 'public/spinner.svg', dest: 'static/editor' },
        { src: 'public/mermaid-icon.svg', dest: 'static/editor' },
        { src: 'public/design-icons/*.svg', dest: 'static/editor/design-icons' }
      ]
    }),
    postcss({
      extract: 'editor.css',
      minimize: production,
      config: false
    }),
    resolve({
      browser: true,
      dedupe: ['preact']
    }),
    commonjs(),
    production && terser()
  ]
};

const forgeGenerator = {
  input: 'src/forge/generator/main.js',
  // Mermaid Chart's renderer (drawing the diagram for the page on Save) stays in lazy chunks, as in
  // the editor: the dialog opens without downloading it.
  output: {
    format: 'es',
    dir: 'static/generator',
    entryFileNames: 'generator.js',
    chunkFileNames: 'chunks/[name]-[hash].js'
  },
  plugins: [
    copy({
      targets: [
        { src: 'src/forge/generator/index.html', dest: 'static/generator' },
        { src: 'public/spinner.svg', dest: 'static/generator' },
        { src: 'public/mermaid-icon.svg', dest: 'static/generator' },
        { src: 'public/design-icons/*.svg', dest: 'static/generator/design-icons' }
      ]
    }),
    postcss({
      extract: 'generator.css',
      minimize: production,
      config: false
    }),
    resolve({
      browser: true,
      dedupe: ['preact']
    }),
    commonjs(),
    production && terser()
  ]
};

export default [forgeViewer, forgeEditor, forgeGenerator];
