import { afterEach, describe, expect, it, vi } from 'vitest';
import { tmpdir } from 'node:os';
import { isAbsolute } from 'node:path';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('a relative temporary folder is absolute before a package runs its tests', () => {
  it.each(['cli', 'core', 'mcp'])('%s', async (name) => {
    for (const variable of ['TMPDIR', 'TMP', 'TEMP']) vi.stubEnv(variable, '.');
    expect(isAbsolute(tmpdir())).toBe(false);
    await import(new URL(`../../${name}/vitest.config.ts`, import.meta.url).href);
    expect(isAbsolute(tmpdir())).toBe(true);
  });
});
