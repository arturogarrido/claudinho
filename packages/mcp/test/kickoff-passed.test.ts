/**
 * A match whose kickoff has passed is never "(now)" in the server's text, nor
 * a match to come (core `kickoffPassed`): the `fixtures://` list, whose bundled
 * records hold no result, and the tools' lines when the live read failed or the
 * provider still calls a past match scheduled. Inside the match's live window
 * "(now)" stays, and before kickoff the countdown and the phrase do.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { EspnAdapter, FLAVOR_BANKS, type Match, type ProviderAdapter, t } from '@claudinho/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildServer } from '../src/server';
import { toolGetMatch, toolGetNextFixture, toolGetToday } from '../src/tools';

const LANGS = ['en', 'es', 'pt', 'fr'];
const phrases = (lang: string, text: string) => (FLAVOR_BANKS[lang]?.scheduled ?? []).filter((p) => text.includes(p));

async function asked<T>(ask: (client: Client) => Promise<T>): Promise<T> {
  const server = buildServer();
  const client = new Client({ name: 'kickoff-passed', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  try {
    return await ask(client);
  } finally {
    await client.close();
    await server.close();
  }
}
const fixturesOn = (date: string): Promise<string> =>
  asked(async (client) => ((await client.readResource({ uri: `fixtures://${date}` })).contents[0] as { text: string }).text);
/** The server's own clock, for a resource read: it takes the wall clock. */
function clockAt(iso: string): void {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(iso));
}
afterEach(() => {
  vi.useRealTimers();
});

describe('fixtures://{date}: the bundled list, which holds no result', () => {
  // The list is of a UTC date, and each row says its kickoff in UTC.
  const OPENER = '• 🇲🇽 Mexico vs South Africa 🇿🇦 — Thu 19:00 UTC';
  const PLACE = ' · Group A · Estadio Banorte, Mexico City, Mexico';

  it('a match played months ago: its kickoff, its group and its venue, and nothing else', async () => {
    clockAt('2026-12-27T22:00:00Z');
    expect(await fixturesOn('2026-06-11')).toBe(`World Cup\n${OPENER}${PLACE}`);
  });

  it("a row's day is the list's, whatever zone the server is set to", async () => {
    // Haiti vs Scotland kicks off at 01:00 UTC: still the evening before in Los Angeles.
    clockAt('2026-12-27T22:00:00Z');
    const saved = process.env.CLAUDINHO_TZ;
    try {
      for (const tz of ['America/Los_Angeles', 'Asia/Tokyo']) {
        process.env.CLAUDINHO_TZ = tz;
        const rows = (await fixturesOn('2026-06-14')).split('\n').slice(1);
        expect(rows.length, tz).toBe(5);
        for (const row of rows) expect(row, tz).toMatch(/ — Sun \d\d:00 UTC · /);
        expect(rows[0], tz).toContain('Haiti vs Scotland');
        expect(rows[0], tz).toContain(' — Sun 01:00 UTC · Group C');
      }
    } finally {
      if (saved === undefined) delete process.env.CLAUDINHO_TZ;
      else process.env.CLAUDINHO_TZ = saved;
    }
  });

  it('a tool names no zone: its times are the reader\'s own', async () => {
    const r = await toolGetToday({ date: '2026-06-13', tz: 'America/Los_Angeles', competition: 'world-cup', adapter: worldCupDown(), now: new Date('2026-12-27T22:00:00Z'), lang: 'en', flavor: 'full' });
    expect(r.text).toContain(' — Sat 18:00 · Group C');
    expect(r.text).not.toContain('UTC');
  });

  it('no date of the tournament says "(now)" once it is over', async () => {
    clockAt('2026-12-27T22:00:00Z');
    for (const day of ['2026-06-14', '2026-06-28', '2026-07-19']) {
      const text = await fixturesOn(day);
      expect(text, day).toContain(' vs ');
      expect(text, day).not.toContain('(');
      expect(phrases('en', text), day).toEqual([]);
    }
  });

  it('before kickoff it counts down with its phrase, and inside the window it says "(now)"', async () => {
    clockAt('2026-06-11T17:00:00Z');
    const before = await fixturesOn('2026-06-11');
    expect(before).toContain(`${OPENER} (in 2h0m)${PLACE} — `);
    expect(phrases('en', before)).toHaveLength(1);
    clockAt('2026-06-11T20:00:00Z');
    expect(await fixturesOn('2026-06-11')).toContain(`${OPENER} (now)${PLACE} — `);
  });
});

