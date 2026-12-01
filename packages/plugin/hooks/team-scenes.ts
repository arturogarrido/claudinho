/**
 * The team look's scenes (plugin 0.9.0, changed in 0.10.0, 0.11.0 and 0.12.0), as data: the two drawings `teamScene`
 * chooses besides the band, each an SVG source made from its arguments alone, and (plugin 0.13.0) the pixel corner's
 * sound. Pure: no host, no clock, no network, no file, and no import. The hooks module decides which scene is set and
 * when; this module only draws it, and says what it sounds like.
 *
 * - `pitchSvg`: faded pitch lines across the app in the team's main color, and a small scarf hanging at the top right,
 *   in the two colors, with the team's name on it (`scarfName`; no name, no text). It never moves.
 * - `pixelSvg`: a pixel-art stadium corner at the bottom right, or (plugin 0.12.0, `place: 'left'`) at the bottom left,
 *   mirrored: three rows of terraces, a scoreboard, a goal and its net, a patch of pitch (plugin 0.11.0: green for
 *   every team, with a goal area's two lines). The scoreboard shows two codes, and at a goal a word and the scoring
 *   team's colors; never a score: the two teams' codes (`boardCode`) and the word, drawn as lit squares from a 5x7
 *   glyph table, never as text, and the colors as plain stripes. Its states: `live` (four fans in the team's colors,
 *   one holding up a scarf, and a ball by the goal), `idle` (an empty stadium: no fans and no ball, the board dimmed)
 *   and `goal` (the live corner moving once: after 1.5 s the ball flies into the top corner and back over 4 s; from
 *   1.9 s, as the ball reaches the net, the board's codes give way for 2.7 s to the goal's word and the scoring team's
 *   colors, taking turns (plugin 0.11.0; the word is the reader's language's since 0.12.0, `boardWord`: GOOOAL,
 *   GOOOL, BUUUT), and the board blinks once the codes are back; a goal by the team, the fans hop and raise their arms
 *   and five fireworks burst in the two colors and a gold spark; a goal by the other side of the match (plugin
 *   0.10.0), the fans stand still and two fireworks burst in the other team's colors (gold and white when none is
 *   known); a reader that asks for reduced motion gets the corner still, the board lit with its codes). The scarf
 *   (plugin 0.10.0) is a national team's flag, two or three plain stripes in the flag's order, when one is given; else
 *   the team's two colors. At the left the whole corner is turned over once, and what must read left to right (the
 *   board's codes, word and flash, and a flag scarf's stripes) is turned back about its own middle. A goal's source
 *   ends with `<desc>goal N</desc>`, its stamp: the app does not draw a source it already drew again, so each goal is
 *   its own source.
 * - `pixelSound` (plugin 0.13.0): the pixel corner's sound for its state, numbers the desktop app makes the sound from
 *   (no recording): wind while idle, the crowd's murmur while live, the roar at the team's goal, a groan at the other
 *   side's, and a whistle on a click of the backdrop. The pitch has none.
 *
 * Both are drawn for a dark page: on a light one they are faint. A color that is not six hex digits is never written
 * into a drawing: the main color then is pitch green, for both; a second color that is not six hex digits is the main
 * one; a flag that is not two or three colors of six hex digits is no flag; the other team's main color that is not
 * six hex digits is the spark and white. What the desktop app's engine does with a scene, measured, is what these
 * drawings avoid: no `shape-rendering` and no `@media` rule but reduced motion (either freezes every animation in it),
 * no script, link, image, `use` or `href`, no animation element, no `url()` but a reference to the drawing's own ids,
 * and well under the engine's limit of 131,072 characters. A scene has no crest, emblem, logo or photo: colors, lines
 * and squares.
 */

/** The look of a team with no colors known: pitch green. */
const PITCH_GREEN = '1f7a3d'
const HEX = /^[0-9a-fA-F]{6}$/
/** The scarf's name: at most this many code points. */
const SCARF_MAX = 18
/** A board code: upper-case letters, digits and `&`, at most four; anything else is `NO_CODE`. */
const BOARD_CODE = /^[A-Z0-9&]+$/
const BOARD_MAX = 4
const NO_CODE = '---'

/** The pixel corner's fixed colors, for a dark page. */
const INK = '#f4f6f2'
const STEP = '#22304a'
const EDGE = '#aab7c4'
const FACE = '#05090f'
const LED = '#ffc24a'
const LED_HI = '#fff3c4'
const LEGS = '#3a4c63'
const SKIN = '#c6b99e'
const HAIR = '#111a28'
const SPARK = '#ffe08a'
const WHITE = '#ffffff'
/** The field's grass and its mowing stripe (plugin 0.11.0): the same for every team, never a team's color. */
const GRASS = '#1f7a3d'
const MOWN = '#3fae63'
/** What the board says at a goal (plugin 0.11.0), in its own glyphs; since 0.12.0 the word given none or no word. */
const GOAL_WORD = 'GOOOAL'
/** A board word's letters, at most (plugin 0.12.0): eight glyphs with the vowel tripled, and the board holds nine. */
const WORD_MAX = 6
/** The vowels a board word triples the first of. */
const VOWEL = /[AEIOU]/

