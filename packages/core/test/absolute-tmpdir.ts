import { resolve } from 'node:path';

// A relative TMPDIR (TEMP, TMP on Windows) becomes an absolute one before a test
// makes its folder. The product ignores a relative XDG path, so a test that hands
// it one would read and write the developer's real cache and config.
for (const name of ['TMPDIR', 'TMP', 'TEMP']) {
  const value = process.env[name];
  if (value) process.env[name] = resolve(value);
}
