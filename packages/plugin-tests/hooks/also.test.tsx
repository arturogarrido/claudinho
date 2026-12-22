import { describe, expect, test, type TestBody } from 'claude-code/testing'
import { TEAM_COLORS } from './team-colors'
import { buildLook } from './team-look'
import { pixelSvg } from './team-scenes'
import { drawnRows, view, world } from './world'

/**
 * Your teams in more than one competition (plugin 0.14.0, on CLI 0.17.0's `claudinho follow --also`). Off Windows,
 * every run hands the CLI `CLAUDINHO_AMBIENT_ALSO=1` beside its PATH (on Windows nothing is handed, as before), so its view's LINE keys (`line`,
 * `lineParts`, `idle`, `empty`, `syncing`, `context`, `attribution`) are across every followed team, its snapshot keys
 * (`live`, `finished`, `current`, `next`, `pick`, `competition`) stay the main competition's, and two keys come last:
 * `lead` (the match the line names first, `{ competition, id }`, or null) and `also` (one entry per extra team: its
 * competition, its pick, its own `live`, `finished`, `current`, `syncing`, `next`, `staleAfter`). An older CLI, or
 * none saved, prints neither key, and the plugin does as before.
 *
 * The plugin reads the main view and each entry (at most two, each naming a competition and carrying a live list) as
 * one competition each:
 * - the toasts and the celebration compare each entry with the last CURRENT reading of its competition, found by its
 *   slug wherever it sat (the main slot or an extra one): an entry that is not current keeps that record; a reading
 *   that is a view, current or not, drops the record of a competition none of its entries lists (one exception, the
 *   base's: a view of another competition that is not current keeps the main record); a match listed twice, in a
 *   live list or in a stored record (an older plugin's), is read once when its rows are the same (key order aside)
 *   and is none of it when they differ in anything: nothing said of it, and its next single row a first observation; main first, then the entries in order; the celebration is kept while a reading
 *   names its competition, the main one or an entry's;
 * - the pace: 15 s while any entry lists a match live or just finished, else by the soonest kickoff of all entries;
 *   nothing known (`empty`) is read first and waits a minute, whatever an entry lists;
 * - the prompt context: kept while the main view or any entry is current, until the earliest `staleAfter` of the
 *   current readings and of every reading that lists a live match;
 * - `/claudinho match` binds `lead` when its competition is the main view's or an entry's and that view or entry lists
 *   its id live or as `next`, or the line is syncing (with `--competition` from its first run when the lead is an
 *   entry's), else as before; an entry's current reading is news for a match bound in its competition;
 * - the team look (decision C, Dec 13, 2026): the main view's pick, but while `lead` is an entry's LIVE match, that
 *   entry's pick.
 * The mocks the maintainer approved are in the PR's review records.
 */

const AT = '2026-10-10T15:00:00.000Z'
const STALE = '2026-10-10T15:05:00.000Z'
const ALSO_ENV = 'CLAUDINHO_AMBIENT_ALSO'
const ARS = { id: 'espn:359', code: 'ARS', name: 'Arsenal' }
const MUN = { id: 'espn:360', code: 'MUN', name: 'Manchester United' }
const RMA = { id: 'espn:86', code: 'RMA', name: 'Real Madrid' }
const BAR = { id: 'espn:83', code: 'BAR', name: 'Barcelona' }
const SEV = { id: 'espn:243', code: 'SEV', name: 'Sevilla' }
const MCI = { id: 'espn:382', code: 'MCI', name: 'Manchester City' }
const EVE = { id: 'espn:368', code: 'EVE', name: 'Everton' }
const PL = { slug: 'eng.1', alias: 'premier-league', name: 'Premier League', chosenBy: 'saved' }
const CL = { slug: 'uefa.champions', alias: 'champions-league', name: 'Champions League', chosenBy: 'saved' }
const LIGA = { slug: 'esp.1', alias: 'laliga', name: 'LALIGA', chosenBy: 'saved' }
const CUP_ID = '2001'
const LIGA_ID = '3001'
/** Arsenal v Manchester United, four days out: the main competition's next fixture. */
const LEAGUE_NEXT = { id: '1001', kickoff: '2026-10-14T17:00:00.000Z', status: 'SCHEDULED', home: ARS, away: MUN }
/** Barcelona v Sevilla, two days out: the soonest of your teams' fixtures on a quiet day. */
const LIGA_NEXT = { id: LIGA_ID, kickoff: '2026-10-12T20:00:00.000Z', status: 'SCHEDULED', home: BAR, away: SEV }
const SAKA = { type: 'GOAL', minute: 34, side: 'home', teamCode: 'ARS', player: 'Bukayo Saka' } as const
const VINI = { type: 'GOAL', minute: 51, side: 'away', teamCode: 'RMA', player: 'Vinícius Júnior' } as const
const list = (items: unknown[]) => ({ items, total: items.length, shown: items.length, truncated: false, complete: true })

/** The cup match live (Arsenal at home to Real Madrid), Arsenal the entry's pick, as the CLI prints an entry's record. */
const cup = (score: [number, number], over: Record<string, unknown> = {}) => {
  const minute = (over.minute as number | undefined) ?? 34
  return {
    id: CUP_ID,
    stage: 'LEAGUE',
    kickoff: '2026-10-10T14:26:00.000Z',
    venue: 'Emirates Stadium',
    home: { ...ARS },
    away: { ...RMA },
    score: { home: score[0], away: score[1] },
    minute,
    status: 'LIVE',
    updatedAt: AT,
    picked: true,
    pinned: true,
    pinnedSide: 'home',
    names: { home: 'Arsenal', away: 'Real Madrid' },
    lastGoal: null,
    line: `Arsenal ${score[0]}–${score[1]} Real Madrid (${minute}')`,
    ...over,
  }
}
/** The cup match finished, as the CLI lists it in an entry's `finished` (no `pinned` key, no `lastGoal`). */
const cupFinished = (score: [number, number]) => {
  const { pinned: _p, lastGoal: _g, ...rest } = cup(score, { minute: 90 })
  return { ...rest, status: 'FT', line: `Arsenal ${score[0]}–${score[1]} Real Madrid (FT)` }
}
/** Barcelona v Sevilla live, Barcelona the entry's pick. */
const ligaLive = (score: [number, number]) => ({
  id: LIGA_ID,
  stage: 'REGULAR',
  kickoff: '2026-10-10T14:00:00.000Z',
  venue: 'Estadi Olímpic',
  home: { ...BAR },
  away: { ...SEV },
  score: { home: score[0], away: score[1] },
  minute: 60,
  status: 'LIVE',
  updatedAt: AT,
  picked: true,
  pinned: true,
  pinnedSide: 'home',
  names: { home: 'Barcelona', away: 'Sevilla' },
  lastGoal: null,
  line: `Barcelona ${score[0]}–${score[1]} Sevilla (60')`,
})
/** A main-competition match of other clubs (no pin in it), for `toasts: all`. */
const city = (score: [number, number]) => ({
  id: '1002',
  stage: 'REGULAR',
  kickoff: '2026-10-10T13:50:00.000Z',
  venue: 'Etihad Stadium',
  home: { ...MCI },
  away: { ...EVE },
  score: { home: score[0], away: score[1] },
  minute: 70,
  status: 'LIVE',
  updatedAt: AT,
  picked: false,
  pinned: false,
  pinnedSide: null,
  names: { home: 'Manchester City', away: 'Everton' },
  lastGoal: null,
  line: `Manchester City ${score[0]}–${score[1]} Everton (70')`,
})

/** One `also` entry as CLI 0.17.0 prints it. */
const entry = (competition: object, pick: object, over: Record<string, unknown> = {}) => ({
  competition,
  pick,
  live: list([]),
  finished: [],
  current: true,
  syncing: false,
  next: null,
  degraded: false,
  source: 'espn',
  updatedAt: AT,
  staleAfter: STALE,
  ...over,
})
const cupEntry = (items: unknown[] = [], over: Record<string, unknown> = {}) => entry(CL, ARS, { live: list(items), ...over })
const ligaEntry = (items: unknown[] = [], over: Record<string, unknown> = {}) =>
  entry(LIGA, BAR, { live: list(items), next: items.length > 0 ? null : LIGA_NEXT, ...over })

/**
 * A view of CLI 0.17.0 asked for the extra teams: the Premier League with Arsenal pinned (nothing live there unless
 * `over.live` says so, its next fixture four days out), then `lead` and `also`.
 */