/** A 5x7 pixel alphabet for the scoreboard: each glyph seven rows of five, `1` lit. */
const FONT: Readonly<Record<string, string>> = {
  A: '01110 10001 10001 11111 10001 10001 10001',
  B: '11110 10001 10001 11110 10001 10001 11110',
  C: '01110 10001 10000 10000 10000 10001 01110',
  D: '11110 10001 10001 10001 10001 10001 11110',
  E: '11111 10000 10000 11110 10000 10000 11111',
  F: '11111 10000 10000 11110 10000 10000 10000',
  G: '01110 10001 10000 10111 10001 10001 01110',
  H: '10001 10001 10001 11111 10001 10001 10001',
  I: '01110 00100 00100 00100 00100 00100 01110',
  J: '00111 00010 00010 00010 00010 10010 01100',
  K: '10001 10010 10100 11000 10100 10010 10001',
  L: '10000 10000 10000 10000 10000 10000 11111',
  M: '10001 11011 10101 10101 10001 10001 10001',
  N: '10001 11001 10101 10011 10001 10001 10001',
  O: '01110 10001 10001 10001 10001 10001 01110',
  P: '11110 10001 10001 11110 10000 10000 10000',
  Q: '01110 10001 10001 10001 10101 10010 01101',
  R: '11110 10001 10001 11110 10100 10010 10001',
  S: '01111 10000 10000 01110 00001 00001 11110',
  T: '11111 00100 00100 00100 00100 00100 00100',
  U: '10001 10001 10001 10001 10001 10001 01110',
  V: '10001 10001 10001 10001 10001 01010 00100',
  W: '10001 10001 10001 10101 10101 11011 10001',
  X: '10001 10001 01010 00100 01010 10001 10001',
  Y: '10001 10001 01010 00100 00100 00100 00100',
  Z: '11111 00001 00010 00100 01000 10000 11111',
  '0': '01110 10001 10011 10101 11001 10001 01110',
  '1': '00100 01100 00100 00100 00100 00100 01110',
  '2': '01110 10001 00001 00010 00100 01000 11111',
  '3': '11110 00001 00001 01110 00001 00001 11110',
  '4': '00010 00110 01010 10010 11111 00010 00010',
  '5': '11111 10000 11110 00001 00001 10001 01110',
  '6': '00110 01000 10000 11110 10001 10001 01110',
  '7': '11111 00001 00010 00100 01000 01000 01000',
  '8': '01110 10001 10001 01110 10001 10001 01110',
  '9': '01110 10001 10001 01111 00001 00010 01100',
  '-': '00000 00000 00000 01110 00000 00000 00000',
  '&': '01100 10010 10100 01000 10101 10010 01101',
}

/** The ball, a pixel sprite, drawn in place (a scene holds no `use`). */
const BALL =
  '<g transform="scale(.55)"><g fill="#e4e5d7" opacity=".83"> <rect x="16" width="48" height="80"/> <rect y="16" width="80" height="48"/> </g> <g fill="#8395a5" opacity=".65"> <rect x="64" y="24" width="16" height="40"/> <rect x="48" y="64" width="16" height="16"/> <rect x="16" y="72" width="32" height="8"/> </g> <g fill="#162233" opacity=".9"> <rect x="24" y="24" width="32" height="24"/> <rect x="32" y="48" width="16" height="8"/> <rect x="16" width="16" height="16"/> <rect x="64" y="16" width="16" height="16"/> <rect y="48" width="16" height="16"/> <rect x="48" y="64" width="16" height="16"/> </g> <rect x="8" y="16" width="16" height="8" fill="#fff8df" opacity=".7"/></g>'

/**
 * The ball's flight, 1.5 s after the goal, over 4 s; the board's blink, from 2.0 s to 5.0 s (since plugin 0.11.0 the
 * codes it blinks are hidden from 1.9 s to 4.6 s inside `.px-codes`, so the blink is seen only after the codes return);
 * the four rings of each firework in turn.
 */
const FLY_CSS = '.px-fly{animation:px-shot 4s linear 1.5s 1 both}'
const LED_CSS = '.px-led{animation:px-led .5s linear 2.0s 6 both}'
const RINGS_CSS =
  '.px-r1{animation:px-show .7s linear 2.0s 1 both}.px-r2{animation:px-show .7s linear 2.3s 1 both}.px-r3{animation:px-show .7s linear 2.6s 1 both}.px-r4{animation:px-show .7s linear 2.9s 1 both}'
/**
 * The board at a goal, either side's (plugin 0.11.0): from 1.9 s, as the ball reaches the net, the codes are hidden for
 * 2.7 s while the word and the flash take turns, three times 0.9 s, the word in the first half of each and the flash in
 * the second, never both. Outside their turns the two are hidden by a static rule, so a still drawing (reduced motion)
 * shows the codes alone. Opacity only, linear, `both`: each keyframes' first and last frames are what `both` holds
 * before the start and after the end (the codes lit, the word and the flash hidden), and a cut is two adjacent frames.
 */
const BOARD_CSS =
  '.px-word,.px-flash{opacity:0}.px-codes{animation:px-codes 2.7s linear 1.9s 1 both}.px-word{animation:px-word .9s linear 1.9s 3 both}.px-flash{animation:px-flash .9s linear 1.9s 3 both}'
