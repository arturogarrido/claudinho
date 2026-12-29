import { describe, expect, test, type TestBody } from 'claude-code/testing'
import { GOAL_SOUND, LIVE_SOUND } from './sound.approved'
import { pixelSvg } from './team-scenes'
import { held, liveRecord, momentView, world } from './world'

/**
 * A pixel goal plays once, whole, in the desktop app (plugin 0.14.1): a reading inside its six seconds that corrects
 * something the scene is drawn from (a side's code, the pick's name) does not set the goal again (a goal set again
 * plays its kick from the start, cut by the live board): the correction shows on the live board that follows. And an
 * app that attached while the goal was on is shown it, though its first reading ends after the goal's provisional end.
 */
const DESKTOP = { start: { surface: 'desktop', isInteractive: true } } as const
const PIXEL = { options: { teamTheme: 'on', teamScene: 'pixel' } }
const LIV = { main: 'c8102e', second: 'ffffff' } as const

type Kit$ = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]
type SetArgs = { colors?: unknown; backdrop?: { scene: string }; sound?: unknown }

/** The engine beneath: every theme set that reaches it (`deny(n)` refuses the nth, from 1), the others drawn. */
const engine = (on: On, deny: (n: number) => boolean = () => false) => {
  const sets: SetArgs[] = []
  on('theme.set', (_$, e) => {
    sets.push(JSON.parse(JSON.stringify(e)) as SetArgs)
    if (deny(sets.length)) return { deny: 'theme.set denied' }
    return { value: { isDrawn: true, requestId: 'theme' } }
  })
  on('theme.clear', () => ({ value: { isDrawn: false, reason: 'cleared' } }))
  return { sets }
}
/** The drawing our Backdrop hook answers for a set's scene. */
const drawn = async ($: Kit$, s: SetArgs | undefined) => {
  const props = { scene: s?.backdrop?.scene ?? '', plugin: 'claudinho', glass: { blur: 20, opacity: 0.5 } }
  const mounted = await $.ui.mount({ plugin: 'claudinho', surface: 'desktop', component: 'Backdrop', props, viewport: { columns: 100, rows: 30 } } as Parameters<typeof $.ui.mount>[0])
  return (await mounted.findAll({ type: 'Svg' }))[0]?.props.source as string | undefined
}
/** A current view with LASK Linz v Liverpool (the pin, away) live at `score`. */
const live = (score: [number, number], over: Record<string, unknown> = {}, viewOver: Record<string, unknown> = {}) => momentView([liveRecord(score, over)], [], viewOver)
const LSK = { home: { code: 'LSK', name: 'LASK Linz', id: 'espn:1886' } }
const LFC = { away: { code: 'LFC', name: 'Liverpool', id: 'espn:364' } }

describe('a correction inside a goal\'s six seconds does not play the goal again', () => {
  const corrections: Array<{ what: string; corrected: string; home: string; away: string }> = [
    { what: 'the home side\'s code (LAS to LSK)', corrected: live([0, 1], LSK), home: 'LSK', away: 'LIV' },
    { what: 'the away side\'s code (LIV to LFC)', corrected: live([0, 1], LFC), home: 'LAS', away: 'LFC' },
    { what: 'the pick\'s name (Liverpool to Liverpool FC)', corrected: live([0, 1], {}, { pick: { id: 'espn:364', code: 'LIV', name: 'Liverpool FC' } }), home: 'LAS', away: 'LIV' },
  ]
  for (const { what, corrected, home, away } of corrections)
    test(`${what}: one goal set, then the live board with the correction, set once`, PIXEL, async ($, on) => {
      const { sets } = engine(on)
      const { clock, command } = await world($, on, [live([0, 0]), live([0, 1]), corrected], DESKTOP)
      await clock.advance(15_000)
      expect(sets).toHaveLength(2)
      expect(sets[1]?.sound).toEqual(GOAL_SOUND)
      await clock.advance(2_500)
      await command('')
      expect(sets).toHaveLength(2)
      await clock.advance(3_400)
      expect(sets).toHaveLength(2)
      await clock.advance(200)
      expect(sets).toHaveLength(3)
      expect(sets[2]?.sound).toEqual(LIVE_SOUND)
      expect(await drawn($, sets[2])).toBe(pixelSvg({ ...LIV, state: 'live', home, away }))
      // The live board was set in the corrected look: the next reading, which holds the correction, sets nothing more.
      await clock.advance(15_000)
      expect(sets).toHaveLength(3)
    })

  test('a goal set the engine refused is not tried again by a correction: the live board at six seconds', PIXEL, async ($, on) => {
    // The goal's two sends (with its sound, then without) refused.
    const { sets } = engine(on, (n) => n === 2 || n === 3)
    const { clock, command } = await world($, on, [live([0, 0]), live([0, 1]), live([0, 1], LSK)], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(3)
    await clock.advance(2_500)
    await command('')
    expect(sets).toHaveLength(3)
    await clock.advance(3_600)
    expect(sets).toHaveLength(4)
    expect(sets[3]?.sound).toEqual(LIVE_SOUND)
  })
})

describe('an app that attached while a goal was on is shown it', () => {
  test('attached 5 s into a goal the terminal saw, its first reading 1.5 s long: the goal, six seconds from its set, then the live board', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock, attach, command, release } = await world($, on, [live([0, 0]), live([0, 1]), held(live([0, 1])), live([0, 1])])
    await clock.advance(15_000)
    await clock.advance(5_000)
    await attach('desktop', 'd1')
    await clock.advance(1_496)
    await release()
    expect(sets).toHaveLength(1)
    expect(sets[0]?.sound).toEqual(GOAL_SOUND)
    // Its six seconds are counted from its set, not from when that reading began: a reading 5 s after the set keeps it.
    await clock.advance(5_000)
    await command('')
    expect(sets).toHaveLength(1)
    await clock.advance(800)
    expect(sets).toHaveLength(1)
    await clock.advance(300)
    expect(sets).toHaveLength(2)
    expect(sets[1]?.sound).toEqual(LIVE_SOUND)
  })

  test('attached after the goal\'s six seconds: the live board, no goal', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock, attach } = await world($, on, [live([0, 0]), live([0, 1]), live([0, 1])])
    await clock.advance(15_000)
    await clock.advance(6_100)
    await attach('desktop', 'd1')
    expect(sets).toHaveLength(1)
    expect(sets[0]?.sound).toEqual(LIVE_SOUND)
  })

  test('a goal already shown, a reading that began inside its six seconds and ended after them: the live board stays, no second goal', PIXEL, async ($, on) => {
    const { sets } = engine(on)
    const { clock, attach, release } = await world($, on, [live([0, 0]), live([0, 1]), held(live([0, 1])), live([0, 1])], DESKTOP)
    await clock.advance(15_000)
    expect(sets).toHaveLength(2)
    await clock.advance(5_000)
    await attach('desktop', 'd2')
    await clock.advance(1_496)
    expect(sets).toHaveLength(3)
    expect(sets[2]?.sound).toEqual(LIVE_SOUND)
    await release()
    expect(sets).toHaveLength(3)
  })
})
