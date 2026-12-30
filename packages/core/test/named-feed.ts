/**
 * ESPN's answers name the league they are of. Measured on Dec 30, 2026, on 140 responses (the sixteen supported
 * competitions and four others, seven request forms each; `fra.1`, the tests' invented row, on two more): a scoreboard holds exactly one league, whose `slug` is the
 * competition in the request, also when it holds no event; a standings answer names no slug, and its root `uid` is
 * `s:600~l:<number>`, the number the scoreboard's league carries (`fixtures/leagues.json`).
 *
 * A test's hand-made payload used to leave that out. `namedFeed` wraps the test's fetch double and adds it, from the
 * competition the REQUEST names, as the provider does. It adds only what is missing: a payload that names a league
 * keeps the one it names, and a body with no key of a scoreboard or a standings document stays what
 * it is. A malformed list is named too: its test is about the list, not about the league.
 */
import measured from './fixtures/leagues.json';

/** The league number of a slug the measurement did not cover (an invented competition): no supported one has it. */
const UNMEASURED = 999999;

/** The provider's `uid` for a competition's league. */
export const leagueUid = (slug: string): string =>
  `s:600~l:${Object.hasOwn(measured, slug) ? measured[slug as keyof typeof measured] : UNMEASURED}`;

/** The one league a scoreboard holds. */
export const leagueOf = (slug: string) => ({ slug, uid: leagueUid(slug) });

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** `body` as the provider sends it: with the league of the competition `url` asks for, where the body names none. */
export function named(url: string, body: unknown): unknown {
  const asked = /\/([^/?#]+)\/(scoreboard|standings)(?=[?#]|$)/.exec(url);
  if (!asked || !isRecord(body)) return body;
  const slug = decodeURIComponent(asked[1] as string);
  if (asked[2] === 'standings') {
    const document = 'children' in body || (typeof body.name === 'string' && isRecord(body.season));
    return document && body.uid === undefined ? { uid: leagueUid(slug), ...body } : body;
  }
  if (!('events' in body || 'leagues' in body)) return body;
  const leagues = body.leagues ?? [];
  if (!Array.isArray(leagues) || leagues.length > 1) return body;
  const only: unknown = leagues.length === 0 ? {} : leagues[0];
  if (!isRecord(only) || only.slug !== undefined) return body;
  return { ...body, leagues: [{ ...leagueOf(slug), ...only }] };
}

type Served = Response | { ok: boolean; json?: () => Promise<unknown> };

/**
 * A fetch double whose answers name the league they are of (see above). Passed on untouched: an error answer, and a
 * body with no content type, which is a stream whose test counts what the adapter takes from it.
 */
// biome-ignore lint/suspicious/noExplicitAny: a double takes whatever its test declares.
export function namedFeed(serve: (...args: any[]) => unknown): typeof fetch {
  return (async (...args: unknown[]) => {
    const res = (await serve(...args)) as Served;
    if (!res.ok) return res;
    const url = String(args[0]);
    if (!(res instanceof Response)) {
      const { json } = res;
      return json ? { ...res, json: async () => named(url, await json()) } : res;
    }
    if (res.headers.get('content-type') === null) return res;
    let body: unknown;
    try {
      body = JSON.parse(await res.clone().text());
    } catch {
      return res;
    }
    const whole = named(url, body);
    if (whole === body) return res;
    const headers = new Headers(res.headers);
    headers.delete('content-length');
    return new Response(JSON.stringify(whole), { status: res.status, statusText: res.statusText, headers });
  }) as typeof fetch;
}