/** The classes the board's goal animation moves, for the reduced-motion rule. */
const BOARD_CLASSES = '.px-codes,.px-word,.px-flash'
/** Reduced motion: every class in `classes` (each one that carries an animation) still, and the board lit. */
const stillFor = (classes: string): string => `@media (prefers-reduced-motion:reduce){${classes}{animation:none!important}.px-led{fill:${LED_HI}}}`
const SHOT_KEYFRAMES =
  '@keyframes px-shot{0%{transform:translate(0px,0px)}10%{transform:translate(152px,-256px)}88%{transform:translate(152px,-256px)}100%{transform:translate(0px,0px)}}'
const HOP_KEYFRAMES = '@keyframes px-hop{0%{transform:translate(0px,0px)}50%{transform:translate(0px,-16px)}100%{transform:translate(0px,0px)}}'
const SHOW_KEYFRAMES = '@keyframes px-show{0%{opacity:0}8%{opacity:1}85%{opacity:1}100%{opacity:0}}'
const LED_KEYFRAMES = `@keyframes px-led{0%,100%{fill:${LED}}50%{fill:${LED_HI}}}`
const BOARD_KEYFRAMES = [
  '@keyframes px-codes{0%{opacity:1}1%{opacity:0}99%{opacity:0}100%{opacity:1}}',
  '@keyframes px-word{0%{opacity:0}1%{opacity:1}49%{opacity:1}50%{opacity:0}100%{opacity:0}}',
  '@keyframes px-flash{0%{opacity:0}50%{opacity:0}51%{opacity:1}99%{opacity:1}100%{opacity:0}}',
].join('\n')

/**
 * The team's goal's motion: 1.5 s still, then the ball's flight (4 s), the fans' hops (six of half a second), the
 * raised arms, the board's word and flash (plugin 0.11.0) and its blink, and the four rings of each firework one after
 * another; with reduced motion, none of it and the board lit: the reduced-motion rule names every class that carries an
 * animation.
 */
const GOAL_CSS =
  `${FLY_CSS}.px-hop{animation:px-hop .5s ease-in-out 2.0s 6 both}.px-hop2{animation:px-hop .5s ease-in-out 2.25s 6 both}` +
  `.px-arm{animation:px-show 3.5s linear 1.9s 1 both}${LED_CSS}` +
  RINGS_CSS +
  BOARD_CSS +
  stillFor(`.px-fly,.px-hop,.px-hop2,.px-arm,.px-led,${BOARD_CLASSES},.px-r1,.px-r2,.px-r3,.px-r4`)
const GOAL_KEYFRAMES = [SHOT_KEYFRAMES, HOP_KEYFRAMES, SHOW_KEYFRAMES, LED_KEYFRAMES, BOARD_KEYFRAMES].join('\n')
/**
 * The other side's goal's motion (plugin 0.10.0): the same flight, board (plugin 0.11.0: the word and that team's
 * colors) and rings at the same times, and no rule for the fans (`.px-hop`, `.px-hop2`, `.px-arm`): they stand, their
 * arms hidden; with reduced motion, none of it and the board lit, the rule naming every class that carries an
 * animation here.
 */
const OTHER_GOAL_CSS = FLY_CSS + LED_CSS + RINGS_CSS + BOARD_CSS + stillFor(`.px-fly,.px-led,${BOARD_CLASSES},.px-r1,.px-r2,.px-r3,.px-r4`)
const OTHER_GOAL_KEYFRAMES = [SHOT_KEYFRAMES, SHOW_KEYFRAMES, LED_KEYFRAMES, BOARD_KEYFRAMES].join('\n')

/** One rectangle. */
const R = (x: number, y: number, w: number, h: number, extra = ''): string =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}"${extra}/>`

/** Text as XML character data: `&`, `<`, `>` and `"` escaped. */
const escapeXml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** The two colors a drawing is made of, `#rrggbb` lower-cased: a usable main color (else pitch green for both), and a usable second one (else the main). */
function colorsOf(main: unknown, second: unknown): { a: string; b: string } {
  if (typeof main !== 'string' || !HEX.test(main)) return { a: `#${PITCH_GREEN}`, b: `#${PITCH_GREEN}` }
  const a = `#${main.toLowerCase()}`
  return { a, b: typeof second === 'string' && HEX.test(second) ? `#${second.toLowerCase()}` : a }
}

/**
 * The other team's two firework colors, `#rrggbb` lower-cased: a usable main color and a usable second one (else the
 * main for both); a main color that is not six hex digits (none known) is the spark and white, whatever the second is.
 */
function otherColorsOf(main: unknown, second: unknown): { a: string; b: string } {
  if (typeof main !== 'string' || !HEX.test(main)) return { a: SPARK, b: WHITE }
  return colorsOf(main, second)
}

/**
 * A flag for the scarf, `#rrggbb` lower-cased: an array of two or three strings of six hex digits each, read by index
 * (a hole is no color); anything else is none.
 */
function flagOf(scarf: unknown): string[] | null {
  if (!Array.isArray(scarf) || (scarf.length !== 2 && scarf.length !== 3)) return null
  const out: string[] = []
  for (let i = 0; i < scarf.length; i += 1) {
    const c: unknown = scarf[i]
    if (typeof c !== 'string' || !HEX.test(c)) return null
    out.push(`#${c.toLowerCase()}`)
  }
  return out
}

