import {TOOL_LABELS,TOOL_FUNCTIONS} from './tool-labels.mjs';
export const DOCUMENT_NAME_LIMIT=48;
function limit(text,max){
 const chars=Array.from(text);if(chars.length<=max)return text;
 let head=chars.slice(0,max-1).join('');const space=head.lastIndexOf(' ');
 if(space>max/2)head=head.slice(0,space);return head.trimEnd()+'…';
}
export function readableName(value){
 if(typeof value!=='string'||value.length>4096)return '';
 let name=value.split(/[\\/]/).pop().replace(/\.(?:md|txt|pdf|docx?|odt|rtf|html?|csv|tsv|xlsx?|pptx?|json|ya?ml|xml|log|png|jpe?g|webp|gif|bmp|svg|wav|mp3|ogg|flac|m4a|ps1|py|m?js|tsx?|cs)$/i,'');
 if(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(name)||/^[a-f\d-]{24,}$/i.test(name)||/[^\s_-]{65,}/u.test(name))return '';
 name=name.replace(/[-_]+/g,' ').replace(/\bwo\b/gi,m=>m===m.toUpperCase()?'W O':'w o').replace(/\s+/g,' ').trim();
 return limit(name,DOCUMENT_NAME_LIMIT);
}
const words={
 en:{use:'I am using',read:'I am reading',image:'I am viewing',edit:'I am editing',write:'I am writing',document:'a document',picture:'an image',more:'more tools'},
 zh:{use:'我正在使用',read:'我正在读取',image:'我正在查看',edit:'我正在编辑',write:'我正在写入',document:'文档',picture:'图片',more:'个其他工具'},
 ja:{use:'使用します：',read:'読みます：',image:'画像を確認します：',edit:'編集します：',write:'書き込みます：',document:'文書',picture:'画像',more:'件のほかのツール'}
};
const actionWords={status:['checking status','检查状态','状態確認'],prepare:['preparing','准备','準備'],send:['sending','发送','送信'],cancel:['cancelling','取消','取消'],list:['listing','列出','一覧'],read:['reading','读取','読取'],write:['writing','写入','書込'],delete:['deleting','删除','削除'],search:['searching','搜索','検索'],get:['retrieving','获取','取得'],create:['creating','创建','作成'],correct:['correcting','修正','修正'],switch:['switching','切换','切替'],reset:['resetting','重置','リセット'],run:['running','运行','実行'],finish:['finishing','结束','終了'],enable:['enabling','启用','有効化'],disable:['disabling','禁用','無効化'],review:['reviewing','审阅','確認'],inspect:['inspecting','检查','確認'],show:['showing settings','显示设置','設定表示'],preview:['previewing','预览','プレビュー'],apply:['applying','应用','適用'],recover:['recovering','恢复','復旧'],rollback:['rolling back','回滚','復元'],restart:['restarting','重启','再起動'],archive:['archiving','归档','保存'],begin:['beginning','开始','開始'],note:['recording a note','记录备注','記録'],plan:['recording a plan','记录计划','計画'],resume:['resuming','继续','再開'],check:['checking','检查','確認'],add:['adding','添加','追加'],edit:['editing','编辑','編集'],pause:['pausing','暂停','一時停止'],complete:['completing','标记完成','完了'],blocked:['reporting a blocker','报告阻碍','障害報告'],set_tier:['setting memory tier','设置记忆层级','記憶階層設定'],set_emotion:['setting emotion','设置情绪','感情設定'],add_restriction:['adding restriction','添加限制','制限追加'],describe:['describing tools','查看工具说明','ツール説明']};
function argumentsOf(call){
 let args=call.arguments;if(typeof args==='string'){try{args=JSON.parse(args);}catch{return {};}}
 return args&&typeof args==='object'&&!Array.isArray(args)?args:{};
}
export function toolReport(call,language='en',setting,describeCommand){
 const w=words[language]||words.en,args=argumentsOf(call),name=String(call.name||'tool');
 const fileTools={read:'read',read_file:'read',read_image:'image',view_image:'image',edit:'edit',write:'write'};
 const file=Object.hasOwn(fileTools,name)?readableName(args.file_path??args.path):name==='tts_generate_file'?readableName(args.outputPath):'';
 if(setting?.text){
  const label=Object.hasOwn(TOOL_LABELS,name)?TOOL_LABELS[name]:readableName(name)||'tool',fn=toolReport(call,language,{showFileName:setting.showFileName},describeCommand).split(' — ').slice(1).join(' — ');
  let text=setting.text.replace(/\{(tool|file|function)\}/g,(_m,key)=>({tool:label,file:setting.showFileName===false?'':file,function:fn})[key]);
  if(setting.showFileName!==false&&file&&!setting.text.includes('{file}'))text+=' — '+file;
  return text.replace(/\s+/gu,' ').trim()||toolReport(call,language,{showFileName:setting.showFileName},describeCommand);
 }
 if(Object.hasOwn(fileTools,name)){const kind=fileTools[name];return w[kind]+' '+((setting?.showFileName===false?'':file)||w[kind==='image'?'picture':'document']);}
 if(name==='pwsh'&&describeCommand){const detail=describeCommand(args.command,language);if(detail)return w.use+' '+detail;}
 const label=Object.hasOwn(TOOL_LABELS,name)?TOOL_LABELS[name]:limit(name.replace(/^mcp__[^_]+__/,'').replace(/_+/g,' ').replace(/[^\p{L}\p{N} .-]/gu,'').trim()||'tool',48);
 let detail='';
 if(name==='skill')detail=readableName(args.name);
 else if(name==='tts_generate_file')detail=setting?.showFileName===false?'':file;
 else if(name==='web_fetch'){try{const u=new URL(args.url);if(['http:','https:'].includes(u.protocol))detail=limit(u.hostname,48);}catch{}}
 else if(name==='working_directory')detail=args.cd?({en:'change directory',zh:'切换目录',ja:'ディレクトリ変更'}[language]||'change directory'):'';
 else{const spec=Object.hasOwn(TOOL_FUNCTIONS,name)?TOOL_FUNCTIONS[name]:null;if(spec&&spec.values.includes(args[spec.field])){const action=args[spec.field];detail=actionWords[action]?.[{en:0,zh:1,ja:2}[language]??0]||action.replaceAll('_',' ').replaceAll('-',' ');}}
 return w.use+' '+label+(detail?' — '+detail:'');
}
export function shortLine(text,max){
 const line=text.replace(/^\s*SITREP:\s*/i,'').replace(/\s+/gu,' ').trim();
 const sentence=line.match(/^.*?(?:[。！？]|[.!?](?:\s|$))/u)?.[0]?.trim()||line;
 const chars=Array.from(sentence);return chars.length>max?chars.slice(0,max-1).join('')+'…':sentence;
}
export function report(batch,language,max,mode='auto',settings=[],hiddenTools=[],describeCommand){
 const settingFor=call=>settings.find(t=>t.name===call.name);
 const calls=batch.calls.filter(c=>!hiddenTools.includes(c.name)&&settingFor(c)?.enabled!==false);
 if(!calls.length)return null;
 const publicText=batch.content.filter(b=>b.type==='text').map(b=>b.text||'').join(' ').trim();
 const suitable=publicText&&publicText.length<=max*2&&!/[`{}]|https?:\/\//u.test(publicText)&&
   (language==='ja'?/[ぁ-んァ-ン]/u.test(publicText):language==='zh'?/[\u3400-\u9fff]/u.test(publicText):/[a-z]/i.test(publicText));
 if(mode==='auto'&&suitable&&calls.length===batch.calls.length&&!calls.some(c=>{const s=settingFor(c);return s?.text||s?.showFileName===false;}))return {text:shortLine(publicText,max),status:'public'};
 const lines=[...new Set(calls.map(c=>toolReport(c,language,settingFor(c),describeCommand)))];
 let text=lines.join('； ');
 if(Array.from(text).length>max&&lines.length>1){const suffix='； +'+(lines.length-1)+' '+(words[language]||words.en).more;text=limit(lines[0],Math.max(1,max-Array.from(suffix).length))+suffix;}
 return {text:limit(text,max),status:'template'};
}