const across = (line: string, also: unknown, lead: unknown, over: Record<string, unknown> = {}) =>
  view(line, {
    pick: { ...ARS },
    competition: PL,
    current: true,
    updatedAt: AT,
    staleAfter: STALE,
    syncing: false,
    next: LEAGUE_NEXT,
    finished: [],
    ...over,
    lead,
    also,
  })
const LEAD_CUP = { competition: 'uefa.champions', id: CUP_ID }
const LEAD_LIGA = { competition: 'esp.1', id: LIGA_ID }
const CUP_CONTEXT = "[Claudinho — live football scores right now]\nArsenal 1–0 Real Madrid (34') · Champions League"
/** Nobody plays; Barcelona's match is the soonest. */
const quiet = (over: Record<string, unknown> = {}) => across('⚽ BAR vs SEV in 2d5h', [cupEntry(), ligaEntry()], LEAD_LIGA, over)
/** The cup match live at `score` (its record's fields overridden by `rec`), the line naming it first. */
const cupLive = (score: [number, number], rec: Record<string, unknown> = {}, over: Record<string, unknown> = {}, cupOver: Record<string, unknown> = {}) =>
  across(`⚽ ARS ${score[0]}–${score[1]} RMA 34'`, [cupEntry([cup(score, rec)], cupOver), ligaEntry()], LEAD_CUP, { context: CUP_CONTEXT, ...over })
/** The cup match ended a minute ago at `score`; Barcelona's match is then the soonest. */
const cupOver = (score: [number, number]) => across('⚽ BAR vs SEV in 2d5h', [cupEntry([], { finished: [cupFinished(score)] }), ligaEntry()], LEAD_LIGA)
/** Barcelona live, the line naming it first. */
const barcelonaLive = () => across("⚽ BAR 2–2 SEV 60'", [cupEntry(), ligaEntry([ligaLive([2, 2])])], LEAD_LIGA)

/** The mascot's three rows, as `mascot.test.tsx` reads them (its legs in either step). */
const HEAD = '▐▛███▜▌'
const BODY = '▝▜█████▛▘'
const LEGS = ['▘▘ ▝▝', '▝▝ ▘▘']

type W = Awaited<ReturnType<typeof world>>
type On = Parameters<TestBody>[1]
const toasts = (on: On) => {
  const texts: string[] = []
  on('ui.toast', (_$, e) => {
    texts.push(e.text)
    return { value: undefined }
  })
  return texts
}
/** Long enough for the next band run whatever the pace (the last answer repeats, so later runs compare equal readings). */
const later = async (w: W) => {
  await w.clock.advance(300_000)
}
const rows = async (w: W) => (await drawnRows(await w.mount())).map((r) => r.trim())
const submit = async ($: Parameters<TestBody>[0]) => $.prompt.submit({ text: 'what changed?', wait: false, origin: { kind: 'composer' } })

describe('every ambient run asks for the extra teams', () => {
  test('the band run is handed CLAUDINHO_AMBIENT_ALSO=1 beside its PATH', async ($, on) => {
    const { envs } = await world($, on, [quiet()])
    expect(envs[0]?.[ALSO_ENV]).toBe('1')
    expect(typeof envs[0]?.PATH).toBe('string')
  })

  test("/claudinho's run is handed it too", async ($, on) => {
    const { envs, command } = await world($, on, [quiet(), quiet()])
    await command()
    expect(envs[1]?.[ALSO_ENV]).toBe('1')
  })

  test('/claudinho replies with the line across your teams, then the attribution and the disclaimer', async ($, on) => {
    const both = across("⚽ ARS 1–0 RMA 34' · BAR 2–2 SEV 60'", [cupEntry([cup([1, 0])]), ligaEntry([ligaLive([2, 2])])], LEAD_CUP)
    const { command } = await world($, on, [both, both])
    expect((await command()).text).toBe(
      "⚽ ARS 1–0 RMA 34' · BAR 2–2 SEV 60'\n\nLive data: ESPN\n\nNot affiliated with FIFA, any confederation, league or club, or Anthropic.",
    )
  })
})