const worldCupDown = () =>
  new EspnAdapter({
    competition: 'fifa.world',
    fetchImpl: (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch,
  }) as ProviderAdapter;

describe('the tools, when all there is of a past match is its kickoff', () => {
  const now = new Date('2026-12-27T22:00:00Z');

  it('get_today on a day of the tournament with the feed down, in every language', async () => {
    for (const lang of LANGS) {
      const r = await toolGetToday({ date: '2026-06-14', tz: 'UTC', competition: 'world-cup', adapter: worldCupDown(), now, lang, flavor: 'full' });
      expect((r.data as Record<string, unknown>).degraded, lang).toBe(true);
      expect(r.text, lang).toContain('Haiti');
      expect(r.text, lang).not.toContain(`(${t(lang, 'countdown.now')})`);
      expect(phrases(lang, r.text), lang).toEqual([]);
    }
  });

  it('get_today on the eve of that day keeps its countdowns and its phrases', async () => {
    const eve = new Date('2026-06-13T12:00:00Z');
    const r = await toolGetToday({ date: '2026-06-14', tz: 'UTC', competition: 'world-cup', adapter: worldCupDown(), now: eve, lang: 'en', flavor: 'full' });
    expect(r.text).toContain('Sun 01:00 (in 13h0m)');
    expect(phrases('en', r.text).length).toBeGreaterThan(0);
  });

  it("get_match keeps the date, and drops the \"(now)\"", async () => {
    // Haiti and Scotland have no rally cry, so the slot is the phrase's.
    const r = await toolGetMatch({ id: '760418', tz: 'UTC', competition: 'world-cup', adapter: worldCupDown(), now, lang: 'en', flavor: 'full' });
    expect(r.text).toContain('Haiti vs Scotland 🏴\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F} — Sun, Jun 14, 01:00 · Group C');
    expect(phrases('en', r.text)).toEqual([]);
    const eve = await toolGetMatch({ id: '760418', tz: 'UTC', competition: 'world-cup', adapter: worldCupDown(), now: new Date('2026-06-13T12:00:00Z'), lang: 'en', flavor: 'full' });
    expect(eve.text).toContain(' — Sun 01:00 (in 13h0m) · Group C');
    expect(phrases('en', eve.text)).toHaveLength(1);
  });

  it("the date of a passed kickoff is the viewer's zone's", async () => {
    const said = async (tz: string) =>
      (await toolGetMatch({ id: '760418', tz, competition: 'world-cup', adapter: worldCupDown(), now: new Date('2026-06-14T04:00:00Z'), lang: 'en', flavor: 'full' })).text;
    expect(await said('UTC')).toContain(' — Sun, Jun 14, 01:00 · Group C');
    expect(await said('America/Los_Angeles')).toContain(' — Sat, Jun 13, 18:00 · Group C');
  });

  it('get_next_fixture: a match just kicked off is on now, hours later it says its date, and the day after the next one is the answer', async () => {
    // Two clubs with no rally cry, so the slot is the phrase's.
    const fixture: Match = {
      id: '800000730',
      stage: 'REGULAR',
      kickoff: '2026-10-10T14:00:00.000Z',
      venue: 'Estadio Victoria',
      home: { code: 'NEC', name: 'Necaxa', id: 'espn:229' },
      away: { code: 'PUE', name: 'Puebla', id: 'espn:231' },
      status: 'SCHEDULED',
      updatedAt: '2026-10-10T12:00:00.000Z',
    };
    const ahead: Match = { ...fixture, id: '800000731', kickoff: '2026-10-17T14:00:00.000Z', away: { code: 'UNAM', name: 'Pumas UNAM', id: 'espn:233' } };
    const adapter: ProviderAdapter = {
      name: 'espn',
      competition: 'mex.1',
      capabilities: { push: false, latencyHintSec: 0 },
      async fetchByDate() {
        return [fixture, ahead];
      },
      async fetchLive() {
        return [];
      },
      async fetchWindow() {
        return [fixture, ahead];
      },
    };
    const ask = (iso: string) => toolGetNextFixture({ team: 'Necaxa', tz: 'UTC', competition: 'mex.1', adapter, now: new Date(iso), lang: 'en', flavor: 'full' });
    const delayed = await ask('2026-10-10T19:00:00Z');
    expect(delayed.text).toContain('Necaxa vs Puebla — Sat, Oct 10, 14:00 · League');
    expect(phrases('en', delayed.text)).toEqual([]);
    const dayAfter = await toolGetNextFixture({ team: 'Necaxa', tz: 'UTC', competition: 'mex.1', adapter, now: new Date('2026-10-11T12:00:00Z'), lang: 'en', flavor: 'off' });
    expect(dayAfter.text).toContain('Next up for Necaxa:\nNecaxa vs Pumas UNAM — Sat 14:00 (in 6d2h) · League');
    expect(dayAfter.text).not.toContain('Puebla');
    expect((dayAfter.data as { fixture: Match }).fixture.id).toBe('800000731');
    const justOn = await ask('2026-10-10T14:30:00Z');
    expect(justOn.text).toContain('Necaxa vs Puebla — Sat 14:00 (now) · League');
    expect(phrases('en', justOn.text)).toHaveLength(1);
  });
});

describe('what an agent reads before it asks', () => {
  it('get_next_fixture says which match it passes over, and fixtures:// the zone of its kickoffs', async () => {
    const { tools, resourceTemplates } = await asked(async (client) => ({
      tools: (await client.listTools()).tools,
      resourceTemplates: (await client.listResourceTemplates()).resourceTemplates,
    }));
    const next = tools.find((x) => x.name === 'get_next_fixture');
    expect(next?.description).toMatch(/still listed as scheduled more than 6 hours after its kickoff is passed over/);
    // The read starts yesterday, and can hold a match of the team that is over or passed over.
    expect(next?.description).toMatch(/not yet finished from yesterday to 14 days ahead/);
    expect(next?.description).not.toMatch(/in the 14 days ahead|those 14 days/);
    const out = next?.outputSchema?.properties as Record<string, { description?: string }> | undefined;
    expect(out?.unknownTeam?.description).toMatch(/elsewhere the table, the team list and the fixtures from yesterday to 14 days ahead/);
    expect(out?.horizon?.description).toMatch(/from yesterday to this many provider days ahead held no match that can be the team's next/);
    expect(resourceTemplates.find((x) => x.uriTemplate === 'fixtures://{date}')?.description).toMatch(/kickoffs in UTC/);
  });
});
