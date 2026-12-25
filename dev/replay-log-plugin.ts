import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Plugin } from 'vite';

const MAX_BYTES = 5 * 1024 * 1024;

/** Dev server only: store the replay logs posted by `?debug` sessions in `debug-replays/`. */
export function replayLogPlugin(): Plugin {
  return {
    name: 'debug-replay-log',
    apply: 'serve',
    configureServer(server) {
      const folder = join(server.config.root, 'debug-replays');
      server.middlewares.use('/__replay', (request, response) => {
        const end = (status: number) => { response.statusCode = status; response.end(); };
        // The strict name keeps the write inside the folder.
        const name = /^\/([\w-]+)$/.exec(request.url ?? '')?.[1];
        if (request.method !== 'POST' || !name) return end(400);
        const chunks: Buffer[] = [];
        let size = 0;
        request.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size <= MAX_BYTES) chunks.push(chunk);
        });
        request.on('end', () => {
          if (size > MAX_BYTES) return end(413);
          mkdir(folder, { recursive: true })
            .then(() => writeFile(join(folder, `${name}.json`), Buffer.concat(chunks)))
            .then(() => end(204), () => end(500));
        });
      });
    },
  };
}
