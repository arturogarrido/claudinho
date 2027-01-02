/**
 * Major League Soccer (ESPN `usa.1`, alias `mls`): the seventeenth competition. A league of clubs whose standings are two
 * written tables (`named-tables.test.ts` holds that shape's rules), whose season and play-off rounds are filed under slugs
 * of their own, written in its row for it alone. Every case reads what ESPN served, through the real adapter
 * (`mls-feed.ts`).
 */
import { describe, expect, it } from 'vitest';
import {
  capabilitiesOf,
  type CompetitionEntry,
  competitionLabel,
  competitionValue,
  deriveTables,
  entryOf,
  EspnAdapter,
  getMatchById,
  getMatchesForDate,
  getNextFixtureForTeam,
  getStandings,
  isKnockoutStage,
  listCompetitions,
  liveWindowMsFor,
  type Match,
  parseCachedMatch,
  stageLabelI18n,
  SUPPORTED,
  tableTitle,
} from '../src';
import { stageFromSlug } from '../src/trust/espn';
import { LANGS, MLS_ROUNDS, mlsFeed, mlsMatches, mlsTables } from './mls-feed';

const MLS = 'usa.1';
const mlsAdapter = (...args: Parameters<typeof mlsFeed>) => new EspnAdapter(mlsFeed(...args));
const PLAYOFF_SLUGS = MLS_ROUNDS.flatMap((r) => r.slugs.map((slug) => [slug, r] as const));

describe('the row', () => {
  it('its written facts', () => {
    expect(entryOf(MLS)).toMatchObject({
      alias: 'mls',
      name: 'MLS',
      otherNames: ['Major League Soccer'],
      teams: 'club',
      kind: 'league',
      standings: 'named',
      tables: { 'Eastern Conference': 'EAST', 'Western Conference': 'WEST' },
      bracket: 'not-offered-yet',
      markets: 'not-offered-yet',
      cadenceYears: 1,
      leagueNumber: 770,
    });
    expect(competitionLabel(MLS)).toBe('MLS');
    expect(capabilitiesOf(MLS)).toEqual({ scores: 'offered', next: 'offered', standings: 'offered', bracket: 'not-offered-yet', markets: 'not-offered-yet' });
    expect(listCompetitions(SUPPORTED, null).competitions.find((c) => c.slug === MLS)?.alias).toBe('mls');
  });

  it('is chosen by its alias, its name, its other name and its slug; not by a part of them', () => {
    for (const v of ['mls', 'MLS', 'Major League Soccer', 'major-league-soccer', MLS]) {
      const got = competitionValue(v);
      expect(got && 'row' in got ? got.row.slug : undefined, v).toBe(MLS);
    }
    for (const v of ['major league', 'soccer', 'mls cup']) expect(competitionValue(v), v).toBeUndefined();
  });
});

