/**
 * A competition by its alias, its slug, its name or a written short form, in
 * ONE grammar (`competitionValue`), so the flag, `CLAUDINHO_COMPETITION`, the
 * saved choice and the MCP `competition` argument accept the same values. A
 * name is matched with case, accents, spaces, hyphens and underscores ignored;
 * a value with a dot keeps the slug grammar. A near miss is REFUSED and names
 * at most two aliases, nearest first, by three written steps; a prefix is never
 * accepted. Short forms and other names live in the supported table (two
 * columns), refused at load when two rows share one.
 */
import { describe, expect, it } from 'vitest';
import {
  type CompetitionEntry,
  competitionValue,
  deriveTables,
  parseDayArg,
  resolveCompetition,
  selectionRefusal,
  suggestCompetitions,
  SUPPORTED,
} from '../src';

const slugOf = (v: string) => {
  const got = competitionValue(v);
  return got && 'row' in got ? got.row.slug : got && 'raw' in got ? `raw:${got.raw}` : undefined;
};

/** Every value a row accepts by name, after the ignored characters. */
const ACCEPTED: Record<string, string[]> = {
  'fifa.world': ['world-cup', 'fifa.world', 'World Cup', 'world cup', 'WORLDCUP', 'FIFA World Cup', 'wc', 'WC'],
  'uefa.euro': ['euro', 'EURO', 'euros', 'European Championship'],
  'conmebol.america': ['copa-america', 'Copa América', 'Copa America', 'copa américa', 'COPA_AMERICA'],
  'uefa.nations': ['nations-league', 'UEFA Nations League', 'unl'],
  'concacaf.nations.league': ['concacaf-nations-league', 'Concacaf Nations League', 'cnl'],
  'concacaf.gold': ['gold-cup', 'Gold Cup', 'Concacaf Gold Cup', 'gold'],
  'eng.1': ['premier-league', 'eng.1', 'Premier League', 'premier league', 'PREMIER-LEAGUE', 'premierleague', 'premier_league', 'English Premier League', 'epl', 'EPL', 'pl'],
  'esp.1': ['laliga', 'LALIGA', 'La Liga', 'LA LIGA', 'la-liga'],
  'ita.1': ['serie-a', 'Serie A', 'seriea'],
  'ger.1': ['bundesliga', 'Bundesliga', 'buli'],
  'mex.1': ['liga-mx', 'Liga MX', 'lmx'],
  'uru.1': ['liga-auf', 'Liga AUF Uruguaya', 'auf'],
  'usa.1': ['mls', 'usa.1', 'MLS', 'Mls', 'Major League Soccer', 'major league soccer', 'major-league-soccer'],
  'uefa.champions': ['champions-league', 'Champions League', 'UEFA Champions League', 'ucl', 'cl'],
  'conmebol.libertadores': ['libertadores', 'Libertadores', 'Copa Libertadores', 'CONMEBOL Libertadores'],
  'concacaf.champions': ['concacaf-champions-cup', 'Concacaf Champions Cup', 'ccc'],
  'fifa.cwc': ['club-world-cup', 'Club World Cup', 'FIFA Club World Cup', 'cwc'],
};

/** The written short forms, per row (the `shortForms` column). */
const SHORT: Record<string, string[]> = {
  'fifa.world': ['wc'], 'uefa.euro': ['euros'], 'conmebol.america': [], 'uefa.nations': ['unl'],
  'concacaf.nations.league': ['cnl'], 'concacaf.gold': ['gold'], 'eng.1': ['epl', 'pl'], 'esp.1': [], 'ita.1': [],
  'ger.1': ['buli'], 'mex.1': ['lmx'], 'uru.1': ['auf'], 'usa.1': [], 'uefa.champions': ['ucl', 'cl'], 'conmebol.libertadores': [],
  'concacaf.champions': ['ccc'], 'fifa.cwc': ['cwc'],
};
/** The other names, per row (the `otherNames` column). */
const OTHER: Record<string, string[]> = {
  'fifa.world': ['FIFA World Cup'], 'uefa.euro': ['European Championship'], 'conmebol.america': [], 'uefa.nations': [],
  'concacaf.nations.league': [], 'concacaf.gold': ['Concacaf Gold Cup'], 'eng.1': ['English Premier League'], 'esp.1': [],
  'ita.1': [], 'ger.1': [], 'mex.1': [], 'uru.1': [], 'usa.1': ['Major League Soccer'], 'uefa.champions': ['UEFA Champions League'],
  'conmebol.libertadores': ['Copa Libertadores', 'CONMEBOL Libertadores'], 'concacaf.champions': [], 'fifa.cwc': ['FIFA Club World Cup'],
};

