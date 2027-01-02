/**
 * The Liga AUF Uruguaya as ESPN serves it (`uru.1`), recorded on Jan 1, 2027 and slimmed. Its year mixes two forms, and
 * ESPN serves the stage being played alone: one table of sixteen (the Apertura and the Clausura, each named with its
 * year), or two groups of eight (the 2026 Intermedio, the 2027 Torneo Inicial). With them, the first eight matches of 2027, all on January 30.
 */
import { readFileSync } from 'node:fs';

type Entry = { team: { id: string; abbreviation: string; displayName: string }; stats: Array<{ name: string; value: number }> };
type Child = { id: string; name: string; standings: { season?: number; seasonDisplayName?: string; entries: Entry[] } };
export type UruguayTables = { uid: string; children: Child[] } & Record<string, unknown>;
export type UruguayStage = 'apertura-2026' | 'intermedio-2026' | 'inicial-2027';
type Event = { id: string; date: string };

const recorded = () =>
  JSON.parse(readFileSync(new URL('./fixtures/uruguay.json', import.meta.url), 'utf8')) as {
    tables: Record<UruguayStage, UruguayTables>;
    matches: { leagues: unknown[]; events: Event[] };
  };
/** The tables of one stage, as served. */
export const uruguayTables = (stage: UruguayStage): UruguayTables => recorded().tables[stage];

const json = (body: unknown): Response => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

/** The adapter's options over the recorded feed, at `now`, with every path asked. */
export function uruguayFeed(now: string, tables: unknown = uruguayTables('inicial-2027')) {
  const asked: string[] = [];
  const fetchImpl = (async (input: unknown) => {
    const url = new URL(String(input));
    asked.push(url.pathname);
    if (!url.pathname.includes('/soccer/uru.1/')) return new Response('{}', { status: 404 });
    if (url.pathname.endsWith('/standings')) return json(tables);
    if (url.pathname.endsWith('/teams')) return new Response('{}', { status: 503 });
    const { leagues, events } = recorded().matches;
    const dates = url.searchParams.get('dates') ?? now.slice(0, 10).replace(/-/g, '');
    return json({ leagues, events: events.filter((e) => e.date.slice(0, 10).replace(/-/g, '').startsWith(dates)) });
  }) as typeof fetch;
  return { asked, options: { competition: 'uru.1', fetchImpl, now: () => new Date(now).getTime() } };
}