/** A color's relative luminance (sRGB), from `#rrggbb`: how bright it reads, 0 to 1. */
function luminance(hex: string): number {
  const f = (c: number): number => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  const n = Number.parseInt(hex.slice(1), 16)
  return 0.2126 * f((n >> 16) / 255) + 0.7152 * f(((n >> 8) & 255) / 255) + 0.0722 * f((n & 255) / 255)
}

/**
 * The name the scarf carries: a string with its control characters (U+0000 to U+001F, U+007F to U+009F), lone
 * surrogates and the two noncharacters XML cannot hold (U+FFFE, U+FFFF) removed, trimmed, upper-cased and cut at 18
 * code points; anything else, or nothing left, is ''. Not escaped: the drawing escapes it once.
 */
export function scarfName(name: unknown): string {
  if (typeof name !== 'string') return ''
  const kept = [...name]
    .filter((ch) => {
      const c = ch.codePointAt(0) as number
      return !(c <= 0x1f || (c >= 0x7f && c <= 0x9f) || (c >= 0xd800 && c <= 0xdfff) || c === 0xfffe || c === 0xffff)
    })
    .join('')
  return [...kept.trim().toUpperCase()].slice(0, SCARF_MAX).join('')
}

/**
 * A code as the scoreboard draws it: a string that, upper-cased, is one or more letters `A` to `Z`, digits and `&`,
 * cut at four; anything else is three dashes.
 */
export function boardCode(code: unknown): string {
  if (typeof code !== 'string') return NO_CODE
  const up = code.toUpperCase()
  return BOARD_CODE.test(up) ? up.slice(0, BOARD_MAX) : NO_CODE
}

/**
 * The goal's word as the scoreboard draws it (plugin 0.12.0), from a language's goal word (`GOAL!`, `¡GOL!`, `GOL!`,
 * `BUT !`): a string decomposed (NFD, so an accent is a mark of its own), upper-cased, and only its letters `A` to `Z`
 * kept; one to six of them: the first vowel (`A`, `E`, `I`, `O`, `U`) written three times (`GOOOAL`, `GOOOL`,
 * `BUUUT`), and with no vowel the letters as they are. Anything else (not a string, no letter, more than six) is
 * `GOOOAL`. Every letter it returns is a glyph of the board's.
 */
export function boardWord(word: unknown): string {
  if (typeof word !== 'string') return GOAL_WORD
  const letters = word.normalize('NFD').toUpperCase().replace(/[^A-Z]/g, '')
  if (letters.length < 1 || letters.length > WORD_MAX) return GOAL_WORD
  const i = letters.search(VOWEL)
  return i < 0 ? letters : `${letters.slice(0, i)}${(letters[i] as string).repeat(3)}${letters.slice(i + 1)}`
}

/**
 * The pitch: faded pitch lines and stripes in the main color across the app (stronger at the two ends, faint in the
 * middle where the conversation is), and at the top right a small scarf in the two colors, its fringe at the bottom,
 * with the team's name along it in one `<text>` (the name escaped; no name, no text).
 */
export function pitchSvg(a: { main: string; second?: string; name?: unknown }): string {
  const { a: A, b: B } = colorsOf(a.main, a.second)
  const bright = luminance(A)
  const stripes = bright > 0.4 ? '0.06' : '0.12'
  const ink = bright < 0.35 ? '#ffffff' : '#10161d'
  const edge = bright > 0.5 ? '#000' : '#fff'
  const name = scarfName(a.name)
  const fringe = Array.from({ length: 10 }, (_, i) => R(4 + i * 10, 0, 7, [32, 40, 36][i % 3] as number, ` fill="${i % 2 === 0 ? B : A}"`)).join('')
  const text =
    name === ''
      ? ''
      : `<text transform="translate(66 330) rotate(-90)" text-anchor="middle" textLength="${Math.min(30 * [...name].length, 400)}" lengthAdjust="spacingAndGlyphs" font-size="36" font-weight="800" letter-spacing="2" fill="${ink}" font-family="system-ui,-apple-system,'Helvetica Neue',Arial,sans-serif">${escapeXml(name)}</text>\n`
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%">',
    '<svg width="100%" height="100%" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">',
    '<defs>',
    '<linearGradient id="cl-fade" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="1600" y2="0"><stop offset="0" stop-color="#fff" stop-opacity=".7"/><stop offset=".1875" stop-color="#fff" stop-opacity=".45"/><stop offset=".29" stop-color="#fff" stop-opacity=".06"/><stop offset=".775" stop-color="#fff" stop-opacity=".06"/><stop offset=".9" stop-color="#fff" stop-opacity=".7"/><stop offset="1" stop-color="#fff" stop-opacity=".85"/></linearGradient>',
    '<mask id="cl-m" maskUnits="userSpaceOnUse" x="-200" y="-200" width="2000" height="1400"><rect x="-200" y="-200" width="2000" height="1400" fill="url(#cl-fade)"/></mask>',
    '<pattern id="cl-rib" width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="3" fill="#000" fill-opacity=".04"/></pattern>',
    '</defs>',
    '<g mask="url(#cl-m)">',
    `<g fill="${A}" fill-opacity="${stripes}">${R(-134, 30, 242, 940)}${R(350, 30, 242, 940)}${R(834, 30, 242, 940)}${R(1318, 30, 242, 940)}</g>`,
    '<g fill="none" stroke="#ffffff" stroke-opacity="0.3" stroke-width="4" stroke-linejoin="round">',
    '<path d="M-200 30H1560V970H-200"/><path d="M350 30V970"/><circle cx="350" cy="500" r="134"/>',
    '<path d="M1560 204H1317V796H1560"/><path d="M1560 366H1479V634H1560"/><path d="M1317 393A134 134 0 0 0 1317 607"/>',
    '<path d="M1560 446H1596V554H1560"/><path d="M1520 30A40 40 0 0 0 1560 70M1560 930A40 40 0 0 0 1520 970"/></g>',
    '<circle cx="350" cy="500" r="5" fill="#ffffff" fill-opacity="0.4"/><circle cx="1398" cy="500" r="5" fill="#ffffff" fill-opacity="0.4"/>',
    '</g>',
    '</svg>',
    '<svg x="86%" y="0" width="14%" height="34%" viewBox="1366 0 132 340" preserveAspectRatio="xMaxYMin meet"><g transform="translate(1380 -10) rotate(3) scale(.5)">',
    '<path d="M6 0H110V640H6Z" fill="#000" fill-opacity=".16"/>',
    `<rect width="104" height="640" fill="${A}"/><rect width="10" height="640" fill="${B}"/><rect x="94" width="10" height="640" fill="${B}"/>`,
    `<rect y="560" width="104" height="26" fill="${B}"/><rect y="600" width="104" height="10" fill="${B}"/>`,
    `<rect width="104" height="640" fill="url(#cl-rib)"/><rect width="104" height="640" fill="none" stroke="${edge}" stroke-opacity=".18" stroke-width="2"/>`,
    `${text}<g transform="translate(0 640)">${fringe}</g></g></svg>`,
    '</svg>',
  ].join('\n')
}

