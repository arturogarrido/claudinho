import { describe, expect, test, type TestBody } from 'claude-code/testing'
import { FLAGS_APPROVED, NO_FLAG } from './flag-colors.approved'
import { FLAG_COLORS, TEAM_COLORS } from './team-colors'
import { buildLook, flagForPick } from './team-look'
import { boardCode, boardWord, pitchSvg, pixelSvg, scarfName } from './team-scenes'
import { START, liveRecord, momentView, view, world } from './world'

/**
 * The team look's scenes (plugin 0.9.0, changed in 0.10.0): under `teamTheme: on`, `teamScene` chooses what is drawn
 * behind the conversation in the desktop app: `band` (the default, 0.8.0's band, unchanged), `pitch` (faded
 * pitch lines and a small scarf with the team's name) or `pixel` (a stadium corner: terraces, fans, a goal, and a
 * scoreboard with the two teams' codes, never a score). The pixel corner has three states: `live` (the picked team's
 * match is in play, by a current view), `idle` (an empty stadium; the board shows the next fixture's codes only when
 * the picked team is one of its sides, else it is blank) and `goal` (either side of the picked team's match scored:
 * once per goal, for six seconds, then `live` again at the next reading; the pick's goal and the other side's are two
 * drawings). Since 0.10.0 a national team's fan holds a scarf in its flag's colors. The cases from "0.10.0" down state
 * those three changes. Since 0.11.0 the field is green for every team, with a goal area's two lines, and at a goal the
 * board alternates the word GOOOAL and the scoring team's colors, still never a score: the cases from "0.11.0" down.
 * Since 0.12.0 the board's word is the reader's language's (GOOOL, BUUUT), and `teamScenePlace: left` draws the
 * stadium at the bottom left, mirrored, its board and its flag scarf turned back: the cases from "0.12.0" down.
 *
 * What the engine does with a scene, measured in the desktop app (anthropics/claude-code#109770, #110150), and so
 * what these cases refuse: `shape-rendering` and any `@media` rule but reduced motion freeze every animation; a
 * drawing whose source is unchanged is not drawn again (a goal's source differs per goal); a new drawing under an old
 * name can keep the old drawing (every set has a name no earlier set had).
 *
 * What an app paints is not asserted here: these cases pin the calls, the names and the SVG sources.
 */
const LINE = 'ARS vs LEE in 2d4h'
const DESKTOP = { start: { surface: 'desktop', isInteractive: true } } as const
const PITCH = { options: { teamTheme: 'on', teamScene: 'pitch' } }
const PIXEL = { options: { teamTheme: 'on', teamScene: 'pixel' } }
const ARSENAL = { pick: { id: 'espn:359', code: 'ARS', name: 'Arsenal' } }
const ARS = { main: 'ef0107', second: 'ffffff' } as const
const LIV = { main: 'c8102e', second: 'ffffff' } as const
const NEXT_ARS = { next: { id: '1', home: { code: 'ARS', name: 'Arsenal', id: 'espn:359' }, away: { code: 'LEE', name: 'Leeds United', id: 'espn:357' }, status: 'SCHEDULED' } }
/** The default pick's (Liverpool's) next fixture. */
const NEXT_LIV = { next: { id: '2', home: { code: 'LIV', name: 'Liverpool', id: 'espn:364' }, away: { code: 'EVE', name: 'Everton', id: 'espn:368' }, status: 'SCHEDULED' } }
const GOAL_MS = 6_000

type Kit$ = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]
type SetArgs = { colors: unknown; backdrop: { scene: string; glass: { blur: number; opacity: number } } }

/** The engine beneath: every theme set as it arrives (`deny(n)` refuses the nth, from 1), and every clear. */
const engine = (on: On, deny: (n: number) => boolean = () => false) => {
  const sets: SetArgs[] = []
  const clears: number[] = []
  on('theme.set', (_$, e) => {
    sets.push(JSON.parse(JSON.stringify(e)) as SetArgs)
    if (deny(sets.length)) return { deny: 'theme.set denied' }
    return { value: { isDrawn: true, requestId: 'theme' } }
  })
  on('theme.clear', () => {
    clears.push(1)
    return { value: { isDrawn: false, reason: 'cleared' } }
  })
  return { sets, clears }
}

/** What our Backdrop hook draws for a scene name: the one Svg's source, or undefined when it draws none. */
const drawn = async ($: Kit$, scene: string, surface: 'desktop' | 'mobile' = 'desktop', plugin = 'claudinho') => {
  const svgs = await (
    await $.ui.mount({ plugin, surface, component: 'Backdrop', props: { scene, plugin, glass: { blur: 20, opacity: 0.5 } }, viewport: { columns: 100, rows: 30 } } as Parameters<typeof $.ui.mount>[0])
  ).findAll({ type: 'Svg' })
  expect(svgs.length).toBeLessThanOrEqual(1)
  return svgs[0]?.props.source as string | undefined
}
const sceneOf = (s: SetArgs | undefined) => (s as SetArgs).backdrop.scene
const colorsOf = (name: string | undefined, id?: string) => JSON.parse(JSON.stringify(buildLook(name, id === undefined ? undefined : TEAM_COLORS[id]).look.colors))
const NAME = /^(pitch|pixel)-[0-9a-z]+-[0-9]+$/
const stampOf = (source: string) => Number((/<desc>goal ([0-9]+)<\/desc>/.exec(source) ?? [])[1])

/** A current view with the moments' match live at `score` (LASK Linz v Liverpool, the pin Liverpool, away). */
const live = (score: [number, number], over: Record<string, unknown> = {}, viewOver: Record<string, unknown> = {}) => momentView([liveRecord(score, over)], [], viewOver)

// ── The drawings, as data ───────────────────────────────────────────────────────────────────────────────────────