describe('the toasts of an extra team', () => {
  test("its goal: the toast your main team's goal gives, with no competition named", async ($, on) => {
    const texts = toasts(on)
    const w = await world($, on, [cupLive([0, 0]), cupLive([1, 0], { lastGoal: SAKA })])
    await later(w)
    expect(texts).toEqual(["⚽ GOAL! Arsenal · Bukayo Saka 34' · Arsenal 1–0 Real Madrid"])
  })

  test("the other side's goal: `Goal for <team>`", async ($, on) => {
    const texts = toasts(on)
    const w = await world($, on, [cupLive([1, 0], { minute: 52 }), cupLive([1, 1], { minute: 52, lastGoal: VINI })])
    await later(w)
    expect(texts).toEqual(["Goal for Real Madrid · Vinícius Júnior 51' · Arsenal 1–1 Real Madrid"])
  })

  test('its full time: the result, from the entry\'s finished list', async ($, on) => {
    const texts = toasts(on)
    const w = await world($, on, [cupLive([2, 1]), cupOver([2, 1])])
    await later(w)
    expect(texts).toEqual(['Full time · Arsenal 2–1 Real Madrid · Arsenal win'])
  })

  test('a main goal and an extra goal in one reading, under toasts all: both, the main competition first', { options: { toasts: 'all' } }, async ($, on) => {
    const texts = toasts(on)
    const w = await world($, on, [
      cupLive([0, 0], {}, { live: list([city([1, 1])]) }),
      cupLive([1, 0], { lastGoal: SAKA }, { live: list([city([2, 1])]) }),
    ])
    await later(w)
    expect(texts).toEqual(["⚽ GOAL! Manchester City 70' · Manchester City 2–1 Everton", "⚽ GOAL! Arsenal · Bukayo Saka 34' · Arsenal 1–0 Real Madrid"])
  })

  test('a main view that is not current does not hold back a current entry\'s goal', async ($, on) => {
    const texts = toasts(on)
    const w = await world($, on, [cupLive([0, 0]), cupLive([1, 0], { lastGoal: SAKA }, { current: false })])
    await later(w)
    expect(texts).toEqual(["⚽ GOAL! Arsenal · Bukayo Saka 34' · Arsenal 1–0 Real Madrid"])
  })

  test("a main view that is never current (its snapshot old), an entry current: the entry's goal is said", async ($, on) => {
    const texts = toasts(on)
    const w = await world($, on, [cupLive([0, 0], {}, { current: false }), cupLive([1, 0], { lastGoal: SAKA }, { current: false })])
    await later(w)
    expect(texts).toEqual(["⚽ GOAL! Arsenal · Bukayo Saka 34' · Arsenal 1–0 Real Madrid"])
  })

  test("an entry's goal in the reader's language: the main view's words", async ($, on) => {
    const texts = toasts(on)
    const ES = { goal: '¡GOL!', ownGoal: 'Gol en contra', ownGoalDetail: 'gol en contra', goalFor: 'Gol de {team}', goals: 'Goles', scoreUpdated: 'Marcador corregido', penalties: 'Penales', fullTime: 'Final', win: 'Gana {team}', draw: 'Empate' }
    const w = await world($, on, [cupLive([0, 0], {}, { lang: 'es', words: ES }), cupLive([1, 0], { lastGoal: SAKA }, { lang: 'es', words: ES })])
    await later(w)
    expect(texts).toEqual(["⚽ ¡GOL! Arsenal · Bukayo Saka 34' · Arsenal 1–0 Real Madrid"])
  })

  test('an entry that is not current says nothing and keeps its baseline: the goal is said at its next current reading, once', async ($, on) => {
    const texts = toasts(on)
    const w = await world($, on, [cupLive([0, 0]), cupLive([1, 0], { lastGoal: SAKA }, {}, { current: false }), cupLive([1, 0], { lastGoal: SAKA })])
    await w.clock.advance(15_000) // the reading that is not current (an entry listing a live match keeps the 15 s pace)
    expect(texts).toEqual([])
    await w.clock.advance(15_000) // current again
    expect(texts).toEqual(["⚽ GOAL! Arsenal · Bukayo Saka 34' · Arsenal 1–0 Real Madrid"])
    await later(w)
    expect(texts).toHaveLength(1)
  })

  test('an entry absent from a current reading is dropped from the baseline: when it comes back, its first reading is silent', async ($, on) => {
    const texts = toasts(on)
    const w = await world($, on, [cupLive([0, 0]), across('⚽ ARS vs MUN in 4d2h', [ligaEntry()], LEAD_LIGA), cupLive([1, 0], { lastGoal: SAKA })])
    await later(w)
    await later(w)
    expect(texts).toEqual([])
  })

  test('an entry absent from a reading whose main view is NOT current is dropped too: its return is silent', async ($, on) => {
    const texts = toasts(on)
    const w = await world($, on, [cupLive([0, 0]), across('⚽ ARS vs MUN in 4d2h', [ligaEntry()], LEAD_LIGA, { current: false }), cupLive([1, 0], { lastGoal: SAKA })])
    await later(w)
    await later(w)
    expect(texts).toEqual([])
  })

  test('a reading with no `also` at all (CLAUDINHO_TEAM set, or the extra teams dropped) drops every entry: a return is silent', async ($, on) => {
    const texts = toasts(on)
    const w = await world($, on, [cupLive([0, 0]), view('⚽ ARS vs MUN in 4d2h', { pick: { ...ARS }, current: true, staleAfter: STALE }), cupLive([1, 0], { lastGoal: SAKA })])
    await later(w)
    await later(w)
    expect(texts).toEqual([])
  })

  test('an entry absent from a reading where nothing is current (the main view and every listed entry) is dropped too: its return is silent', async ($, on) => {
    const texts = toasts(on)
    const nothingCurrent = across('⚽ ARS vs MUN in 4d2h', [ligaEntry([], { current: false })], LEAD_LIGA, { current: false })
    const w = await world($, on, [cupLive([0, 0]), nothingCurrent, cupLive([1, 0], { lastGoal: SAKA })])
    await later(w)
    await later(w)
    expect(await rows(w)).toEqual(["⚽ ARS 1–0 RMA 34'"])
    expect(texts).toEqual([])
  })

  test("an entry whose competition is the main view's is not read: the main competition's goal is said once", { options: { toasts: 'all' } }, async ($, on) => {
    const texts = toasts(on)
    const twin = (score: [number, number]) =>
      across('⚽ MCI 2–1 EVE 70\'', [entry(PL, ARS, { live: list([city(score)]) })], null, { live: list([city(score)]) })
    const w = await world($, on, [twin([1, 1]), twin([2, 1])])
    await later(w)
    expect(texts).toEqual(["⚽ GOAL! Manchester City 70' · Manchester City 2–1 Everton"])
  })

  test('a second entry of the same competition is not read: its goal is said once', async ($, on) => {
    const texts = toasts(on)
    const twice = (score: [number, number], over: Record<string, unknown> = {}) =>
      across(`⚽ ARS ${score[0]}–${score[1]} RMA 34'`, [cupEntry([cup(score, over)]), cupEntry([cup(score, over)])], LEAD_CUP)
    const w = await world($, on, [twice([0, 0]), twice([1, 0], { lastGoal: SAKA })])
    await later(w)
    expect(texts).toEqual(["⚽ GOAL! Arsenal · Bukayo Saka 34' · Arsenal 1–0 Real Madrid"])
  })

  test('a team moved from an extra one to the main one (`follow champions-league`): the goal between the two readings is said', async ($, on) => {
    const texts = toasts(on)
    const promoted = across("⚽ ARS 1–0 RMA 34'", [ligaEntry()], LEAD_CUP, { competition: CL, live: list([cup([1, 0], { lastGoal: SAKA })]), next: null })
    const w = await world($, on, [cupLive([0, 0]), promoted])
    await later(w)
    expect(texts).toEqual(["⚽ GOAL! Arsenal · Bukayo Saka 34' · Arsenal 1–0 Real Madrid"])
  })

  test('a team moved from an extra one to the main one, its first main reading not current: the goal is said at the next current one', async ($, on) => {
    const texts = toasts(on)
    const promoted = (over: Record<string, unknown> = {}) =>
      across("⚽ ARS 1–0 RMA 34'", [ligaEntry()], LEAD_CUP, { competition: CL, live: list([cup([1, 0], { lastGoal: SAKA })]), next: null, ...over })
    const w = await world($, on, [cupLive([0, 0]), promoted({ current: false }), promoted()])
    await w.clock.advance(15_000)
    expect(w.runTimes).toHaveLength(2)
    expect(texts).toEqual([])
    await w.clock.advance(15_000)
    expect(w.runTimes).toHaveLength(3)
    expect(texts).toEqual(["⚽ GOAL! Arsenal · Bukayo Saka 34' · Arsenal 1–0 Real Madrid"])
  })

  test('a team moved from the main one to an extra one and back: its goal is said once, when it happens', async ($, on) => {
    const texts = toasts(on)
    const asMain = (score: [number, number], rec: Record<string, unknown> = {}) =>
      across(`⚽ ARS ${score[0]}–${score[1]} RMA 34'`, [ligaEntry()], LEAD_CUP, { competition: CL, live: list([cup(score, rec)]), next: null })
    const asExtra = across("⚽ ARS 1–0 RMA 34'", [cupEntry([cup([1, 0], { lastGoal: SAKA })]), ligaEntry()], LEAD_CUP, { current: false })
    const w = await world($, on, [asMain([0, 0]), asExtra, asMain([1, 0], { lastGoal: SAKA })])
    await w.clock.advance(15_000) // the cup as an extra team, the main view not current: the goal
    expect(texts).toEqual(["⚽ GOAL! Arsenal · Bukayo Saka 34' · Arsenal 1–0 Real Madrid"])
    await later(w) // the cup the main one again, unchanged: nothing
    expect(texts).toHaveLength(1)
  })

  for (const cupCurrent of [true, false]) {
    test(`a view of another competition that is not current (the cup entry beside it ${cupCurrent ? 'current' : 'not current'}) keeps the main record: the main goal across the gap is said`, { options: { toasts: 'all' } }, async ($, on) => {
      const texts = toasts(on)
      const ITA = { slug: 'ita.1', alias: 'serie-a', name: 'Serie A', chosenBy: 'environment' }
      const main = (score: [number, number]) => across("⚽ MCI 1–1 EVE 70'", [cupEntry()], null, { live: list([city(score)]) })
      const other = across('⚽ JUV vs INT in 2d', [cupEntry([], { current: cupCurrent })], null, { competition: ITA, pick: null, current: false, next: null })
      const w = await world($, on, [main([1, 1]), other, main([2, 1])])
      await later(w)
      await later(w)
      expect(texts).toEqual(["⚽ GOAL! Manchester City 70' · Manchester City 2–1 Everton"])
    })
  }

  test('a team moved from the main one to an extra one, then dropped, nothing current after the first reading, then added back: its return is silent', async ($, on) => {
    const texts = toasts(on)
    // The cup the only team followed (no extra team: no `also`, no `lead`), then the league the main one with the cup an
    // extra team, then the cup dropped, the league never current.
    const asMain = view("⚽ ARS 0–0 RMA 34'", { pick: { ...ARS }, competition: CL, current: true, updatedAt: AT, staleAfter: STALE, live: list([cup([0, 0])]), next: null, finished: [] })
    const asExtra = across("⚽ ARS 0–0 RMA 34'", [cupEntry([cup([0, 0])], { current: false })], LEAD_CUP, { current: false })
    const dropped = view('⚽ ARS vs MUN in 4d2h', { pick: { ...ARS }, competition: PL, current: false, updatedAt: AT, staleAfter: STALE, next: LEAGUE_NEXT, finished: [] })
    const w = await world($, on, [asMain, asExtra, dropped, cupLive([1, 0], { lastGoal: SAKA })])
    await later(w)
    await later(w)
    await later(w)
    expect(await rows(w)).toEqual(["⚽ ARS 1–0 RMA 34'"])
    expect(texts).toEqual([])
  })

  test("two rows of one match in an entry's live list: its goal is said once", async ($, on) => {
    const texts = toasts(on)
    const twice = (score: [number, number], over: Record<string, unknown> = {}) =>
      across(`⚽ ARS ${score[0]}–${score[1]} RMA 34'`, [cupEntry([cup(score, over), cup(score, over)]), ligaEntry()], LEAD_CUP)
    const w = await world($, on, [twice([0, 0]), twice([1, 0], { lastGoal: SAKA })])
    await later(w)
    expect(texts).toEqual(["⚽ GOAL! Arsenal · Bukayo Saka 34' · Arsenal 1–0 Real Madrid"])
  })

  for (const where of ['the main view', "an extra team's entry"] as const) {
    for (const rows of [[[1, 0], [0, 0]], [[0, 0], [1, 0]]] as Array<Array<[number, number]>>) {
      const order = rows.map(([h, a]) => `${h}–${a}`).join(', then ')
      test(`two rows of one match that differ in ${where}'s live list (${order}): none of it, nothing said; the next reading listing it once is a first observation; the goal after it is said once`, async ($, on) => {
        const texts = toasts(on)
        const ODE = { type: 'GOAL', minute: 50, side: 'home', teamCode: 'ARS', player: 'Martin Odegaard' } as const
        const read = (items: unknown[]) =>
          where === 'the main view'
            ? view("⚽ ARS 1–0 RMA 34'", { pick: { ...ARS }, competition: CL, current: true, updatedAt: AT, staleAfter: STALE, live: list(items), next: null, finished: [] })
            : across("⚽ ARS 1–0 RMA 34'", [cupEntry(items), ligaEntry()], LEAD_CUP)
        const split = rows.map(([h, a]) => cup([h, a], h + a > 0 ? { lastGoal: SAKA } : {}))
        const w = await world($, on, [read([cup([0, 0])]), read(split), read([cup([1, 0], { lastGoal: SAKA })]), read([cup([2, 0], { lastGoal: ODE, minute: 50 })])])
        await w.clock.advance(15_000)
        expect([w.runTimes.length, texts]).toEqual([2, []])
        await w.clock.advance(15_000)
        expect([w.runTimes.length, texts]).toEqual([3, []])
        await w.clock.advance(15_000)
        expect([w.runTimes.length, texts]).toEqual([4, ["⚽ GOAL! Arsenal · Martin Odegaard 50' · Arsenal 2–0 Real Madrid"]])
      })
    }
  }

  test('a finished list naming one match twice with the same rows: read as one, full time said once', { options: { toasts: 'all' } }, async ($, on) => {
    const texts = toasts(on)
    const read = (over: Record<string, unknown>) =>
      view("⚽ ARS 1–0 RMA 34'", { pick: { ...ARS }, competition: CL, current: true, updatedAt: AT, staleAfter: STALE, live: list([]), next: null, finished: [], ...over })
    const w = await world($, on, [read({ live: list([cup([1, 0], { lastGoal: SAKA })]) }), read({ finished: [cupFinished([1, 0]), cupFinished([1, 0])] })])
    await later(w)
    expect(texts).toEqual(['Full time · Arsenal 1–0 Real Madrid · Arsenal win'])
  })

  test('a finished list naming one match twice with rows that differ: none of it, nothing said', { options: { toasts: 'all' } }, async ($, on) => {
    const texts = toasts(on)
    const read = (over: Record<string, unknown>) =>
      view("⚽ ARS 1–0 RMA 34'", { pick: { ...ARS }, competition: CL, current: true, updatedAt: AT, staleAfter: STALE, live: list([]), next: null, finished: [], ...over })
    const w = await world($, on, [read({ live: list([cup([1, 0], { lastGoal: SAKA })]) }), read({ finished: [cupFinished([1, 0]), cupFinished([2, 0])] })])
    await later(w)
    expect(texts).toEqual([])
  })

  test('two rows of one match that differ in the minute alone: none of it, nothing said', async ($, on) => {
    const texts = toasts(on)
    const read = (items: unknown[]) =>
      view("⚽ ARS 1–0 RMA 34'", { pick: { ...ARS }, competition: CL, current: true, updatedAt: AT, staleAfter: STALE, live: list(items), next: null, finished: [] })
    const w = await world($, on, [read([cup([0, 0])]), read([cup([1, 0], { lastGoal: SAKA }), { ...cup([1, 0], { lastGoal: SAKA }), minute: 35 }])])
    await later(w)
    expect(texts).toEqual([])
  })

  test('a match listed twice with the same rows, another match between them: each match is read where its first row stands', { options: { toasts: 'all' } }, async ($, on) => {
    const texts = toasts(on)
    const read = (items: unknown[]) =>
      view("⚽ ARS 1–0 RMA 34'", { pick: { ...ARS }, competition: CL, current: true, updatedAt: AT, staleAfter: STALE, live: list(items), next: null, finished: [] })
    const scored = cup([1, 0], { lastGoal: SAKA })
    const w = await world($, on, [read([cup([0, 0]), city([1, 1])]), read([scored, city([2, 1]), scored])])
    await later(w)
    expect(texts).toEqual(["⚽ GOAL! Arsenal · Bukayo Saka 34' · Arsenal 1–0 Real Madrid", "⚽ GOAL! Manchester City 70' · Manchester City 2–1 Everton"])
  })

  test('two rows of one match the plugin cannot compare (one holding a list nested past what it can write back): none of it, nothing said', { options: { toasts: 'all' }, timeoutMs: 20_000 }, async ($, on) => {
    const texts = toasts(on)
    const read = (items: unknown[]) =>
      view("⚽ ARS 1–0 RMA 34'", { pick: { ...ARS }, competition: CL, current: true, updatedAt: AT, staleAfter: STALE, live: list(items), next: null, finished: [] })
    const DEEP = `${'['.repeat(60_000)}${']'.repeat(60_000)}`
    const deep = read([cup([1, 0], { lastGoal: SAKA, extra: '@DEEP@' }), cup([0, 0])]).replaceAll('"@DEEP@"', DEEP)
    const w = await world($, on, [read([cup([0, 0])]), deep])
    await w.clock.advance(15_000)
    expect([w.runTimes.length, texts]).toEqual([2, []])
  })

  test('a reading that is not current, listing a match twice with rows that differ, writes nothing: a goal across it is said at the next current reading', async ($, on) => {
    const texts = toasts(on)
    const read = (items: unknown[], over: Record<string, unknown> = {}) =>
      view("⚽ ARS 1–0 RMA 34'", { pick: { ...ARS }, competition: CL, current: true, updatedAt: AT, staleAfter: STALE, live: list(items), next: null, finished: [], ...over })
    const w = await world($, on, [read([cup([0, 0])]), read([cup([0, 0]), cup([1, 0], { lastGoal: SAKA })], { current: false }), read([cup([1, 0], { lastGoal: SAKA })])])
    await w.clock.advance(15_000)
    expect([w.runTimes.length, texts]).toEqual([2, []])
    await w.clock.advance(15_000)
    expect([w.runTimes.length, texts]).toEqual([3, ["⚽ GOAL! Arsenal · Bukayo Saka 34' · Arsenal 1–0 Real Madrid"]])
  })

  test('two rows of one match that are the same but for the order of their keys: read as one, its goal said once', async ($, on) => {
    const texts = toasts(on)
    const reversed = (o: unknown): unknown =>
      o !== null && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.entries(o).reverse().map(([k, v]) => [k, reversed(v)])) : o
    const scored = cup([1, 0], { lastGoal: SAKA })
    const read = (items: unknown[]) => across("⚽ ARS 1–0 RMA 34'", [cupEntry(items), ligaEntry()], LEAD_CUP)
    const w = await world($, on, [read([cup([0, 0])]), read([scored, reversed(scored)])])
    await later(w)
    expect(JSON.stringify(reversed(scored))).not.toBe(JSON.stringify(scored))
    expect(texts).toEqual(["⚽ GOAL! Arsenal · Bukayo Saka 34' · Arsenal 1–0 Real Madrid"])
  })

  test('two rows of one match that differ beside another match in the same list: only that match is none; the other\'s goal is said', { options: { toasts: 'all' } }, async ($, on) => {
    const texts = toasts(on)
    const read = (items: unknown[]) =>
      view("⚽ ARS 1–0 RMA 34'", { pick: { ...ARS }, competition: CL, current: true, updatedAt: AT, staleAfter: STALE, live: list(items), next: null, finished: [] })
    const w = await world($, on, [read([cup([0, 0]), city([1, 1])]), read([cup([0, 0]), cup([1, 0], { lastGoal: SAKA }), city([2, 1])])])
    await later(w)
    expect(texts).toEqual(["⚽ GOAL! Manchester City 70' · Manchester City 2–1 Everton"])
  })

  test("two rows of one match in the main view's live list: its goal is said once", { options: { toasts: 'all' } }, async ($, on) => {
    const texts = toasts(on)
    const twice = (score: [number, number]) => across("⚽ MCI 1–1 EVE 70'", [cupEntry(), ligaEntry()], null, { live: list([city(score), city(score)]) })
    const w = await world($, on, [twice([1, 1]), twice([2, 1])])
    await later(w)
    expect(texts).toEqual(["⚽ GOAL! Manchester City 70' · Manchester City 2–1 Everton"])
  })

  for (const mainCurrent of [false, true]) {
    test(`an extra team's entry that is not current and lists nothing keeps its record (the main view ${mainCurrent ? 'current' : 'not current'}): the goal across the gap is said`, async ($, on) => {
      // CLI 0.17.0 sends this shape once a snapshot is five minutes old (a laptop asleep through part of the match).
      const texts = toasts(on)
      const gap = mainCurrent
        ? across('⚽ ARS vs RMA live · syncing…', [cupEntry([], { current: false, syncing: true }), ligaEntry()], LEAD_CUP, { syncing: true })
        : across('⚽ ARS vs RMA live · syncing…', [cupEntry([], { current: false, syncing: true }), ligaEntry([], { current: false })], LEAD_CUP, { current: false, syncing: true })
      const w = await world($, on, [cupLive([0, 0]), gap, cupLive([1, 0], { lastGoal: SAKA })])
      await later(w)
      await later(w)
      expect(texts).toEqual(["⚽ GOAL! Arsenal · Bukayo Saka 34' · Arsenal 1–0 Real Madrid"])
    })
  }

  // Plugin 0.13.1 stored every row of a live list, so a cache listing one match twice (written by hand: the provider's
  // reader drops a second record of an id) left both rows in its record. `seedOlder` replaces the first record this
  // plugin writes with such a record, as the update to this plugin would find it.
  const olderRecord = (rows: Array<[number, number]>) => ({ slug: 'uefa.champions', items: rows.map(([home, away]) => ({ id: CUP_ID, score: { home, away } })) })
  const seedOlder = (on: On, older: unknown) => {
    const at = { seeded: false }
    on('state.set', (_$, e, next) => {
      const ev = e as unknown as { key: string; value: unknown }
      if (at.seeded || ev.key !== 'baseline' || !ev.value || typeof ev.value !== 'object') return next(e)
      at.seeded = true
      return next({ ...e, value: older } as typeof e)
    })
    return at
  }
  /** The cup followed alone (no extra team: no `also`, no `lead`), its match live in `items`. */
  const cupAlone = (items: unknown[], over: Record<string, unknown> = {}) =>
    view("⚽ ARS 1–0 RMA 34'", { pick: { ...ARS }, competition: CL, current: true, updatedAt: AT, staleAfter: STALE, live: list(items), next: null, finished: [], ...over })
  const ODEGAARD = { type: 'GOAL', minute: 50, side: 'home', teamCode: 'ARS', player: 'Martin Odegaard' } as const
  const DIFFERING: Array<Array<[number, number]>> = [
    [[1, 0], [0, 0]],
    [[0, 0], [1, 0]],
  ]

  for (const rows of DIFFERING) {
    const order = rows.map(([h, a]) => `${h}–${a}`).join(', then ')
    for (const [reading, items] of [
      ['one row at 1–0', [cup([1, 0], { lastGoal: SAKA })]],
      ['the same two rows', rows.map(([h, a]) => cup([h, a], h + a > 0 ? { lastGoal: SAKA } : {}))],
    ] as const) {
      test(`an older record with two rows of one match that differ (${order}) holds no record of it: the update's reading (${reading}) and the next reading listing it once at 1–0 say nothing, the goal after them is said once`, async ($, on) => {
        const texts = toasts(on)
        const at = seedOlder(on, olderRecord(rows))
        const w = await world($, on, [cupAlone([cup([0, 0])]), cupAlone([...items]), cupAlone([cup([1, 0], { lastGoal: SAKA })]), cupAlone([cup([2, 0], { lastGoal: ODEGAARD, minute: 50 })])])
        await w.clock.advance(15_000)
        expect([at.seeded, w.runTimes.length, texts]).toEqual([true, 2, []])
        await w.clock.advance(15_000)
        expect([w.runTimes.length, texts]).toEqual([3, []])
        await w.clock.advance(15_000)
        expect([w.runTimes.length, texts]).toEqual([4, ["⚽ GOAL! Arsenal · Martin Odegaard 50' · Arsenal 2–0 Real Madrid"]])
      })
    }

    test(`an older record with two rows of one match that differ (${order}), the match finished at the update: nothing is said of it`, { options: { toasts: 'all' } }, async ($, on) => {
      const texts = toasts(on)
      const at = seedOlder(on, olderRecord(rows))
      const w = await world($, on, [cupAlone([cup([0, 0])]), cupAlone([], { finished: [cupFinished([1, 0])] })])
      await w.clock.advance(15_000)
      expect([at.seeded, w.runTimes.length, texts]).toEqual([true, 2, []])
    })
  }

  test('an older record with three rows of one match, the third the same as the first: still none of it, the update says nothing', async ($, on) => {
    const texts = toasts(on)
    const at = seedOlder(on, olderRecord([[0, 0], [1, 0], [0, 0]]))
    const w = await world($, on, [cupAlone([cup([0, 0])]), cupAlone([cup([1, 0], { lastGoal: SAKA })])])
    await w.clock.advance(15_000)
    expect([at.seeded, w.runTimes.length, texts]).toEqual([true, 2, []])
  })

  test('an older record with two rows of one match whose shootout tallies differ (the score the same): none of it, the update says nothing', { options: { toasts: 'all' } }, async ($, on) => {
    const texts = toasts(on)
    const shootoutRow = (home: number) => ({ id: CUP_ID, score: { home: 1, away: 1 }, shootout: { home, away: 2 } })
    const at = seedOlder(on, { slug: 'uefa.champions', items: [shootoutRow(2), shootoutRow(3)] })
    const atShootout = (home: number) => cupAlone([cup([1, 1], { minute: 120, shootout: { home, away: 2 } })])
    const w = await world($, on, [atShootout(2), atShootout(3)])
    await w.clock.advance(15_000)
    expect([at.seeded, w.runTimes.length, texts]).toEqual([true, 2, []])
  })

  test('an older record with two rows of one match, one with no score it could read: none of it, the update says nothing', async ($, on) => {
    const texts = toasts(on)
    const at = seedOlder(on, { slug: 'uefa.champions', items: [{ id: CUP_ID, score: { home: 0, away: 0 } }, { id: CUP_ID }] })
    const w = await world($, on, [cupAlone([cup([0, 0])]), cupAlone([cup([1, 0], { lastGoal: SAKA })])])
    await w.clock.advance(15_000)
    expect([at.seeded, w.runTimes.length, texts]).toEqual([true, 2, []])
  })

  for (const first of [true, false]) {
    test(`an older record with two rows of one match at the same score, ${first ? 'the first' : 'the second'} naming the scorer: none of it, the update's reading (a goal whose timeline gained an earlier one) says nothing`, async ($, on) => {
      const texts = toasts(on)
      const named = { id: CUP_ID, score: { home: 1, away: 0 }, lastGoal: SAKA }
      const bare = { id: CUP_ID, score: { home: 1, away: 0 } }
      const at = seedOlder(on, { slug: 'uefa.champions', items: first ? [named, bare] : [bare, named] })
      const w = await world($, on, [cupAlone([cup([0, 0])]), cupAlone([cup([2, 0], { lastGoal: SAKA, minute: 50 })])])
      await w.clock.advance(15_000)
      expect([at.seeded, w.runTimes.length, texts]).toEqual([true, 2, []])
    })
  }

  test('an older record with two rows of one match that differ in the away score alone: none of it, the update says nothing', { options: { toasts: 'all' } }, async ($, on) => {
    const texts = toasts(on)
    const VINI = { type: 'GOAL', minute: 51, side: 'away', teamCode: 'RMA', player: 'Vinícius Júnior' } as const
    const at = seedOlder(on, olderRecord([[0, 0], [0, 1]]))
    const w = await world($, on, [cupAlone([cup([0, 0])]), cupAlone([cup([0, 1], { lastGoal: VINI, minute: 51 })])])
    await w.clock.advance(15_000)
    expect([at.seeded, w.runTimes.length, texts]).toEqual([true, 2, []])
  })

  test('an older record with two rows of one match, the first with no score it could read, the match finished at the update: nothing is said of it', { options: { toasts: 'all' } }, async ($, on) => {
    const texts = toasts(on)
    const at = seedOlder(on, { slug: 'uefa.champions', items: [{ id: CUP_ID }, { id: CUP_ID, score: { home: 0, away: 0 } }] })
    const w = await world($, on, [cupAlone([cup([0, 0])]), cupAlone([], { finished: [cupFinished([1, 0])] })])
    await w.clock.advance(15_000)
    expect([at.seeded, w.runTimes.length, texts]).toEqual([true, 2, []])
  })

  test('an older record with two rows of one match that differ beside another match: only that match is none; the other\'s goal is said', { options: { toasts: 'all' } }, async ($, on) => {
    const texts = toasts(on)
    const at = seedOlder(on, { slug: 'uefa.champions', items: [{ id: '1002', score: { home: 1, away: 1 } }, ...olderRecord([[1, 0], [0, 0]]).items] })
    const w = await world($, on, [cupAlone([cup([0, 0])]), cupAlone([city([2, 1]), cup([1, 0], { lastGoal: SAKA })])])
    await w.clock.advance(15_000)
    expect([at.seeded, w.runTimes.length, texts]).toEqual([true, 2, ["⚽ GOAL! Manchester City 70' · Manchester City 2–1 Everton"]])
  })

  test('an older record with two rows of one match that are the same but for the order of their keys: read as one, the next goal said once', async ($, on) => {
    const texts = toasts(on)
    const at = seedOlder(on, { slug: 'uefa.champions', items: [{ id: CUP_ID, score: { home: 1, away: 0 } }, { score: { away: 0, home: 1 }, id: CUP_ID }] })
    const w = await world($, on, [cupAlone([cup([0, 0])]), cupAlone([cup([2, 0], { lastGoal: ODEGAARD, minute: 50 })])])
    await w.clock.advance(15_000)
    expect([at.seeded, texts]).toEqual([true, ["⚽ GOAL! Arsenal · Martin Odegaard 50' · Arsenal 2–0 Real Madrid"]])
  })

  test('an older record with two rows of one match that are the same is read as one: the next goal is said once', async ($, on) => {
    const texts = toasts(on)
    const at = seedOlder(on, olderRecord([[1, 0], [1, 0]]))
    const w = await world($, on, [cupAlone([cup([0, 0])]), cupAlone([cup([2, 0], { lastGoal: ODEGAARD, minute: 50 })])])
    await w.clock.advance(15_000)
    expect([at.seeded, texts]).toEqual([true, ["⚽ GOAL! Arsenal · Martin Odegaard 50' · Arsenal 2–0 Real Madrid"]])
  })

  test('a third entry is not read', async ($, on) => {
    const texts = toasts(on)
    const third = (score: [number, number], over: Record<string, unknown> = {}) =>
      across('⚽ BAR vs SEV in 2d5h', [ligaEntry(), entry(LIGA, BAR, { competition: { ...LIGA, slug: 'ger.1' } }), cupEntry([cup(score, over)])], LEAD_LIGA)
    const w = await world($, on, [third([0, 0]), third([1, 0], { lastGoal: SAKA })])
    await later(w)
    expect(texts).toEqual([])
  })

  test('an `also` that is no list is ignored: the band draws the line, and the main competition is read as ever (its goal said)', { options: { toasts: 'all' } }, async ($, on) => {
    const texts = toasts(on)
    const two = (score: [number, number]) => across("⚽ MCI 1–1 EVE 70'", 'two', null, { live: list([city(score)]) })
    const w = await world($, on, [two([1, 1]), two([2, 1])])
    expect(await rows(w)).toEqual(["⚽ MCI 1–1 EVE 70'"])
    await later(w)
    expect(texts).toEqual(["⚽ GOAL! Manchester City 70' · Manchester City 2–1 Everton"])
  })

  for (const [what, bad] of [
    ['null', null],
    ['an empty object', {}],
    ['an entry with no live list', { competition: CL, pick: ARS }],
  ] as const) {
    test(`${what} first in \`also\` is skipped: the cup entry after it is read, its goal said once`, async ($, on) => {
      const texts = toasts(on)
      const reading = (score: [number, number], over: Record<string, unknown> = {}) =>
        across(`⚽ ARS ${score[0]}–${score[1]} RMA 34'`, [bad, cupEntry([cup(score, over)])], LEAD_CUP)
      const w = await world($, on, [reading([0, 0]), reading([1, 0], { lastGoal: SAKA })])
      await later(w)
      expect(texts).toEqual(["⚽ GOAL! Arsenal · Bukayo Saka 34' · Arsenal 1–0 Real Madrid"])
    })
  }

  test('an entry whose slug is empty is skipped: its goal is never said, and the main competition is read as ever (its goal said)', { options: { toasts: 'all' } }, async ($, on) => {
    const texts = toasts(on)
    const reading = (score: [number, number], main: [number, number], over: Record<string, unknown> = {}) =>
      across('⚽ BAR vs SEV in 2d5h', [{ competition: { ...CL, slug: '' }, live: list([cup(score, over)]), current: true }, ligaEntry()], LEAD_LIGA, { live: list([city(main)]) })
    const w = await world($, on, [reading([0, 0], [1, 1]), reading([1, 0], [2, 1], { lastGoal: SAKA })])
    await later(w)
    expect(await rows(w)).toEqual(['⚽ BAR vs SEV in 2d5h'])
    expect(texts).toEqual(["⚽ GOAL! Manchester City 70' · Manchester City 2–1 Everton"])
  })
})

