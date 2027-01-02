import { defineConfig } from 'tsdown'
export default defineConfig([
  {
    entry: {
      index: 'src/index.ts',
      contracts: 'src/contracts.ts',
      core: 'src/core.ts',
      'answer-text': 'src/answer-text.ts',
      answers: 'src/answers.ts',
      widget: 'src/widget.tsx',
      styles: 'src/host-styles.ts',
      copy: 'src/copy.ts',
    },
    format: ['esm'], dts: true, clean: true, outDir: 'lib', platform: 'node', target: 'node22', sourcemap: true, hash: false,
    // The shared RPC helper is embedded so a linked package reload has one atomic Host generation.
    deps: {
      neverBundle: ['@deepseek-ai/cordis', '@deepseek-ai/dsh-agent', '@deepseek-ai/dsh-llm', '@deepseek-ai/dsh-session', '@deepseek-ai/dsh-tools', '@deepseek-ai/dsh-client-ui-primitives', 'react', 'react/jsx-runtime', 'react-dom'],
      alwaysBundle: ['@klarkxy/dsh-plugin-kit/host-rpc', '@klarkxy/dsh-plugin-kit/logger', '@klarkxy/dsh-plugin-kit/log-shared', '@klarkxy/dsh-plugin-kit/official-ui'],
    },
    outExtensions: () => ({ dts: '.d.ts', js: '.js' }),
  },
  {
    entry: { 'client.inner': 'src/client.tsx' }, format: ['cjs'], dts: false, clean: false, outDir: 'lib',
    platform: 'browser', target: 'es2022', sourcemap: true, hash: false,
    define: { 'process.env.NODE_ENV': '"production"', __DEEP_VIEW_CHUNKS__: 'true' },
    // Mafs imports KaTeX only for its unused LaTeX component. Let the bundler
    // discard that import while keeping any future live KaTeX exports intact.
    plugins: [{
      name: 'deep-view-unused-math-renderer',
      transform(code, id) {
        if (id.replaceAll('\\', '/').endsWith('/katex/dist/katex.mjs')) return { code, moduleSideEffects: false }
      },
    }],
    outputOptions: options => ({ ...options, codeSplitting: false }),
    deps: {
      neverBundle: ['react', 'react/jsx-runtime', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives'],
      alwaysBundle: ['@dagrejs/dagre', '@klarkxy/dsh-plugin-kit/official-ui', '@klarkxy/dsh-plugin-kit/client-logger', '@klarkxy/dsh-plugin-kit/log-shared', 'jsonrepair', 'mafs', 'parse5'],
    },
    outExtensions: () => ({ dts: '.d.ts', js: '.cjs' }),
  },
  {
    entry: { 'client.map': 'src/map-runtime.ts' }, format: ['cjs'], dts: false, clean: false, outDir: 'lib',
    platform: 'browser', target: 'es2022', sourcemap: false, hash: false,
    // MapLibre receives a same-origin worker URL from map-runtime. Its ESM
    // fallback must not make the browser factory require Node's url module.
    define: { 'import.meta.url': 'document.baseURI' },
    deps: { alwaysBundle: ['maplibre-gl'] },
    outputOptions: options => ({
      ...options,
      banner: 'window.__ModuleLoader__.load({ id: "@klarkxy/dsh-deep-view", chunk: "client.map.js", factory: (require) => { var module = { exports: {} }; var exports = module.exports;',
      footer: 'return module.exports; } });',
    }),
    outExtensions: () => ({ js: '.js' }),
  },
])
