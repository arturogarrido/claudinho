/**
 * A play-off round's own name (`Match.round`): some competitions name their rounds otherwise than by their depth (the
 * semi-final of a conference is a quarter-final of the competition). The stage stays the depth, which every reader of a
 * stage asks; `round` says which name to print, from a closed list, in the reader's language.
 *
 * It is a field, not words made at the feed's edge, so a match read back from the cache prints what the live one did.
 * No competition's grammar states one yet.
 */
import { describe, expect, it } from 'vitest';
import { isKnockoutStage, liveWindowMsFor, MATCH_ROUNDS, type Match, parseCachedMatch, stageLabel, stageLabelI18n } from '../src';
import { sealMatch } from '../src/trust/match';

/** Each round, the one stage it is played at, and its name in the four languages. */
const ROUNDS = [
  ['wild-card', 'PO', 'Wild card', 'Wild card', 'Wild card', 'Wild card'],
  ['round-one', 'R16', 'Round One', 'Primera ronda', 'Primeira rodada', 'Premier tour'],
  ['conference-semifinals', 'QF', 'Conference semi-final', 'Semifinal de conferencia', 'Semifinal de conferência', 'Demi-finale de conférence'],
  ['conference-final', 'SF', 'Conference final', 'Final de conferencia', 'Final de conferência', 'Finale de conférence'],
  ['mls-cup', 'F', 'MLS Cup', 'MLS Cup', 'MLS Cup', 'MLS Cup'],
] as const;
const STAGES = ['GROUP', 'R32', 'R16', 'QF', 'SF', '3P', 'F', 'FRIENDLY', 'REGULAR', 'LEAGUE', 'PO', 'OTHER'];

const parts = (over: Record<string, unknown> = {}) => ({
  id: '761000',
  stage: 'QF',
  round: 'conference-semifinals',
  kickoff: '2026-11-29T01:00:00.000Z',
  venue: '',
  home: { id: 'espn:187', code: 'LA', name: 'LA Galaxy' },
  away: { id: 'espn:191', code: 'SJ', name: 'San Jose Earthquakes' },
  score: { home: 1, away: 1 },
  shootout: { home: 5, away: 4 },
  status: 'FT',
  winnerCode: 'LA',
  updatedAt: '2026-11-29T04:00:00.000Z',
  ...over,
});
const sealed = (over: Record<string, unknown> = {}): Match => {
  const r = sealMatch(parts(over) as never, { teamKind: 'club' });
  if (r.kind !== 'valid') throw new Error(`refused: ${JSON.stringify(r)}`);
  return r.value;
};
const throughCache = (m: Match): Match => {
  const r = parseCachedMatch(JSON.parse(JSON.stringify(m)), { teamKind: 'club' });
  if (r.kind !== 'valid') throw new Error(`refused: ${JSON.stringify(r)}`);
  return r.value;
};

describe('a round is one of a closed list, at its own stage', () => {
  it('the list, frozen, each with its stage', () => {
    expect(MATCH_ROUNDS).toEqual(Object.fromEntries(ROUNDS.map(([round, stage]) => [round, stage])));
    expect(Object.isFrozen(MATCH_ROUNDS)).toBe(true);
  });

  it('is kept at its stage, and dropped at every other, the match kept', () => {
    for (const [round, own] of ROUNDS) {
      for (const stage of STAGES) {
        const m = sealed({ stage, round });
        expect(m.stage).toBe(stage);
        if (stage === own) expect(m.round, `${round} at ${stage}`).toBe(round);
        else expect(m, `${round} at ${stage}`).not.toHaveProperty('round');
      }
    }
  });

  it('anything else is dropped, never fatal, and leaves no key', () => {
    for (const round of ['Conference-Semifinals', 'conference-semifinals ', 'semifinals', '', 'constructor', '__proto__', 'toString', 7, null, undefined, {}, ['conference-semifinals'], { toString: null }]) {
      expect(sealed({ round })).not.toHaveProperty('round');
    }
  });

  it('is declared right after the stage, and a match with none has the keys it had', () => {
    expect(Object.keys(sealed()).slice(0, 4)).toEqual(['id', 'stage', 'round', 'kickoff']);
    expect(Object.keys(sealed({ round: undefined })).slice(0, 3)).toEqual(['id', 'stage', 'kickoff']);
  });

  it('is a knockout tie by its stage: penalties, a winner and the longer live window, with the round or without', () => {
    for (const [round, stage] of ROUNDS) {
      const m = sealed({ stage, round });
      expect(isKnockoutStage(m.stage), round).toBe(true);
      expect(m.shootout, round).toEqual({ home: 5, away: 4 });
      expect(m.winnerCode, round).toBe('LA');
      expect(liveWindowMsFor(m), round).toBe(200 * 60_000);
    }
  });
});

describe('its name', () => {
  it('in the four languages, and in English where no language is given', () => {
    for (const [round, stage, en, es, pt, fr] of ROUNDS) {
      const m = sealed({ stage, round });
      expect([stageLabelI18n('en', m), stageLabelI18n('es', m), stageLabelI18n('pt', m), stageLabelI18n('fr', m)], round).toEqual([en, es, pt, fr]);
      expect(stageLabelI18n(undefined, m), round).toBe(en);
      expect(stageLabel(m), round).toBe(en);
    }
  });

  it('a match with no round prints its stage, as before', () => {
    for (const lang of ['en', 'es', 'pt', 'fr']) {
      for (const stage of STAGES) {
        const m = sealed({ stage, round: undefined, stageLabel: 'Qualifying final' });
        expect(stageLabelI18n(lang, m), `${lang} ${stage}`).toBe(stageLabelI18n(lang, { stage: m.stage, stageLabel: m.stageLabel }));
      }
    }
    expect(stageLabelI18n('es', sealed({ round: undefined }))).toBe('Cuartos de final');
    expect(stageLabel(sealed({ round: undefined }))).toBe('Quarter-final');
  });

  it('a round nobody sealed prints the stage, never a key: another stage’s, an unknown one, an inherited property', () => {
    for (const round of ['mls-cup', 'nonsense', 'constructor', 'toString', '__proto__']) {
      const m = { stage: 'QF', round } as unknown as Match;
      expect(stageLabelI18n('fr', m), round).toBe('Quarts de finale');
      expect(stageLabel(m), round).toBe('Quarter-final');
    }
  });
});

describe('the round travels through the cache', () => {
  it('scheduled, in play and finished: the same record, and the same words in four languages', () => {
    for (const [round, stage] of ROUNDS) {
      for (const over of [
        { status: 'SCHEDULED', score: undefined, shootout: undefined, winnerCode: undefined },
        { status: 'LIVE', minute: 95, shootout: undefined, winnerCode: undefined },
        {},
      ]) {
        const live = sealed({ stage, round, ...over });
        const back = throughCache(live);
        expect(back, `${round} ${live.status}`).toEqual(live);
        expect(back.round, `${round} ${live.status}`).toBe(round);
        for (const lang of ['en', 'es', 'pt', 'fr']) expect(stageLabelI18n(lang, back)).toBe(stageLabelI18n(lang, live));
      }
    }
  });

  it('a file written before the field reads as it did; a damaged one loses the round alone', () => {
    const live = sealed();
    const { round: _dropped, ...older } = live;
    expect(throughCache(older as Match)).toEqual(older);
    expect(stageLabelI18n('en', throughCache(older as Match))).toBe('Quarter-final');
    expect(throughCache({ ...live, round: 'mls-cup' } as Match)).toEqual(older);
    expect(throughCache({ ...live, round: 'x\u001b[31m' } as unknown as Match)).toEqual(older);
  });
});
