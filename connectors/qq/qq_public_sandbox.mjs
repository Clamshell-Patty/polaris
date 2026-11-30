import {pathToFileURL,fileURLToPath} from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';

const polarisRoot=process.env.POLARIS_ROOT||path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const {services}=await import(pathToFileURL(path.join(polarisRoot,'control/services.mjs')));
const routerLaunch=services(polarisRoot).get('qq-router').launch;
if(!path.isAbsolute(routerLaunch.dataRoot)||!fs.statSync(routerLaunch.dataRoot).isDirectory()||!path.isAbsolute(routerLaunch.python)||!fs.statSync(routerLaunch.python).isFile())throw Error('QQ_PATH_CONFIGURATION_UNAVAILABLE');
const PYTHON=routerLaunch.python;
const memberNotice = JSON.parse(fs.readFileSync(new URL('./qq_member_notice.json', import.meta.url), 'utf8'));
const noticeHeader = new RegExp(memberNotice.header, 'iu');

// Closed-purpose operations only. This module never executes model-supplied code.
export function publicPath(root, relative, writing = false) {
  if (typeof relative !== 'string' || relative.length > 240 || !/^(texts|images|skills)(\/[\p{L}\p{N}_ .()-]+)+$/u.test(relative)
      || relative.split('/').some(p => p === '.' || p === '..' || /[. ]$/.test(p) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(p))) throw Error('PUBLIC_PATH_REQUIRED');
  const base = path.resolve(root);
  if (fs.realpathSync.native(base).toLowerCase() !== base.toLowerCase()) throw Error('PUBLIC_ROOT_REDIRECTED');
  let file = base;
  const parts = relative.split('/');
  for (let i = 0; i < parts.length; i++) {
    file = path.join(file, parts[i]);
    if (!fs.existsSync(file)) {
      if (writing && i === parts.length - 1) continue;
      throw Error('PUBLIC_FILE_MISSING');
    }
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink() || fs.realpathSync.native(file).toLowerCase() !== file.toLowerCase()
        || (i < parts.length - 1 ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)) throw Error('PUBLIC_LINK_BLOCKED');
  }
  return file;
}
export function readPublic(root, relative, image = false) {
  if (!(image ? /^images\/.+\.(jpg|jpeg|png|webp)$/i : /^(texts|skills)\/.+\.(md|txt|json)$/i).test(relative)) throw Error('PUBLIC_FILE_KIND_BLOCKED');
  const file = publicPath(root, relative), stat = fs.statSync(file);
  if (stat.size > (image ? 2*1024*1024 : 65536)) throw Error('PUBLIC_FILE_TOO_LARGE');
  const data = fs.readFileSync(file);
  if (image && !data.subarray(0,3).equals(Buffer.from([255,216,255]))
      && !data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
      && !(data.subarray(0,4).toString()==='RIFF' && data.subarray(8,12).toString()==='WEBP')) throw Error('PUBLIC_IMAGE_REQUIRED');
  return image ? data : data.toString('utf8');
}
function groupImageDirectory(group) {
  return 'images/' + createHash('sha256').update('qq-group:' + group).digest('hex');
}

export function isGroupImagePath(group,relative) {
  const prefix=groupImageDirectory(group)+'/';
  return typeof relative==='string' && relative.startsWith(prefix) && /^[0-9a-f-]{36}\/image\.jpg$/.test(relative.slice(prefix.length));
}

export function readGroupImage(root, group, relative) {
  if (!isGroupImagePath(group,relative)) throw Error('Use a picture saved from this group with save_image.');
  return readPublic(root, relative, true);
}

export function saveGroupImage(root, group, data) {
  if (data.length > 2*1024*1024 || !data.subarray(0,3).equals(Buffer.from([255,216,255]))) throw Error('PUBLIC_IMAGE_INVALID');
  const directory = groupImageDirectory(group);
  publicPath(root, 'images/probe.jpg', true);
  // Validate every existing parent before writing, including on a repeat save.
  const parent = path.join(root, directory);
  if (!fs.existsSync(parent)) fs.mkdirSync(parent);
  publicPath(root, directory + '/probe.jpg', true);
  const relative = directory + '/' + randomUUID() + '/image.jpg';
  fs.mkdirSync(path.join(root,path.dirname(relative)));
  fs.writeFileSync(publicPath(root,relative,true), data, {flag:'wx'});
  return relative;
}