/** The same normalization the grammar documents: what a test compares keys by. */
const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[ _-]/g, '');

describe('the two columns', () => {
  it('each row carries its written short forms and other names', () => {
    for (const e of SUPPORTED) {
      expect([...(e.shortForms ?? [])], e.slug).toEqual(SHORT[e.slug]);
      expect([...(e.otherNames ?? [])], e.slug).toEqual(OTHER[e.slug]);
    }
  });

  it('every key (alias, name, other name, short form) belongs to ONE row', () => {
    const owner = new Map<string, string>();
    for (const e of SUPPORTED) {
      const keys = new Set([e.alias, e.name, ...(e.otherNames ?? []), ...(e.shortForms ?? [])].map(norm));
      for (const k of keys) {
        expect(owner.get(k), `${k} is ${owner.get(k)}'s and ${e.slug}'s`).toBeUndefined();
        owner.set(k, e.slug);
      }
    }
  });

  it('no key is a word an argument already means: `off`, or a day word (`today`, `sat`, `tomorrow`)', () => {
    for (const e of SUPPORTED) {
      for (const k of [e.alias, e.name, ...(e.otherNames ?? []), ...(e.shortForms ?? [])]) {
        expect(norm(k), k).not.toBe('off');
        expect(parseDayArg(norm(k)), k).toBeUndefined();
      }
    }
  });

  it('a short form is 2 to 6 lower-case letters or digits, never a slug and never another row\'s alias', () => {
    for (const e of SUPPORTED) {
      for (const s of e.shortForms ?? []) {
        expect(s, e.slug).toMatch(/^[a-z0-9]{2,6}$/);
        for (const other of SUPPORTED) {
          if (other === e) continue;
          expect(norm(other.alias), s).not.toBe(s);
          expect(other.slug, s).not.toBe(s);
        }
      }
    }
  });

  const FAKE: CompetitionEntry = {
    slug: 'fra.1', alias: 'ligue-1', name: 'Ligue 1', teams: 'club', kind: 'league', standings: 'league',
    bracket: 'not-offered-yet', markets: 'not-offered-yet', cadenceYears: 1, leagueNumber: 710,
  };
  it('a table whose rows share a key is refused at load, naming it', () => {
    expect(() => deriveTables([...SUPPORTED, FAKE])).not.toThrow();
    expect(() => deriveTables([...SUPPORTED, { ...FAKE, shortForms: ['epl'] }])).toThrow(/epl/);
    expect(() => deriveTables([...SUPPORTED, { ...FAKE, otherNames: ['Premier League'] }])).toThrow(/premierleague|Premier League/);
    expect(() => deriveTables([...SUPPORTED, { ...FAKE, otherNames: ['premier_league'] }])).toThrow();
    expect(() => deriveTables([...SUPPORTED, { ...FAKE, shortForms: ['bundesliga'] }])).toThrow();
    expect(() => deriveTables([...SUPPORTED, { ...FAKE, name: 'Serie A' }])).toThrow();
  });

  it('a short form outside its grammar is refused at load', () => {
    for (const bad of ['L1', 'l', 'ligueun1', 'l.1', 'l 1', 'é1']) {
      expect(() => deriveTables([...SUPPORTED, { ...FAKE, shortForms: [bad] }]), bad).toThrow();
    }
    expect(() => deriveTables([...SUPPORTED, { ...FAKE, shortForms: ['l1'] }])).not.toThrow();
  });
});