/** Every tag closed in order, every attribute quoted, no bare `&`, no control character, no lone surrogate. */
const wellFormed = (svg: string): string | null => {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the control characters are what the checker refuses.
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ufffe\uffff]/.test(svg)) return 'a control character'
  for (let i = 0; i < svg.length; i += 1) {
    const c = svg.charCodeAt(i)
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = svg.charCodeAt(i + 1)
      if (!(d >= 0xdc00 && d <= 0xdfff)) return 'a lone high surrogate'
      i += 1
    } else if (c >= 0xdc00 && c <= 0xdfff) return 'a lone low surrogate'
  }
  if (/&(?!(amp|lt|gt|quot|apos);)/.test(svg)) return 'a bare &'
  const stack: string[] = []
  const tag = /<(\/?)([A-Za-z][A-Za-z0-9]*)((?:\s+[A-Za-z_:][-A-Za-z0-9_:.]*="[^"<]*")*)\s*(\/?)>|<|>/g
  const styleless = svg.replace(/<style>[^<]*<\/style>/g, '<style></style>')
  for (let m = tag.exec(styleless); m !== null; m = tag.exec(styleless)) {
    if (m[2] === undefined) return `a stray ${m[0]} at ${m.index}`
    if (m[1] === '/') {
      if (stack.pop() !== m[2]) return `</${m[2]}> closes nothing at ${m.index}`
    } else if (m[4] !== '/') stack.push(m[2])
  }
  return stack.length === 0 ? null : `unclosed <${stack[stack.length - 1]}>`
}
/** What the engine would freeze, strip or refuse, and what a drawing must never hold. */
const refused = (svg: string): string[] => {
  const out: string[] = []
  if (svg.length >= 131_072) out.push('too long')
  if (/shape-rendering/i.test(svg)) out.push('shape-rendering')
  const css = [...svg.matchAll(/<style>([^<]*)<\/style>/g)].map((m) => m[1] as string).join('\n')
  for (const at of css.matchAll(/@[^{]*/g)) {
    const rule = at[0].trim()
    if (!/^@keyframes [a-z][a-z0-9-]*$/.test(rule) && rule !== '@media (prefers-reduced-motion:reduce)') out.push(rule)
  }
  if (/<\s*(script|foreignObject|image|a|animate|animateTransform|animateMotion|set|use|iframe)\b/i.test(svg)) out.push('a refused element')
  if (/\bhref\s*=/i.test(svg)) out.push('href')
  if (/\son[a-z]+\s*=/i.test(svg)) out.push('an event attribute')
  if (/url\((?!#)/i.test(svg)) out.push('a url that is no #id')
  if (/@import|expression\(|javascript:/i.test(svg)) out.push('a loader')
  return out
}
const ledRects = (svg: string) => ((/<g class="px-led"[^>]*>(.*?)<\/g>/s.exec(svg) ?? [])[1] ?? '').split('<rect').length - 1

describe('the drawings: what every one of them holds and never holds', () => {
  const all: Array<[string, string]> = [
    ['pitch', pitchSvg({ ...ARS, name: 'Arsenal' })],
    ['pitch, one color, no name', pitchSvg({ main: '1f7a3d' })],
    ['pixel live', pixelSvg({ ...ARS, state: 'live', home: 'ARS', away: 'LEE' })],
    ['pixel idle', pixelSvg({ ...ARS, state: 'idle', home: 'ARS', away: 'LEE' })],
    ['pixel idle, no fixture', pixelSvg({ main: '1f7a3d', state: 'idle' })],
    ['pixel goal', pixelSvg({ ...ARS, state: 'goal', home: 'ARS', away: 'LEE', stamp: 7 })],
  ]
  for (const [label, svg] of all) {
    test(`${label}: one well-formed svg, under the engine's limit, nothing the engine freezes or a drawing must not hold`, async () => {
      expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true)
      expect(svg.endsWith('</svg>')).toBe(true)
      expect(wellFormed(svg)).toBe(null)
      expect(refused(svg)).toEqual([])
    })
  }

  test('the checker itself: each thing it refuses turns it red', async () => {
    const ok = pixelSvg({ ...ARS, state: 'goal', home: 'ARS', away: 'LEE', stamp: 1 })
    expect(refused(ok)).toEqual([])
    expect(refused(ok.replace('<style>', '<style>rect{shape-rendering:crispEdges}'))).toEqual(['shape-rendering'])
    expect(refused(ok.replace('<style>', '<style>@media (min-aspect-ratio:1/1){.w{opacity:.9}}'))).toEqual(['@media (min-aspect-ratio:1/1)'])
    expect(refused(ok.replace('<style>', '<style>@media (prefers-reduced-motion:reduce) and (min-width:1px){.w{opacity:.9}}'))).toHaveLength(1)
    expect(refused(ok.replace('<style>', '<style>@media (prefers-color-scheme:light){.w{opacity:.9}}'))).toHaveLength(1)
    expect(refused(ok.replace('</svg>', '<script>1</script></svg>'))).toEqual(['a refused element'])
    expect(wellFormed(ok.replace('</svg>', '<g></svg>'))).not.toBe(null)
    expect(wellFormed(ok.replace('</svg>', '<desc>a & b</desc></svg>'))).toBe('a bare &')
  })

  test('a drawing is made of its two colors: both are in it, lower-cased, and a team with one color uses it for both', async () => {
    for (const svg of [pitchSvg({ main: '0A0B0C', second: '0D0E0F', name: 'X' }), pixelSvg({ main: '0A0B0C', second: '0D0E0F', state: 'live', home: 'A', away: 'B' })]) {
      expect(svg).toContain('#0a0b0c')
      expect(svg).toContain('#0d0e0f')
    }
    expect(pixelSvg({ main: '0a0b0c', state: 'live' })).toBe(pixelSvg({ main: '0a0b0c', second: '0a0b0c', state: 'live' }))
    expect(pitchSvg({ main: '0a0b0c', name: 'X' })).toBe(pitchSvg({ main: '0a0b0c', second: '0a0b0c', name: 'X' }))
  })

  test('colors that are not six hex digits draw pitch green, never the value given', async () => {
    const evil = '"/><script>'
    for (const svg of [pitchSvg({ main: evil, second: evil, name: 'X' }), pixelSvg({ main: evil, second: evil, state: 'live' })]) {
      expect(svg).not.toContain('script')
      expect(svg).toContain('#1f7a3d')
      expect(wellFormed(svg)).toBe(null)
    }
    expect(pixelSvg({ main: 'ef0107', second: 'nope', state: 'live' })).toBe(pixelSvg({ main: 'ef0107', state: 'live' }))
  })

  test('the same inputs draw the same source', async () => {
    expect(pitchSvg({ ...ARS, name: 'Arsenal' })).toBe(pitchSvg({ ...ARS, name: 'Arsenal' }))
    expect(pixelSvg({ ...ARS, state: 'goal', home: 'ARS', away: 'LEE', stamp: 3 })).toBe(pixelSvg({ ...ARS, state: 'goal', home: 'ARS', away: 'LEE', stamp: 3 }))
  })
})

describe('the pitch: the scarf carries the team\'s name, as text the drawing cannot be broken by', () => {
  test('scarfName: upper-cased, at most 18 code points, controls and lone surrogates dropped, never escaped twice', async () => {
    expect(scarfName('Pumas UNAM')).toBe('PUMAS UNAM')
    expect(scarfName('São Paulo')).toBe('SÃO PAULO')
    expect(scarfName('a'.repeat(30))).toBe('A'.repeat(18))
    expect([...scarfName(`${'a'.repeat(17)}😀😀`)]).toEqual([...'A'.repeat(17), '😀'])
    expect(scarfName('a\u0000b\u001fc\ud800d')).toBe('ABCD')
    // What XML cannot hold, and the other controls: dropped too.
    expect(scarfName('a\u007fb\u0085c\u009fd\ufffee\ufffff')).toBe('ABCDEF')
    expect(scarfName('  Arsenal  ')).toBe('ARSENAL')
    expect(scarfName('A&B')).toBe('A&B')
    for (const v of [undefined, null, 7, '', '   ', {}, ['x']]) expect(scarfName(v)).toBe('')
  })

  test('the name is in one text element, escaped; a name that is only markup stays text', async () => {
    const svg = pitchSvg({ ...ARS, name: 'A&B <c> "d"' })
    expect(svg).toContain('A&amp;B &lt;C&gt; &quot;D&quot;')
    expect(svg.split('<text').length - 1).toBe(1)
    expect(wellFormed(svg)).toBe(null)
    const cut = pitchSvg({ ...ARS, name: `${'a'.repeat(17)}&more` })
    expect(cut).toContain(`${'A'.repeat(17)}&amp;<`)
    expect(wellFormed(cut)).toBe(null)
    expect(wellFormed(pitchSvg({ ...ARS, name: 'a\u0000\ud800b' }))).toBe(null)
    expect(wellFormed(pitchSvg({ ...ARS, name: 'a\ufffe\uffff\u0085b' }))).toBe(null)
  })

  test('no name: the scarf carries no text', async () => {
    for (const name of [undefined, '', '  ']) expect(pitchSvg({ ...ARS, name })).not.toContain('<text')
  })

  test('the pitch never moves: no animation in it', async () => {
    expect(pitchSvg({ ...ARS, name: 'Arsenal' })).not.toMatch(/animation|@keyframes/)
  })
})

describe('the pixel corner: the board shows two codes and never a score', () => {
  test('boardCode: the letters, digits and & of a code, upper-cased, at most four; anything else is three dashes', async () => {
    expect(boardCode('UNAM')).toBe('UNAM')
    expect(boardCode('mty')).toBe('MTY')
    expect(boardCode('O&M')).toBe('O&M')
    expect(boardCode('S04')).toBe('S04')
    expect(boardCode('ABCDEF')).toBe('ABCD')
    expect(boardCode('É-X')).toBe('---')
    expect(boardCode('A B')).toBe('---')
    for (const v of [undefined, null, 7, '', '<b>', {}, '2–1']) expect(boardCode(v)).toBe('---')
  })

  test('the board is drawn in lit squares, more of them for more glyphs, none when there is no fixture', async () => {
    const base = { ...ARS, state: 'live' } as const
    expect(ledRects(pixelSvg({ ...base, home: 'ARS', away: 'LEE' }))).toBeGreaterThan(40)
    expect(ledRects(pixelSvg({ ...base, home: 'UNAM', away: 'MTY' }))).toBeGreaterThan(ledRects(pixelSvg({ ...base, home: 'I', away: 'I' })))
    expect(pixelSvg({ ...base, home: 'ARS', away: 'LEE' })).not.toBe(pixelSvg({ ...base, home: 'LEE', away: 'ARS' }))
    expect(ledRects(pixelSvg({ ...ARS, state: 'idle' }))).toBe(0)
    // One side unknown: the fixture is still shown, the unknown side as dashes.
    expect(pixelSvg({ ...base, home: 'ARS' })).toBe(pixelSvg({ ...base, home: 'ARS', away: '---' }))
    expect(pixelSvg({ ...base, home: 'ARS', away: '<x>' })).toBe(pixelSvg({ ...base, home: 'ARS', away: '---' }))
  })

  test('the codes reach the drawing as squares only: no text element, and a code is never copied in', async () => {
    const svg = pixelSvg({ ...ARS, state: 'live', home: 'QQQQ', away: 'ZZZZ' })
    expect(svg).not.toContain('<text')
    expect(svg).not.toContain('QQQQ')
    expect(svg).not.toContain('ZZZZ')
  })

  test('live has the crowd and the ball and no animation; idle has neither; goal has both and moves', async () => {
    const at = (state: 'live' | 'idle' | 'goal') => pixelSvg({ ...ARS, state, home: 'ARS', away: 'LEE', stamp: 1 })
    expect(at('live')).toContain('class="px-crowd"')
    expect(at('live')).toContain('class="px-ball"')
    expect(at('live')).not.toMatch(/animation|@keyframes/)
    expect(at('idle')).not.toContain('px-crowd')
    expect(at('idle')).not.toContain('px-ball')
    expect(at('idle')).not.toMatch(/animation|@keyframes/)
    expect(at('goal')).toContain('class="px-crowd"')
    expect(at('goal')).toContain('class="px-ball"')
    expect(at('goal')).toMatch(/@keyframes [a-z-]+\{/)
    // The idle board is dimmed; the live one is not.
    expect(/<g class="px-led"[^>]*opacity="\.38"/.test(at('idle'))).toBe(true)
    expect(/<g class="px-led"[^>]*opacity=/.test(at('live'))).toBe(false)
    expect(at('goal')).toContain('@media (prefers-reduced-motion:reduce){')
    // Reduce motion turns every animation off, whatever else the rule holds.
    expect(/@media \(prefers-reduced-motion:reduce\)\{[^@]*animation:none!important/.test(at('goal'))).toBe(true)
  })

  test('Reduce motion names every class the goal animates: none is left moving', async () => {
    const css = (/<style>([^<]*)<\/style>/.exec(pixelSvg({ ...ARS, state: 'goal', home: 'ARS', away: 'LEE', stamp: 1 })) ?? [])[1] as string
    const cut = css.indexOf('@media (prefers-reduced-motion:reduce){')
    expect(cut).toBeGreaterThan(0)
    const rules = css.slice(0, cut).replace(/@keyframes [a-z0-9-]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '')
    const animated = new Set<string>()
    for (const rule of rules.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/animation\s*:/.test(rule[2] as string)) continue
      for (const c of (rule[1] as string).matchAll(/\.([a-z][a-z0-9-]*)/g)) animated.add(c[1] as string)
    }
    expect(animated.size).toBeGreaterThan(3)
    // The rule that turns animation off, by its own selector list (a class named only in another rule does not count).
    const off = (/\{([^{}]*)\{animation:none!important\}/.exec(css.slice(cut)) ?? [])[1] as string
    for (const c of animated) expect(new RegExp(`\\.${c}(?![a-z0-9-])`).test(off), c).toBe(true)
  })

  test('a goal\'s source carries its stamp, so two goals are two sources (an unchanged source is not drawn again)', async () => {
    const goal = (stamp: number) => pixelSvg({ ...ARS, state: 'goal', home: 'ARS', away: 'LEE', stamp })
    expect(goal(1)).not.toBe(goal(2))
    expect(stampOf(goal(41))).toBe(41)
    expect(goal(1).replace('<desc>goal 1</desc>', '<desc>goal 2</desc>')).toBe(goal(2))
    // A stamp that is no positive integer is 0; live and idle carry none.
    for (const s of [undefined, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) expect(stampOf(pixelSvg({ ...ARS, state: 'goal', stamp: s }))).toBe(0)
    expect(pixelSvg({ ...ARS, state: 'live', stamp: 9 })).toBe(pixelSvg({ ...ARS, state: 'live' }))
  })
})

// ── The hooks: which scene is set, when, and what is drawn for it ───────────────────────────────────────────────

describe('teamScene: which drawing the look carries', () => {
  for (const scene of ['band', 'nope', '']) {
    test(`teamScene ${JSON.stringify(scene)}: 0.8.0's look, the band`, { options: { teamTheme: 'on', teamScene: scene } }, async ($, on) => {
      const { sets } = engine(on)
      await world($, on, [view(LINE, ARSENAL)], DESKTOP)
      expect(sets).toEqual([JSON.parse(JSON.stringify(buildLook('Arsenal', TEAM_COLORS['espn:359']).look))])
    })
  }

  test('teamTheme off: a scene chosen sets nothing and draws nothing', { options: { teamScene: 'pixel' } }, async ($, on) => {
    const { sets, clears } = engine(on)
    const { clock, command } = await world($, on, [view(LINE, ARSENAL)], DESKTOP)
    await clock.advance(300_000)
    await command()
    expect(sets).toEqual([])
    expect(clears).toEqual([])
  })

  test('a terminal session: nothing is set', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [view(LINE, ARSENAL)])
    await clock.advance(300_000)
    expect(sets).toEqual([])
  })

  test('pitch: the team\'s colors as 0.8.0 builds them, a scene of ours, and our hook draws the pitch with the team\'s name', PITCH, async ($, on) => {
    const { sets } = engine(on)
    await world($, on, [view(LINE, ARSENAL)], DESKTOP)
    expect(sets).toHaveLength(1)
    expect(sets[0]?.colors).toEqual(colorsOf('Arsenal', 'espn:359'))
    expect(sceneOf(sets[0])).toMatch(NAME)
    expect(sceneOf(sets[0]).startsWith('pitch-')).toBe(true)
    expect(sceneOf(sets[0]).length).toBeLessThanOrEqual(64)
    expect(typeof sets[0]?.backdrop.glass.blur).toBe('number')
    for (const surface of ['desktop', 'mobile'] as const) expect(await drawn($, sceneOf(sets[0]), surface)).toBe(pitchSvg({ ...ARS, name: 'Arsenal' }))
  })

  test('pitch, no team pinned: pitch green, no name on the scarf', PITCH, async ($, on) => {
    const { sets } = engine(on)
    await world($, on, [view(LINE, { pick: null })], DESKTOP)
    expect(sets[0]?.colors).toEqual(colorsOf(undefined))
    expect(await drawn($, sceneOf(sets[0]))).toBe(pitchSvg({ main: '1f7a3d' }))
  })

  test('pitch: the same team on later views is never set again; a new pin is a new set under a new name', PITCH, async ($, on) => {
    const { sets } = engine(on)
    const { clock, command } = await world($, on, [view(LINE, ARSENAL), view(LINE, ARSENAL), view(LINE, ARSENAL), view(LINE)], DESKTOP)
    await clock.advance(15_000)
    await command()
    expect(sets).toHaveLength(1)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    expect(sceneOf(sets[1])).not.toBe(sceneOf(sets[0]))
    expect(await drawn($, sceneOf(sets[1]))).toBe(pitchSvg({ ...LIV, name: 'Liverpool' }))
  })

  test('pitch: a live match and a goal change nothing (the pitch has no states)', PITCH, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [live([0, 0]), live([0, 1])], DESKTOP)
    await clock.advance(15_000)
    await clock.advance(15_000)
    expect(sets).toHaveLength(1)
  })

  test('our hook draws only the scene this plugin last set: another plugin\'s and an unknown name are left beneath', PITCH, async ($, on) => {
    const { sets } = engine(on)
    await world($, on, [view(LINE, ARSENAL)], DESKTOP)
    expect(await drawn($, sceneOf(sets[0]), 'desktop', 'someone-else')).toBe(undefined)
    expect(await drawn($, 'pitch-zzz-999')).toBe(undefined)
    expect(await drawn($, 'lagoon')).toBe(undefined)
  })
})

/** A view of the moments' competition that is not current and lists nothing live: a refresh that failed. */
const STALE = momentView([], [], { current: false })

describe('the pixel corner: its state follows the pinned team\'s match', () => {
  test('nothing live, a next fixture: idle, the next fixture\'s codes', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    await world($, on, [view(LINE, { ...ARSENAL, ...NEXT_ARS })], DESKTOP)
    expect(sets).toHaveLength(1)
    expect(sets[0]?.colors).toEqual(colorsOf('Arsenal', 'espn:359'))
    expect(sceneOf(sets[0]).startsWith('pixel-')).toBe(true)
    expect(await drawn($, sceneOf(sets[0]))).toBe(pixelSvg({ ...ARS, state: 'idle', home: 'ARS', away: 'LEE' }))
  })

  test('nothing live and no next fixture: idle, an empty board', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    await world($, on, [view(LINE, ARSENAL)], DESKTOP)
    expect(await drawn($, sceneOf(sets[0]))).toBe(pixelSvg({ ...ARS, state: 'idle' }))
  })

  test('a next fixture that is no fixture (no sides, a side with no code): the board shows what it can, never the value', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [view(LINE, { ...ARSENAL, next: 'soon' }), view(LINE, { ...ARSENAL, next: { home: { code: 'ARS', id: 'espn:359' }, away: { name: 'Leeds' } } })], DESKTOP)
    expect(await drawn($, sceneOf(sets[0]))).toBe(pixelSvg({ ...ARS, state: 'idle' }))
    await clock.advance(300_000)
    expect(await drawn($, sceneOf(sets[1]))).toBe(pixelSvg({ ...ARS, state: 'idle', home: 'ARS', away: '---' }))
  })

  test('the pinned team\'s match is live, by a current view: live, that match\'s codes', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    await world($, on, [live([0, 0])], DESKTOP)
    expect(sets).toHaveLength(1)
    expect(await drawn($, sceneOf(sets[0]))).toBe(pixelSvg({ ...LIV, state: 'live', home: 'LAS', away: 'LIV' }))
  })

  test('a live match that is not the pinned team\'s: idle', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    await world($, on, [live([0, 0], { pinned: false, pinnedSide: undefined, picked: false })], DESKTOP)
    expect(await drawn($, sceneOf(sets[0]))).toBe(pixelSvg({ ...LIV, state: 'idle' }))
  })

  test('a view that is not current never starts live: its live list is not believed', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    await world($, on, [live([0, 0], {}, { current: false })], DESKTOP)
    expect(await drawn($, sceneOf(sets[0]))).toBe(pixelSvg({ ...LIV, state: 'idle' }))
  })

  test('the same state on later views: never set again', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock, command } = await world($, on, [live([0, 0]), live([0, 0]), live([0, 0])], DESKTOP)
    await clock.advance(15_000)
    await command()
    await clock.advance(15_000)
    expect(sets).toHaveLength(1)
  })

  test('live, then one view that is not current (a failed refresh): the stadium stays live', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [live([0, 0]), STALE, live([0, 0])], DESKTOP)
    await clock.advance(15_000)
    await clock.advance(15_000)
    await clock.advance(15_000)
    expect(sets).toHaveLength(1)
  })

  test('live, then views that are not current for more than five minutes: idle', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [live([0, 0]), STALE], DESKTOP)
    for (let i = 0; i < 4; i += 1) await clock.advance(300_000)
    expect(sets).toHaveLength(2)
    expect(await drawn($, sceneOf(sets[1]))).toBe(pixelSvg({ ...LIV, state: 'idle' }))
  })

  test('live, then a current view with nothing live (full time): idle at once, the next fixture\'s codes', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [live([0, 0]), view(LINE, { current: true, ...NEXT_LIV })], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    expect(await drawn($, sceneOf(sets[1]))).toBe(pixelSvg({ ...LIV, state: 'idle', home: 'LIV', away: 'EVE' }))
  })
})

describe('the pixel corner: another team, the same board', () => {
  test('the pick changes and both boards are blank: the second team\'s look is set too, in its own colors', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [view(LINE, { pick: { id: 'espn:364', code: 'LIV', name: 'Liverpool' } }), view(LINE, ARSENAL)], DESKTOP)
    expect(sets).toHaveLength(1)
    await clock.advance(300_000)
    expect(sets).toHaveLength(2)
    expect(await drawn($, sceneOf(sets[0]))).toBe(pixelSvg({ ...LIV, state: 'idle', home: '---', away: '---' }))
    expect(await drawn($, sceneOf(sets[1]))).toBe(pixelSvg({ ...ARS, state: 'idle', home: '---', away: '---' }))
  })
})

