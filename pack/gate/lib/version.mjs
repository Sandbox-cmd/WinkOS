// The release's version, read from one place: the plugin's own manifest, which the host app reads
// too (stage 8 contract, rulings of 11 December 2026: one version everywhere, read from one place).
// The gate reports it as its own version, and the kit that ships in the pack carries it.

import { readFileSync } from 'node:fs';

const MANIFEST = new URL('../../.claude-plugin/plugin.json', import.meta.url);

export const VERSION = JSON.parse(readFileSync(MANIFEST, 'utf8')).version;