describe('competitionValue: one grammar for every source', () => {
  it('accepts each row\'s alias, slug, name, other names and short forms, case, accents, spaces, hyphens and underscores ignored', () => {
    for (const [slug, values] of Object.entries(ACCEPTED)) {
      for (const v of values) expect(slugOf(v), v).toBe(slug);
    }
  });

  it('a value with a dot keeps the slug grammar: raw slugs as before, anything else refused', () => {
    expect(slugOf('fifa.friendly')).toBe('raw:fifa.friendly');
    expect(slugOf('esp.copa_del_rey')).toBe('raw:esp.copa_del_rey');
    for (const v of ['ENG.1', 'Eng.1', 'eng.1 ', 'é.1', 'premier.League', '.epl', 'epl.']) expect(slugOf(v), v).toBeUndefined();
  });

  it('refuses a prefix, a near miss, a nation\'s name, a league the table does not hold, and anything outside the characters a name is made of', () => {
    for (const v of ['premier', 'champions', 'nations', 'liga', 'copa', 'uruguay', 'bundesliag', 'nwsl', 'foo', 'constructor', 'toString', '__proto__',
      'premier\tleague', 'premier\u00a0league', 'premier\u200bleague', 'pre\u0007mier', 'epl\u202e', '', 'x'.repeat(200), 'premier league'.repeat(10)]) {
      expect(slugOf(v), JSON.stringify(v)).toBeUndefined();
    }
  });

  it('every source resolves through it, to the canonical row', () => {
    expect(resolveCompetition('Premier League')).toEqual({ kind: 'selected', slug: 'eng.1', alias: 'premier-league', name: 'Premier League', chosenBy: 'flag', experimental: false });
    expect(resolveCompetition(undefined, 'ucl')).toMatchObject({ kind: 'selected', slug: 'uefa.champions', alias: 'champions-league', chosenBy: 'env' });
    expect(resolveCompetition(undefined, undefined, 'epl')).toMatchObject({ kind: 'selected', slug: 'eng.1', alias: 'premier-league', chosenBy: 'saved' });
  });
});

describe('suggestCompetitions: at most two aliases, nearest first, by three written steps', () => {
  const TABLE: Array<[string, string[]]> = [
    // Step 1: an alias, a name, an other name or a short form STARTS with the input (3 characters or more).
    ['premier', ['premier-league']],
    ['Premier', ['premier-league']],
    ['serie', ['serie-a']],
    ['copa', ['copa-america', 'libertadores']],
    ['liga', ['liga-mx', 'liga-auf']],
    ['major', ['mls']],
    // Step 2: a later WORD of an alias, a name or an other name starts with it (after every step-1 row).
    ['champions', ['champions-league', 'concacaf-champions-cup']],
    ['nations', ['nations-league', 'concacaf-nations-league']],
    ['world', ['world-cup', 'club-world-cup']],
    ['uruguay', ['liga-auf']],
    ['soccer', ['mls']],
    ['cup', ['world-cup', 'gold-cup']],
    // Step 3: within 2 edits of a whole key (5 characters or more), nearest first.
    ['bundesliag', ['bundesliga']],
    ['premeir league', ['premier-league']],
    ['bundeslga', ['bundesliga']],
    // Nothing near: no suggestion.
    ['nwsl', []],
    ['foo', []],
    ['pr', []],
    ['ENG.1', []],
    ['fifa.friendlyy', []],
    ['', []],
    ['x'.repeat(200), []],
    ['premier'.repeat(30), []],
    ['pre\u0007mier', []],
    ['premier\u200b', []],
    ['constructor', []],
  ];
  for (const [input, want] of TABLE) {
    it(`${JSON.stringify(input.length > 30 ? `${input.slice(0, 20)}…(${input.length})` : input)} → ${want.join(', ') || 'nothing'}`, () => {
      expect(suggestCompetitions(input)).toEqual(want);
      // Deterministic: asked again, the same answer.
      expect(suggestCompetitions(input)).toEqual(want);
    });
  }

  it('never more than two, never a value that resolves (an exact match is not a near miss)', () => {
    for (const e of SUPPORTED) {
      for (const v of [e.alias, e.name, ...(e.shortForms ?? [])]) expect(suggestCompetitions(v), v).toEqual([]);
    }
    for (const v of ['c', 'co', 'con', 'conc', 'concacaf', 'uefa', 'fifa', 'league', 'la', 'a']) {
      expect(suggestCompetitions(v).length, v).toBeLessThanOrEqual(2);
    }
  });

  it('a refused selection carries them', () => {
    const r = resolveCompetition('premier');
    expect(r.kind).toBe('refused');
    if (r.kind === 'refused') expect(r.suggestions).toEqual(['premier-league']);
    const m = resolveCompetition(undefined, 'nwsl');
    if (m.kind === 'refused') expect(m.suggestions).toEqual([]);
  });
});

