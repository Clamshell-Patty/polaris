import assert from 'node:assert/strict';
import {speech,connectSpeech} from './speech.mjs';
for(const url of ['https://example.com/?token=x','http://127.0.0.1:3091/?token=x','http://127.0.0.1:3080/other?token=x','http://user:pass@127.0.0.1:3080/?token=x','http://127.0.0.1:3080/?token=x&extra=y'])await assert.rejects(connectSpeech(url),/local DSH/);
await assert.rejects(speech('state'),/Waiting for DSH/);
await assert.rejects(speech('connect'),/Unsupported/);
console.log('PASS local authentication boundary and browser manual-login rejection');
