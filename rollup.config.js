import resolve from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';
import terser from '@rollup/plugin-terser';
import postcss from 'rollup-plugin-postcss';
import copy from 'rollup-plugin-copy';

const production = process.env.NODE_ENV === 'production' || !process.env.ROLLUP_WATCH;

const forgeViewer = {
  input: 'src/forge/viewer/main.js',
  output: {
    format: 'es',
    file: 'static/viewer/viewer.js',
    inlineDynamicImports: true
  },
  plugins: [
    copy({
      targets: [
        { src: 'src/forge/viewer/index.html', dest: 'static/viewer' },
        { src: 'public/icon_80x80.png', dest: 'static/viewer' },
        { src: 'public/mermaid-icon.svg', dest: 'static/viewer' },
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
  output: {
    format: 'es',
    file: 'static/editor/editor.js',
    inlineDynamicImports: true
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
  output: {
    format: 'es',
    file: 'static/generator/generator.js',
    inlineDynamicImports: true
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
