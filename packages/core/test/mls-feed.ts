/**
 * Major League Soccer as ESPN serves it (`usa.1`), recorded on Jan 1, 2027 and slimmed: the 2026 play-offs, one match for
 * each of their season slugs (two for the slugs whose match went to penalties), and the first matches of the 2027 sprint
 * season; the two tables (Dec 30, 2026); the thirty clubs. The double answers as the provider does: a month or a day at
 * a time, by the day in US Eastern time, each answer naming its league and its season.
 */
import { readFileSync } from 'node:fs';

type Team = { id: string; abbreviation: string; displayName: string };
type Side = { homeAway: string; winner?: boolean; score?: string; shootoutScore?: number; team: Team };
export type MlsEvent = {
  id: string;
  date: string;
  season: { year: number; slug: string };
  status: { displayClock?: string; period?: number; type: { name: string; state: string; completed: boolean } };
  competitions: [{ venue?: unknown; competitors: Side[] }];
};
type Edition = { leagues: unknown[]; events: MlsEvent[] };

const file = (path: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/${path}`, import.meta.url), 'utf8'));
/** The recorded matches, by the edition they are of. */
export const mlsMatches = (): Record<'2026' | '2027', Edition> => file('scoreboard/usa.1.json') as Record<'2026' | '2027', Edition>;
type Tables = { uid: string; children: Array<{ name: string }> } & Record<string, unknown>;
export const mlsTables = (): Tables => file('standings/usa.1.json') as Tables;

const eastern = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
const easternDay = (iso: string): string => eastern.format(new Date(iso)).replace(/-/g, '');
const json = (body: unknown): Response => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

type Recording = { matches?: Record<'2026' | '2027', Edition>; tables?: unknown };
/** The adapter's options over the recorded feed, at `now`; the matches or the tables can be another list. Each package builds its own adapter. */
export function mlsFeed(now: string, over: Recording = {}) {
  const matches = over.matches ?? mlsMatches();
  const fetchImpl = (async (input: unknown) => {
    const url = new URL(String(input));
    if (!url.pathname.includes('/soccer/usa.1/')) return new Response('{}', { status: 404 });
    if (url.pathname.endsWith('/standings')) return json(over.tables ?? mlsTables());
    if (url.pathname.endsWith('/teams')) return json(file('teams/usa.1.json'));
    const asked = url.searchParams.get('dates') ?? easternDay(now);
    const edition = matches[asked.slice(0, 4) === '2026' ? '2026' : '2027'];
    return json({ leagues: edition.leagues, events: edition.events.filter((e) => easternDay(e.date).startsWith(asked)) });
  }) as typeof fetch;
  return { competition: 'usa.1', fetchImpl, now: () => new Date(now).getTime() };
}
/** The recorded matches with one of them in play, 2-1 at 50'. */
export function withInPlay(id: string) {
  const matches = mlsMatches();
  const e = [...matches['2026'].events, ...matches['2027'].events].find((m) => m.id === id);
  if (!e) throw new Error(`no recorded match ${id}`);
  e.status = { displayClock: "50'", period: 2, type: { name: 'STATUS_SECOND_HALF', state: 'in', completed: false } };
  for (const s of e.competitions[0].competitors) {
    s.score = s.homeAway === 'home' ? '2' : '1';
    delete s.winner;
    delete s.shootoutScore;
  }
  return matches;
}

/** Each play-off round of 2026: its slugs, the stage it is played at, and its name in the four languages. */
export const MLS_ROUNDS = [
  { slugs: ['eastern-conference-playoffs---wild-card', 'western-conference-playoffs---wild-card'], stage: 'PO', round: 'wild-card', names: ['Wild card', 'Wild card', 'Wild card', 'Wild card'] },
  { slugs: ['eastern-conference-playoffs---round-one', 'western-conference-playoffs---round-one'], stage: 'R16', round: 'round-one', names: ['Round One', 'Primera ronda', 'Primeira rodada', 'Premier tour'] },
  { slugs: ['eastern-conference-playoffs---semifinals', 'western-conference-playoffs---semifinals'], stage: 'QF', round: 'conference-semifinals', names: ['Conference semi-final', 'Semifinal de conferencia', 'Semifinal de conferência', 'Demi-finale de conférence'] },
  { slugs: ['eastern-conference-playoffs---final', 'western-conference-playoffs---final'], stage: 'SF', round: 'conference-final', names: ['Conference final', 'Final de conferencia', 'Final de conferência', 'Finale de conférence'] },
  { slugs: ['mls-cup'], stage: 'F', round: 'mls-cup', names: ['MLS Cup', 'MLS Cup', 'MLS Cup', 'MLS Cup'] },
] as const;
export const LANGS = ['en', 'es', 'pt', 'fr'] as const;
