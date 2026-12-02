import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'node:path';
import { cp } from 'node:fs/promises';
const root = import.meta.dirname;
const local = (path: string) => resolve(root, 'vendor', path);
export default defineConfig({
  plugins: [react(), tailwindcss(), {
    name: 'local-courseware-fonts',
    async writeBundle() {
      await cp(local('packages/courseware-runtime/assets/courseware-fonts'), resolve(root, 'dist/courseware-fonts'), { recursive: true });
    },
    configureServer(server) {
      server.middlewares.use((request, _response, next) => {
        if (request.url?.startsWith('/courseware-fonts/')) {
          const member = request.url.slice('/courseware-fonts/'.length);
          if (/^[\w@./-]+$/u.test(member) && !member.split('/').includes('..'))
            request.url = `/@fs/${local('packages/courseware-runtime/assets/courseware-fonts')}/${member}`;
        }
        next();
      });
    },
  }],
  resolve: {
    dedupe: ['react', 'react-dom', 'zustand', 'i18next'],
    alias: [
      { find: '@pi-desktop/shared', replacement: local('packages/shared/src/index.ts') },
      { find: '@pi-desktop/i18n', replacement: local('packages/i18n/src/index.ts') },
      { find: '@pi-desktop/courseware-runtime/player.css', replacement: local('packages/courseware-runtime/src/player.css') },
      { find: '@pi-desktop/courseware-runtime/player', replacement: local('packages/courseware-runtime/src/player.ts') },
    ],
  },
  server: { fs: { strict: true, allow: [root] } },
  build: { outDir: 'dist', chunkSizeWarningLimit: 2500 },
});
