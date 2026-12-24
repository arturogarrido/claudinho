/**
 * The two bracket checks of `scripts/release-qa.sh` that read a SAMPLE tie once no live tie is scheduled: the calendar
 * month and the time zone. The script is run in a staged folder, offline, with a stub for each built file: the CLI's
 * prints a finished bracket (so the script turns to its sample), core's prints the sample or, as told, nothing. A sample
 * that did not print is a failed check, never a silent one and never a pass.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));

/** Each case runs the whole script (some fifty short processes); the child ends before the case's own limit. */
const SCRIPT_RUN_MS = 60_000;
const CHILD_MS = 45_000;

describe.skipIf(process.platform === 'win32')('release-qa.sh, when its sample bracket prints and when it does not', { timeout: SCRIPT_RUN_MS }, () => {
  const bases: string[] = [];
  afterAll(() => {
    for (const base of bases) rmSync(base, { recursive: true, force: true });
  });

  /**
   * What the script says of the two checks. `silent` names the zones whose sample prints nothing; `deaf`, a sample that
   * ignores the zone it is asked for; no `core`, no built core.
   */
  const run = ({ silent = [], deaf = false, core = true }: { silent?: string[]; deaf?: boolean; core?: boolean } = {}) => {
    const base = mkdtempSync(join(tmpdir(), 'claudinho-qa-sample-'));
    bases.push(base);
    for (const dir of ['scripts', 'packages/cli/dist', 'packages/core/dist']) mkdirSync(join(base, dir), { recursive: true });
    writeFileSync(join(base, 'package.json'), '{"type":"module"}\n');
    for (const file of ['release-qa.sh', 'release-qa-lib.mjs']) cpSync(join(ROOT, 'scripts', file), join(base, 'scripts', file));
    writeFileSync(join(base, 'packages/cli/dist/index.js'), "if (process.argv[2] === 'bracket') console.log('Round of 32\\nMexico 2-1 Japan FT\\nNot affiliated with FIFA');\n");
    if (core) {
      // What the sample does is data beside the stub, never spliced into its source.
      writeFileSync(join(base, 'packages/core/dist/sample.json'), JSON.stringify({ silent, deaf }));
      writeFileSync(
        join(base, 'packages/core/dist/index.js'),
        [
          "import { readFileSync } from 'node:fs';",
          "const { silent, deaf } = JSON.parse(readFileSync(new URL('./sample.json', import.meta.url), 'utf8'));",
          "export const formatBracketList = (view, { tz }) => (silent.includes(tz) ? '' : 'Round of 32 Jun 29 ' + (deaf ? 'UTC' : tz));",
          '',
        ].join('\n'),
      );
    }
    // Nothing of the shell that runs the tests but where its tools are: a CLI, a BASH_ENV or a NODE_OPTIONS set there
    // would swap a stub for the real thing, or print into a sample.
    const env = { PATH: process.env.PATH, HOME: base, TMPDIR: base };
    const r = spawnSync('bash', [join(base, 'scripts/release-qa.sh')], { encoding: 'utf8', timeout: CHILD_MS, env });
    // The script ran to its last line (its other checks fail on these stubs, so its status says nothing here).
    expect(r.error).toBeUndefined();
    expect(r.stdout, r.stderr).toMatch(/tripwires: \d+ passed/);
    const said = (check: RegExp) => r.stdout.split('\n').filter((line) => check.test(line)).map((line) => /PASS|FAIL|SKIP/.exec(line)?.[0]);
    return {
      month: said(/calendar month|calendar-date check/),
      zone: said(/UTC vs Asia\/Tokyo|bracket timezone check/),
    };
  };

  it('both samples print: both checks pass', () => {
    expect(run()).toEqual({ month: ['PASS'], zone: ['PASS'] });
  });

  it('nothing prints: both checks fail', () => {
    expect(run({ silent: ['UTC', 'Asia/Tokyo'] })).toEqual({ month: ['FAIL'], zone: ['FAIL'] });
  });

  it('the UTC sample alone prints nothing: both checks fail', () => {
    expect(run({ silent: ['UTC'] })).toEqual({ month: ['FAIL'], zone: ['FAIL'] });
  });

  it('the Asia/Tokyo sample alone prints nothing: the time-zone check fails, never passes on "they differ"', () => {
    expect(run({ silent: ['Asia/Tokyo'] })).toEqual({ month: ['PASS'], zone: ['FAIL'] });
  });

  it('the two samples print the same, a zone ignored: the time-zone check fails', () => {
    expect(run({ deaf: true })).toEqual({ month: ['PASS'], zone: ['FAIL'] });
  });

  it('no built core to render a sample with: both checks are skipped, and say so', () => {
    expect(run({ core: false })).toEqual({ month: ['SKIP'], zone: ['SKIP'] });
  });
});
