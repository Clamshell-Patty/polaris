// Pure score parsing and cutoff checks for the piano tool.
// Zero dependencies on purpose: plain `node` can test this file without DSH packages.
export const PIANO_LIMITS = { maxNotes: 256, maxSeconds: 30, maxScoreChars: 4096, minMidi: 36, maxMidi: 95, minBpm: 30, maxBpm: 300 };
const NAMES = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 };
export function noteToMidi(name) {
  if (/^\d{1,3}$/.test(name)) return Number(name);
  const m = /^([A-Ga-g])(#|b)?(-?\d{1,2})$/.exec(name);
  if (!m) throw Error(`Unknown note "${name}". Use note names like E5, F#4, Bb2, or MIDI numbers ${PIANO_LIMITS.minMidi}-${PIANO_LIMITS.maxMidi}.`);
  let semitone = NAMES[m[1].toUpperCase()];
  if (m[2] === '#') semitone++;
  else if (m[2] === 'b') semitone--;
  return semitone + (Number(m[3]) + 1) * 12;
}
// Parses "NOTE@START[:LENGTH]" tokens separated by spaces or commas; start/length are beats.
// The 30-second cutoff is wall-clock (owner rule: long scores fine; the fuse only prevents
// runaway scores from wedging the bus): beats are converted with bpm before rejecting.
export function parseScore(text, bpm = 120) {
  if (typeof text !== 'string' || !text.trim()) throw Error('Score is empty. Example: E5@0:0.25, G5@0.5:0.25');
  if (text.length > PIANO_LIMITS.maxScoreChars) throw Error(`Score is ${text.length} characters; the cutoff is ${PIANO_LIMITS.maxScoreChars}.`);
  const tokens = text.split(/[\s,]+/).filter(Boolean);
  if (tokens.length > PIANO_LIMITS.maxNotes) throw Error(`Score has ${tokens.length} notes; the cutoff is ${PIANO_LIMITS.maxNotes} notes per performance.`);
  const notes = tokens.map(token => {
    const m = /^(.+)@(\d+(?:\.\d+)?)(?::(\d+(?:\.\d+)?))?$/.exec(token);
    if (!m) throw Error(`Bad note "${token}". Expected NOTE@START[:LENGTH] with start and length in beats, for example E5@0:0.5.`);
    const pitch = noteToMidi(m[1]), start = Number(m[2]), length = m[3] === undefined ? 0.5 : Number(m[3]);
    if (!(length > 0)) throw Error(`Note "${token}" needs a positive length.`);
    return { pitch, start, length };
  });
  const seconds = Math.max(...notes.map(n => n.start + n.length)) * 60 / bpm;
  if (seconds > PIANO_LIMITS.maxSeconds) throw Error(`Performance would run ${seconds.toFixed(2)} seconds; the cutoff is ${PIANO_LIMITS.maxSeconds} seconds. Raise the bpm or shorten the score.`);
  return notes;
}