export function writePublic(root, relative, text) {
  if (!/^texts\/[\p{L}\p{N}_ .()-]+\.(md|txt|json)$/u.test(relative) || typeof text !== 'string' || Buffer.byteLength(text)>65536) throw Error('PUBLIC_TEXT_REQUIRED: use path texts/note.md (or texts/name.txt, texts/name.json) and text up to 64 KiB. The texts/ prefix is required; no other folder or nested folder is writable.');
  const file = publicPath(root, relative, true);
  // Existing links were rejected above; no model operation can create links.
  fs.writeFileSync(file, text, {encoding:'utf8',flag:fs.existsSync(file)?'w':'wx'});
  return {saved:relative,bytes:Buffer.byteLength(text)};
}
export function listPublic(root) {
  publicPath(root,'texts/probe.txt',true);
  publicPath(root,'images/probe.jpg',true);
  publicPath(root,'skills/probe.md',true);
  const files=[];
  function walk(dir,depth=0) {
    if(depth>4 || files.length>=200)return;
    for(const item of fs.readdirSync(path.join(root,dir),{withFileTypes:true})) {
      const relative=dir+'/'+item.name;
      if(item.isSymbolicLink())continue;
      if(item.isDirectory()) { const full=path.join(root,relative);if(fs.realpathSync.native(full).toLowerCase()===full.toLowerCase())walk(relative,depth+1); }
      else if(item.isFile()) {try{publicPath(root,relative);files.push(relative);}catch{}}
      if(files.length>=200)break;
    }
  }
  for(const dir of ['texts','images','skills'])walk(dir);
  return files;
}
export function fetchNormalizedImage(root,url) {
  return new Promise((resolve,reject)=>{
    const child=spawn(PYTHON,['-B',fileURLToPath(new URL('./qq_public_image.py',import.meta.url))],{cwd:root,windowsHide:true,stdio:['pipe','pipe','ignore']});
    let output='',done=false;
    const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);error?reject(Error('PUBLIC_IMAGE_LOAD_FAILED')):resolve(value);};
    const timer=setTimeout(()=>{child.kill();finish(true);},90000);
    child.on('error',()=>finish(true));child.stdin.on('error',()=>finish(true));
    child.stdout.on('data',data=>{output+=data;if(output.length>3*1024*1024){child.kill();finish(true);}});
    child.on('close',code=>{try{const value=JSON.parse(output);finish(code!==0||value.ok!==true,value.data);}catch{finish(true);}});
    child.stdin.end(JSON.stringify({url}));
  });
}
export function publicTool({root,publicRoot,authorize,history,send,attachment,memory,normalizeImage=fetchNormalizedImage}) {
  return {
    name:'qq_public',description:'Public QQ group tools, no approval needed. Current-group history/send only. remember saves public memory; revise or forget needs the exact ref and revision. Files are public. list shows only THIS TURN incoming image handles and saved files. To save a previously sent image, call history to obtain a fresh history image handle, then save_image. Never reuse an incoming handle from another turn. save_image accepts an incoming/history image handle; history images are bounded and normalized before saving. read_skill returns say-human and its public voice reference. No shell, arbitrary URL, private files or other chats.',
    parameters:{action:{type:'string',required:true,enum:['list','read_text','write_text','read_skill','read_image','history','save_image','send_text','send_image','remember','revise','forget']},path:{type:'string',description:'write_text requires texts/<filename>.txt, .md or .json, for example texts/note.md. No nested folders. For reads/send_image, copy the exact path returned by list/save_image. save_image and read_skill do not use path.'},text:{type:'string',description:'Text to write or send; remember and revise use up to 300 characters.'},ref:{type:'string',description:'Exact public memory reference for revise or forget.'},revision:{type:'string',description:'Exact current revision for revise or forget.'},image:{type:'string',description:'For save_image: copy an exact handle from this turn list or history result. If list has no images, call history(count:20) and select the requested sender image. Previous-turn incoming handles expire; never invent a handle.'},count:{type:'number'}},
    output:{schema:{type:'json'},render:(_args,value)=>value.attachment?[{type:'image',attachment:value.attachment}]:[{type:'text',text:JSON.stringify(value)}]},
    isConcurrencySafe:()=>false,
    async execute(args,exec) {
      const {group,g}=authorize(exec);
      const check=()=>{if(authorize(exec).g!==g)throw Error('PUBLIC_TURN_REVOKED');};
      if(Object.keys(args).some(k=>!['action','path','text','image','count','ref','revision'].includes(k)))throw Error('PUBLIC_ARGUMENT_BLOCKED');
      if(['remember','revise','forget'].includes(args.action)){
        if(!memory||Object.keys(args).some(k=>!['action','text','ref','revision'].includes(k)))throw Error('PUBLIC_ARGUMENT_BLOCKED');
        const result=await memory(group,args,exec.signal);check();return result;
      }
      g.publicImages??=new Map((g.imageInputs??[]).map((v,i)=>['incoming:'+(i+1),{data:v.data}]));
      if(args.action==='list')return {files:listPublic(publicRoot),images:[...g.publicImages.keys()],writeTextExample:{action:'write_text',path:'texts/note.md',text:'A short public note.'}};
      if(args.action==='read_text')return {text:readPublic(publicRoot,args.path)};
      if(args.action==='write_text')return writePublic(publicRoot,args.path,args.text);
      if(args.action==='read_skill')return {reference:readPublic(publicRoot,'skills/say-human/VOICE_REFERENCE.md'),skill:readPublic(publicRoot,'skills/say-human/SKILL.md')};
      if(args.action==='read_image')return {attachment:await attachment(readPublic(publicRoot,args.path,true))};
      if(args.action==='history') {
        const count=args.count??10;if(!Number.isInteger(count)||count<1||count>20)throw Error('PUBLIC_HISTORY_LIMIT');
        const result=await history(group,count);check();
        const messages=result?.messages??result?.data?.messages;
        if(!Array.isArray(messages))throw Error('PUBLIC_HISTORY_UNAVAILABLE');
        return {messages:messages.slice(-count).map(m=>{
          if(String(m.group_id)!==group||m.message_type!=='group'||!Array.isArray(m.message))throw Error('PUBLIC_CHAT_MISMATCH');
          const sender=String(m.user_id??m.sender?.user_id??'');
          const text=m.message.filter(s=>s.type==='text').map(s=>String(s.data?.text??'')).join('').slice(0,3000);
          if (noticeHeader.test(text.normalize('NFKC').trimStart())) return {sender,text:memberNotice.summary,images:[]};
          const images=[];
          for(const seg of m.message.slice(0,128))if(seg.type==='image'&&typeof seg.data?.url==='string'&&g.publicImages.size<42) {
            const handle='history:'+randomUUID();g.publicImages.set(handle,{url:seg.data.url});images.push(handle);
          }
          return {sender,text,images};
        })};
      }
      if(args.action==='save_image') {
        if((g.publicSaved??0)>=8)throw Error('PUBLIC_SAVE_LIMIT');
        const image=g.publicImages.get(args.image);if(!image)throw Error('PUBLIC_IMAGE_HANDLE_REQUIRED: this handle is missing or expired. Call history(count:20) for an image sent in a previous turn, then save_image with the exact returned history handle. list only contains current-turn images.');
        const data=image.data??Buffer.from(await normalizeImage(root,image.url),'base64');check();
        const relative=saveGroupImage(publicRoot,group,data);
        g.publicSaved=(g.publicSaved??0)+1;
        return {saved:relative};
      }
      let segments;
      if(args.action==='send_text') {
        if(typeof args.text!=='string'||!args.text.trim()||args.text.length>6000)throw Error('PUBLIC_TEXT_REQUIRED');
        segments=[{type:'text',data:{text:args.text}}];
      } else if(args.action==='send_image')segments=[{type:'image',data:{file:'base64://'+readPublic(publicRoot,args.path,true).toString('base64')}}];
      else throw Error('PUBLIC_ACTION_INVALID');
      check();const messageId=await send(group,segments,exec);check();return {messageId:messageId??null};
    }
  };
}