describe('the pixel corner: a goal for the pinned side', () => {
  test('the pinned side scores: one goal set, drawn as the goal with a stamp; the next reading sets live again', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [live([0, 0]), live([0, 1])], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    const goal = (await drawn($, sceneOf(sets[1]))) as string
    expect(stampOf(goal)).toBeGreaterThan(0)
    expect(goal).toBe(pixelSvg({ ...LIV, state: 'goal', home: 'LAS', away: 'LIV', stamp: stampOf(goal) }))
    await clock.advance(15_000)
    expect(sets).toHaveLength(3)
    expect(await drawn($, sceneOf(sets[2]))).toBe(pixelSvg({ ...LIV, state: 'live', home: 'LAS', away: 'LIV' }))
    await clock.advance(15_000)
    expect(sets).toHaveLength(3)
  })

  test('readings inside the goal\'s six seconds (the command, a client attaching) do not end it', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock, command, attach } = await world($, on, [live([0, 0]), live([0, 1])], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    await command()
    await clock.advance(GOAL_MS - 2_000)
    await command('theme')
    await attach('mobile', 'm1')
    await clock.advance(1)
    expect(sets).toHaveLength(2)
  })

  test('a reading after the six seconds ends it, whoever asks', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock, command } = await world($, on, [live([0, 0]), live([0, 1])], DESKTOP)
    await clock.advance(15_000)
    await clock.advance(GOAL_MS + 1)
    await command()
    expect(sets).toHaveLength(3)
    expect(await drawn($, sceneOf(sets[2]))).toBe(pixelSvg({ ...LIV, state: 'live', home: 'LAS', away: 'LIV' }))
  })

  test('two goals: two goal sets, two stamps, and every set under its own name', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [live([0, 0]), live([0, 1]), live([0, 1]), live([0, 2]), live([0, 2])], DESKTOP)
    await clock.advance(15_000)
    const first = stampOf((await drawn($, sceneOf(sets[1]))) as string)
    await clock.advance(15_000)
    await clock.advance(15_000)
    expect(sets).toHaveLength(4)
    const second = stampOf((await drawn($, sceneOf(sets[3]))) as string)
    expect(first).toBeGreaterThan(0)
    expect(second).toBeGreaterThan(0)
    expect(second).not.toBe(first)
    await clock.advance(15_000)
    expect(sets).toHaveLength(5)
    const names = sets.map(sceneOf)
    expect(new Set(names).size).toBe(names.length)
  })

  test('two goals in one reading (0 to 2): one goal set', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [live([0, 0]), live([0, 2])], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    expect(stampOf((await drawn($, sceneOf(sets[1]))) as string)).toBeGreaterThan(0)
  })

  const noGoal: Array<[string, Record<string, unknown>, Array<[number, number]>, Record<string, unknown>]> = [
    ['a goal ruled out (the tally falls)', {}, [[0, 1], [0, 0]], {}],
    ['a match where neither side is the team the view picks', {}, [[0, 0], [0, 1]], { away: { code: 'XXX', name: 'Other', id: 'espn:1' } }],
    ['celebrate off', { celebrate: 'off' }, [[0, 0], [0, 1]], {}],
  ]
  for (const [label, options, scores, over] of noGoal) {
    test(`${label}: no goal set`, { options: { ...PIXEL.options, ...options } }, async ($, on) => {
      const { sets } = engine(on)
      const { clock } = await world($, on, scores.map((s) => live(s, over)), DESKTOP)
      await clock.advance(15_000)
      await clock.advance(15_000)
      expect(sets).toHaveLength(1)
    })
  }

  test('another match\'s goal under toasts all: no goal set', { options: { ...PIXEL.options, toasts: 'all' } }, async ($, on) => {
    const { sets } = engine(on)
    const other = (score: [number, number]) => liveRecord(score, { id: '702002', pinned: false, picked: false, pinnedSide: undefined })
    const { clock } = await world($, on, [momentView([liveRecord([0, 0]), other([0, 0])]), momentView([liveRecord([0, 0]), other([0, 1])])], DESKTOP)
    await clock.advance(15_000)
    await clock.advance(15_000)
    expect(sets).toHaveLength(1)
  })

  test('the tally rises for the pinned side while the other side\'s falls (a correction, not a goal): no goal set', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [live([1, 0]), live([0, 1])], DESKTOP)
    await clock.advance(15_000)
    await clock.advance(15_000)
    expect(sets).toHaveLength(1)
  })

  test('the same match id under another competition is another match: no goal set', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const other = { competition: { slug: 'eng.1', alias: 'premier-league', name: 'Premier League', chosenBy: 'saved' } }
    const { clock } = await world($, on, [live([0, 0]), live([0, 1], {}, other)], DESKTOP)
    await clock.advance(15_000)
    await clock.advance(15_000)
    expect(sets).toHaveLength(1)
  })

  test('the first view of a session already holds a score: no goal (nothing to compare with)', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    await world($, on, [live([0, 3])], DESKTOP)
    expect(sets).toHaveLength(1)
    expect(await drawn($, sceneOf(sets[0]))).toBe(pixelSvg({ ...LIV, state: 'live', home: 'LAS', away: 'LIV' }))
  })

  test('with no team pinned, a goal is nobody\'s: no goal set', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const over = { pinned: false, picked: false, pinnedSide: undefined }
    const { clock } = await world($, on, [live([0, 0], over, { pick: null }), live([0, 1], over, { pick: null })], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(1)
  })
})

describe('the pixel corner: whose match it is, and what it remembers', () => {
  const ARSENAL_NEXT = { ...ARSENAL, ...NEXT_ARS }

  test('the team is the one the view picks (CLAUDINHO_TEAM over the saved pin): its record is the picked one, its side found by its id', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    // The saved pin is another team: the record is picked, not pinned, and names no pinned side.
    const over = { pinned: false, pinnedSide: undefined, picked: true }
    const { clock } = await world($, on, [live([0, 0], over), live([0, 1], over)], DESKTOP)
    expect(await drawn($, sceneOf(sets[0]))).toBe(pixelSvg({ ...LIV, state: 'live', home: 'LAS', away: 'LIV' }))
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    expect(stampOf((await drawn($, sceneOf(sets[1]))) as string)).toBeGreaterThan(0)
  })

  test('the saved pin\'s match while the view picks another team: not this stadium\'s match (idle, no goal)', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const over = { pinned: true, pinnedSide: 'away', picked: false }
    const { clock } = await world($, on, [live([0, 0], over, ARSENAL), live([0, 1], over, ARSENAL)], DESKTOP)
    expect(await drawn($, sceneOf(sets[0]))).toBe(pixelSvg({ ...ARS, state: 'idle' }))
    await clock.advance(15_000)
    expect(sets).toHaveLength(1)
  })

  test('a pick with no id (a World Cup nation): its side is found by its code', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const wc = { competition: { slug: 'fifa.world', alias: 'world-cup', name: 'World Cup', chosenBy: 'saved' }, pick: { code: 'MEX', name: 'Mexico' } }
    const sides = { home: { code: 'MEX', name: 'Mexico' }, away: { code: 'BRA', name: 'Brazil' }, names: { home: 'Mexico', away: 'Brazil' }, pinnedSide: undefined }
    const { clock } = await world($, on, [live([0, 0], sides, wc), live([1, 0], sides, wc)], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    expect(stampOf((await drawn($, sceneOf(sets[1]))) as string)).toBeGreaterThan(0)
  })

  test('live, then the pick changes in the same competition on a view that is not current: the new team\'s stadium is idle, never the old match in new colors', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [live([0, 0]), momentView([], [], { current: false, ...ARSENAL_NEXT })], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    expect(await drawn($, sceneOf(sets[1]))).toBe(pixelSvg({ ...ARS, state: 'idle', home: 'ARS', away: 'LEE' }))
  })

  test('live, then another competition with the same pick on a view that is not current: idle', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [live([0, 0]), view(LINE)], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    expect(await drawn($, sceneOf(sets[1]))).toBe(pixelSvg({ ...LIV, state: 'idle' }))
  })

  test('live, then the CLI fails for more than five minutes: the stadium empties (the hold ends without a readable view)', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [live([0, 0]), new Error('spawn claudinho ENOENT')], DESKTOP)
    for (let i = 0; i < 44; i += 1) await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    expect(await drawn($, sceneOf(sets[1]))).toBe(pixelSvg({ ...LIV, state: 'idle' }))
  })

  test('live, then the CLI fails for under five minutes: the stadium stays as it is', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [live([0, 0]), new Error('spawn claudinho ENOENT')], DESKTOP)
    for (let i = 0; i < 8; i += 1) await clock.advance(15_000)
    expect(sets).toHaveLength(1)
  })

  test('a goal, then the CLI fails: the goal ends at the next reading (live while the hold lasts), then the stadium empties', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [live([0, 0]), live([0, 1]), new Error('spawn claudinho ENOENT')], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    await clock.advance(15_000)
    expect(sets).toHaveLength(3)
    expect(await drawn($, sceneOf(sets[2]))).toBe(pixelSvg({ ...LIV, state: 'live', home: 'LAS', away: 'LIV' }))
    for (let i = 0; i < 44; i += 1) await clock.advance(15_000)
    expect(sets).toHaveLength(4)
    expect(await drawn($, sceneOf(sets[3]))).toBe(pixelSvg({ ...LIV, state: 'idle' }))
  })

  test('a session whose CLI never answers sets nothing, as in 0.8.0', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [new Error('spawn claudinho ENOENT')], DESKTOP)
    for (let i = 0; i < 44; i += 1) await clock.advance(15_000)
    expect(sets).toEqual([])
  })

  test('live, theme off, then the CLI fails past the hold: nothing is set (the look is off)', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock, command } = await world($, on, [live([0, 0]), live([0, 0]), new Error('spawn claudinho ENOENT')], DESKTOP)
    await command('theme off')
    for (let i = 0; i < 44; i += 1) await clock.advance(15_000)
    expect(sets).toHaveLength(1)
  })

  test('live, then every set is refused while the CLI fails: the stadium\'s emptying is tried once, not per tick', PIXEL, async ($, on) => {
    const { sets } = engine(on, (n) => n > 1)
    const { clock } = await world($, on, [live([0, 0]), new Error('spawn claudinho ENOENT')], DESKTOP)
    for (let i = 0; i < 60; i += 1) await clock.advance(15_000)
    // Since 0.13.0 one try is two sends: the look with its sound, then (refused) the same look without it.
    expect(sets).toHaveLength(3)
  })

  test('a new session forgets the match: a first view that is not current is idle, and a goal from before is not played again', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const stale = momentView([liveRecord([0, 1])], [], { current: false })
    const { clock } = await world($, on, [live([0, 0]), live([0, 1]), stale], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    await $.session.start({ cwd: START.cwd, surface: 'desktop', isInteractive: true })
    await clock.advance(1)
    await clock.advance(15_000)
    const last = (await drawn($, sceneOf(sets[sets.length - 1]))) as string
    expect(sets.length).toBeGreaterThan(2)
    expect(last).toBe(pixelSvg({ ...LIV, state: 'idle' }))
  })
})

describe('the pixel corner: the edges the first cases did not reach', () => {
  const ERR = new Error('spawn claudinho ENOENT')
  const LASK_PICK = { pick: { id: 'espn:1886', code: 'LAS', name: 'LASK Linz' } }
  const idleNext = momentView([], [], { current: true, next: { id: '702001', home: { code: 'LAS', id: 'espn:1886' }, away: { code: 'LIV', id: 'espn:364' }, status: 'SCHEDULED' } })

  test('kickoff: the idle board already shows the fixture that then goes live; the stadium fills (the state is part of what is set)', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [idleNext, live([0, 0])], DESKTOP)
    expect(await drawn($, sceneOf(sets[0]))).toBe(pixelSvg({ ...LIV, state: 'idle', home: 'LAS', away: 'LIV' }))
    for (let i = 0; i < 20 && sets.length < 2; i += 1) await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    expect(await drawn($, sceneOf(sets[1]))).toBe(pixelSvg({ ...LIV, state: 'live', home: 'LAS', away: 'LIV' }))
  })

  test('the hold is five minutes: still live at 4 min 45 s of failures, empty by 5 min 30 s', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [live([0, 0]), ERR], DESKTOP)
    for (let i = 0; i < 19; i += 1) await clock.advance(15_000)
    expect(sets).toHaveLength(1)
    for (let i = 0; i < 3; i += 1) await clock.advance(15_000)
    expect(sets).toHaveLength(2)
  })

  test('the picked team at home: its goal is a goal; its tally rising while the other side\'s falls is not', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [live([1, 1], {}, LASK_PICK), live([2, 1], {}, LASK_PICK), live([2, 1], {}, LASK_PICK), live([3, 0], {}, LASK_PICK)], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    expect(stampOf((await drawn($, sceneOf(sets[1]))) as string)).toBeGreaterThan(0)
    await clock.advance(15_000)
    expect(sets).toHaveLength(3)
    await clock.advance(15_000)
    await clock.advance(15_000)
    expect(sets).toHaveLength(3)
  })

  test('a side that carries the pick\'s code under another id is another team: its goal is not the pick\'s', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const sides = { home: { code: 'LIV', name: 'Liverpool Montevideo', id: 'espn:999' }, away: { code: 'XXX', name: 'Other', id: 'espn:1' } }
    const { clock } = await world($, on, [live([0, 0], sides), live([1, 0], sides)], DESKTOP)
    await clock.advance(15_000)
    await clock.advance(15_000)
    expect(sets).toHaveLength(1)
  })

  test('a goal belongs to its match: another match of the pick, read inside the six seconds, is live, not a goal', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock, command } = await world($, on, [live([0, 0]), live([0, 1]), live([0, 1], { id: '702002' })], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    await command()
    expect(sets).toHaveLength(3)
    expect(await drawn($, sceneOf(sets[2]))).toBe(pixelSvg({ ...LIV, state: 'live', home: 'LAS', away: 'LIV' }))
  })

  test('an idle stadium and a CLI that then fails: nothing more is set (only a live stadium has a hold to end)', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [idleNext, ERR], DESKTOP)
    for (let i = 0; i < 44; i += 1) await clock.advance(15_000)
    expect(sets).toHaveLength(1)
  })

  test('live, a new session, then the CLI fails past the hold: nothing is set (the new session set no stadium)', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [live([0, 0]), ERR], DESKTOP)
    await $.session.start({ cwd: START.cwd, surface: 'desktop', isInteractive: true })
    for (let i = 0; i < 44; i += 1) await clock.advance(15_000)
    expect(sets).toHaveLength(1)
  })

  test('a goal, a new session, then the same match inside the six seconds: live, the goal is not played again', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock, command } = await world($, on, [live([0, 0]), live([0, 1])], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    await $.session.start({ cwd: START.cwd, surface: 'desktop', isInteractive: true })
    await clock.advance(1)
    await command()
    expect(sets.length).toBeGreaterThan(2)
    for (const s of sets.slice(2)) expect(Number.isNaN(stampOf((await drawn($, sceneOf(s))) ?? ''))).toBe(true)
  })

  test('the desktop app detaches and the phone stays: no CLI runs and nothing is set (the phone draws no look); the desktop app back after the hold sets the idle stadium', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock, detach, attach } = await world($, on, [live([0, 0]), STALE], { ...DESKTOP, surfaces: ['desktop', 'mobile'] })
    await detach('desktop')
    for (let i = 0; i < 63; i += 1) await clock.advance(15_000)
    expect(sets).toHaveLength(1)
    await attach('desktop', 'd2')
    // The desktop app's first reading after the hold: the idle stadium at once, never the old live one or a goal.
    expect(sets).toHaveLength(2)
    expect(await drawn($, sceneOf(sets[1]))).toBe(pixelSvg({ ...LIV, state: 'idle' }))
    for (let i = 0; i < 4; i += 1) await clock.advance(15_000)
    for (const s of sets.slice(1)) expect(await drawn($, sceneOf(s))).toBe(pixelSvg({ ...LIV, state: 'idle' }))
  })
})

