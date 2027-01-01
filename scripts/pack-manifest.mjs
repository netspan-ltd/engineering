import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { readConsumerArtifacts, sha256 } from './lib/consumer-artifacts.mjs';

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  try {
    const [flag, directory, ...extra] = process.argv.slice(2);
    if (flag !== '--artifacts' || !directory || directory.startsWith('-') || extra.length) {
      throw new Error('Usage: node scripts/pack-manifest.mjs --artifacts <dir>');
    }
    const manifest = Object.fromEntries(
      readConsumerArtifacts(directory).map(({ name, bytes }) => [name, sha256(bytes)]),
    );
    console.log(JSON.stringify(manifest, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