describe("an extra team's goal celebration", () => {
  test('its goal plays the mascot, `GOAL! Arsenal` and the scorer in the band', async ($, on) => {
    const w = await world($, on, [cupLive([0, 0]), cupLive([1, 0], { lastGoal: SAKA })])
    await w.clock.advance(15_000)
    const r = await rows(w)
    expect(r).toHaveLength(4)
    expect(r[0]?.startsWith(HEAD)).toBe(true)
    expect(r[1]?.startsWith(BODY)).toBe(true)
    expect(r[1]).toContain('GOAL! Arsenal')
    expect(LEGS.some((l) => r[2]?.startsWith(l))).toBe(true)
    expect(r[2]).toContain("Bukayo Saka 34'")
    expect(r[3]).toBe("⚽ ARS 1–0 RMA 34'")
  })

  test('held by a turn, it survives the next reading of the main competition and plays when the turn ends', async ($, on) => {
    const w = await world($, on, [cupLive([0, 0]), cupLive([1, 0], { lastGoal: SAKA })])
    await w.turnStart()
    await w.clock.advance(15_000) // the goal, held
    await w.clock.advance(15_000) // the next reading: the main competition is eng.1, the goal's uefa.champions
    await w.turnEnd()
    expect((await rows(w))[1]).toContain('GOAL! Arsenal')
  })

  test("held by a turn, the entry's correction drops it", async ($, on) => {
    const w = await world($, on, [cupLive([0, 0]), cupLive([1, 0], { lastGoal: SAKA }), cupLive([0, 0])])
    await w.turnStart()
    await w.clock.advance(15_000) // the goal, held
    await w.clock.advance(15_000) // the goal taken back
    await w.turnEnd()
    expect(await rows(w)).toEqual(["⚽ ARS 0–0 RMA 34'"])
  })
})

