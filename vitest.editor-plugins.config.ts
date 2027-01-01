import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig } from 'vitest/config'
const fromRoot = (rel: string) => join(import.meta.dirname, rel)
export default defineConfig({
  plugins: [{ name: 'css-as-text', enforce: 'pre', load(id) {
    const file = id.split('?')[0]; if (!file.endsWith('.css')) return null;
    return 'export default ' + JSON.stringify(readFileSync(file, 'utf8'));
  }, transform(_code, id) {
    const file = id.split('?')[0]; if (!file.endsWith('.css')) return null;
    return 'export default ' + JSON.stringify(readFileSync(file, 'utf8'));
  } }],
  resolve: { alias: {
      // The published primitives entry is a Vite build input: it statically
      // imports its own devDependencies (shiki, katex, clsx, …) and every
      // *.module.css, none of which a consumer installs. Node cannot load it,
      // so specs that reach a plugin's client half are pointed at a double that
      // renders the same elements, props and accessible names. See the module.
      "@deepseek-ai/dsh-client-ui-primitives": fromRoot("scripts/editor-plugins/ui-primitives-stub.tsx"),
      "@deepseek-ai/dsh-client-ui-slots/client": fromRoot("node_modules/@deepseek-ai/dsh-client-ui-slots/src/client/index.ts"),
      "@dsh-test/react-events": fromRoot("scripts/editor-plugins/react-events.ts"),
      "@klarkxy/dsh-model-route/model-picker": fromRoot("plugins/dsh-model-route/src/model-picker.ts"),
      "@klarkxy/dsh-model-route/ui": fromRoot("plugins/dsh-model-route/src/ui.tsx"),
      "@klarkxy/dsh-model-route/zod": fromRoot("plugins/dsh-model-route/src/zod.ts"),
      "@klarkxy/dsh-model-route/schemastery": fromRoot("plugins/dsh-model-route/src/schemastery.ts"),
      "@klarkxy/dsh-model-route": fromRoot("plugins/dsh-model-route/src/index.ts"),
      "@klarkxy/dsh-plugin-kit/contracts": fromRoot("plugins/dsh-plugin-kit/src/contracts.ts"),
      "@klarkxy/dsh-plugin-kit/cordis-root": fromRoot("plugins/dsh-plugin-kit/src/cordis-root.ts"),
      "@klarkxy/dsh-plugin-kit/cli-process": fromRoot("plugins/dsh-plugin-kit/src/cli-process.ts"),
      "@klarkxy/dsh-plugin-kit/cli-media": fromRoot("plugins/dsh-plugin-kit/src/cli-media.ts"),
      "@klarkxy/dsh-plugin-kit/log-shared": fromRoot("plugins/dsh-plugin-kit/src/log-shared.ts"),
      "@klarkxy/dsh-plugin-kit/logger": fromRoot("plugins/dsh-plugin-kit/src/logger.ts"),
      "@klarkxy/dsh-plugin-kit/client-logger": fromRoot("plugins/dsh-plugin-kit/src/client-logger.ts"),
      "@klarkxy/dsh-plugin-kit/host-rpc": fromRoot("plugins/dsh-plugin-kit/src/host-rpc.ts"),
      "@klarkxy/dsh-plugin-kit/domain": fromRoot("plugins/dsh-plugin-kit/src/domain.ts"),
      "@klarkxy/dsh-plugin-kit/model-settings": fromRoot("plugins/dsh-plugin-kit/src/model-settings.ts"),
      "@klarkxy/dsh-plugin-kit/model-settings-changes": fromRoot("plugins/dsh-plugin-kit/src/model-settings-changes.ts"),
      "@klarkxy/dsh-plugin-kit/model-settings-client": fromRoot("plugins/dsh-plugin-kit/src/model-settings-client.ts"),
      "@klarkxy/dsh-plugin-kit/client-utils": fromRoot("plugins/dsh-plugin-kit/src/client-utils.ts"),
      "@klarkxy/dsh-plugin-kit/model-picker": fromRoot("plugins/dsh-plugin-kit/src/model-picker.tsx"),
      "@klarkxy/dsh-plugin-kit/llm-call": fromRoot("plugins/dsh-plugin-kit/src/llm-call.ts"),
      "@klarkxy/dsh-plugin-kit/auxiliary-context": fromRoot("plugins/dsh-plugin-kit/src/auxiliary-context.ts"),
      "@klarkxy/dsh-plugin-kit/official-ui": fromRoot("plugins/dsh-plugin-kit/src/official-ui.ts"),
      "@klarkxy/dsh-plugin-kit/overlay-a11y": fromRoot("plugins/dsh-plugin-kit/src/overlay-a11y.ts"),
      "@klarkxy/dsh-plugin-kit/ui-helpers": fromRoot("plugins/dsh-plugin-kit/src/ui-helpers.tsx"),
      "@klarkxy/dsh-plugin-kit": fromRoot("plugins/dsh-plugin-kit/src/index.ts"),
      "@klarkxy/dsh-current-title/contracts": fromRoot("plugins/dsh-current-title/src/contracts.ts"),
      "@klarkxy/dsh-current-title": fromRoot("plugins/dsh-current-title/src/index.ts"),
  } },
  test: { watch: false, maxWorkers: 2, setupFiles: ['./scripts/editor-plugins/react-jsdom-setup.ts'], include: ['plugins/*/src/**/*.spec.{ts,tsx}', 'plugins/*/test/**/*.spec.{ts,tsx}', 'scripts/editor-plugins/*.spec.mjs'] },
})