describe('the season and the rounds', () => {
  it('the season’s slugs are the league stage', () => {
    for (const slug of ['sprint-season', 'regular-season']) expect(stageFromSlug(slug, MLS), slug).toEqual({ stage: 'REGULAR' });
  });

  it('each of the nine play-off slugs is its stage and its round', () => {
    expect(PLAYOFF_SLUGS).toHaveLength(9);
    for (const [slug, { stage, round }] of PLAYOFF_SLUGS) expect(stageFromSlug(slug, MLS), slug).toEqual({ stage, round });
  });

  it('are MLS’s alone: under every other competition each slug is ESPN’s words, as before', () => {
    const others = [...SUPPORTED.map((e) => e.slug).filter((s) => s !== MLS), 'fra.1', 'fifa.friendly', undefined];
    for (const other of others) {
      for (const [slug] of PLAYOFF_SLUGS) {
        const got = stageFromSlug(slug, other);
        expect(got.stage, `${slug} under ${other}`).toBe('OTHER');
        expect(got, `${slug} under ${other}`).not.toHaveProperty('round');
        expect(got.label, `${slug} under ${other}`).toBeTruthy();
      }
      expect(stageFromSlug('sprint-season', other), String(other)).toEqual({ stage: 'OTHER', label: 'Sprint season' });
    }
  });

  it('a slug nobody wrote down is ESPN’s words: another conference, round or form, and a property every object has', () => {
    expect(stageFromSlug('eastern-conference-playoffs---play-in', MLS)).toEqual({ stage: 'OTHER', label: 'Eastern conference playoffs play in' });
    for (const slug of ['central-conference-playoffs---final', 'eastern-conference-playoffs', 'eastern-conference-playoffs---final-2', 'mls-cup-2027', 'wild-card', 'round-one']) {
      const got = stageFromSlug(slug, MLS);
      expect(got.stage, slug).toBe('OTHER');
      expect(got, slug).not.toHaveProperty('round');
    }
    for (const slug of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) expect(stageFromSlug(slug, MLS).stage, slug).toBe('OTHER');
    // The rounds any competition can have keep their meaning here.
    expect(stageFromSlug('quarterfinals', MLS)).toEqual({ stage: 'QF' });
  });

  it('a row that writes a phase no slug can match is refused, naming it', () => {
    const row = entryOf(MLS) as CompetitionEntry;
    const withPhases = (phases: Record<string, unknown>) => deriveTables([{ ...row, phases } as CompetitionEntry]);
    for (const slug of ['', 'MLS Cup', 'mls_cup', 'mls-cup ', 'x'.repeat(65)]) expect(() => withPhases({ [slug]: 'mls-cup' }), slug).toThrow(/usa\.1/);
    // Every slug of the row is looked at; `constructor`, which every object has, is never read as a phase.
    for (const slug of ['MLS-Cup', 'constructor']) expect(() => withPhases({ 'sprint-season': 'REGULAR', [slug]: 'mls-cup' }), slug).toThrow(/usa\.1/);
    expect(() => withPhases({ constructor: 'mls-cup' })).toThrow(/every object has/);
    expect(withPhases({ 'mls-cup': 'mls-cup' }).phases[MLS]).toEqual({ 'mls-cup': 'mls-cup' });
    expect(Object.isFrozen(withPhases({ 'mls-cup': 'mls-cup' }).phases[MLS])).toBe(true);
  });

  it('no row writes a slug the grammar already reads for every competition or for every league: one fact, one place', () => {
    for (const e of SUPPORTED) {
      for (const slug of Object.keys(e.phases ?? {})) {
        for (const other of ['fra.1', 'eng.1', 'mex.1']) expect(stageFromSlug(slug, other).stage, `${e.slug} ${slug} ${other}`).toBe('OTHER');
      }
    }
  });
});

describe('the matches ESPN served', () => {
  const served = mlsMatches()['2026'].events;
  const readAll = async (): Promise<Match[]> => {
    const a = mlsAdapter('2026-12-20T12:00:00Z');
    return [...(await a.fetchWindow('2026-11-01', '2026-11-30')), ...(await a.fetchWindow('2026-12-01', '2026-12-31'))];
  };

  it('every one is read, with its round, and prints its round’s name in the four languages, live and from the cache', async () => {
    const read = await readAll();
    expect(read.map((m) => m.id).sort()).toEqual(served.map((e) => e.id).sort());
    for (const m of read) {
      const slug = served.find((e) => e.id === m.id)?.season.slug as string;
      const written = PLAYOFF_SLUGS.find(([s]) => s === slug)?.[1];
      expect(m.stage, slug).toBe(written?.stage ?? 'REGULAR');
      expect(m.round, slug).toBe(written?.round);
      expect(m.home, slug).not.toHaveProperty('flag');
      const back = parseCachedMatch(JSON.parse(JSON.stringify(m)), { teamKind: 'club' });
      expect(back.kind === 'valid' && back.value, slug).toEqual(m);
      if (!written) continue;
      expect(LANGS.map((lang) => stageLabelI18n(lang, m)), slug).toEqual(written.names);
      expect(isKnockoutStage(m.stage), slug).toBe(true);
      expect(liveWindowMsFor(m), slug).toBe(200 * 60_000);
    }
  });

  it('the two ties decided on penalties keep them and their winner', async () => {
    const read = await readAll();
    const pens = read.filter((m) => m.shootout);
    expect(pens.map((m) => [m.home.code, m.score, m.away.code, m.shootout, m.winnerCode, m.round])).toEqual([
      ['SEA', { home: 1, away: 1 }, 'RSL', { home: 2, away: 4 }, 'RSL', 'wild-card'],
      ['POR', { home: 2, away: 2 }, 'DAL', { home: 3, away: 5 }, 'DAL', 'round-one'],
    ]);
  });
});