describe('the pace across your teams', () => {
  test("an entry's live match: the next run 15 s on, the main competition quiet", async ($, on) => {
    const w = await world($, on, [cupLive([1, 0])])
    await w.clock.advance(15_000)
    expect(w.runTimes).toHaveLength(2)
    expect((w.runTimes[1] ?? 0) - (w.runTimes[0] ?? 0)).toBe(15_000)
  })

  test("an entry's finished match (its full-time window): 15 s", async ($, on) => {
    const w = await world($, on, [cupOver([2, 1])])
    await w.clock.advance(15_000)
    expect(w.runTimes).toHaveLength(2)
  })

  test("an entry's kickoff 26 minutes away, the main one's four days: a minute", async ($, on) => {
    const soon = { id: CUP_ID, kickoff: '2026-10-10T15:26:00.000Z', status: 'SCHEDULED', home: ARS, away: RMA }
    const w = await world($, on, [across('⚽ ARS vs RMA in 26m', [cupEntry([], { next: soon }), ligaEntry()], LEAD_CUP)])
    await w.clock.advance(60_000)
    expect(w.runTimes).toHaveLength(2)
    expect((w.runTimes[1] ?? 0) - (w.runTimes[0] ?? 0)).toBe(60_000)
  })

  test("an entry's kickoff that cannot be read, beside readable ones days away: a minute", async ($, on) => {
    const unreadable = { id: CUP_ID, kickoff: 'soon', status: 'SCHEDULED', home: ARS, away: RMA }
    const w = await world($, on, [across('⚽ BAR vs SEV in 2d5h', [cupEntry([], { next: unreadable }), ligaEntry()], LEAD_LIGA)])
    await w.clock.advance(60_000)
    expect(w.runTimes).toHaveLength(2)
    expect((w.runTimes[1] ?? 0) - (w.runTimes[0] ?? 0)).toBe(60_000)
  })
})