/** A string drawn in lit squares from `FONT` (each glyph 6 squares apart; a run of lit squares in a row is one rect). */
function glyphs(s: string, x: number, y: number, p: number): string {
  let out = ''
  for (const [i, ch] of [...s].entries()) {
    if (!Object.hasOwn(FONT, ch)) continue
    for (const [r, row] of (FONT[ch] as string).split(' ').entries()) {
      let c = 0
      while (c < 5) {
        if (row[c] === '1') {
          let n = 1
          while (c + n < 5 && row[c + n] === '1') n += 1
          out += R(x + i * 6 * p + c * p, y + r * p, n * p, p)
          c += n
        } else c += 1
      }
    }
  }
  return out
}

/**
 * The scarf a standing fan holds up: a flag's stripes (`flagOf`) in its order, three of 24 from x = -20 or two of 32
 * from x = -16, each drawn once; with no flag, a bar in the main color with its two ends in the second. In a corner
 * turned over (`turned`, plugin 0.12.0) a flag's stripes are turned back about their middle (x = 16, so the group is
 * `translate(32 0) scale(-1 1)`) in one `px-scarf` group, so the flag reads in its order; the two-color bar is the same
 * either way round and is not wrapped.
 */
function scarfBar(A: string, B: string, flag: string[] | null, turned: boolean): string {
  if (flag === null) return R(-16, -16, 64, 8, ` fill="${A}"`) + R(-16, -16, 8, 8, ` fill="${B}"`) + R(40, -16, 8, 8, ` fill="${B}"`)
  const [x0, w] = flag.length === 3 ? [-20, 24] : [-16, 32]
  const stripes = flag.map((c, i) => R(x0 + i * w, -16, w, 8, ` fill="${c}"`)).join('')
  return turned ? `<g class="px-scarf" transform="translate(${2 * x0 + flag.length * w} 0) scale(-1 1)">${stripes}</g>` : stripes
}

/**
 * A fan on the terraces at (x, y), in the team's colors: standing with a scarf held up (`scarfBar`: the flag when one is
 * given, turned back in a corner turned over), or with arms that show at a goal.
 */
function fan(x: number, y: number, A: string, B: string, stand: boolean, alt: boolean, flag: string[] | null = null, turned = false): string {
  const arms = stand
    ? R(-8, -8, 8, 24, ` fill="${SKIN}"`) + R(32, -8, 8, 24, ` fill="${SKIN}"`) + scarfBar(A, B, flag, turned)
    : R(-8, -8, 8, 24, ` class="px-arm" fill="${SKIN}"`) + R(32, -8, 8, 24, ` class="px-arm" fill="${SKIN}"`)
  return (
    `<g transform="translate(${x} ${y})"><g class="${alt ? 'px-hop2' : 'px-hop'}">${arms}` +
    R(8, 0, 16, 16, ` fill="${SKIN}"`) +
    R(8, 0, 16, 8, ` fill="${HAIR}"`) +
    R(0, 16, 32, 32, ` fill="${A}"`) +
    R(12, 16, 8, 32, ` fill="${B}"`) +
    R(4, 48, 8, 16, ` fill="${LEGS}"`) +
    R(20, 48, 8, 16, ` fill="${LEGS}"`) +
    '</g></g>'
  )
}

/**
 * The board's flash (plugin 0.11.0): the box at (x, y), `w` by `h`, in equal vertical stripes, one per color in order,
 * each edge a whole number (`floor(i * w / n)`), so the stripes meet and fill the box.
 */
function stripes(colors: string[], x: number, y: number, w: number, h: number): string {
  const n = colors.length
  return colors.map((c, i) => R(x + Math.floor((i * w) / n), y, Math.floor(((i + 1) * w) / n) - Math.floor((i * w) / n), h, ` fill="${c}"`)).join('')
}

