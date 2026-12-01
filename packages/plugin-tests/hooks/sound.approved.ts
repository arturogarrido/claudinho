/**
 * The pixel stadium's sound, as Arturo heard it in the desktop app and approved: plugin 0.13.0's on Claude Code 2.1.330
 * (the demo's `/demo sound` prototype, Nov 23, 2026: "everything work well, nice"), then plugin 0.13.1's murmur and goal
 * on Claude Code 2.1.332 (the demo, Dec 1, 2026: "Sounds right"), after two friends found the crackle synthetic, like
 * static or a fire, and the goal too quiet. The app makes the sound from
 * these numbers (`ThemeSound`), no recording. A change to one is a change to what a person hears, so it is made here
 * by hand, with a new listen in the app, never by copying the plugin's values back.
 */
const WHISTLE = {
  layers: [
    { wave: 'sine', notes: [2_900], gain: 0.25, attack: 0.01, release: 0.25, tremolo: { hz: 28, depth: 0.7 } },
    { wave: 'sine', notes: [3_000], gain: 0.25, attack: 0.01, release: 0.25, tremolo: { hz: 28, depth: 0.7 } },
  ],
}
const cues = { click: WHISTLE }

/** The empty stadium: faint wind. */
export const IDLE_SOUND = {
  ambience: { layers: [{ wave: 'pink', drone: true, gain: 0.08, filter: { type: 'lowpass', hz: 350 }, tremolo: { hz: 0.1, depth: 0.6 } }] },
  cues,
}

/** The pinned team's match in play: the crowd's murmur (0.13.1: no crackle). */
export const LIVE_SOUND = {
  ambience: {
    layers: [
      { wave: 'brown', drone: true, gain: 0.25, filter: { type: 'lowpass', hz: 500 } },
      { wave: 'pink', drone: true, gain: 0.12, filter: { type: 'bandpass', hz: 900 }, tremolo: { hz: 0.15, depth: 0.4 } },
    ],
    reverb: 0.4,
  },
  cues,
}

/**
 * The pinned team's goal (0.13.1): the roar in the voices' band (shaped on a stadium's measured goal shout: most of it
 * around 1 kHz, little below 300 Hz), one vuvuzela blown at random moments, each blast after a 0.6 s rest (most goals
 * hear one or two, rarely none), and fireworks as deep booms.
 */
export const GOAL_SOUND = {
  ambience: {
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
  },
  cues,
}

/** The other side's goal: the groan. */
export const OTHER_GOAL_SOUND = {
  ambience: {
    layers: [
      { wave: 'brown', drone: true, gain: 0.3, filter: { type: 'lowpass', hz: 600, to: 200 } },
      { wave: 'pink', drone: true, gain: 0.06, filter: { type: 'lowpass', hz: 400 } },
    ],
    reverb: 0.5,
  },
  cues,
}