describe('the prompt context across your teams', () => {
  test('a main view that is not current, a current entry: the context is carried', async ($, on) => {
    await world($, on, [cupLive([1, 0], {}, { current: false })])
    expect((await submit($)).context).toEqual([CUP_CONTEXT])
  })

  test('its deadline is the earliest staleAfter of the current readings (the main one 15:05, the entry 15:02)', async ($, on) => {
    // A main match of other clubs keeps the band's runs 15 s apart today too: the context's age is never what drops it.
    const w = await world($, on, [cupLive([1, 0], {}, { live: list([city([1, 1])]) }, { staleAfter: '2026-10-10T15:02:00.000Z' })])
    await w.clock.advance(3 * 60_000)
    expect((await submit($)).context ?? []).toEqual([])
  })

  test('a current entry that states no staleAfter: no context', async ($, on) => {
    await world($, on, [cupLive([1, 0], {}, {}, { staleAfter: null })])
    expect((await submit($)).context ?? []).toEqual([])
  })

  test("an entry that is not current and lists only a finished match does not count: its staleAfter (14:58) does not end the context", async ($, on) => {
    const context = "[Claudinho — live football scores right now]\nManchester City 1–1 Everton (70')"
    const reading = across("⚽ MCI 1–1 EVE 70'", [cupEntry([], { current: false, staleAfter: '2026-10-10T14:58:00.000Z', finished: [cupFinished([2, 1])] }), ligaEntry()], null, {
      live: list([city([1, 1])]),
      context,
    })
    await world($, on, [reading])
    expect((await submit($)).context).toEqual([context])
  })

  test("a current reading that lists no live match counts: the context ends at the main view's staleAfter (15:01), not the live entry's (15:05)", async ($, on) => {
    const w = await world($, on, [cupLive([1, 0], {}, { staleAfter: '2026-10-10T15:01:00.000Z' })])
    expect((await submit($)).context).toEqual([CUP_CONTEXT])
    await w.clock.advance(75_000)
    expect((await submit($)).context ?? []).toEqual([])
  })

  test('an entry that is not current, lists a live match and states no staleAfter: no context', async ($, on) => {
    await world($, on, [cupLive([1, 0], {}, {}, { current: false, staleAfter: null })])
    expect((await submit($)).context ?? []).toEqual([])
  })

  test("an entry that is not current but lists a live match counts too: the context ends at its staleAfter (15:02), not the current main view's (15:05)", async ($, on) => {
    const w = await world($, on, [cupLive([1, 0], {}, {}, { current: false, staleAfter: '2026-10-10T15:02:00.000Z' })])
    expect((await submit($)).context).toEqual([CUP_CONTEXT])
    await w.clock.advance(3 * 60_000)
    expect((await submit($)).context ?? []).toEqual([])
  })
})