describe('the pixel corner: its memory has one owner and one way to be forgotten', () => {
  const STALE_ARS = momentView([], [], { current: false, ...ARSENAL, ...NEXT_ARS })
  const LASK_PICK = { pick: { id: 'espn:1886', code: 'LAS', name: 'LASK Linz' } }

  test('live, another team on a view that is not current, then the first team again inside five minutes: idle (the change forgot the match)', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { command } = await world($, on, [live([0, 0]), STALE_ARS, STALE], DESKTOP)
    await command()
    expect(sets).toHaveLength(2)
    await command()
    expect(sets).toHaveLength(3)
    expect(await drawn($, sceneOf(sets[2]))).toBe(pixelSvg({ ...LIV, state: 'idle' }))
  })

  test('live, theme off, then theme on with a view that is not current: idle (the off forgot the match)', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { command } = await world($, on, [live([0, 0]), STALE], DESKTOP)
    await command('theme off')
    await command('theme on')
    expect(sets).toHaveLength(2)
    expect(await drawn($, sceneOf(sets[1]))).toBe(pixelSvg({ ...LIV, state: 'idle' }))
  })

  test('a goal, theme off and on inside its six seconds: live, the goal is not played again', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock, command } = await world($, on, [live([0, 0]), live([0, 1])], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    await command('theme off')
    await command('theme on')
    expect(sets).toHaveLength(3)
    expect(await drawn($, sceneOf(sets[2]))).toBe(pixelSvg({ ...LIV, state: 'live', home: 'LAS', away: 'LIV' }))
  })

  test('a goal, then the other side of the same match is picked inside the six seconds: its stadium is live, never the opponent\'s goal in its colors', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock, command } = await world($, on, [live([0, 0]), live([0, 1]), live([0, 1], {}, LASK_PICK)], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    await command()
    expect(sets).toHaveLength(3)
    const source = (await drawn($, sceneOf(sets[2]))) as string
    expect(Number.isNaN(stampOf(source))).toBe(true)
    expect(source).toContain('class="px-crowd"')
  })

  test('live, then answers that are no view (an older CLI\'s object) past the hold: the stadium empties', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [live([0, 0]), JSON.stringify({ api: 1, line: 'x' })], DESKTOP)
    for (let i = 0; i < 60; i += 1) await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    expect(await drawn($, sceneOf(sets[1]))).toBe(pixelSvg({ ...LIV, state: 'idle' }))
  })

  // While the look is off nothing is remembered: what a reading saw then is not brought back by theme on.
  test('a current live view read while off, then theme on with a stale view: idle', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock, command } = await world($, on, [live([0, 0]), live([0, 0]), live([0, 0]), STALE], DESKTOP)
    await command('theme off')
    await clock.advance(15_000)
    await command('theme on')
    expect(sets).toHaveLength(2)
    expect(await drawn($, sceneOf(sets[1]))).toBe(pixelSvg({ ...LIV, state: 'idle' }))
  })
  test('a goal read while off, then theme on inside its six seconds: live, no goal played', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock, command } = await world($, on, [live([0, 0]), live([0, 0]), live([0, 1]), live([0, 1])], DESKTOP)
    await command('theme off')
    await clock.advance(15_000)
    await command('theme on')
    expect(sets).toHaveLength(2)
    expect(Number.isNaN(stampOf((await drawn($, sceneOf(sets[1]))) as string))).toBe(true)
  })

  test('a session with only the phone: the command sets no stadium (the phone draws no look), during the match or after', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock, command } = await world($, on, [live([0, 0], {}, NEXT_LIV)], { start: { surface: 'mobile', isInteractive: true } })
    await command()
    expect(sets).toEqual([])
    for (let i = 0; i < 44; i += 1) await clock.advance(15_000)
    expect(sets).toEqual([])
  })
})

describe('the pixel corner: a live stadium is always noted, so it always ends', () => {
  const ERR = new Error('spawn claudinho ENOENT')
  const HOME = { id: 'espn:90000001', code: 'AAA', name: 'Alpha' }
  const AWAY = { id: 'espn:90000002', code: 'BBB', name: 'Beta' }
  const sides = { home: { ...HOME }, away: { ...AWAY }, names: { home: 'Alpha', away: 'Beta' } }
  const LASK_PICK = { pick: { id: 'espn:1886', code: 'LAS', name: 'LASK Linz' } }
  const isIdle = (source: string | undefined) => typeof source === 'string' && !source.includes('px-crowd')

  test('two teams with no colors known, the pick moved to the other side mid-match (the same drawing): one set, and the stadium still empties when the CLI fails', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [live([0, 0], sides, { pick: HOME }), live([0, 0], sides, { pick: AWAY }), ERR], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(1)
    for (let i = 0; i < 44; i += 1) await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    expect(await drawn($, sceneOf(sets[1]))).toBe(pixelSvg({ main: '1f7a3d', state: 'idle' }))
  })

  test('the pick changes while only the terminal is attached, the app comes back and the CLI fails: the stadium the app still shows empties', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock, attach, detach } = await world($, on, [live([0, 0]), live([0, 0]), live([0, 0], {}, LASK_PICK), ERR])
    await attach('desktop', 'd1')
    expect(sets).toHaveLength(1)
    await detach('d1')
    for (let i = 0; i < 3; i += 1) await clock.advance(15_000)
    await attach('desktop', 'd2')
    for (let i = 0; i < 44; i += 1) await clock.advance(15_000)
    expect(sets.length).toBeGreaterThan(1)
    expect(isIdle(await drawn($, sceneOf(sets[sets.length - 1])))).toBe(true)
  })

  test('theme off, a reading while off, then a goal while off, then theme on: live, the goal read while off is not played', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock, command } = await world($, on, [live([0, 0]), live([0, 0]), live([0, 0]), live([0, 1]), live([0, 1])], DESKTOP)
    await command('theme off')
    await clock.advance(15_000)
    await clock.advance(15_000)
    await command('theme on')
    expect(sets).toHaveLength(2)
    expect(await drawn($, sceneOf(sets[1]))).toBe(pixelSvg({ ...LIV, state: 'live', home: 'LAS', away: 'LIV' }))
  })

  test('the desktop app detaches during a match and the phone stays: a /claudinho typed inside the hold sets nothing (the phone draws no look)', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { command, detach } = await world($, on, [live([0, 0])], { ...DESKTOP, surfaces: ['desktop', 'mobile'] })
    await detach('desktop')
    await command()
    expect(sets).toHaveLength(1)
  })

  test('a phone-only /claudinho during the match remembers nothing: the desktop app attaching on a view that is not current is idle', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock, command, attach } = await world($, on, [live([0, 0]), STALE], { start: { surface: 'mobile', isInteractive: true } })
    await command()
    await attach('desktop', 'd1')
    for (let i = 0; i < 4; i += 1) await clock.advance(15_000)
    for (const s of sets) expect(isIdle(await drawn($, sceneOf(s), 'mobile'))).toBe(true)
  })
})

describe('sets the engine refuses, names, the off and a reload', () => {
  test('a refused set is not tried again per tick: every set refused, a goal and twenty ticks make at most three tries', PIXEL, async ($, on) => {
    const { sets } = engine(on, () => true)
    const { clock } = await world($, on, [live([0, 0]), live([0, 1])], DESKTOP)
    for (let i = 0; i < 20; i += 1) await clock.advance(15_000)
    // Since 0.13.0 a try is two sends (with its sound, then without), and a refused try without it keeps the sound on.
    expect(sets.length).toBeGreaterThanOrEqual(4)
    expect(sets.length).toBeLessThanOrEqual(6)
  })

  test('a drawn set, then a refused one: the app still shows the first, and our hook still draws it', PIXEL, async ($, on) => {
    // The second look refused with its sound and without it (since 0.13.0 a try is those two sends).
    const { sets } = engine(on, (n) => n === 2 || n === 3)
    const { clock } = await world($, on, [live([0, 0]), view(LINE, { current: true, ...NEXT_LIV })], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(3)
    expect(sceneOf(sets[2])).toBe(sceneOf(sets[1]))
    expect(await drawn($, sceneOf(sets[0]))).toBe(pixelSvg({ ...LIV, state: 'live', home: 'LAS', away: 'LIV' }))
    expect(await drawn($, sceneOf(sets[1]))).toBe(undefined)
  })

  test('theme off where the engine refuses the clear: our look still stands, and our hook still draws it', PIXEL, async ($, on) => {
    const sets: SetArgs[] = []
    on('theme.set', (_$, e) => {
      sets.push(JSON.parse(JSON.stringify(e)) as SetArgs)
      return { value: { isDrawn: true, requestId: 'theme' } }
    })
    on('theme.clear', () => ({ deny: 'theme.clear denied' }))
    const { command } = await world($, on, [live([0, 0])], DESKTOP)
    await command('theme off')
    expect(await drawn($, sceneOf(sets[0]))).toBe(pixelSvg({ ...LIV, state: 'live', home: 'LAS', away: 'LIV' }))
  })

  test('every set has a name no earlier set had, across a reload too', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [live([0, 0]), live([0, 1]), live([0, 1])], DESKTOP)
    await clock.advance(15_000)
    await clock.advance(15_000)
    await $.session.start({ cwd: START.cwd, surface: 'desktop', isInteractive: true })
    await clock.advance(1)
    await clock.advance(15_000)
    const names = sets.map(sceneOf)
    expect(names.length).toBeGreaterThanOrEqual(4)
    for (const n of names) expect(n).toMatch(NAME)
    expect(new Set(names).size).toBe(names.length)
  })

  test('theme off: the look is cleared and our hook draws nothing for the old name; theme on sets the scene again under a new name', PIXEL, async ($, on) => {
    const { sets, clears } = engine(on)
    const { command } = await world($, on, [view(LINE, { ...ARSENAL, ...NEXT_ARS })], DESKTOP)
    const first = sceneOf(sets[0])
    await command('theme off')
    expect(clears).toHaveLength(1)
    expect(await drawn($, first)).toBe(undefined)
    await command('theme on')
    expect(sets).toHaveLength(2)
    expect(sceneOf(sets[1])).not.toBe(first)
    expect(await drawn($, sceneOf(sets[1]))).toBe(pixelSvg({ ...ARS, state: 'idle', home: 'ARS', away: 'LEE' }))
  })

  test('the theme command says what it said in 0.8.0, whatever the scene', PIXEL, async ($, on) => {
    engine(on)
    const { command } = await world($, on, [view(LINE, ARSENAL)], DESKTOP)
    expect((await command('theme'))?.text?.startsWith('Team look: Arsenal.')).toBe(true)
  })
})

// ── 0.10.0: the flag scarf, and a goal by either side ───────────────────────────────────────────────────────────

/**
 * Plugin 0.10.0. The standing fan's scarf is the pick's flag (two or three plain stripes, in the flag's order) when
 * the pick is a national team with a row in `FLAG_COLORS`; a club, and a nation with no row, keep the kit's scarf.
 * A goal by the pick is drawn with five fireworks; a goal by the other side of the pick's match is drawn too: the ball
 * flies, the board blinks, two fireworks burst in the other team's colors, and the fans stand still.
 */
const IT_FLAG = ['009246', 'ffffff', 'ce2b37'] as const
const ITA = { main: '0066cc', second: 'ffffff' } as const
const BEL_SIDE = { code: 'BEL', name: 'Belgium', id: 'espn:459' } as const
const ITA_SIDE = { code: 'ITA', name: 'Italy', id: 'espn:162' } as const
const BEL_OTHER = { by: 'other', otherMain: 'e30613', otherSecond: '000000' } as const
const ITALY = { pick: { ...ITA_SIDE } }
const NATIONS = { home: 'BEL', away: 'ITA', scarf: IT_FLAG } as const
/** Belgium v Italy live at `score`, the pick Italy (away), in a competition of nations. */
const nations = (score: [number, number], over: Record<string, unknown> = {}, viewOver: Record<string, unknown> = {}) =>
  live(score, { home: { ...BEL_SIDE }, away: { ...ITA_SIDE }, names: { home: 'Belgium', away: 'Italy' }, ...over }, { ...ITALY, competition: { slug: 'uefa.nations', alias: 'nations-league', name: 'UEFA Nations League', chosenBy: 'saved' }, ...viewOver })
const crowdOf = (svg: string) => (/<g class="px-crowd">(.*)<\/g>\n/s.exec(svg) ?? [])[1] ?? ''
/** The fireworks of a drawing: one entry per burst, the fills its rings carry. */
const bursts = (svg: string) => [...svg.matchAll(/<g class="px-fx"[^>]*>(.*?)<\/g>/gs)].map((m) => [...new Set([...(m[1] as string).matchAll(/fill="(#[0-9a-f]{6})"/g)].map((f) => f[1] as string))])
const cssOf = (svg: string) => (/<style>([^<]*)<\/style>/.exec(svg) ?? [])[1] as string
const animates = (css: string, cls: string) => new RegExp(`\\.${cls}(?![a-z0-9-])[^{}]*\\{[^{}]*animation\\s*:(?!none)`).test(css.slice(0, css.indexOf('@media')))