describe('the refusal: the value echoed as a label, the suggestion, then the aliases', () => {
  const aliases = SUPPORTED.map((e) => e.alias).join(', ');
  const refusal = (v: string, lang?: string) => selectionRefusal(resolveCompetition(v), lang);

  it('one suggestion, two, none (en)', () => {
    expect(refusal('premier', 'en')).toBe(`Unknown competition "premier". Did you mean premier-league?\nAliases: ${aliases}. Or an ESPN slug such as eng.1.`);
    expect(refusal('champions', 'en')).toBe(`Unknown competition "champions". Did you mean champions-league or concacaf-champions-cup?\nAliases: ${aliases}. Or an ESPN slug such as eng.1.`);
    expect(refusal('nwsl', 'en')).toBe(`Unknown competition "nwsl".\nAliases: ${aliases}. Or an ESPN slug such as eng.1.`);
    expect(refusal('nwsl')).toBe(refusal('nwsl', 'en'));
  });

  it('es, pt, fr', () => {
    expect(refusal('premier', 'es')).toBe(`Competición desconocida "premier". ¿Quisiste decir premier-league?\nAlias: ${aliases}. O un slug de ESPN como eng.1.`);
    expect(refusal('champions', 'es')).toContain('¿Quisiste decir champions-league o concacaf-champions-cup?');
    expect(refusal('premier', 'pt')).toBe(`Competição desconhecida "premier". Você quis dizer premier-league?\nAliases: ${aliases}. Ou um slug da ESPN como eng.1.`);
    expect(refusal('champions', 'pt')).toContain('Você quis dizer champions-league ou concacaf-champions-cup?');
    expect(refusal('premier', 'fr')).toBe(`Compétition inconnue « premier ». Vouliez-vous dire premier-league ?\nAlias : ${aliases}. Ou un slug ESPN comme eng.1.`);
    expect(refusal('champions', 'fr')).toContain('Vouliez-vous dire champions-league ou concacaf-champions-cup ?');
    expect(refusal('nwsl', 'fr')).toBe(`Compétition inconnue « nwsl ».\nAlias : ${aliases}. Ou un slug ESPN comme eng.1.`);
  });

  it('the typed value goes through the human-label rule before it is echoed: bounded, no control or format character', () => {
    for (const v of ['pre\u0007mier', 'epl\u202e', 'a\u001b[31mred', 'x\u200by', 'line\nbreak']) {
      const msg = refusal(v, 'en') ?? '';
      const first = msg.split('\n')[0] ?? '';
      // biome-ignore lint/suspicious/noControlCharactersInRegex: the control characters are what the test refuses.
      expect(first, JSON.stringify(v)).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/);
    }
    const long = refusal('x'.repeat(200), 'en') ?? '';
    const first = long.split('\n')[0] ?? '';
    expect(first.length).toBeLessThan(80);
    expect(long).not.toContain('Did you mean');
  });
});

/**
 * Round 1 of the review (#231): the work bound comes BEFORE any work, an
 * invisible character is refused and never repaired into a name, every key a
 * lookup accepts is one the load-time guard checked, and the suggestion bound
 * is pinned at its edge.
 */
describe('the work is bounded before it starts', () => {
  /** Every string a String method or a RegExp is asked about while `run` runs, by length. */
  function lengthsSeen(run: () => void): number[] {
    const seen: number[] = [];
    const restores: Array<() => void> = [];
    const onString = (name: 'includes' | 'normalize' | 'toLowerCase' | 'replace' | 'startsWith' | 'split' | 'indexOf' | 'trim') => {
      const proto = String.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
      const orig = proto[name] as (...a: unknown[]) => unknown;
      proto[name] = function (this: unknown, ...a: unknown[]) {
        seen.push(String(this).length);
        return orig.apply(this, a);
      };
      restores.push(() => {
        proto[name] = orig;
      });
    };
    for (const n of ['includes', 'normalize', 'toLowerCase', 'replace', 'startsWith', 'split', 'indexOf', 'trim'] as const) onString(n);
    const rx = RegExp.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
    for (const name of ['test', 'exec'] as const) {
      const orig = rx[name] as (...a: unknown[]) => unknown;
      rx[name] = function (this: unknown, ...a: unknown[]) {
        seen.push(String(a[0] ?? '').length);
        return orig.apply(this, a);
      };
      restores.push(() => {
        rx[name] = orig;
      });
    }
    try {
      run();
    } finally {
      for (const r of restores.reverse()) r();
    }
    return seen;
  }

  for (const [label, value] of [
    ['100,000 units with no dot', 'x'.repeat(100_000)],
    ['a name repeated far past the bound', 'premier league'.repeat(10_000)],
    ['dots far past the bound', 'a.b'.repeat(40_000)],
    ['65 units', `${'a'.repeat(60)}.bcde`],
  ] as const) {
    it(`${label}: no string longer than 64 units is searched, normalized or matched`, () => {
      const seen = lengthsSeen(() => {
        expect(competitionValue(value)).toBeUndefined();
        expect(suggestCompetitions(value)).toEqual([]);
        expect(resolveCompetition(value).kind).toBe('refused');
      });
      expect(Math.max(0, ...seen), label).toBeLessThanOrEqual(64);
    });
  }

  it('the refusal of such a value echoes a bounded, sanitized label, never the raw value', () => {
    for (const v of ['x'.repeat(100_000), `epl\u0007\u202e${'y'.repeat(100_000)}`, `\u001b[31m${'z'.repeat(5_000)}`]) {
      const msg = selectionRefusal(resolveCompetition(v), 'en') ?? '';
      const first = msg.split('\n')[0] ?? '';
      expect(first.length).toBeLessThan(80);
      // biome-ignore lint/suspicious/noControlCharactersInRegex: the control characters are what the test refuses.
      expect(first).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/);
      expect(msg.length).toBeLessThan(600);
    }
  });
});

