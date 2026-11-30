import {spawn} from 'node:child_process';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {dirname} from 'node:path';
import {randomBytes} from 'node:crypto';

// Windows-user-bound storage shared by the pet and its local DSH extension.
// Secrets travel over child-process pipes, never arguments, logs or source files.
function crypt(bytes,protect){
  if(process.platform!=='win32')throw Error('Automatic pairing requires Windows protected storage.');
  const operation=protect?'Protect':'Unprotect';
  const script=`$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd()); $e=[Text.Encoding]::UTF8.GetBytes('DSH Pet pairing v1'); $r=[Security.Cryptography.ProtectedData]::${operation}($b,$e,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($r))`;
  return new Promise((resolve,reject)=>{
    const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{windowsHide:true,stdio:['pipe','pipe','pipe']});
    let output='',failed=false;
    const timer=setTimeout(()=>{failed=true;child.kill();},10000);
    child.stdout.on('data',part=>{output+=part;if(output.length>32768){failed=true;child.kill();}});
    child.stderr.on('data',()=>{});
    child.stdin.on('error',()=>{});
    child.once('error',()=>{clearTimeout(timer);reject(Error('Windows protected storage is unavailable.'));});
    child.once('close',code=>{clearTimeout(timer);if(code||failed||!output.trim())reject(Error('Unable to access the protected pet pairing key.'));else resolve(Buffer.from(output.trim(),'base64'));});
    child.stdin.end(bytes.toString('base64'));
  });
}
export async function loadPairingKey(file,{create=false}={}){
  let encrypted;
  try{encrypted=await readFile(file);}
  catch(error){
    if(error.code!=='ENOENT'||!create)throw error;
    const key=randomBytes(24).toString('hex');
    encrypted=await crypt(Buffer.from(key),true);
    await mkdir(dirname(file),{recursive:true});
    try{await writeFile(file,encrypted,{flag:'wx',mode:0o600});return key;}
    catch(error){if(error.code!=='EEXIST')throw error;encrypted=await readFile(file);}
  }
  const key=(await crypt(encrypted,false)).toString();
  if(!/^[a-f0-9]{48}$/.test(key))throw Error('The protected pet pairing key is invalid.');
  return key;
}