describe('the flag colors: a table pinned whole', () => {
  test('FLAG_COLORS equals the approved table, row for row', async () => {
    expect(JSON.parse(JSON.stringify(FLAG_COLORS))).toEqual(JSON.parse(JSON.stringify(FLAGS_APPROVED)))
    expect(Object.keys(FLAG_COLORS).length).toBe(118)
  })

  test('every row is a national team with a color row, two or three colors of six lower-case hex digits', async () => {
    for (const [id, flag] of Object.entries(FLAG_COLORS)) {
      expect(Object.hasOwn(TEAM_COLORS, id), id).toBe(true)
      expect(flag.length === 2 || flag.length === 3, id).toBe(true)
      for (const c of flag) expect(/^[0-9a-f]{6}$/.test(c as string), `${id} ${c}`).toBe(true)
    }
  })

  test('no club has a flag, and the nations written down as flagless have none (Northern Ireland among them)', async () => {
    for (const id of ['espn:359', 'espn:364', 'espn:233', 'espn:86', 'espn:83']) expect(Object.hasOwn(FLAG_COLORS, id), id).toBe(false)
    expect(Object.keys(NO_FLAG)).toContain('espn:586')
    for (const id of Object.keys(NO_FLAG)) {
      expect(Object.hasOwn(TEAM_COLORS, id), id).toBe(true)
      expect(Object.hasOwn(FLAG_COLORS, id), id).toBe(false)
    }
  })

  test('flagForPick: an id decides; a pick with no id is a World Cup nation by its code; anything else has none', async () => {
    expect(flagForPick({ id: 'espn:162', code: 'ITA' }, 'uefa.nations')).toEqual([...IT_FLAG])
    expect(flagForPick({ id: 'espn:162', code: 'ITA' }, 'eng.1')).toEqual([...IT_FLAG])
    expect(flagForPick({ code: 'BEL', name: 'Belgium' }, 'fifa.world')).toEqual(['000000', 'fdda24', 'ef3340'])
    expect(flagForPick({ code: 'BEL', name: 'Belgium' }, 'uefa.nations')).toBeUndefined()
    // An id that is present decides, known or not: a club coded like a nation gets no flag.
    expect(flagForPick({ id: 'espn:99999999', code: 'BEL' }, 'fifa.world')).toBeUndefined()
    expect(flagForPick({ id: 'espn:359', code: 'ARS' }, 'eng.1')).toBeUndefined()
    expect(flagForPick({ id: 'espn:586', code: 'NIR' }, 'uefa.nations')).toBeUndefined()
    for (const v of [null, undefined, 'espn:162', 7, [], { id: 162 }, { id: 'constructor' }, { id: '__proto__' }]) expect(flagForPick(v, 'fifa.world')).toBeUndefined()
  })
})

describe('the pixel corner: the scarf in the flag\'s colors', () => {
  const at = (state: 'live' | 'idle' | 'goal', scarf?: unknown) => pixelSvg({ ...ITA, state, home: 'BEL', away: 'ITA', stamp: 1, ...(scarf === undefined ? {} : { scarf: scarf as string[] }) })

  test('three colors: three stripes in the crowd, in the flag\'s order, and nowhere else', async () => {
    const crowd = crowdOf(at('live', IT_FLAG))
    const g = crowd.indexOf('fill="#009246"')
    const r = crowd.indexOf('fill="#ce2b37"')
    expect(g).toBeGreaterThan(-1)
    expect(r).toBeGreaterThan(g)
    // Each stripe is drawn once: one fan holds the scarf.
    expect(crowd.split('fill="#009246"').length - 1).toBe(1)
    expect(crowd.split('fill="#ce2b37"').length - 1).toBe(1)
    expect(at('live', IT_FLAG).replace(crowd, '')).not.toMatch(/#009246|#ce2b37/)
    // The shirts stay the team's.
    expect(crowd).toContain('fill="#0066cc"')
  })

  test('two colors: two stripes, in order', async () => {
    const crowd = crowdOf(at('live', ['0057b7', 'ffd700']))
    expect(crowd.indexOf('fill="#0057b7"')).toBeGreaterThan(-1)
    expect(crowd.indexOf('fill="#ffd700"')).toBeGreaterThan(crowd.indexOf('fill="#0057b7"'))
  })

  test('upper-case hex is lower-cased; the stripes are plain rects', async () => {
    expect(at('live', ['009246', 'FFFFFF', 'CE2B37'])).toBe(at('live', IT_FLAG))
    expect(wellFormed(at('live', IT_FLAG))).toBeNull()
    expect(refused(at('live', IT_FLAG))).toEqual([])
    expect(wellFormed(at('goal', IT_FLAG))).toBeNull()
    expect(refused(at('goal', IT_FLAG))).toEqual([])
  })

  test('a scarf that is not two or three colors of six hex digits is no scarf: the kit\'s scarf, never the value given', async () => {
    // biome-ignore lint/suspicious/noSparseArray: a hole is the case (`every` and `map` skip one, `undefined` is not a hole).
    const bad: unknown[] = [[], ['009246'], ['009246', 'ffffff', 'ce2b37', '000000'], ['009246', 'red'], ['009246', '"/><script>'], ['009246', 7], [, '009246', 'ce2b37'], ['009246', , 'ce2b37'], 'ce2b37', null, { 0: '009246', 1: 'ffffff', length: 2 }, ['#009246', '#ffffff']]
    for (const v of bad) expect(at('live', v), JSON.stringify(v)).toBe(at('live'))
  })

  test('the scarf is drawn at a goal too, and never in an empty stadium', async () => {
    expect(crowdOf(at('goal', IT_FLAG))).toContain('fill="#009246"')
    expect(at('idle', IT_FLAG)).toBe(at('idle'))
  })
})

describe('the pixel corner: a goal by either side, as a drawing', () => {
  const own = pixelSvg({ ...ITA, state: 'goal', home: 'BEL', away: 'ITA', stamp: 1 })
  const other = (over: Record<string, unknown> = BEL_OTHER) => pixelSvg({ ...ITA, state: 'goal', home: 'BEL', away: 'ITA', stamp: 1, ...over } as Parameters<typeof pixelSvg>[0])

  test('the pick\'s goal: five fireworks, in the pick\'s colors and the spark', async () => {
    expect(bursts(own)).toHaveLength(5)
    for (const fills of bursts(own)) for (const f of fills) expect(['#0066cc', '#ffffff', '#ffe08a']).toContain(f)
    expect(bursts(own).flat()).toContain('#0066cc')
  })

  test('the other side\'s goal: two fireworks, both of its colors in them and none of the pick\'s', async () => {
    expect(bursts(other())).toHaveLength(2)
    const fills = bursts(other()).flat()
    expect(fills).toContain('#e30613')
    expect(fills).toContain('#000000')
    for (const f of fills) expect(['#e30613', '#000000']).toContain(f)
  })

  test('the other side with one color: that color alone; with none known, or a value that is no color: the spark and white', async () => {
    expect([...new Set(bursts(other({ by: 'other', otherMain: 'e30613' })).flat())]).toEqual(['#e30613'])
    for (const over of [{ by: 'other' }, { by: 'other', otherMain: 'red' }, { by: 'other', otherMain: '"/><script>', otherSecond: 7 }, { by: 'other', otherSecond: 'e30613' }]) {
      const svg = other(over)
      expect(bursts(svg)).toHaveLength(2)
      expect([...new Set(bursts(svg).flat())].sort(), JSON.stringify(over)).toEqual(['#ffe08a', '#ffffff'])
      expect(wellFormed(svg)).toBeNull()
      expect(refused(svg)).toEqual([])
    }
  })

  test('the other side\'s goal moves the ball, the board and the fireworks, and no fan', async () => {
    const css = cssOf(other())
    for (const c of ['px-fly', 'px-led', 'px-r1', 'px-r2', 'px-r3', 'px-r4']) expect(animates(css, c), c).toBe(true)
    for (const c of ['px-hop', 'px-hop2', 'px-arm']) expect(animates(css, c), c).toBe(false)
    // The pick's goal moves them all.
    for (const c of ['px-fly', 'px-led', 'px-r1', 'px-hop', 'px-hop2', 'px-arm']) expect(animates(cssOf(own), c), c).toBe(true)
    // The crowd is there, standing.
    expect(other()).toContain('class="px-crowd"')
    expect(other()).toContain('class="px-ball"')
  })

  test('Reduce motion covers the other side\'s goal too: every class it animates is turned off', async () => {
    const css = cssOf(other())
    const cut = css.indexOf('@media (prefers-reduced-motion:reduce){')
    expect(cut).toBeGreaterThan(0)
    const off = (/\{([^{}]*)\{animation:none!important\}/.exec(css.slice(cut)) ?? [])[1] as string
    for (const c of ['px-fly', 'px-led', 'px-r1', 'px-r2', 'px-r3', 'px-r4']) expect(new RegExp(`\\.${c}(?![a-z0-9-])`).test(off), c).toBe(true)
  })

  test('the two goals are two drawings, each with its stamp; `by` is read at a goal alone', async () => {
    expect(other()).not.toBe(own)
    expect(stampOf(other())).toBe(1)
    expect(wellFormed(other())).toBeNull()
    expect(refused(other())).toEqual([])
    expect(wellFormed(own)).toBeNull()
    expect(refused(own)).toEqual([])
    expect(pixelSvg({ ...ITA, state: 'live', home: 'BEL', away: 'ITA', ...BEL_OTHER } as Parameters<typeof pixelSvg>[0])).toBe(pixelSvg({ ...ITA, state: 'live', home: 'BEL', away: 'ITA' }))
    // Anything but 'other' is the pick's goal.
    for (const by of ['pick', 'OTHER', '', 1, null]) expect(other({ by, otherMain: 'e30613' })).toBe(own)
  })
})

describe('the pixel corner: the flag scarf and both sides\' goals, as the hooks set them', () => {
  test('a national team with a flag row: the live stadium carries its scarf', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    await world($, on, [nations([0, 0])], DESKTOP)
    expect(sets).toHaveLength(1)
    expect(await drawn($, sceneOf(sets[0]))).toBe(pixelSvg({ ...ITA, ...NATIONS, state: 'live' }))
  })

  test('a club keeps the kit\'s scarf (Liverpool: no flag row)', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    await world($, on, [live([0, 0])], DESKTOP)
    expect(crowdOf((await drawn($, sceneOf(sets[0]))) as string)).toBe(crowdOf(pixelSvg({ ...LIV, state: 'live', home: 'LAS', away: 'LIV' })))
  })

  test('a nation written down as flagless keeps the kit\'s scarf (Northern Ireland)', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const NIR = { code: 'NIR', name: 'Northern Ireland', id: 'espn:586' }
    await world($, on, [nations([0, 0], { away: NIR }, { pick: NIR })], DESKTOP)
    expect(await drawn($, sceneOf(sets[0]))).toBe(pixelSvg({ main: '006847', second: 'ffffff', state: 'live', home: 'BEL', away: 'NIR' }))
  })

  test('the pick scores: its goal with its scarf and five fireworks, then live', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [nations([0, 0]), nations([0, 1])], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    const goal = (await drawn($, sceneOf(sets[1]))) as string
    expect(goal).toBe(pixelSvg({ ...ITA, ...NATIONS, state: 'goal', stamp: stampOf(goal) }))
    expect(bursts(goal)).toHaveLength(5)
  })

  test('the other side scores: one goal set, its two fireworks in its colors, then live again at the next reading', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [nations([0, 0]), nations([1, 0])], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    const goal = (await drawn($, sceneOf(sets[1]))) as string
    expect(stampOf(goal)).toBeGreaterThan(0)
    expect(goal).toBe(pixelSvg({ ...ITA, ...NATIONS, ...BEL_OTHER, state: 'goal', stamp: stampOf(goal) } as Parameters<typeof pixelSvg>[0]))
    expect(bursts(goal).flat()).toContain('#e30613')
    await clock.advance(15_000)
    expect(sets).toHaveLength(3)
    expect(await drawn($, sceneOf(sets[2]))).toBe(pixelSvg({ ...ITA, ...NATIONS, state: 'live' }))
    await clock.advance(15_000)
    expect(sets).toHaveLength(3)
  })

  test('the other side has no color row (LASK): its goal in the spark and white', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [live([0, 0]), live([1, 0])], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    const goal = (await drawn($, sceneOf(sets[1]))) as string
    expect(goal).toBe(pixelSvg({ ...LIV, state: 'goal', home: 'LAS', away: 'LIV', stamp: stampOf(goal), by: 'other' } as Parameters<typeof pixelSvg>[0]))
    expect([...new Set(bursts(goal).flat())].sort()).toEqual(['#ffe08a', '#ffffff'])
  })

  test('the pick at home: the away side\'s goal is the other side\'s', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const home = (score: [number, number]) => nations(score, { home: { ...ITA_SIDE }, away: { ...BEL_SIDE }, pinnedSide: 'home' })
    const { clock } = await world($, on, [home([0, 0]), home([0, 1])], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    const goal = (await drawn($, sceneOf(sets[1]))) as string
    expect(goal).toBe(pixelSvg({ ...ITA, ...BEL_OTHER, state: 'goal', home: 'ITA', away: 'BEL', scarf: IT_FLAG, stamp: stampOf(goal) } as Parameters<typeof pixelSvg>[0]))
  })

  test('both sides score between two readings: the pick\'s goal', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [nations([0, 0]), nations([1, 1])], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    const goal = (await drawn($, sceneOf(sets[1]))) as string
    expect(goal).toBe(pixelSvg({ ...ITA, ...NATIONS, state: 'goal', stamp: stampOf(goal) }))
  })

  test('the other side\'s tally rises while the pick\'s falls (a correction, not a goal): no goal set', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [nations([0, 1]), nations([1, 0])], DESKTOP)
    await clock.advance(15_000)
    await clock.advance(15_000)
    expect(sets).toHaveLength(1)
  })

  test('celebrate off: no goal moment for the other side either', { options: { ...PIXEL.options, celebrate: 'off' } }, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [nations([0, 0]), nations([1, 0])], DESKTOP)
    await clock.advance(15_000)
    await clock.advance(15_000)
    expect(sets).toHaveLength(1)
  })

  test('a side that carries the pick\'s code under another id: neither side is the pick, so no goal of either kind', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const twin = (score: [number, number]) => nations(score, { away: { code: 'ITA', name: 'Italia Club', id: 'espn:99999999' } })
    const { clock } = await world($, on, [twin([0, 0]), twin([1, 0]), twin([1, 1])], DESKTOP)
    await clock.advance(15_000)
    await clock.advance(15_000)
    for (const s of sets) expect(stampOf((await drawn($, sceneOf(s))) as string) > 0).toBe(false)
  })

  test('another match\'s goal is nobody\'s here, whichever side scores', { options: { ...PIXEL.options, toasts: 'all' } }, async ($, on) => {
    const { sets } = engine(on)
    const elsewhere = (score: [number, number]) => liveRecord(score, { id: '999', picked: false, pinned: false, pinnedSide: undefined })
    const both = (score: [number, number]) => momentView([liveRecord([0, 0]), elsewhere(score)])
    const { clock } = await world($, on, [both([0, 0]), both([1, 0]), both([1, 1])], DESKTOP)
    await clock.advance(15_000)
    await clock.advance(15_000)
    expect(sets).toHaveLength(1)
  })

  test('the other side\'s goal, then readings inside its six seconds (the command, a failed run): never set again, never the pick\'s goal', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock, command } = await world($, on, [nations([0, 0]), nations([1, 0]), new Error('spawn claudinho ENOENT')], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    await command()
    await clock.advance(GOAL_MS - 2_000)
    await command('theme')
    expect(sets).toHaveLength(2)
  })

  test('the other side\'s goal, every set refused: twenty ticks make at most three tries', PIXEL, async ($, on) => {
    const { sets } = engine(on, () => true)
    const { clock } = await world($, on, [nations([0, 0]), nations([1, 0])], DESKTOP)
    for (let i = 0; i < 20; i += 1) await clock.advance(15_000)
    // Two sends a try since 0.13.0, as above.
    expect(sets.length).toBeGreaterThanOrEqual(4)
    expect(sets.length).toBeLessThanOrEqual(6)
  })

  test('two goals, one by each side: two goal sets under two stamps, the second the pick\'s', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [nations([0, 0]), nations([1, 0]), nations([1, 1])], DESKTOP)
    await clock.advance(15_000)
    await clock.advance(15_000)
    // Since 0.13.0 the first goal ends by a timer six seconds on (live), before the second goal's reading.
    expect(sets).toHaveLength(4)
    const first = (await drawn($, sceneOf(sets[1]))) as string
    expect(await drawn($, sceneOf(sets[2]))).toBe(pixelSvg({ ...ITA, ...NATIONS, state: 'live' }))
    const second = (await drawn($, sceneOf(sets[3]))) as string
    expect(first).toBe(pixelSvg({ ...ITA, ...NATIONS, ...BEL_OTHER, state: 'goal', stamp: stampOf(first) } as Parameters<typeof pixelSvg>[0]))
    expect(second).toBe(pixelSvg({ ...ITA, ...NATIONS, state: 'goal', stamp: stampOf(second) }))
    expect(stampOf(second)).toBeGreaterThan(stampOf(first))
  })

  test('the scarf survives a CLI that fails: the stadium that stays live keeps it, and the one that empties is idle', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [nations([0, 0]), nations([0, 1]), new Error('spawn claudinho ENOENT')], DESKTOP)
    await clock.advance(15_000)
    await clock.advance(15_000)
    expect(sets).toHaveLength(3)
    expect(await drawn($, sceneOf(sets[2]))).toBe(pixelSvg({ ...ITA, ...NATIONS, state: 'live' }))
    for (let i = 0; i < 44; i += 1) await clock.advance(15_000)
    expect(sets).toHaveLength(4)
    expect(await drawn($, sceneOf(sets[3]))).toBe(pixelSvg({ ...ITA, state: 'idle' }))
  })

  test('the pitch is unchanged for a national team: no flag stripe in it', PITCH, async ($, on) => {
    const { sets } = engine(on)
    await world($, on, [nations([0, 0])], DESKTOP)
    expect(await drawn($, sceneOf(sets[0]))).toBe(pitchSvg({ ...ITA, name: 'Italy' }))
  })
})