describe('an invisible character is refused, never repaired into a name', () => {
  it('refused, and nothing suggested: default-ignorable marks, variation selectors, joiners, zero-width space', () => {
    for (const v of ['epl\u034f', 'epl\ufe0f', 'epl\u180b', 'epl\u{e0100}', 'epl\u200d', 'epl\u200b', 'e\u034fpl', 'premier\u034f', 'premier league\ufe0f', 'Copa Am\u034férica']) {
      expect(slugOf(v), JSON.stringify(v)).toBeUndefined();
      expect(suggestCompetitions(v), JSON.stringify(v)).toEqual([]);
    }
  });

  it('and what must survive: an accent precomposed or decomposed, upper case, spaces, hyphens', () => {
    expect(slugOf('Copa América')).toBe('conmebol.america');
    expect(slugOf('Copa América')).toBe('conmebol.america');
    expect(slugOf('LA LIGA')).toBe('esp.1');
    expect(slugOf('premier-league')).toBe('eng.1');
    expect(slugOf('Premier  League')).toBe('eng.1');
  });
});

describe('every key a lookup accepts is one the load-time guard checked', () => {
  const ROW: CompetitionEntry = {
    slug: 'fra.1', alias: 'ligue-1', name: 'Ligue 1', teams: 'club', kind: 'league', standings: 'league',
    bracket: 'not-offered-yet', markets: 'not-offered-yet', cadenceYears: 1, leagueNumber: 710,
  };
  it('two rows with the same 65-unit alias are refused at load', () => {
    const long = 'a'.repeat(65);
    expect(() => deriveTables([{ ...ROW, alias: long }, { ...ROW, slug: 'fra.2', name: 'Ligue 2', alias: long, leagueNumber: 711 }])).toThrow();
  });

  it('an alias outside its grammar, or a name with no usable key, is refused at load, naming it', () => {
    for (const alias of ['a'.repeat(65), 'Ligue-1', 'ligue.1', 'ligue--1', '-ligue', 'ligue-', 'ligue 1', '']) {
      expect(() => deriveTables([...SUPPORTED, { ...ROW, alias }]), JSON.stringify(alias)).toThrow();
    }
    for (const name of ['Ligue\t1', 'x'.repeat(70), '\u200b']) {
      expect(() => deriveTables([...SUPPORTED, { ...ROW, name }]), JSON.stringify(name)).toThrow();
      expect(() => deriveTables([...SUPPORTED, { ...ROW, otherNames: [name] }]), JSON.stringify(name)).toThrow();
    }
    expect(() => deriveTables([...SUPPORTED, ROW])).not.toThrow();
  });
});

describe('the suggestion bound, at its edge', () => {
  const LONG: CompetitionEntry = {
    slug: 'xyz.1', alias: 'long-cup', name: 'Long Cup', otherNames: ['A Very Long Competition Name Beyond Thirty Two Chars'],
    teams: 'club', kind: 'cup', standings: 'none', bracket: 'not-offered-yet', markets: 'not-offered-yet', cadenceYears: 1, leagueNumber: 710,
  };
  const key = 'averylongcompetitionnamebeyondthirtytwochars';
  it('32 normalized characters are looked at; 33 are not', () => {
    expect(suggestCompetitions(key.slice(0, 32), [...SUPPORTED, LONG])).toEqual(['long-cup']);
    expect(suggestCompetitions(key.slice(0, 33), [...SUPPORTED, LONG])).toEqual([]);
    expect(suggestCompetitions(key.slice(0, 40), [...SUPPORTED, LONG])).toEqual([]);
  });
});
