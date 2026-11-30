import fs from 'node:fs';
import {memoryUpdate} from './bridge.mjs';
const input=fs.readFileSync(0,'utf8');
if(input.trim())process.stdout.write(JSON.stringify(memoryUpdate(new Map(),JSON.parse(input))));