describe('the pixel corner: the idle board is the pick\'s next fixture, or blank', () => {
  const FRO_MDA = { next: { id: '401861180', home: { code: 'FRO', name: 'Faroe Islands', id: 'espn:447' }, away: { code: 'MDA', name: 'Moldova', id: 'espn:483' }, status: 'SCHEDULED' } }
  const NATIONS_LEAGUE = { competition: { slug: 'uefa.nations', alias: 'nations-league', name: 'UEFA Nations League', chosenBy: 'saved' } }
  const WORLD_CUP = { competition: { slug: 'fifa.world', alias: 'world-cup', name: 'FIFA World Cup', chosenBy: 'saved' } }

  test('the competition\'s next fixture is not the pick\'s (Italy pinned, Faroe Islands v Moldova next): a blank board', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    await world($, on, [view(LINE, { ...ITALY, ...NATIONS_LEAGUE, ...FRO_MDA })], DESKTOP)
    expect(sets).toHaveLength(1)
    expect(await drawn($, sceneOf(sets[0]))).toBe(pixelSvg({ ...ITA, state: 'idle' }))
  })

  test('the pick is the next fixture\'s home or away side, by its id: the board shows it', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const next = (home: object, away: object) => view(LINE, { ...ITALY, ...NATIONS_LEAGUE, next: { id: '3', home, away, status: 'SCHEDULED' } })
    const { clock } = await world($, on, [next({ ...ITA_SIDE }, { ...BEL_SIDE }), next({ ...BEL_SIDE }, { ...ITA_SIDE })], DESKTOP)
    expect(await drawn($, sceneOf(sets[0]))).toBe(pixelSvg({ ...ITA, state: 'idle', home: 'ITA', away: 'BEL' }))
    await clock.advance(300_000)
    expect(await drawn($, sceneOf(sets[1]))).toBe(pixelSvg({ ...ITA, state: 'idle', home: 'BEL', away: 'ITA' }))
  })

  test('a side that carries the pick\'s code under another id is another team: a blank board', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    await world($, on, [view(LINE, { ...ITALY, ...NATIONS_LEAGUE, next: { id: '3', home: { code: 'ITA', name: 'Italia Club', id: 'espn:99999999' }, away: { ...BEL_SIDE }, status: 'SCHEDULED' } })], DESKTOP)
    expect(await drawn($, sceneOf(sets[0]))).toBe(pixelSvg({ ...ITA, state: 'idle' }))
  })

  test('a pick with no id (a World Cup nation) is found by its code; a fixture without that code is blank', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const BEL = { pick: { code: 'BEL', name: 'Belgium' } }
    const next = (home: string, away: string) => view(LINE, { ...BEL, ...WORLD_CUP, next: { id: '4', home: { code: home }, away: { code: away }, status: 'SCHEDULED' } })
    const { clock } = await world($, on, [next('BEL', 'ITA'), next('FRO', 'MDA')], DESKTOP)
    expect(await drawn($, sceneOf(sets[0]))).toBe(pixelSvg({ main: 'e30613', second: '000000', state: 'idle', home: 'BEL', away: 'ITA' }))
    await clock.advance(300_000)
    expect(sets).toHaveLength(2)
    expect(await drawn($, sceneOf(sets[1]))).toBe(pixelSvg({ main: 'e30613', second: '000000', state: 'idle' }))
  })

  test('no team pinned: a next fixture is nobody\'s, a blank board', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    await world($, on, [view(LINE, { pick: null, ...NEXT_ARS })], DESKTOP)
    expect(await drawn($, sceneOf(sets[0]))).toBe(pixelSvg({ main: '', state: 'idle' }))
  })

  test('full time, and the competition\'s next fixture is another pair\'s: the stadium empties to a blank board', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [nations([0, 0]), view(LINE, { current: true, ...ITALY, ...NATIONS_LEAGUE, ...FRO_MDA })], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    expect(await drawn($, sceneOf(sets[1]))).toBe(pixelSvg({ ...ITA, state: 'idle' }))
  })

  test('a session with only the phone: no stadium is set for another pair\'s fixture either', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { command } = await world($, on, [live([0, 0], {}, NEXT_ARS)], { start: { surface: 'mobile', isInteractive: true } })
    await command()
    expect(sets).toEqual([])
  })

  test('the live board is the picked match\'s own, whatever the next fixture says', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    await world($, on, [nations([0, 0], {}, FRO_MDA)], DESKTOP)
    expect(await drawn($, sceneOf(sets[0]))).toBe(pixelSvg({ ...ITA, ...NATIONS, state: 'live' }))
  })
})

describe('the pixel corner: which side is the pick\'s, the band\'s own rule', () => {
  // Core's rule for the pin (`isPinnedSide`), which chose the view's `next` and marked the record `picked`: a pick with
  // no id by its code; a pick with an id by equal ids when the side carries an id, and by the same code AND the same
  // name when the side carries none. An id that is present decides, whatever it is.
  const NATIONS_LEAGUE = { competition: { slug: 'uefa.nations', alias: 'nations-league', name: 'UEFA Nations League', chosenBy: 'saved' } }
  const nextOf = (home: unknown, away: unknown, pick: unknown = ITALY.pick) => view(LINE, { pick, ...NATIONS_LEAGUE, next: { id: '3', home, away, status: 'SCHEDULED' } })
  const BLANK = pixelSvg({ ...ITA, state: 'idle' })

  test('a side the feed sent without an id, with the pick\'s code and name: the pick\'s side (the board shows the fixture)', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    await world($, on, [nextOf({ code: 'ITA', name: 'Italy' }, { ...BEL_SIDE })], DESKTOP)
    expect(await drawn($, sceneOf(sets[0]))).toBe(pixelSvg({ ...ITA, state: 'idle', home: 'ITA', away: 'BEL' }))
  })

  test('a side without an id that shares only the code, or only the name: another team (blank)', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [nextOf({ code: 'ITA', name: 'Italia Club' }, { ...BEL_SIDE }), nextOf({ ...BEL_SIDE }, { code: 'ITL', name: 'Italy' }), nextOf({ code: 'ITA' }, { ...BEL_SIDE })], DESKTOP)
    expect(await drawn($, sceneOf(sets[0]))).toBe(BLANK)
    await clock.advance(300_000)
    await clock.advance(300_000)
    expect(sets).toHaveLength(1)
  })

  test('a side that carries another id is another team, whatever its code and name say (blank)', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    await world($, on, [nextOf({ code: 'ITA', name: 'Italy', id: 'espn:99999999' }, { ...BEL_SIDE })], DESKTOP)
    expect(await drawn($, sceneOf(sets[0]))).toBe(BLANK)
  })

  test('an id that is present and is no id (empty, null, a number) still decides: another team (blank)', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, ['', null, 162].map((id) => nextOf({ code: 'ITA', name: 'Italy', id }, { ...BEL_SIDE })), DESKTOP)
    expect(await drawn($, sceneOf(sets[0]))).toBe(BLANK)
    await clock.advance(300_000)
    await clock.advance(300_000)
    expect(sets).toHaveLength(1)
  })

  test('a pick that has an id and neither code nor name never matches a side with no id (an empty side is nobody)', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    await world($, on, [nextOf({}, { ...BEL_SIDE }, { id: 'espn:162' })], DESKTOP)
    const idle = (await drawn($, sceneOf(sets[0]))) as string
    expect(ledRects(idle)).toBe(0)
    expect(idle).not.toContain('px-crowd')
  })

  test('both sides answer to the pick, one by its id and one by its code and name: the side with the id is the pick\'s', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    // The id side at home under another name (the feed's contradiction), then at away.
    const { clock } = await world($, on, [nextOf({ id: 'espn:162', code: 'ITA', name: 'Italia' }, { code: 'ITX', name: 'Italy' }), nextOf({ code: 'ITA', name: 'Italy' }, { id: 'espn:162', code: 'ITB', name: 'Italia' })], DESKTOP)
    expect(await drawn($, sceneOf(sets[0]))).toBe(pixelSvg({ ...ITA, state: 'idle', home: 'ITA', away: 'ITX' }))
    await clock.advance(300_000)
    expect(sets).toHaveLength(2)
    expect(await drawn($, sceneOf(sets[1]))).toBe(pixelSvg({ ...ITA, state: 'idle', home: 'ITA', away: 'ITB' }))
  })

  test('both sides answer by code and name alone (neither carries an id): nobody\'s (blank)', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    await world($, on, [nextOf({ code: 'ITA', name: 'Italy' }, { code: 'ITA', name: 'Italy' })], DESKTOP)
    expect(await drawn($, sceneOf(sets[0]))).toBe(BLANK)
  })

  test('a pick with no id whose code is on both sides: nobody\'s (blank, and no goal)', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const WORLD_CUP = { competition: { slug: 'fifa.world', alias: 'world-cup', name: 'FIFA World Cup', chosenBy: 'saved' } }
    const BEL = { code: 'BEL', name: 'Belgium' }
    const idle = view(LINE, { pick: BEL, ...WORLD_CUP, next: { id: '4', home: { code: 'BEL', name: 'Belgium' }, away: { code: 'BEL', name: 'Belgica' }, status: 'SCHEDULED' } })
    const twins = (score: [number, number]) => live(score, { home: { code: 'BEL', name: 'Belgium' }, away: { code: 'BEL', name: 'Belgica' } }, { pick: BEL, ...WORLD_CUP })
    const { clock } = await world($, on, [idle, twins([0, 0]), twins([1, 0]), twins([1, 1])], DESKTOP)
    expect(await drawn($, sceneOf(sets[0]))).toBe(pixelSvg({ main: 'e30613', second: '000000', state: 'idle' }))
    for (let i = 0; i < 20 && sets.length < 2; i += 1) await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    await clock.advance(15_000)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
  })

  for (const id of [null, '', 162]) {
    test(`a pick whose id is present and is no id (${JSON.stringify(id)}) is a pick with no id: found by its code`, PIXEL, async ($, on) => {
      const { sets } = engine(on)
      await world($, on, [nextOf({ ...ITA_SIDE }, { ...BEL_SIDE }, { id, code: 'ITA', name: 'Italy' })], DESKTOP)
      expect(ledRects((await drawn($, sceneOf(sets[0]))) as string)).toBeGreaterThan(40)
    })
  }

  test('both sides carry the pick\'s id (a fixture core refuses): nobody\'s (blank)', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    await world($, on, [nextOf({ ...ITA_SIDE }, { id: 'espn:162', code: 'ITX', name: 'Italia' })], DESKTOP)
    expect(await drawn($, sceneOf(sets[0]))).toBe(BLANK)
  })

  test('a pick with only an id never matches a side whose code and name are no strings', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    await world($, on, [nextOf({ code: null, name: null }, { ...BEL_SIDE }, { id: 'espn:162' })], DESKTOP)
    expect(ledRects((await drawn($, sceneOf(sets[0]))) as string)).toBe(0)
  })

  test('a live record whose pick side has no id: the pick\'s goal plays', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const bare = (score: [number, number]) => nations(score, { away: { code: 'ITA', name: 'Italy' } })
    const { clock } = await world($, on, [bare([0, 0]), bare([0, 1])], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    const goal = (await drawn($, sceneOf(sets[1]))) as string
    expect(goal).toBe(pixelSvg({ ...ITA, ...NATIONS, state: 'goal', stamp: stampOf(goal) }))
  })

  test('a live record whose pick side has no id: the other side\'s goal plays', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const bare = (score: [number, number]) => nations(score, { away: { code: 'ITA', name: 'Italy' } })
    const { clock } = await world($, on, [bare([0, 0]), bare([1, 0])], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    const goal = (await drawn($, sceneOf(sets[1]))) as string
    expect(goal).toBe(pixelSvg({ ...ITA, ...NATIONS, ...BEL_OTHER, state: 'goal', stamp: stampOf(goal) } as Parameters<typeof pixelSvg>[0]))
  })

  test('a live record whose away side carries another id under the pick\'s code and name: no goal of either kind', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const twin = (score: [number, number]) => nations(score, { away: { code: 'ITA', name: 'Italy', id: 'espn:99999999' } })
    const { clock } = await world($, on, [twin([0, 0]), twin([1, 0]), twin([1, 1])], DESKTOP)
    await clock.advance(15_000)
    await clock.advance(15_000)
    expect(sets).toHaveLength(1)
  })

  test('a live record with the pick on both sides, one by id and one by code and name: the id side\'s goal is the pick\'s, the other\'s is the other side\'s', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    // Home answers by code and name alone; away carries the pick's id.
    const both = (score: [number, number]) => nations(score, { home: { code: 'ITA', name: 'Italy' } })
    const { clock } = await world($, on, [both([0, 0]), both([1, 0]), both([1, 1])], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    const first = (await drawn($, sceneOf(sets[1]))) as string
    expect(first).toBe(pixelSvg({ ...ITA, state: 'goal', home: 'ITA', away: 'ITA', scarf: IT_FLAG, stamp: stampOf(first), by: 'other' } as Parameters<typeof pixelSvg>[0]))
    await clock.advance(15_000)
    // The first goal ended by its timer (live) before this reading (since 0.13.0).
    expect(sets).toHaveLength(4)
    const second = (await drawn($, sceneOf(sets[3]))) as string
    expect(second).toBe(pixelSvg({ ...ITA, state: 'goal', home: 'ITA', away: 'ITA', scarf: IT_FLAG, stamp: stampOf(second) }))
  })
})