/** A firework: its center (x, y) and its two ring colors, the first for its first and third rings. */
type Burst = [number, number, string, string]

/** One ring of a firework: eight squares at radius `r` around its center, shown in turn `k` of four. */
function ring(r: number, color: string, k: number): string {
  const at = (d: number): number => Math.floor(Math.trunc(d * r) / 8) * 8
  const d = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [0.7, 0.7],
    [-0.7, 0.7],
    [0.7, -0.7],
    [-0.7, -0.7],
  ]
    .map(([dx, dy]) => `M${at(dx as number)} ${at(dy as number)}h8v8h-8z`)
    .join('')
  return `<path class="px-ring px-r${k}" fill="${color}" d="${d}"/>`
}

/**
 * The pixel corner in a state: `live`, `idle` or `goal` (anything else is idle). The board shows `home - away`, each
 * by `boardCode`, centered: with neither side usable it is empty, with one the other shows three dashes. `stamp` is a
 * goal's (a positive integer, else 0), written into its `<desc>`; live and idle carry none, and neither moves.
 *
 * Plugin 0.10.0: `scarf`, a flag (`flagOf`: two or three colors of six hex digits, lower-cased when drawn; anything else
 * is as if absent), is the standing fan's scarf, live and at a goal (an empty stadium has no fan); with none, live and
 * idle were 0.9.0's drawings, byte for byte, until 0.11.0 changed the field. At a goal, `by` says whose: exactly
 * `'other'` is the other side's (the fans stand, two fireworks in `otherMain` and `otherSecond`, `otherColorsOf`: one
 * color for all their rings, the spark and white for none known); anything else is the team's (the fans hop and raise
 * their arms, five fireworks in the team's two colors and the spark). Out of a goal `by`, `otherMain` and
 * `otherSecond` are not read.
 *
 * Plugin 0.11.0: the field is the same in every state for every team, no team color in it: `px-field`, the grass
 * (`GRASS`), its mowing stripe (`MOWN`) and the goal line, then `px-lines`, a goal area's two lines (one out from the
 * goal line, one parallel to it; the ball rests left of them). The board shows two codes, and at a goal a word and the
 * scoring team's colors; never a score. At a goal, either side's, the codes' group is wrapped in `px-codes`, and two
 * groups follow it: `px-word`, `GOAL_WORD` in the board's glyphs and bright color, centered like the codes, and
 * `px-flash`, the board's face inside its frame in equal vertical stripes with whole edges, one per color: for the
 * team's goal its flag when one is given, else its main, second and main colors; for the other side's goal its main,
 * second and main by `otherColorsOf` (the spark and white for none known), never the team's flag; one stripe when the
 * two colors are one. Live and idle boards are unchanged.
 *
 * Plugin 0.12.0: `word`, read at a goal alone (either side's), is the language's goal word, drawn as `boardWord` makes
 * it (`¡GOL!` is GOOOL, `BUT !` BUUUT; none, `GOAL!` or a value that is no word: GOOOAL) and centered for its own
 * length. `place`: exactly `'left'` draws the corner at the bottom left (the inner `<svg>` at x 0, anchored
 * `xMinYMax`, the same viewBox and width), all of its content in one group turned over about the viewBox's middle
 * (`translate(2832 0) scale(-1 1)`: x goes to 2832 - x), so the goal is against the left edge and the ball flies to
 * it; what must read left to right is turned back about its own middle by a group of its own: the board's content
 * (the codes, and at a goal the word and the flash) in `px-board` (`translate(2904 0) scale(-1 1)`, the board's
 * middle being x 1452) and a flag scarf's stripes in `px-scarf` (`scarfBar`). The CSS is the same at both places: no
 * animation is on those groups' transforms. Anything else is the right-hand drawing, which has neither group. With no
 * word (or `GOAL!`) and no place every drawing is 0.11.0's, byte for byte.
 */
