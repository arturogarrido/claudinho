/**
 * Every request core makes names the product, its version and its repository, whichever host it goes to. The version is
 * the package's, inlined by tsup from `CLAUDINHO_VERSION`; here the variable is set and the module loaded afresh, as a
 * build would see it (an unbuilt run says 0.0, so a fixed 0.0 passes unless the version is set).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Match } from '../src/index';

const WANTED = 'claudinho/9.9.9 (+https://github.com/arturogarrido/claudinho)';

const FIXTURE: Match = {
  id: '760415',
  stage: 'GROUP',
  group: 'A',
  kickoff: '2026-06-11T19:00Z',
  venue: 'Estadio Banorte',
  home: { code: 'MEX', name: 'Mexico', flag: '🇲🇽' },
  away: { code: 'RSA', name: 'South Africa', flag: '🇿🇦' },
  status: 'SCHEDULED',
  updatedAt: '2026-06-01T00:00Z',
};

/** A fetch that answers 404 and keeps the User-Agent of every request, by host. */
function recorder() {
  const sent: { host: string; ua: string | undefined }[] = [];
  const fetchImpl = (async (url: unknown, init?: RequestInit) => {
    sent.push({ host: new URL(String(url)).host, ua: (init?.headers as Record<string, string> | undefined)?.['User-Agent'] });
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
  return { sent, fetchImpl };
}

describe('the User-Agent of a build', () => {
  beforeEach(() => {
    vi.stubEnv('CLAUDINHO_VERSION', '9.9.9');
    vi.resetModules();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('ESPN is told the version', async () => {
    const { EspnAdapter } = await import('../src/index');
    const { sent, fetchImpl } = recorder();
    await new EspnAdapter({ fetchImpl }).fetchByDate('2026-06-11').catch(() => undefined);
    expect(sent.length).toBeGreaterThan(0);
    for (const request of sent) expect(request).toEqual({ host: 'site.api.espn.com', ua: WANTED });
  });

  it('Polymarket is told the same version, never a fixed one', async () => {
    const { PolymarketProvider } = await import('../src/index');
    const { sent, fetchImpl } = recorder();
    await new PolymarketProvider({ fetchImpl, now: new Date('2026-06-11T15:00:00Z') }).findSignal(FIXTURE);
    expect(sent.length).toBeGreaterThan(0);
    for (const request of sent) expect(request).toEqual({ host: 'gamma-api.polymarket.com', ua: WANTED });
  });
});