// ── Plugin 0.11.0: a green field with a goal area, and a board that says GOOOAL ────────────────────────────────

/** The inside of the one group of class `cls` (a group of rects: no group inside it). */
const groupOf = (svg: string, cls: string) => (new RegExp(`<g class="${cls}"[^>]*>(.*?)</g>`, 's').exec(svg) ?? [])[1] ?? ''
const rectsOf = (g: string) => [...g.matchAll(/<rect x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)"(?: fill="(#[0-9a-f]{6})")?[^>]*\/>/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]), fill: m[5] }))
/** A keyframes rule as its frames, by percent, and the opacity it gives at `at` percent (linear between frames). */
const opacityAt = (css: string, name: string, at: number): number => {
  const body = (new RegExp(`@keyframes ${name}\\{((?:[^{}]*\\{[^{}]*\\})*)\\}`).exec(css) ?? [])[1]
  if (body === undefined) return Number.NaN
  const frames: Array<[number, number]> = []
  for (const f of body.matchAll(/([0-9.%,\s]+)\{opacity:([0-9.]+)\}/g)) for (const pc of (f[1] as string).split(',')) frames.push([Number(pc.trim().replace('%', '')), Number(f[2])])
  frames.sort((x, y) => x[0] - y[0])
  let lo = frames[0] as [number, number]
  let hi = frames[frames.length - 1] as [number, number]
  for (const f of frames) {
    if (f[0] <= at) lo = f
    if (f[0] >= at) {
      hi = f
      break
    }
  }
  return hi[0] === lo[0] ? lo[1] : lo[1] + ((hi[1] - lo[1]) * (at - lo[0])) / (hi[0] - lo[0])
}
const MEX = { main: '006847', second: 'ffffff' } as const
const FIELD =
  '<rect x="1248" y="848" width="512" height="312" fill="#1f7a3d" opacity=".52"/><rect x="1248" y="896" width="512" height="24" fill="#3fae63" opacity=".24"/><rect x="1248" y="848" width="512" height="8" fill="#f4f6f2" opacity=".5"/>'
const LINES = '<g class="px-lines" fill="#f4f6f2" opacity=".42"><rect x="1384" y="856" width="8" height="88"/><rect x="1384" y="944" width="376" height="8"/></g>'

describe('the pixel corner: the field is green, with a goal area', () => {
  const teams: Array<[string, { main: string; second?: string }]> = [
    ['a red team', ARS],
    ['a green team', MEX],
    ['a bright team', { main: 'ffdf00', second: '009c3b' }],
    ['a team with no colors known', { main: 'nope' }],
  ]
  for (const [label, team] of teams)
    for (const state of ['live', 'idle', 'goal'] as const)
      test(`${label}, ${state}: the same green field and the same two lines, in no team's color`, async () => {
        const svg = pixelSvg({ ...team, state, home: 'AAA', away: 'BBB', stamp: 1 })
        expect(groupOf(svg, 'px-field')).toBe(FIELD)
        expect(svg).toContain(LINES)
        expect(svg.split('class="px-field"').length - 1).toBe(1)
        expect(svg.split('class="px-lines"').length - 1).toBe(1)
        // The lines are drawn after the field, so over it.
        expect(svg.indexOf('class="px-lines"')).toBeGreaterThan(svg.indexOf('class="px-field"'))
        expect(wellFormed(svg)).toBeNull()
        expect(refused(svg)).toEqual([])
      })

  test('no rect the height of the field is in a team color any more', async () => {
    for (const state of ['live', 'idle', 'goal'] as const) expect(pixelSvg({ ...ARS, state, stamp: 1 })).not.toMatch(/height="312" fill="#ef0107"/)
  })

  test('the terraces keep the thin stripe in the team\'s second color', async () => {
    expect(pixelSvg({ main: '0a0b0c', second: '0d0e0f', state: 'idle' })).toContain('fill="#0d0e0f" opacity=".28"')
  })
})

describe('the pixel corner: at a goal the board says GOOOAL and flashes the scoring team\'s colors', () => {
  const own = (over: Record<string, unknown> = {}) => pixelSvg({ ...ITA, state: 'goal', home: 'BEL', away: 'ITA', stamp: 1, ...over } as Parameters<typeof pixelSvg>[0])
  const others = (over: Record<string, unknown> = BEL_OTHER) => own(over)
  const stripes = (svg: string) => rectsOf(groupOf(svg, 'px-flash'))
  const fills = (svg: string) => stripes(svg).map((r) => r.fill)
  const lit = (home: string, away: string) => rectsOf(groupOf(pixelSvg({ ...ITA, state: 'live', home, away }), 'px-led')).length

  test('live and idle carry none of it: no word, no flash, the codes not wrapped', async () => {
    for (const state of ['live', 'idle'] as const) {
      const svg = pixelSvg({ ...ITA, state, home: 'BEL', away: 'ITA', scarf: IT_FLAG })
      for (const cls of ['px-codes', 'px-word', 'px-flash']) expect(svg, `${state} ${cls}`).not.toContain(cls)
    }
  })

  test('a goal by either side: the codes wrapped once, one word, one flash', async () => {
    for (const svg of [own(), own({ scarf: IT_FLAG }), others()]) {
      expect(svg).toMatch(/<g class="px-codes"><g class="px-led"[^>]*>.*?<\/g><\/g>/s)
      for (const cls of ['px-codes', 'px-word', 'px-flash']) expect(svg.split(`<g class="${cls}"`).length - 1, cls).toBe(1)
      expect(wellFormed(svg)).toBeNull()
      expect(refused(svg)).toEqual([])
    }
  })

  test('the word is GOOOAL in the board\'s own lit squares, centered on the board, in the bright LED color', async () => {
    const svg = own()
    expect(svg).toContain('<g class="px-word" fill="#fff3c4">')
    const word = rectsOf(groupOf(svg, 'px-word'))
    // GOO - OAL on a live board is the word's six glyphs and one dash; a dash is what A - A holds beyond two As.
    const a = lit('AA', 'A') - lit('A', 'A')
    const dash = lit('A', 'A') - 2 * a
    expect(dash).toBeGreaterThan(0)
    expect(word).toHaveLength(lit('GOO', 'OAL') - dash)
    // Six glyphs of 5 squares, 6 apart, 4 px each: 140 wide, centered in the 264 of the board; seven rows from y 482.
    expect(Math.min(...word.map((r) => r.x))).toBe(1382)
    expect(Math.max(...word.map((r) => r.x + r.w))).toBe(1522)
    expect(Math.min(...word.map((r) => r.y))).toBe(482)
    expect(Math.max(...word.map((r) => r.y + r.h))).toBe(510)
    for (const r of word) expect(r.h).toBe(4)
    // Never a digit: the word is the same whatever the codes.
    expect(groupOf(own({ home: 'A1', away: '22' }), 'px-word')).toBe(groupOf(svg, 'px-word'))
  })

  test('the flash fills the board\'s face inside its frame, in equal vertical stripes with whole edges', async () => {
    for (const svg of [own({ scarf: IT_FLAG }), own({ scarf: ['0057b7', 'ffd700'] }), own({ main: '0a0b0c', second: '0a0b0c' }), others()]) {
      const r = stripes(svg)
      expect(r.length).toBeGreaterThan(0)
      expect(r[0]?.x).toBe(1328)
      for (const [i, s] of r.entries()) {
        expect(s.y).toBe(464)
        expect(s.h).toBe(64)
        expect(s.x).toBe(1328 + Math.floor((i * 248) / r.length))
        if (i > 0) expect(s.x).toBe((r[i - 1]?.x ?? 0) + (r[i - 1]?.w ?? 0))
      }
      expect(r.reduce((n, s) => n + s.w, 0)).toBe(248)
    }
  })

  test('the pick\'s goal: its flag when it has one, in the flag\'s order; else main, second, main; one stripe for one color', async () => {
    expect(fills(own({ scarf: IT_FLAG }))).toEqual(['#009246', '#ffffff', '#ce2b37'])
    expect(fills(own({ scarf: ['0057B7', 'FFD700'] }))).toEqual(['#0057b7', '#ffd700'])
    expect(fills(own())).toEqual(['#0066cc', '#ffffff', '#0066cc'])
    expect(fills(own({ main: '0a0b0c', second: '0a0b0c' }))).toEqual(['#0a0b0c'])
    expect(fills(own({ main: '0a0b0c', second: undefined }))).toEqual(['#0a0b0c'])
    expect(fills(own({ main: 'nope' }))).toEqual(['#1f7a3d'])
  })

  test('a scarf that is no flag is no flag on the board either: the team\'s colors, never the value given', async () => {
    // biome-ignore lint/suspicious/noSparseArray: a hole is the case.
    for (const v of [[], ['009246'], ['009246', 'ffffff', 'ce2b37', '000000'], ['009246', '"/><script>'], [, '009246', 'ce2b37'], 'ce2b37', null, 7]) {
      const svg = own({ scarf: v })
      expect(fills(svg), JSON.stringify(v)).toEqual(['#0066cc', '#ffffff', '#0066cc'])
      expect(svg).not.toContain('script')
    }
  })

  test('the other side\'s goal: its main, second, main; one stripe for one color; the spark and white for none known; never the pick\'s flag', async () => {
    expect(fills(others())).toEqual(['#e30613', '#000000', '#e30613'])
    expect(fills(others({ ...BEL_OTHER, scarf: IT_FLAG }))).toEqual(['#e30613', '#000000', '#e30613'])
    expect(fills(others({ by: 'other', otherMain: 'e30613' }))).toEqual(['#e30613'])
    for (const over of [{ by: 'other' }, { by: 'other', otherMain: 'red' }, { by: 'other', otherMain: '"/><script>', otherSecond: 7 }, { by: 'other', otherSecond: 'e30613' }]) {
      expect(fills(others(over)), JSON.stringify(over)).toEqual(['#ffe08a', '#ffffff', '#ffe08a'])
      expect(others(over)).not.toContain('script')
    }
  })

  test('both goals move the three: the codes go, the word and the flash take turns, and nothing shows before the ball lands or stays after', async () => {
    for (const css of [cssOf(own()), cssOf(others())]) {
      for (const c of ['px-codes', 'px-word', 'px-flash']) expect(animates(css, c), c).toBe(true)
      // Hidden until their turn: a static rule, so a still drawing shows the codes alone.
      const still = css.slice(0, css.indexOf('@media')).replace(/@keyframes [a-z0-9-]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '')
      for (const c of ['px-word', 'px-flash']) expect(new RegExp(`\\.${c}(?![a-z0-9-])[^{}]*\\{opacity:0\\}`).test(still), c).toBe(true)
      // Each starts 1.9 s after the goal (the ball reaches the net then): the codes for 2.7 s, the two for 0.9 s three times.
      expect(css).toMatch(/\.px-codes\{animation:px-codes 2\.7s linear 1\.9s 1 both\}/)
      expect(css).toMatch(/\.px-word\{animation:px-word \.9s linear 1\.9s 3 both\}/)
      expect(css).toMatch(/\.px-flash\{animation:px-flash \.9s linear 1\.9s 3 both\}/)
      // The edge frames are what `both` holds before the start and after the end.
      for (const at of [0, 100]) {
        expect(opacityAt(css, 'px-codes', at), `codes ${at}`).toBe(1)
        expect(opacityAt(css, 'px-word', at), `word ${at}`).toBe(0)
        expect(opacityAt(css, 'px-flash', at), `flash ${at}`).toBe(0)
      }
      // The codes are gone for the whole of the word's and the flash's turns: hidden at every whole percent between.
      for (let at = 1; at <= 99; at += 1) expect(opacityAt(css, 'px-codes', at), `codes ${at}`).toBe(0)
      // A turn each: the word in the first half, the flash in the second, never both.
      expect(opacityAt(css, 'px-word', 25)).toBe(1)
      expect(opacityAt(css, 'px-flash', 25)).toBe(0)
      expect(opacityAt(css, 'px-word', 75)).toBe(0)
      expect(opacityAt(css, 'px-flash', 75)).toBe(1)
      for (let at = 0; at <= 100; at += 1) expect(opacityAt(css, 'px-word', at) + opacityAt(css, 'px-flash', at), `at ${at}`).toBeLessThanOrEqual(1)
      // Nothing the app has not been seen to run.
      expect(css).not.toMatch(/steps\(|forwards|cubic-bezier/)
    }
  })

  test('Reduce motion names the three for both goals: the board shows its codes, lit', async () => {
    for (const css of [cssOf(own()), cssOf(others())]) {
      const off = (/\{([^{}]*)\{animation:none!important\}/.exec(css.slice(css.indexOf('@media (prefers-reduced-motion:reduce){'))) ?? [])[1] as string
      for (const c of ['px-codes', 'px-word', 'px-flash']) expect(new RegExp(`\\.${c}(?![a-z0-9-])`).test(off), c).toBe(true)
    }
  })
})

// ── Plugin 0.12.0: the board's word in the reader's language, and the stadium at the left ──────────────────────

const fp = (text: string) => {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16)
}
const ES_WORDS = { goal: '¡GOL!', ownGoal: 'Gol en contra', ownGoalDetail: 'gol en contra', goalFor: 'Gol de {team}', goals: 'Goles', scoreUpdated: 'Marcador corregido', penalties: 'Penales', fullTime: 'Final', win: 'Gana {team}', draw: 'Empate' }
const SPANISH = { lang: 'es', words: ES_WORDS }
type Px = Parameters<typeof pixelSvg>[0]
const px = (over: Record<string, unknown>) => pixelSvg({ ...ITA, home: 'BEL', away: 'ITA', ...over } as Px)
const wordRects = (svg: string) => rectsOf(groupOf(svg, 'px-word'))

describe('0.12.0: with no word and no place, every drawing is 0.11.0\'s, byte for byte', () => {
  const cases: Array<[string, Record<string, unknown>, string]> = [
    ['idle', { state: 'idle' }, 'e8dc06e7'],
    ['idle, a flag given', { state: 'idle', scarf: IT_FLAG }, 'e8dc06e7'],
    ['live', { state: 'live' }, '7ad4380d'],
    ['live, the flag scarf', { state: 'live', scarf: IT_FLAG }, '71d8a9c1'],
    ['the pick\'s goal', { state: 'goal', stamp: 1 }, 'affb8a78'],
    ['the pick\'s goal, the flag', { state: 'goal', stamp: 1, scarf: IT_FLAG }, 'f50b3e9b'],
    ['the other side\'s goal', { state: 'goal', stamp: 1, ...BEL_OTHER }, 'e38a2ff3'],
    ['the other side\'s goal, the flag', { state: 'goal', stamp: 1, scarf: IT_FLAG, ...BEL_OTHER }, 'b42334bf'],
  ]
  for (const [label, over, want] of cases)
    test(label, async () => {
      expect(fp(px(over))).toBe(want)
      // The English word and the right-hand place are the same drawing as none given.
      expect(px({ ...over, word: 'GOAL!', place: 'right' })).toBe(px(over))
    })
})

describe('0.12.0: the board\'s word', () => {
  test('boardWord: the letters of the language\'s goal word, the first vowel three times', async () => {
    expect(boardWord('GOAL!')).toBe('GOOOAL')
    expect(boardWord('¡GOL!')).toBe('GOOOL')
    expect(boardWord('GOL!')).toBe('GOOOL')
    expect(boardWord('BUT !')).toBe('BUUUT')
    expect(boardWord('gol')).toBe('GOOOL')
    expect(boardWord('TOR!')).toBe('TOOOR')
    expect(boardWord('GÓL')).toBe('GOOOL')
    expect(boardWord('gól')).toBe('GOOOL')
    // No vowel: the letters as they are. Six letters is the most: eight glyphs with the vowel tripled, the board holds nine.
    expect(boardWord('XYZ')).toBe('XYZ')
    expect(boardWord('ABCDEF')).toBe('AAABCDEF')
    expect(boardWord('  g-o_a.l  ')).toBe('GOOOAL')
  })

  test('boardWord: anything that is no word of one to six letters is GOOOAL, never the value given', async () => {
    for (const v of [undefined, null, 7, true, [], {}, ['GOL'], { toString: () => 'GOL' }, '', '   ', '!!!', '123', 'ABCDEFG', 'GOOOOOOOOL', '¡¡¡']) expect(boardWord(v), JSON.stringify(v)).toBe('GOOOAL')
    expect(boardWord('"/><script>')).toBe('SCRIIIPT')
    expect(boardWord('"/><scripts>')).toBe('GOOOAL')
    for (const v of ['GOAL!', '¡GOL!', 'BUT !', '"/><script>', 'x'.repeat(5000)]) expect(boardWord(v)).toMatch(/^[A-Z]{1,8}$/)
  })

  test('the goal\'s word is drawn in the board\'s glyphs, centered for its own length, for both goals', async () => {
    for (const [given, word] of [['¡GOL!', 'GOOOL'], ['BUT !', 'BUUUT'], ['GOAL!', 'GOOOAL'], ['XYZ', 'XYZ'], ['ABCDEF', 'AAABCDEF']] as const) {
      const width = word.length * 24 - 4
      const x0 = 1320 + Math.floor((264 - width) / 2)
      for (const svg of [px({ state: 'goal', stamp: 1, word: given }), px({ state: 'goal', stamp: 1, word: given, ...BEL_OTHER })]) {
        const r = wordRects(svg)
        expect(r.length, word).toBeGreaterThan(0)
        // Every glyph of these words has a lit square in its first and its last column, so the extents are the word's.
        if (word !== 'XYZ') expect(Math.max(...r.map((q) => q.x + q.w)) - Math.min(...r.map((q) => q.x)), word).toBeLessThanOrEqual(width)
        for (const q of r) {
          expect(q.x, word).toBeGreaterThanOrEqual(x0)
          expect(q.x + q.w, word).toBeLessThanOrEqual(x0 + width)
          expect(q.y).toBeGreaterThanOrEqual(482)
          expect(q.y + q.h).toBeLessThanOrEqual(510)
        }
        expect(wellFormed(svg)).toBeNull()
        expect(refused(svg)).toEqual([])
      }
    }
    // Two languages are two drawings; the same word in another spelling is one.
    expect(px({ state: 'goal', stamp: 1, word: '¡GOL!' })).not.toBe(px({ state: 'goal', stamp: 1 }))
    expect(px({ state: 'goal', stamp: 1, word: '¡GOL!' })).toBe(px({ state: 'goal', stamp: 1, word: 'GOL!' }))
    expect(groupOf(px({ state: 'goal', stamp: 1, word: 'BUT !' }), 'px-word')).not.toBe(groupOf(px({ state: 'goal', stamp: 1, word: '¡GOL!' }), 'px-word'))
  })

  test('a word is read at a goal alone, and a value that is no word draws GOOOAL', async () => {
    for (const state of ['live', 'idle'] as const) expect(px({ state, word: '¡GOL!' })).toBe(px({ state }))
    for (const v of [7, null, '', 'ABCDEFG', {}]) expect(px({ state: 'goal', stamp: 1, word: v }), JSON.stringify(v)).toBe(px({ state: 'goal', stamp: 1 }))
    expect(px({ state: 'goal', stamp: 1, word: '"/><script>' })).not.toContain('script')
  })

  test('the hooks: a goal read in Spanish is drawn with GOOOL', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [nations([0, 0], {}, SPANISH), nations([0, 1], {}, SPANISH)], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    const goal = (await drawn($, sceneOf(sets[1]))) as string
    expect(goal).toBe(pixelSvg({ ...ITA, ...NATIONS, state: 'goal', stamp: stampOf(goal), word: '¡GOL!' } as Px))
    expect(groupOf(goal, 'px-word')).toBe(groupOf(px({ state: 'goal', stamp: 1, word: 'GOL' }), 'px-word'))
    // Not the English word's squares: the comparison above is not one drawing against itself.
    expect(groupOf(goal, 'px-word')).not.toBe(groupOf(px({ state: 'goal', stamp: 1 }), 'px-word'))
  })

  test('the hooks: a view with no words (an older CLI) draws GOOOAL, as 0.11.0', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [nations([0, 0]), nations([0, 1])], DESKTOP)
    await clock.advance(15_000)
    const goal = (await drawn($, sceneOf(sets[1]))) as string
    expect(goal).toBe(pixelSvg({ ...ITA, ...NATIONS, state: 'goal', stamp: stampOf(goal) } as Px))
  })

  test('the hooks: the other side\'s goal carries the word too', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [nations([0, 0], {}, SPANISH), nations([1, 0], {}, SPANISH)], DESKTOP)
    await clock.advance(15_000)
    const goal = (await drawn($, sceneOf(sets[1]))) as string
    expect(groupOf(goal, 'px-word')).toBe(groupOf(px({ state: 'goal', stamp: 1, word: 'GOL' }), 'px-word'))
    expect(groupOf(goal, 'px-word')).not.toBe(groupOf(px({ state: 'goal', stamp: 1 }), 'px-word'))
  })

  test('the hooks: a goal keeps the word it was seen with: a reading in another language inside its six seconds sets nothing', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock, command } = await world($, on, [nations([0, 0], {}, SPANISH), nations([0, 1], {}, SPANISH), nations([0, 1])], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    await command()
    await clock.advance(GOAL_MS - 2_000)
    expect(sets).toHaveLength(2)
    expect(groupOf((await drawn($, sceneOf(sets[1]))) as string, 'px-word')).toBe(groupOf(px({ state: 'goal', stamp: 1, word: 'GOL' }), 'px-word'))
    expect(groupOf((await drawn($, sceneOf(sets[1]))) as string, 'px-word')).not.toBe(groupOf(px({ state: 'goal', stamp: 1 }), 'px-word'))
  })
})

