import { createServer } from 'vite';
import { createGameServer } from './index.ts';

const game = createGameServer({ profileDirectory: process.env.FISH_PROFILE_DIRECTORY ?? '.data/profiles' });
let vite: Awaited<ReturnType<typeof createServer>> | undefined;
let stopping = false;
async function stop(code = 0) {
  if (stopping) return; stopping = true;
  await Promise.allSettled([game.close(), vite?.close()]);
  process.exit(code);
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { void stop(); });
try {
  const port = await game.listen();
  console.log(`Ocean multiplayer server: http://localhost:${port}`);
  vite = await createServer();
  await vite.listen();
  vite.printUrls();
} catch (error) { console.error(error); await stop(1); }
