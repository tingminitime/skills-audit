#!/usr/bin/env node
// Entry point: wires the real dependencies into `run`.

import { readFileSync } from 'node:fs';
import { listSkills } from 'skills';
import { run } from './cli.ts';
import { ghAuthToken } from './github.ts';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  version: string;
};

process.exitCode = await run(process.argv.slice(2), {
  listSkills,
  fetch: globalThis.fetch,
  env: process.env,
  cwd: process.cwd(),
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  color: Boolean(process.stdout.isTTY && process.stdout.hasColors?.()),
  ghToken: ghAuthToken,
  version,
});