describe('0.12.0: the stadium at the left', () => {
  const LEFT = { options: { ...PIXEL.options, teamScenePlace: 'left' } }
  const groupTag = (svg: string, cls: string) => (new RegExp(`<g class="${cls}"[^>]*>`).exec(svg) ?? [''])[0]
  const states: Array<[string, Record<string, unknown>]> = [
    ['idle', { state: 'idle' }],
    ['live', { state: 'live' }],
    ['live, the flag scarf', { state: 'live', scarf: IT_FLAG }],
    ['the pick\'s goal, the flag', { state: 'goal', stamp: 1, scarf: IT_FLAG, word: '¡GOL!' }],
    ['the other side\'s goal', { state: 'goal', stamp: 1, ...BEL_OTHER }],
  ]

  test('only the exact value left is the left: anything else is the right-hand drawing', async () => {
    for (const [, over] of states) for (const v of ['right', 'LEFT', ' left', '', 1, null, true, ['left'], {}]) expect(px({ ...over, place: v }), JSON.stringify(v)).toBe(px(over))
    for (const [label, over] of states) expect(px({ ...over, place: 'left' }), label).not.toBe(px(over))
  })

  for (const [label, over] of states)
    test(`${label}: anchored at the bottom left, mirrored once, the board turned back`, async () => {
      const svg = px({ ...over, place: 'left' })
      const right = px(over)
      expect(svg).toContain('<svg x="0" y="0" width="40%" height="100%" viewBox="1232 40 368 960" preserveAspectRatio="xMinYMax meet">')
      expect(svg).not.toContain('xMaxYMax')
      // One mirror about the viewBox's middle (x to 2832 - x), holding the whole stadium.
      expect(svg.split('transform="translate(2832 0) scale(-1 1)"').length - 1).toBe(1)
      expect(svg).toMatch(/preserveAspectRatio="xMinYMax meet">\s*<g transform="translate\(2832 0\) scale\(-1 1\)">/)
      expect(svg).toMatch(/<\/g>\s*<\/svg>(<desc>goal \d+<\/desc>)?<\/svg>$/)
      // The board's content turned back about the board's middle (x 1452), in one group of its own.
      expect(svg.split('<g class="px-board"').length - 1).toBe(1)
      expect(groupTag(svg, 'px-board')).toBe('<g class="px-board" transform="translate(2904 0) scale(-1 1)">')
      const board = svg.slice(svg.indexOf('<g class="px-board"'))
      expect(board.indexOf('class="px-led"')).toBeGreaterThan(-1)
      if (over.state === 'goal') {
        const inBoard = svg.slice(svg.indexOf('<g class="px-board"'), svg.indexOf('class="px-flash"'))
        for (const cls of ['px-codes', 'px-word']) expect(inBoard, cls).toContain(`class="${cls}"`)
      }
      // The right-hand drawing has neither group.
      for (const cls of ['px-board', 'px-scarf']) expect(right, cls).not.toContain(cls)
      expect(right).not.toContain('translate(2832 0)')
      // The same shapes, the same motion: nothing but the placing differs.
      expect(groupOf(svg, 'px-field')).toBe(groupOf(right, 'px-field'))
      expect(groupOf(svg, 'px-led')).toBe(groupOf(right, 'px-led'))
      expect(cssOf(svg)).toBe(cssOf(right))
      expect(wellFormed(svg)).toBeNull()
      expect(refused(svg)).toEqual([])
    })

  test('the flag scarf is turned back about its own middle, so the flag reads in its order; the kit\'s scarf is not', async () => {
    for (const flag of [IT_FLAG, ['0057b7', 'ffd700']]) {
      const svg = px({ state: 'live', scarf: flag, place: 'left' })
      expect(svg.split('<g class="px-scarf"').length - 1).toBe(1)
      const inner = groupOf(svg, 'px-scarf')
      const stripes = [...inner.matchAll(/<rect x="(-?\d+)" y="(-?\d+)" width="(\d+)" height="(\d+)" fill="(#[0-9a-f]{6})"\/>/g)].map((m) => ({ x: Number(m[1]), w: Number(m[3]), fill: m[5] }))
      expect(stripes.map((r) => r.fill)).toEqual(flag.map((c) => `#${c}`))
      const middle = (Math.min(...stripes.map((r) => r.x)) + Math.max(...stripes.map((r) => r.x + r.w))) / 2
      expect(groupTag(svg, 'px-scarf')).toBe(`<g class="px-scarf" transform="translate(${2 * middle} 0) scale(-1 1)">`)
      // The stripes themselves are the right-hand drawing's.
      expect(crowdOf(px({ state: 'live', scarf: flag }))).toContain(inner)
    }
    expect(px({ state: 'live', place: 'left' })).not.toContain('px-scarf')
    expect(px({ state: 'idle', scarf: IT_FLAG, place: 'left' })).not.toContain('px-scarf')
  })

  test('the hooks: teamScenePlace left draws every state at the left; with no option, at the right', LEFT, async ($, on) => {
    const { sets } = engine(on)
    const { clock } = await world($, on, [nations([0, 0]), nations([0, 1])], DESKTOP)
    expect(await drawn($, sceneOf(sets[0]))).toBe(pixelSvg({ ...ITA, ...NATIONS, state: 'live', place: 'left' } as Px))
    expect(await drawn($, sceneOf(sets[0]))).toContain('translate(2832 0) scale(-1 1)')
    await clock.advance(15_000)
    const goal = (await drawn($, sceneOf(sets[1]))) as string
    expect(goal).toBe(pixelSvg({ ...ITA, ...NATIONS, state: 'goal', stamp: stampOf(goal), place: 'left' } as Px))
    expect(goal).toContain('<g class="px-board" transform="translate(2904 0) scale(-1 1)">')
  })

  for (const value of ['right', 'LEFT', 'middle', ''])
    test(`the hooks: teamScenePlace ${JSON.stringify(value)} is the right`, { options: { ...PIXEL.options, teamScenePlace: value } }, async ($, on) => {
      const { sets } = engine(on)
      await world($, on, [nations([0, 0])], DESKTOP)
      expect(await drawn($, sceneOf(sets[0]))).toBe(pixelSvg({ ...ITA, ...NATIONS, state: 'live' } as Px))
    })

  test('the hooks: the pitch has no place: left changes nothing there', { options: { teamTheme: 'on', teamScene: 'pitch', teamScenePlace: 'left' } }, async ($, on) => {
    const { sets } = engine(on)
    await world($, on, [live([0, 0])], DESKTOP)
    expect(sets).toHaveLength(1)
    expect(await drawn($, sceneOf(sets[0]))).toBe(pitchSvg({ ...LIV, name: 'Liverpool' }))
  })
})
