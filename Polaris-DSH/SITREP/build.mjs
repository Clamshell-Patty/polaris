import fs from 'node:fs';
const dir=import.meta.dirname;
// The optional speech module owns browser audio when present; otherwise a small audio owner stands in.
export const browserParts=dir=>['sounds-browser.js','alerts.js','tool-sounds.js',fs.existsSync(dir+'/voice/client.js')?'voice/client.js':'audio-owner.js','client.js'];
if(process.argv[1]&&fs.realpathSync(process.argv[1])===fs.realpathSync(import.meta.filename)){
  const parts=browserParts(dir).map(file=>fs.readFileSync(dir+'/'+file,'utf8'));
  fs.writeFileSync(dir+'/../client.js',parts.join('\n'));
  console.log('Built SITREP client from its local modules.');
}
