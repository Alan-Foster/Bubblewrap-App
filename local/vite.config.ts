import path from 'node:path';
import { createServerModuleRunner, defineConfig, type Plugin } from 'vite';
import type * as LocalServer from './devvit-server';
import type * as App from '../src/server/app';

const root = path.resolve(import.meta.dirname, '..');
const inRoot = (file: string): string => path.resolve(root, file);

/** Runs the real game server inside Vite, with Reddit's services replaced by local ones. */
function localDevvit(): Plugin {
  return {
    name: 'local-devvit',
    async configureServer(server) {
      const runner = createServerModuleRunner(server.environments.ssr);
      const devvit = await runner.import<typeof LocalServer>(
        inRoot('local/devvit-server.ts')
      );

      server.middlewares.use('/local/events', (request, response) => {
        const channel = new URL(
          request.url ?? '',
          'http://local'
        ).searchParams.get('channel');
        response.writeHead(200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache',
        });
        response.write(':\n\n');
        const listener = (to: string, message: unknown): void => {
          if (to === channel)
            response.write(`data: ${JSON.stringify(message)}\n\n`);
        };
        devvit.listeners.add(listener);
        request.on('close', () => devvit.listeners.delete(listener));
      });

      server.middlewares.use((request, response, next) => {
        if (!request.url?.startsWith('/api/')) return next();
        const chunks: Buffer[] = [];
        request.on('data', (chunk: Buffer) => chunks.push(chunk));
        request.on('end', () => {
          void (async () => {
            const { app } = await runner.import<typeof App>(
              inRoot('src/server/app.ts')
            );
            const user = request.headers['x-local-user']?.toString();
            const post =
              request.headers['x-local-post']?.toString() ?? 't3_local0';
            const result = await devvit.actAs(user, post, () =>
              app.fetch(
                new Request(`http://local${request.originalUrl}`, {
                  method: request.method ?? 'GET',
                  headers: { 'content-type': 'application/json' },
                  ...(chunks.length > 0 ? { body: Buffer.concat(chunks) } : {}),
                })
              )
            );
            response.writeHead(result.status, {
              'content-type': 'application/json',
            });
            response.end(await result.text());
          })().catch((error: unknown) => {
            response.writeHead(500);
            response.end(String(error));
          });
        });
      });
    },
  };
}

export default defineConfig({
  root: inRoot('src/client'),
  resolve: {
    alias: {
      '@devvit/web/server': inRoot('local/devvit-server.ts'),
      '@devvit/web/client': inRoot('local/devvit-client.ts'),
    },
  },
  server: { port: 5199, strictPort: true, fs: { allow: [root] } },
  plugins: [localDevvit()],
});