export function pixelSvg(a: {
  main: string
  second?: string
  state: 'live' | 'idle' | 'goal'
  home?: unknown
  away?: unknown
  stamp?: unknown
  scarf?: unknown
  by?: unknown
  otherMain?: unknown
  otherSecond?: unknown
  word?: unknown
  place?: unknown
}): string {
  const { a: A, b: B } = colorsOf(a.main, a.second)
  const state = a.state === 'live' || a.state === 'goal' ? a.state : 'idle'
  const other = state === 'goal' && a.by === 'other'
  const left = a.place === 'left'
  const flag = flagOf(a.scarf)
  const home = boardCode(a.home)
  const away = boardCode(a.away)
  const board = home === NO_CODE && away === NO_CODE ? '' : `${home} - ${away}`
  const boardWidth = board.length * 24 - 4
  const [sx, sy, sw, sh] = [1320, 456, 264, 80]
  const dim = state === 'idle' ? ' opacity=".38"' : ''
  const terraces = [
    [1248, 760],
    [1296, 664],
    [1344, 568],
  ]
    .map(([x, y]) => R(x as number, y as number, 512, 96, ` fill="${STEP}" opacity=".5"`) + R(x as number, y as number, 512, 8, ` fill="${EDGE}" opacity=".45"`) + R(x as number, (y as number) + 8, 512, 8, ` fill="${B}" opacity=".28"`))
    .join('')
  const { a: O1, b: O2 } = otherColorsOf(a.otherMain, a.otherSecond)
  const codes = `<g class="px-led" fill="${LED}"${dim}>${glyphs(board, sx + Math.floor((sw - boardWidth) / 2), sy + 26, 4)}</g>`
  // At a goal (plugin 0.11.0): the codes wrapped so they can give way, the word (plugin 0.12.0: the language's, by
  // `boardWord`, centered for its own length), and the flash in the scoring team's colors over the face inside the
  // frame: the other side's main, second and main; the team's flag, else its main, second and main; one stripe for one
  // color.
  const word = state === 'goal' ? boardWord(a.word) : GOAL_WORD
  const wordWidth = word.length * 24 - 4
  const flashColors = other ? (O1 === O2 ? [O1] : [O1, O2, O1]) : (flag ?? (A === B ? [A] : [A, B, A]))
  const led =
    state === 'goal'
      ? `<g class="px-codes">${codes}</g>` +
        `<g class="px-word" fill="${LED_HI}">${glyphs(word, sx + Math.floor((sw - wordWidth) / 2), sy + 26, 4)}</g>` +
        `<g class="px-flash">${stripes(flashColors, sx + 8, sy + 8, sw - 16, sh - 16)}</g>`
      : codes
  const scoreboard =
    R(sx + 24, sy + sh, 8, 568 - sy - sh, ` fill="${LEGS}"`) +
    R(sx + sw - 32, sy + sh, 8, 568 - sy - sh, ` fill="${LEGS}"`) +
    R(sx, sy, sw, sh, ` fill="${FACE}"`) +
    `<path d="M${sx} ${sy}h${sw}v${sh}h-${sw}zM${sx + 8} ${sy + 8}v${sh - 16}h${sw - 16}v-${sh - 16}z" fill="${EDGE}" fill-rule="evenodd" opacity=".7"/>` +
    // At the left (plugin 0.12.0) the board's content is turned back about the board's middle (x 1452), so it reads
    // left to right inside the corner turned over; the legs, the face and the frame are the same either way round.
    (left ? `<g class="px-board" transform="translate(${2 * (sx + sw / 2)} 0) scale(-1 1)">${led}</g>` : led)
  // The field, the same for every team and state (plugin 0.11.0): the grass, its mowing stripe and the goal line, then
  // the goal area's two lines over them.
  const field =
    `<g class="px-field">${R(1248, 848, 512, 312, ` fill="${GRASS}" opacity=".52"`)}${R(1248, 896, 512, 24, ` fill="${MOWN}" opacity=".24"`)}${R(1248, 848, 512, 8, ` fill="${INK}" opacity=".5"`)}</g>` +
    `<g class="px-lines" fill="${INK}" opacity=".42">${R(1384, 856, 8, 88)}${R(1384, 944, 376, 8)}</g>`
  const net =
    `<g fill="${INK}" opacity=".26">` +
    Array.from({ length: 9 }, (_, i) => R(1472 + i * 32, 640, 4, 208)).join('') +
    Array.from({ length: 6 }, (_, i) => R(1440, 668 + i * 32, 320, 4)).join('') +
    '</g>'
  // Each firework: its center and its two ring colors, alternating. Live and idle carry the three of 0.9.0 (hidden: a
  // ring shows only in a goal's motion); the team's goal adds two (five), the other side's goal is two in its colors.
  const three: Burst[] = [
    [1376, 240, A, SPARK],
    [1512, 312, B, A],
    [1448, 136, SPARK, B],
  ]
  const bursts: Burst[] = other
    ? [
        [1512, 312, O1, O2],
        [1400, 200, O2, O1],
      ]
    : state === 'goal'
      ? [...three, [1300, 150, B, SPARK], [1528, 150, A, B]]
      : three
  const fireworks = bursts
    .map(([x, y, c1, c2]) => `<g class="px-fx" transform="translate(${x} ${y})">${ring(16, c1, 1)}${ring(32, c2, 2)}${ring(48, c1, 3)}${ring(64, c2, 4)}</g>`)
    .join('')
  const played =
    state === 'idle'
      ? []
      : [
          `<g class="px-crowd">${fan(1280, 696, A, B, true, false, flag, left)}${fan(1376, 696, A, B, false, true)}${fan(1328, 600, A, B, false, false)}${fan(1408, 600, A, B, false, true)}</g>`,
          R(1296, 940, 40, 6, ' class="px-shadow" fill="#000" opacity=".3"'),
          `<g class="px-ball" transform="translate(1292 896)"><g class="px-fly">${BALL}</g></g>`,
        ]
  const stamp = typeof a.stamp === 'number' && Number.isSafeInteger(a.stamp) && a.stamp > 0 ? a.stamp : 0
  const corner = [terraces, scoreboard, field, net, `<path d="M1432 632h328v8h-320v208h-8z" fill="${INK}" opacity=".85"/>`, ...played, fireworks]
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%">',
    '<style>',
    '.px-arm,.px-ring{opacity:0}',
    ...(state === 'goal' ? (other ? [OTHER_GOAL_CSS, OTHER_GOAL_KEYFRAMES] : [GOAL_CSS, GOAL_KEYFRAMES]) : []),
    '</style>',
    // At the left (plugin 0.12.0): anchored at the bottom left, and the whole corner turned over once about the
    // viewBox's middle (x 1232 to 1600: x goes to 2832 - x), so the goal is against the left edge.
    ...(left
      ? [
          '<svg x="0" y="0" width="40%" height="100%" viewBox="1232 40 368 960" preserveAspectRatio="xMinYMax meet">',
          `<g transform="translate(${2 * (1232 + 368 / 2)} 0) scale(-1 1)">`,
          ...corner,
          '</g>',
        ]
      : ['<svg x="60%" y="0" width="40%" height="100%" viewBox="1232 40 368 960" preserveAspectRatio="xMaxYMax meet">', ...corner]),
    `</svg>${state === 'goal' ? `<desc>goal ${stamp}</desc>` : ''}</svg>`,
  ].join('\n')
}

