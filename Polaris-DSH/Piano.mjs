import {versions} from './versions.mjs';
import {appendPluginRecord} from '@deepseek-ai/dsh-session';
import {defineTool} from '@deepseek-ai/dsh-tools';
import {soundPattern} from './SITREP/sounds.mjs';
import {parseScore,PIANO_LIMITS} from './SITREP/piano-score.mjs';
export const name='Piano';
export const VERSION=versions.piano;
// Decorative performance tool: appends one plugin:polaris/tool-sound record with an inline
// pattern. The existing SITREP browser consumer synthesizes it live in the designated audio
// window; no library writes, no HTTP round-trips, no persistence. Audibility is gated by the
// same preferences/SITREP switches as tool cues. Subagent sessions are never watched by design.
export function installPiano(ctx){
  ctx.tools.register(defineTool({name:'piano',
    description:`Play a chiptune phrase through the SITREP browser sound bus: the designated DSH audio window synthesizes it live with WebAudio oscillators. score: notes separated by spaces or commas as NOTE@START[:LENGTH] in beats — note names (E5, F#4, Bb2) or MIDI numbers 36-95; omitting LENGTH means half a beat. Notes sharing a start form chords. Optional wave (sine/triangle/square/sawtooth, default sine) and bpm (30-300, default 120). Cutoffs: at most ${PIANO_LIMITS.maxNotes} notes and ${PIANO_LIMITS.maxSeconds} seconds total (owner-set fuse against runaway scores, not a SITREP spec); oversized scores are rejected loudly, never silently clipped. Returns immediately with an emitted status; silence means the designated window is not open. Decorative self-expression for milestones and moods — never a substitute for a text reply.`,
    parameters:{score:{type:'string',required:true,description:`Notes like "E5@0:0.25 G5@0.5:0.25 C6@1:1". Cutoff: ${PIANO_LIMITS.maxNotes} notes and ${PIANO_LIMITS.maxScoreChars} characters.`},wave:{type:'string',enum:['sine','triangle','square','sawtooth'],description:'Timbre; default sine.'},bpm:{type:'integer',description:`Tempo ${PIANO_LIMITS.minBpm}-${PIANO_LIMITS.maxBpm}; default 120.`}},
    presentCall:()=>({card:'generic',kind:'execute',title:'Piano · play a phrase'}),
    output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},
    timeoutMs:5000,
    isConcurrencySafe:()=>true,
    async execute(args,exec){
      exec.signal.throwIfAborted();
      const session=exec.agent?.session;
      if(!session)throw Error('The piano needs a chat session to play in.');
      const bpm=args.bpm??120,wave=args.wave??'sine';
      const pattern=soundPattern({bpm,wave,maxBeats:PIANO_LIMITS.maxSeconds*PIANO_LIMITS.maxBpm/60,notes:parseScore(args.score,bpm)});
      exec.signal.throwIfAborted();
      appendPluginRecord(session,'plugin:polaris/tool-sound',{callId:exec.callId,tool:'piano',play:{kind:'pattern',pattern}});
      const seconds=Math.max(...pattern.notes.map(n=>n.start+n.length))*60/bpm;
      return JSON.stringify({status:'emitted',notes:pattern.notes.length,seconds:Math.round(seconds*100)/100,wave,bpm,note:'Plays in the designated audio window; silence means that window is not open.'});
    }
  }));
}
