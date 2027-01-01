import { defineConfig } from 'tsdown'
export default defineConfig([
  {
    entry: { index: 'src/index.ts', 'mcp-stdio-forwarder': 'src/mcp-stdio-forwarder.mjs' },
    format: ['esm'], dts: true, clean: true, outDir: 'lib', platform: 'node', target: 'node22', sourcemap: true, hash: false,
    deps: {
      alwaysBundle: [
        '@klarkxy/dsh-plugin-kit/cli-process',
        '@klarkxy/dsh-plugin-kit/host-rpc',
        '@klarkxy/dsh-plugin-kit/logger',
        '@klarkxy/dsh-plugin-kit/log-shared',
      ],
      neverBundle: ['@deepseek-ai/cordis', '@deepseek-ai/dsh-llm', '@deepseek-ai/dsh-storage-domain', '@agentclientprotocol/sdk', '@modelcontextprotocol/server', 'zod'],
    },
    outExtensions: () => ({ dts: '.d.ts', js: '.js' }),
  },
  {
    entry: { 'client.inner': 'src/client.tsx' }, format: ['cjs'], dts: false, clean: false, outDir: 'lib',
    platform: 'browser', target: 'es2022', sourcemap: true, hash: false,
    deps: {
      neverBundle: ['react', 'react/jsx-runtime', '@deepseek-ai/dsh-client-ui-primitives'],
      alwaysBundle: ['@klarkxy/dsh-plugin-kit/official-ui', '@klarkxy/dsh-plugin-kit/ui-helpers', '@klarkxy/dsh-plugin-kit/client-utils', '@klarkxy/dsh-plugin-kit/client-logger', '@klarkxy/dsh-plugin-kit/log-shared'],
    },
    outExtensions: () => ({ js: '.cjs' }),
  },
])
