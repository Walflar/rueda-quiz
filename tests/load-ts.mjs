import { build } from 'esbuild';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Carga módulos TypeScript del Worker en Node sin depender de tsx.
 * esbuild ya viene con wrangler, así que no añade una dependencia nueva.
 */
export async function loadTs(entryCode, resolveDir) {
  const result = await build({
    stdin: {
      contents: entryCode,
      resolveDir,
      loader: 'ts',
      sourcefile: 'test-entry.ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    write: false,
  });

  const code = result.outputFiles[0].text;
  const dir = await mkdtemp(join(tmpdir(), 'rueda-quiz-test-'));
  const file = join(dir, 'bundle.mjs');
  await writeFile(file, code, 'utf8');
  return import(pathToFileURL(file).href);
}