describe('the reads a person asks for', () => {
  const FEB = '2027-02-15T12:00:00Z';
  it('the first match of the season, on its local day, with no stadium filed', async () => {
    const r = await getMatchesForDate(mlsAdapter(FEB), '2027-02-19', 'America/Los_Angeles');
    const first = r.matches.find((m) => m.id === '401932555');
    expect(first).toMatchObject({ home: { code: 'MIA' }, away: { code: 'CIN' }, stage: 'REGULAR', venue: '', status: 'SCHEDULED' });
    expect(r.degraded).toBe(false);
  });

  it('`next`: a club by a part of its name or its code; "New York" and "Los Angeles" never pick one', async () => {
    const ask = (query: string) => getNextFixtureForTeam(mlsAdapter(FEB), query, new Date(FEB));
    for (const q of ['Galaxy', 'LA', 'LA Galaxy']) {
      const r = await ask(q);
      expect(r.team?.id, q).toBe('espn:187');
      expect(r.fixture?.id, q).toBe('401932546');
    }
    expect((await ask('LAFC')).team?.id).toBe('espn:18966');
    const two = await ask('New York');
    expect(two.fixture ?? undefined).toBeUndefined();
    expect(two.candidates?.map((t) => t.name).sort()).toEqual(['New York City FC', 'Red Bull New York']);
    const none = await ask('Los Angeles');
    expect(none.fixture ?? undefined).toBeUndefined();
    expect(none.unknownTeam).toBe(true);
  });

  it('a table that lost a club without a word is not whole, by its own ranks: "New York" still never picks one', async () => {
    const p = mlsTables() as unknown as { children: Array<{ standings: { entries: Array<{ team: { displayName: string } }> } }> };
    const east = p.children[0]?.standings;
    if (!east) throw new Error('no Eastern table');
    east.entries = east.entries.filter((e) => e.team.displayName !== 'Red Bull New York');
    // One day on which NYCFC's first match is within the 14 days ahead and the Red Bulls' is not.
    const now = '2027-02-06T20:00:00Z';
    const r = await getNextFixtureForTeam(mlsAdapter(now, { tables: p }), 'New York', new Date(now));
    expect(r.fixture ?? undefined).toBeUndefined();
    expect(r.candidates?.map((t) => t.name).sort()).toEqual(['New York City FC', 'Red Bull New York']);
    expect((await getStandings(mlsAdapter(now, { tables: p }), 'east')).tables[0]).toMatchObject({ partial: { omitted: 1 } });
  });

  it('a play-off match by its id', async () => {
    const now = new Date('2026-12-18T12:00:00Z');
    const r = await getMatchById(mlsAdapter(now.toISOString()), '401938809', now);
    expect(r.match).toMatchObject({ stage: 'F', round: 'mls-cup', home: { code: 'VAN' }, away: { code: 'NE' } });
  });

  it('after the season’s stated end, and before the next one is filed, it is between editions', async () => {
    const day = '2027-06-02';
    const now = new Date(`${day}T12:00:00Z`);
    const r = await getMatchesForDate(mlsAdapter(now.toISOString()), day, 'UTC');
    expect(r).toMatchObject({ matches: [], degraded: false, betweenEditions: { ended: '2027-05-31' } });
  });

  it('the tables: both, by their key, and one that did not arrive', async () => {
    const all = await getStandings(mlsAdapter(FEB));
    expect(all.tables.map((t) => tableTitle(t))).toEqual(['2026 MLS, Eastern Conference (EAST)', '2026 MLS, Western Conference (WEST)']);
    expect(all.tables.map((t) => t.rows.length)).toEqual([15, 15]);
    expect((await getStandings(mlsAdapter(FEB), 'east')).tables.map((t) => t.group)).toEqual(['EAST']);
    const p = mlsTables();
    const eastOnly = { ...p, children: p.children.slice(0, 1) };
    expect(await getStandings(mlsAdapter(FEB, { tables: eastOnly }))).toMatchObject({ degraded: false, incomplete: true, tables: [{ group: 'EAST' }] });
    expect(await getStandings(mlsAdapter(FEB, { tables: eastOnly }), 'west')).toEqual({ tables: [], degraded: true });
  });

  it('the one table of 30 MLS starts in July 2027 is not shown as something else: nobody wrote it down', async () => {
    const p = mlsTables();
    const july = { ...p, children: [{ ...p.children[0], name: '2027-28 MLS' }] };
    expect(await getStandings(mlsAdapter(FEB, { tables: july }))).toMatchObject({ tables: [], degraded: true });
  });
});