describe('/claudinho match across your teams', () => {
  const D = 'Not affiliated with FIFA, any confederation, league or club, or Anthropic.'
  const matchAnswer = (id: string, competition: object, status = 'LIVE') =>
    JSON.stringify({
      degraded: false,
      match: { id, status, kickoff: '2026-10-10T14:26:00.000Z', score: { home: 1, away: 0 } },
      source: 'espn',
      marketComplete: true,
      marketSignal: null,
      lines: ['Arsenal 1–0 Real Madrid', '  Champions League · from the command line'],
      attribution: 'Live data: ESPN',
      disclaimer: D,
      competition,
    })

  test("it opens the match the band names first, an entry's, naming its competition from the first run", async ($, on) => {
    const w = await world($, on, [cupLive([1, 0]), cupLive([1, 0])], { matchAnswers: [matchAnswer(CUP_ID, CL)] })
    await w.command('match')
    expect(w.matchRuns()).toEqual([['claudinho', 'match', CUP_ID, '--json', '--competition', 'uefa.champions', '--lang', 'en']])
  })

  test("on a quiet day, Barcelona's next match when it is the soonest", async ($, on) => {
    const w = await world($, on, [quiet(), quiet()], { matchAnswers: [matchAnswer(LIGA_ID, LIGA, 'SCHEDULED')] })
    await w.command('match')
    expect(w.matchRuns()).toEqual([['claudinho', 'match', LIGA_ID, '--json', '--competition', 'esp.1', '--lang', 'en']])
  })

  test("a lead in the main competition: that match, the competition left to the CLI as before (the syncing match, not `next`)", async ($, on) => {
    const syncing = () =>
      across('⚽ ARS vs MUN live · syncing…', [cupEntry(), ligaEntry()], { competition: 'eng.1', id: '1001' }, {
        syncing: true,
        next: { id: '1005', kickoff: '2026-10-17T14:00:00.000Z', status: 'SCHEDULED' },
      })
    const w = await world($, on, [syncing(), syncing()], { matchAnswers: [matchAnswer('1001', PL)] })
    await w.command('match')
    expect(w.matchRuns()).toEqual([['claudinho', 'match', '1001', '--json', '--lang', 'en']])
  })

  test('a lead of null (the line names no match: the syncing line with no matchup): the main view decides, as before', async ($, on) => {
    const none = () => across('⚽ live · syncing…', [cupEntry(), entry(LIGA, BAR)], null, { syncing: true })
    const w = await world($, on, [none(), none()], { matchAnswers: [matchAnswer('1001', PL, 'SCHEDULED')] })
    await w.command('match')
    expect(w.matchRuns()).toEqual([['claudinho', 'match', '1001', '--json', '--lang', 'en']])
  })

  test('a lead naming a competition neither the main view nor an entry lists: the main view decides, as before', async ($, on) => {
    const stray = () => across("⚽ ARS 1–0 RMA 34'", [cupEntry([cup([1, 0])]), ligaEntry()], { competition: 'ger.1', id: '9876' })
    const w = await world($, on, [stray(), stray()], { matchAnswers: [matchAnswer('1001', PL, 'SCHEDULED')] })
    await w.command('match')
    expect(w.matchRuns()).toEqual([['claudinho', 'match', '1001', '--json', '--lang', 'en']])
  })

  test("a lead naming an entry's competition and an id it lists nowhere, on a line that is not syncing: the main view decides, as before", async ($, on) => {
    const stray = () => across("⚽ ARS 1–0 RMA 34'", [cupEntry([cup([1, 0])]), ligaEntry()], { competition: 'uefa.champions', id: '9876' })
    const w = await world($, on, [stray(), stray()], { matchAnswers: [matchAnswer('1001', PL, 'SCHEDULED')] })
    await w.command('match')
    expect(w.matchRuns()).toEqual([['claudinho', 'match', '1001', '--json', '--lang', 'en']])
  })

  test("a lead naming an entry's competition and an id it lists nowhere (a syncing line): still that match, in that competition", async ($, on) => {
    const syncing = () => across('⚽ ARS vs RMA live · syncing…', [cupEntry([], { syncing: true }), ligaEntry()], LEAD_CUP, { syncing: true })
    const w = await world($, on, [syncing(), syncing()], { matchAnswers: [matchAnswer(CUP_ID, CL)] })
    await w.command('match')
    expect(w.matchRuns()).toEqual([['claudinho', 'match', CUP_ID, '--json', '--competition', 'uefa.champions', '--lang', 'en']])
  })

  test("opened on an entry's match, a reading that changes nothing re-reads nothing", async ($, on) => {
    const w = await world($, on, [cupLive([1, 0]), cupLive([1, 0]), cupLive([1, 0])], { matchAnswers: [matchAnswer(CUP_ID, CL)] })
    await w.command('match')
    await w.clock.advance(30_000)
    expect(w.matchRuns()).toHaveLength(1)
  })

  test("an entry's reading that is NOT current, the bound match's score changed: no re-read", async ($, on) => {
    const w = await world($, on, [cupLive([1, 0]), cupLive([1, 0]), cupLive([2, 0], {}, {}, { current: false })], { matchAnswers: [matchAnswer(CUP_ID, CL)] })
    await w.command('match')
    await w.clock.advance(15_000)
    expect(w.matchRuns()).toHaveLength(1)
  })

  test("an entry's current reading with the bound match's score changed re-reads the pane", async ($, on) => {
    const w = await world($, on, [cupLive([1, 0]), cupLive([1, 0]), cupLive([2, 0])], { matchAnswers: [matchAnswer(CUP_ID, CL)] })
    await w.command('match')
    expect(w.matchRuns()).toHaveLength(1)
    await w.clock.advance(15_000)
    expect(w.matchRuns()).toHaveLength(2)
  })

  const OTHER_ID = '3001'
  const other = { ...city([1, 1]), id: OTHER_ID }
  const alone = (items: unknown[], over: Record<string, unknown> = {}) =>
    view("⚽ ARS 1–0 RMA 34'", { pick: { ...ARS }, competition: CL, current: true, updatedAt: AT, staleAfter: STALE, live: list(items), next: null, finished: [], ...over })

  // With no lead, the pane opens the match the band's line names first, by its id (the CLI lists the pick first), even
  // when that match is listed twice with rows that differ: the reply, the pane's first frame and the pane then name one
  // match, and the pane shows the CLI's own record of it.
  test('no lead, the first match listed twice with rows that differ: the match the band names, by its id; the reply names it too', async ($, on) => {
    const doubled = () => alone([cup([0, 0]), cup([1, 0], { lastGoal: SAKA }), other])
    const w = await world($, on, [doubled(), doubled()], { matchAnswers: [matchAnswer(CUP_ID, CL)] })
    const r = await w.command('match')
    expect(w.matchRuns()).toEqual([['claudinho', 'match', CUP_ID, '--json', '--lang', 'en']])
    expect(r.text).toBe("⚽ ARS 1–0 RMA 34' · match pane open")
  })

  test('no lead, the only match live listed twice with rows that differ: still that match, by its id, not the next fixture', async ($, on) => {
    const doubled = () => alone([cup([0, 0]), cup([1, 0], { lastGoal: SAKA })], { next: { id: '1005', kickoff: '2026-10-17T14:00:00.000Z', status: 'SCHEDULED' } })
    const w = await world($, on, [doubled(), doubled()], { matchAnswers: [matchAnswer(CUP_ID, CL)] })
    const r = await w.command('match')
    expect(w.matchRuns()).toEqual([['claudinho', 'match', CUP_ID, '--json', '--lang', 'en']])
    expect(r.text).toBe("⚽ ARS 1–0 RMA 34' · match pane open")
  })

  test('no lead, the first match listed twice with the same rows: that match', async ($, on) => {
    const doubled = () => alone([cup([1, 0], { lastGoal: SAKA }), cup([1, 0], { lastGoal: SAKA }), other])
    const w = await world($, on, [doubled(), doubled()], { matchAnswers: [matchAnswer(CUP_ID, CL)] })
    await w.command('match')
    expect(w.matchRuns()).toEqual([['claudinho', 'match', CUP_ID, '--json', '--lang', 'en']])
  })
})

