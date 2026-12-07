import { resolve } from 'node:path';

const ROOT_DIR = resolve(import.meta.dir, '..');

export async function buildClient(): Promise<void> {
  const result = await Bun.build({
    entrypoints: [resolve(ROOT_DIR, 'client/app.ts')],
    outdir: resolve(ROOT_DIR, 'public'),
    naming: 'app.js',
    target: 'browser',
    sourcemap: 'external',
    minify: false,
  });

  if (!result.success) {
    const details = result.logs.map((l) => l.message).join('\n');
    throw new Error(`Client build failed:\n${details}`);
  }
}

if (import.meta.main) {
  await buildClient();
  console.log('Built client bundle to public/app.js');
}
