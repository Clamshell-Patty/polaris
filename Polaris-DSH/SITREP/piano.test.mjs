// Plain-node test: imports only zero-dependency modules (piano-score.mjs, sounds.mjs uses node builtins + local tool-labels only).
import assert from 'node:assert/strict';
import {parseScore,noteToMidi,PIANO_LIMITS} from './piano-score.mjs';
import {soundPattern} from './sounds.mjs';

// Note names follow standard MIDI: A4=69.
assert.equal(noteToMidi('A4'),69);
assert.equal(noteToMidi('E5'),76);
assert.equal(noteToMidi('F#4'),66);
assert.equal(noteToMidi('Bb2'),46);
assert.equal(noteToMidi('76'),76);
assert.throws(()=>noteToMidi('H5'),/Unknown note/);
assert.throws(()=>noteToMidi('Ex'),/Unknown note/);

// The historical default two-note cue parses exactly; spaces, commas and mixed separators agree.
const expected=[{pitch:76,start:0,length:0.25},{pitch:79,start:0.5,length:0.25}];
assert.deepEqual(parseScore('E5@0:0.25 G5@0.5:0.25'),expected);
assert.deepEqual(parseScore('E5@0:0.25, G5@0.5:0.25'),expected);
assert.deepEqual(parseScore('E5@0:0.25,G5@0.5:0.25'),expected);
// Omitted length defaults to half a beat; chords share a start; bare MIDI numbers are accepted.
assert.deepEqual(parseScore('C4@1'),[{pitch:60,start:1,length:0.5}]);
assert.deepEqual(parseScore('C4@0:1 E4@0:1 G4@0:1'),[{pitch:60,start:0,length:1},{pitch:64,start:0,length:1},{pitch:67,start:0,length:1}]);
assert.deepEqual(parseScore('60@0:0.5'),[{pitch:60,start:0,length:0.5}]);

// Cutoffs reject loudly instead of clipping or flooding the audio bus.
assert.throws(()=>parseScore(''),/empty/i);
assert.deepEqual(parseScore('E5@0'),[{pitch:76,start:0,length:0.5}]);
assert.throws(()=>parseScore('E5'),/Bad note/);
assert.throws(()=>parseScore('E5@x:1'),/Bad note/);
assert.throws(()=>parseScore('E5@0:0'),/positive length/);
assert.throws(()=>parseScore(Array(257).fill('C4@0:0.1').join(',')),/256 notes/);
assert.throws(()=>parseScore('x'.repeat(PIANO_LIMITS.maxScoreChars+1)),/cutoff is 4096/);
// 30 wall-clock seconds: legal exactly at the cap, rejected one beat past it (bpm-aware).
assert.deepEqual(parseScore('C4@0:30',60).length,1);
assert.throws(()=>parseScore('C4@0:31',60),/30 seconds/);
assert.throws(()=>parseScore('C4@0:60.1',120),/30 seconds/);
// Parsed output always satisfies the shared bus validator; out-of-range pitches are refused there.
soundPattern({bpm:120,wave:'sine',notes:parseScore('C2@0 E5@1:2 B6@3:0.25')});
// The piano opts into the longer owner fuse via maxBeats; the shared SITREP default stays 32 beats.
soundPattern({bpm:120,wave:'triangle',maxBeats:PIANO_LIMITS.maxSeconds*PIANO_LIMITS.maxBpm/60,notes:parseScore('C4@0:58')});
assert.throws(()=>soundPattern({bpm:120,wave:'sine',notes:parseScore('C4@0:34')}),/32 beats/);
assert.throws(()=>soundPattern({bpm:120,wave:'sine',notes:parseScore('C1@0:1')}),/C2.B6/);
assert.throws(()=>soundPattern({bpm:29,wave:'sine',notes:parseScore('C4@0:1',30)}),/30.300 BPM|BPM/);

console.log('piano.test.mjs: all assertions passed');
