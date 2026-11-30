const dmModel='/musical_chairs';
const dmUsage=dmModel+' [来源 模型]：查看或切换本私聊的模型；也可按提示用序号选择。';

export function installPrivateCommands(bridge, owner, {COMMANDS,helpText,tryHandleCommand}) {
  const original=bridge.tryHandleCommand.bind(bridge);
  bridge.tryHandleCommand=async(chatId,text,userId,nickname)=>{
    const [command,...args]=text.replace(/^@\d+\s*/, '').trim().split(/\s+/);
    if(chatId!=='private:'+owner || String(userId)!==owner ||
        ![dmModel,'/help','/model'].includes(command.toLowerCase())) {
      return original(chatId,text,userId,nickname);
    }
    const context=bridge.commandCtx;
    if(!context.isAdmin(userId))return original(chatId,text,userId,nickname);
    const reply=async message=>{await context.sendToChat(chatId,message);return true;};
    if(command.toLowerCase()==='/help'){
      const native=helpText().split('\n').filter(line=>!line.startsWith('/model '));
      const aliases=COMMANDS.filter(row=>row.name!=='model' && row.aliases?.length)
        .map(row=>'/'+row.name+' → '+row.aliases.map(alias=>'/'+alias).join('、'));
      return reply([...native,...aliases,'','▍私聊模型',dmUsage,
        '▍群聊路由器','私聊发 /router help 查看路由命令及其群聊别名。群内 @ 机器人发 '+dmModel+' 只操作该群的会话。'].join('\n'));
    }
    if(command.toLowerCase()==='/model' || args.some(value=>value.startsWith('--')) ||
        !(args.length===0 || (args.length===1 && /^\d+$/.test(args[0])) || args.length===2))return reply(dmUsage);
    try{
      const chat=await bridge.ensureChat(chatId,nickname);
      if(args.length && (chat.busy || chat.agent.status==='running'))return reply('请等当前回复结束后再切换模型。');
      if(args.length===2){
        const [provider,model]=args;
        const catalog=context.llmCatalog;
        if(!catalog.listProviders().some(p=>p.id===provider) || !(await catalog.listModels(provider)).some(m=>m.id===model)){
          return reply('找不到该来源和模型。请发 '+dmModel+' 查看可选模型。');
        }
        chat.agent.model.select({provider,model});
        const selected=chat.agent.model.current();
        if(selected.provider!==provider || selected.model!==model)throw Error('Selection not applied');
        return reply('已切换当前私聊模型：'+provider+'/'+model+'（下一轮生效）。');
      }
      if(args.length && context.pendingSelection(chatId)?.kind!=='model')return reply(dmUsage);
      // Keep the installed two-step numeric picker and its expiration rules.
      // Rewrite its command hints only, leaving catalog IDs untouched.
      return await tryHandleCommand({...context,sendToChat:(id,message)=>
        context.sendToChat(id,message.replace(/(^|[\s：；])\/model(?=[\s，。；]|$)/gu,(_,prefix)=>prefix+dmModel))},
        chatId,['/model',...args].join(' '),userId,nickname);
    }catch{
      return reply('读取或切换私聊模型失败。请发 '+dmModel+' 重试。');
    }
  };
}
