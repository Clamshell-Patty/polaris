import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const root=path.dirname(fileURLToPath(import.meta.url));
const {services}=await import(new URL('../control/services.mjs',import.meta.url).href);
const require=createRequire(path.join(services(path.join(root,'..')).get('host-dsh').launch.cwd,'package.json'));
const sharp=require('sharp'); // Reuse installed renderer; no additional dependency.
const svg=fs.readFileSync(path.join(root,'../assets/logo/polaris_white.svg'));
const sizes=[16,24,32,48,64,128,256];
const frames=await Promise.all(sizes.map(size=>sharp(svg,{density:384}).resize(size,size).flatten({background:'#000000'}).png().toBuffer()));
const header=Buffer.alloc(6+16*frames.length);
header.writeUInt16LE(1,2);header.writeUInt16LE(frames.length,4);
let offset=header.length;
frames.forEach((png,i)=>{const p=6+16*i;header[p]=header[p+1]=sizes[i]===256?0:sizes[i];header.writeUInt16LE(1,p+4);header.writeUInt16LE(32,p+6);header.writeUInt32LE(png.length,p+8);header.writeUInt32LE(offset,p+12);offset+=png.length;});
fs.writeFileSync(path.join(root,'Polaris.ico'),Buffer.concat([header,...frames]));
fs.writeFileSync(path.join(root,'bin','Polaris-icon-preview.png'),frames.at(-1));
console.log('Created Polaris.ico: '+sizes.join(', '));
