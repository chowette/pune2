import { defineConfig } from 'vitest/config';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { replayLogPlugin } from './dev/replay-log-plugin';

export default defineConfig(({ command, mode }) => ({
  base: './',
  publicDir: 'assets',
  // Replay logs are written only by the localhost server, never by the one exposed to the LAN.
  plugins: command === 'serve' && mode === 'https-lan' ? [basicSsl()] : [replayLogPlugin()],
  build: {
    rollupOptions: {
      input: ['index.html', 'controller/index.html'],
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // WU0 establishes the harness; the stream work units add the first tests.
    passWithNoTests: true,
  },
}));
