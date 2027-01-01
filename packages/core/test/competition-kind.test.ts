/**
 * A team's kind and a competition's kind are WRITTEN facts of the competition
 * (0.11 · 2.2 + 2.4). A flag is generated from a NATION's name and a club has
 * none; a league's regular season, a cup's league phase and the play-offs are
 * stages the grammar reaches only where the competition's kind allows. Nothing
 * here is inferred from a name, a slug or a payload: an unlisted competition
 * asserts nothing (a club, a cup).
 */
import { describe, expect, it } from 'vitest';
import {
  COMPETITION_KIND,
  competitionKind,
  EspnAdapter,
  SEASON_SLUG,
  standingsShapeOf,
  TEAM_KIND,
  teamKind,
} from '../src';

/** The supported set, one slug per row, by the kind each is written down as (the Liga AUF Uruguaya a league since Oct 2026, MLS since Jan 2027). */
const NATIONS = ['fifa.world', 'uefa.euro', 'conmebol.america', 'uefa.nations', 'concacaf.nations.league', 'concacaf.gold'];
const LEAGUES = ['eng.1', 'esp.1', 'ita.1', 'ger.1', 'mex.1', 'uru.1', 'usa.1'];
const CLUB_CUPS = ['uefa.champions', 'conmebol.libertadores', 'concacaf.champions', 'fifa.cwc'];
const SUPPORTED = [...NATIONS, ...LEAGUES, ...CLUB_CUPS];

describe('TEAM_KIND: which competitions field nations', () => {
  it('lists every supported competition and the friendly competition, and no other', () => {
    expect(Object.keys(TEAM_KIND).sort()).toEqual([...SUPPORTED, 'fifa.friendly'].sort());
  });

  it.each([...NATIONS, 'fifa.friendly'])('%s fields nations', (c) => {
    // International friendlies are nations' matches: the seam's documented
    // example competition keeps its flags and Mexico's rally cry.
    expect(teamKind(c)).toBe('nation');
  });

  it.each([...LEAGUES, ...CLUB_CUPS])('%s fields clubs', (c) => {
    expect(teamKind(c)).toBe('club');
  });

  it('an unlisted competition fields clubs: no flag is generated from a name nobody vouched for', () => {
    expect(teamKind('fra.1')).toBe('club');
    expect(teamKind('ned.1')).toBe('club');
    expect(teamKind('fifa.wwc')).toBe('club');
    expect(teamKind('')).toBe('club');
  });
});

describe('COMPETITION_KIND: a league, a cup, or the friendly competition', () => {
  it('lists every supported competition and the friendly competition', () => {
    expect(Object.keys(COMPETITION_KIND).sort()).toEqual([...SUPPORTED, 'fifa.friendly'].sort());
  });

  it.each(LEAGUES)('%s is a league', (c) => {
    expect(competitionKind(c)).toBe('league');
  });

  it.each([...NATIONS, ...CLUB_CUPS])('%s is a cup', (c) => {
    expect(competitionKind(c)).toBe('cup');
  });

  it('fifa.friendly is the one friendly competition; an unlisted one is a cup (the side that asserts nothing)', () => {
    expect(competitionKind('fifa.friendly')).toBe('friendly');
    expect(competitionKind('fra.1')).toBe('cup');
    expect(competitionKind('')).toBe('cup');
  });
});

describe('SEASON_SLUG: the measured season name a league files its regular season under', () => {
  it('names the four leagues the provider files by season, and not mex.1 (torneo slugs)', () => {
    expect(SEASON_SLUG).toEqual({
      'eng.1': 'english-premier-league',
      'esp.1': 'laliga',
      'ita.1': 'italian-serie-a',
      'ger.1': 'german-bundesliga',
    });
  });

  it('every competition with a season name is a league', () => {
    for (const c of Object.keys(SEASON_SLUG)) expect(competitionKind(c)).toBe('league');
  });
});

describe('STANDINGS_SHAPE is read like the other written tables: by own property', () => {
  it('a competition named like a prototype key has the default shape, not Object', () => {
    expect(standingsShapeOf('eng.1')).toBe('league');
    expect(standingsShapeOf('fifa.world')).toBe('groups');
    expect(standingsShapeOf('constructor')).toBe('groups');
    expect(standingsShapeOf('__proto__')).toBe('groups');
    expect(standingsShapeOf('toString')).toBe('groups');
  });

  it('the adapter reads the shape the same way', () => {
    const a = new EspnAdapter({ competition: 'constructor', fetchImpl: (async () => new Response('{}', { status: 500 })) as unknown as typeof fetch });
    expect((a as unknown as { standingsShape: unknown }).standingsShape).toBe('groups');
  });
});
