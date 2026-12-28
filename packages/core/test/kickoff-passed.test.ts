/**
 * A kickoff that has passed is not "now" (Dec 27, 2026: the bundled World Cup
 * list, which holds no result, said "(now)" and "not long to wait!" of every
 * match played in June). One rule, `kickoffPassed`: a record still SCHEDULED
 * whose live window has gone by. Such a record gets no phrase of the bank,
 * every one of which speaks of a match to come; a rally cry says nothing about
 * time and stays.
 */
import { describe, expect, it } from 'vitest';
import { FLAVOR_BANKS, isTournamentWindowOver, kickoffLabel, kickoffPassed, matchFlair, matchFlairs, matchFlavor, type Match, type Stage } from '../src';

const KICKOFF = Date.parse('2026-10-10T14:00:00.000Z');
const MIN = 60_000;
const at = (minutes: number) => new Date(KICKOFF + minutes * MIN);

function match(over: Partial<Match> = {}): Match {
  return {
    id: '800000901',
    stage: 'REGULAR',
    kickoff: new Date(KICKOFF).toISOString(),
    venue: 'Estadio Victoria',
    home: { code: 'NEC', name: 'Necaxa', id: 'espn:229' },
    away: { code: 'PUE', name: 'Puebla', id: 'espn:231' },
    status: 'SCHEDULED',
    updatedAt: '2026-10-04T12:00:00.000Z',
    ...over,
  };
}
const pumas = { code: 'UNAM', name: 'Pumas UNAM', id: 'espn:233' };
const LANGS = ['en', 'es', 'pt', 'fr'];
const scheduled = (locale: string) => FLAVOR_BANKS[locale]?.scheduled ?? [];

describe('kickoffPassed: a record still scheduled whose live window has gone by', () => {
  it('140 minutes after kickoff it is still inside, a millisecond later it has passed', () => {
    expect(kickoffPassed(match(), at(-1))).toBe(false);
    expect(kickoffPassed(match(), at(0))).toBe(false);
    expect(kickoffPassed(match(), at(140))).toBe(false);
    expect(kickoffPassed(match(), new Date(at(140).getTime() + 1))).toBe(true);
  });

  it('a knockout tie keeps its extra hour', () => {
    for (const stage of ['R32', 'F', 'PO'] as Stage[]) {
      expect(kickoffPassed(match({ stage }), at(200)), stage).toBe(false);
      expect(kickoffPassed(match({ stage }), new Date(at(200).getTime() + 1)), stage).toBe(true);
    }
  });

  it('is asked of a scheduled record only, and a kickoff nobody can read has not passed', () => {
    for (const status of ['LIVE', 'HT', 'FT', 'POSTPONED', 'CANCELLED'] as Match['status'][]) {
      expect(kickoffPassed(match({ status }), at(10_000)), status).toBe(false);
    }
    expect(kickoffPassed(match({ kickoff: 'soon' }), at(10_000))).toBe(false);
  });

  it('is the boundary the tournament sign-off uses', () => {
    for (const minutes of [139, 140, 141]) {
      expect(isTournamentWindowOver(at(minutes).getTime(), [match()]), String(minutes)).toBe(kickoffPassed(match(), at(minutes)));
    }
  });
});

describe('the flair of a match whose kickoff has passed', () => {
  it('no phrase, in every language; before kickoff and inside the window the phrase stays', () => {
    for (const locale of LANGS) {
      const opts = { level: 'full', locale, kind: 'club' } as const;
      expect(matchFlair(match(), { ...opts, now: at(141) }), locale).toEqual({ text: '', rally: false });
      expect(scheduled(locale), locale).toContain(matchFlair(match(), { ...opts, now: at(-60) }).text);
      expect(scheduled(locale), locale).toContain(matchFlair(match(), { ...opts, now: at(30) }).text);
    }
  });

  it('a phrase the caller handed in is dropped too', () => {
    expect(matchFlair(match(), { level: 'full', kind: 'club', now: at(141) }, 'set the alarm!')).toEqual({ text: '', rally: false });
    expect(matchFlair(match(), { level: 'full', kind: 'club', now: at(30) }, 'set the alarm!')).toEqual({ text: 'set the alarm!', rally: false });
  });

  it('a rally cry stays: it says nothing about time', () => {
    expect(matchFlair(match({ home: pumas }), { level: 'full', kind: 'club', now: at(10_000) })).toEqual({ text: '¡Goya!', rally: true });
  });

  it('a finished match keeps its phrase, however long ago', () => {
    const ft = match({ status: 'FT', score: { home: 2, away: 0 } });
    expect(FLAVOR_BANKS.en?.ft).toContain(matchFlair(ft, { level: 'full', now: at(100_000) }).text);
  });

  it('in a list, the row that says nothing reserves no phrase for the next one', () => {
    const past = match();
    const ahead = match({ kickoff: at(600).toISOString() }); // the same id, so the same own phrase
    const opts = { level: 'full', locale: 'en', now: at(300) } as const;
    const [first, second] = matchFlairs([past, ahead], opts);
    expect(first).toEqual({ text: '', rally: false });
    expect(second).toEqual(matchFlair(ahead, opts));
    expect(second?.text).not.toBe('');
  });
});

describe('what a passed kickoff changes beside the flair', () => {
  it('matchFlavor given the clock says nothing; without one it is the phrase of the moment alone', () => {
    expect(matchFlavor(match(), { level: 'full', now: at(141) })).toBe('');
    expect(scheduled('en')).toContain(matchFlavor(match(), { level: 'full', now: at(140) }));
    expect(scheduled('en')).toContain(matchFlavor(match(), { level: 'full' }));
  });

  it('kickoffLabel says the date of a passed one, and the weekday alone of any other near one', () => {
    const near = { tz: 'UTC', locale: 'en', now: at(24 * 60) };
    expect(kickoffLabel(match().kickoff, { ...near, passed: true })).toBe('Sat, Oct 10, 14:00');
    expect(kickoffLabel(match().kickoff, { ...near, passed: false })).toBe('Sat 14:00');
    expect(kickoffLabel(match().kickoff, near)).toBe('Sat 14:00');
  });
});