describe('the team look across your teams (decision C)', () => {
  const ON = { options: { teamTheme: 'on' } }
  const DESKTOP = { start: { surface: 'desktop', isInteractive: true } } as const
  const lookOf = (name: string, id: string) => JSON.parse(JSON.stringify(buildLook(name, TEAM_COLORS[id]).look))
  const themes = (on: On) => {
    const sets: unknown[] = []
    on('theme.set', (_$, e) => {
      sets.push(JSON.parse(JSON.stringify(e)))
      return { value: { isDrawn: true, requestId: 'theme' } }
    })
    on('theme.clear', () => ({ value: { isDrawn: false, reason: 'cleared' } }))
    return sets
  }

  test("the main team's look on a quiet day (Barcelona's next match sooner), Barcelona's while its match is live, the main team's again after", ON, async ($, on) => {
    const sets = themes(on)
    const w = await world($, on, [quiet(), barcelonaLive(), quiet()], DESKTOP)
    expect(sets).toEqual([lookOf('Arsenal', 'espn:359')])
    await w.clock.advance(300_000) // Barcelona live
    expect(sets).toEqual([lookOf('Arsenal', 'espn:359'), lookOf('Barcelona', 'espn:83')])
    await w.clock.advance(15_000) // quiet again
    expect(sets).toEqual([lookOf('Arsenal', 'espn:359'), lookOf('Barcelona', 'espn:83'), lookOf('Arsenal', 'espn:359')])
  })

  test("`/claudinho theme` names the team the look shows: Barcelona while its match is the one the band names first", ON, async ($, on) => {
    themes(on)
    const w = await world($, on, [barcelonaLive(), barcelonaLive()], DESKTOP)
    expect((await w.command('theme')).text).toBe("Team look: Barcelona.\n\nLive data: ESPN\n\nNot affiliated with FIFA, any confederation, league or club, or Anthropic.")
  })

  const PIXEL = { options: { teamTheme: 'on', teamScene: 'pixel' } }
  const BARCA = { main: '004d98', second: 'a50044' } as const
  type SetArgs = { backdrop: { scene: string } }
  const drawn = async ($: Parameters<TestBody>[0], s: unknown) => {
    const scene = (s as SetArgs).backdrop.scene
    const svgs = await (
      await $.ui.mount({ plugin: 'claudinho', surface: 'desktop', component: 'Backdrop', props: { scene, plugin: 'claudinho', glass: { blur: 20, opacity: 0.5 } }, viewport: { columns: 100, rows: 30 } } as Parameters<typeof $.ui.mount>[0])
    ).findAll({ type: 'Svg' })
    return svgs[0]?.props.source as string | undefined
  }
  const stampOf = (source: string | undefined) => Number((/<desc>goal ([0-9]+)<\/desc>/.exec(source ?? '') ?? [])[1])
  const barcaAt = (score: [number, number], rec: Record<string, unknown> = {}) =>
    across(`⚽ BAR ${score[0]}–${score[1]} SEV 60'`, [cupEntry(), ligaEntry([{ ...ligaLive(score), ...rec }])], LEAD_LIGA)

  test("the stadium while Barcelona plays: its board Barcelona's match, in Barcelona's colors", PIXEL, async ($, on) => {
    const sets = themes(on)
    await world($, on, [barcaAt([2, 2])], DESKTOP)
    expect(sets).toHaveLength(1)
    expect(await drawn($, sets[0])).toBe(pixelSvg({ ...BARCA, state: 'live', home: 'BAR', away: 'SEV' }))
  })

  for (const rows of [[[0, 0], [1, 0]], [[1, 0], [0, 0]]] as Array<Array<[number, number]>>) {
    const order = rows.map(([h, a]) => `${h}–${a}`).join(', then ')
    test(`an older record with two rows of one match that differ (${order}): no stadium goal at the update`, PIXEL, async ($, on) => {
      const sets = themes(on)
      let seeded = false
      on('state.set', (_$, e, next) => {
        const ev = e as unknown as { key: string; value: unknown }
        if (seeded || ev.key !== 'baseline' || !ev.value || typeof ev.value !== 'object') return next(e)
        seeded = true
        const older = { slug: 'uefa.champions', items: rows.map(([home, away]) => ({ id: CUP_ID, score: { home, away } })) }
        return next({ ...e, value: older } as typeof e)
      })
      const alone = (score: [number, number], rec: Record<string, unknown> = {}) =>
        view(`⚽ ARS ${score[0]}–${score[1]} RMA 34'`, { pick: { ...ARS }, competition: CL, current: true, updatedAt: AT, staleAfter: STALE, live: list([cup(score, rec)]), next: null, finished: [] })
      const w = await world($, on, [alone([0, 0]), alone([1, 0], { lastGoal: SAKA })], DESKTOP)
      await w.clock.advance(15_000)
      expect(seeded).toBe(true)
      expect(sets.length).toBeGreaterThan(0)
      for (const set of sets) expect(stampOf(await drawn($, set))).toBeNaN()
    })
  }

  test("Barcelona's goal, read against its own entry's last reading: the stadium's goal", PIXEL, async ($, on) => {
    const sets = themes(on)
    const w = await world($, on, [barcaAt([2, 2]), barcaAt([3, 2])], DESKTOP)
    await w.clock.advance(15_000)
    expect(sets).toHaveLength(2)
    expect(stampOf(await drawn($, sets[1]))).toBeGreaterThan(0)
  })
})