/**
 * The pixel corner's sound (plugin 0.13.0; the murmur and the goal remade in 0.13.1): the desktop app's theme sound (a theme set's `sound`, Claude Code
 * 2.1.330 and later), as numbers the app makes the sound from: layers of noise and tones, never a recording, a chant, a
 * song or a voice. The app plays it only once the person presses the speaker in the session's title bar, and lets them
 * turn the ambience off and keep the cue. The ambience follows the corner's state: faint wind while the stadium is
 * empty (`idle`), the crowd's murmur while the team's match is live, the roar at the team's goal, and a groan at the
 * other side's (`goal` with `by` exactly `'other'`); every state's cue is a referee's whistle on a click of the
 * backdrop. The values are the ones the maintainer heard in the app and approved (Nov 23, 2026; the murmur and the goal
 * on Dec 1, 2026); a change to one is a change to what a person hears.
 */
const WHISTLE = {
  layers: [
    { wave: 'sine', notes: [2_900], gain: 0.25, attack: 0.01, release: 0.25, tremolo: { hz: 28, depth: 0.7 } },
    { wave: 'sine', notes: [3_000], gain: 0.25, attack: 0.01, release: 0.25, tremolo: { hz: 28, depth: 0.7 } },
  ],
} as const
/** The empty stadium: faint wind. */
const WIND = {
  layers: [{ wave: 'pink', drone: true, gain: 0.08, filter: { type: 'lowpass', hz: 350 }, tremolo: { hz: 0.1, depth: 0.6 } }],
} as const
/** The team's match in play: the crowd's murmur. */
const MURMUR = {
  layers: [
    { wave: 'brown', drone: true, gain: 0.25, filter: { type: 'lowpass', hz: 500 } },
    { wave: 'pink', drone: true, gain: 0.12, filter: { type: 'bandpass', hz: 900 }, tremolo: { hz: 0.15, depth: 0.4 } },
  ],
  reverb: 0.4,
} as const
/**
 * The team's goal, loud: the crowd's roar in the voices' band (most of it around 1 kHz, little below 300 Hz, as a
 * stadium's goal shout measures; the 1 kHz and 1.8 kHz layers swell slowly), a vuvuzela and fireworks as deep, soft
 * booms (low noise and a falling low tone, now left, now right). The vuvuzela is one horn on B flat, blown at random
 * moments: a scatter, the only layer the engine starts after its ambience (a drone starts with it), each blast a 0.6 s
 * rest and then about three seconds of horn, so none starts before 0.6 s; most goals hear one or two, rarely none.
 */
const ROAR = {
  layers: [
    { wave: 'pink', drone: true, gain: 1, filter: { type: 'bandpass', hz: 1_000 }, tremolo: { hz: 0.5, depth: 0.3 } },
    { wave: 'pink', drone: true, gain: 0.55, filter: { type: 'bandpass', hz: 1_800 }, tremolo: { hz: 0.35, depth: 0.3 } },
    { wave: 'pink', drone: true, gain: 0.35, filter: { type: 'bandpass', hz: 500 } },
    { wave: 'saw', notes: [0, 233, 233, 233], step: 0.6, scatter: 0.35, gain: 0.3, attack: 0.15, release: 1.5, filter: { type: 'lowpass', hz: 1_800 }, tremolo: { hz: 5, depth: 0.15 } },
    { wave: 'brown', scatter: 0.5, gain: 1, attack: 0.015, release: 1.5, pan: -0.4, filter: { type: 'lowpass', hz: 250 } },
    { wave: 'brown', scatter: 0.5, gain: 1, attack: 0.015, release: 1.5, pan: 0.4, filter: { type: 'lowpass', hz: 250 } },
    { wave: 'sine', notes: [50, 56, 63], scatter: 0.6, gain: 0.6, attack: 0.01, release: 0.8, glide: -7 },
  ],
  reverb: 0.3,
} as const
/** The other side's goal: the groan, the noise falling. */
const GROAN = {
  layers: [
    { wave: 'brown', drone: true, gain: 0.3, filter: { type: 'lowpass', hz: 600, to: 200 } },
    { wave: 'pink', drone: true, gain: 0.06, filter: { type: 'lowpass', hz: 400 } },
  ],
  reverb: 0.5,
} as const

/** The pixel corner's sound for its state (`pixelSvg`'s `state`; anything else is `idle`) and, at a goal, whose it is. */
export function pixelSound(state: 'live' | 'idle' | 'goal', by?: unknown) {
  const ambience = state === 'goal' ? (by === 'other' ? GROAN : ROAR) : state === 'live' ? MURMUR : WIND
  return { ambience, cues: { click: WHISTLE } }
}
