import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

const same = (a, b) => Boolean(a && b && a.provider === b.provider && a.model === b.model);
const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 1024 && !/[\s\p{Cc}]/u.test(id);
const settingsFile = root => path.join(root, 'config', 'chat-router', 'review-model.local.json');

function settings(value) {
  if (!value || !Object.hasOwn(value, 'override') || typeof value.serverOrigin !== 'string') throw Error('Invalid review settings.');
  const route = value.override;
  if (route !== null && (!validId(route?.provider) || !validId(route?.model))) throw Error('Invalid reviewer model.');
  let serverOrigin = '';
  if (value.serverOrigin) {
    const url = new URL(value.serverOrigin);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
      throw Error('Enter the inference server address without credentials.');
    serverOrigin = url.origin;
  }
  return {override: route && {provider:route.provider, model:route.model}, serverOrigin};
}

export function readReviewSettings(root) {
  try { return settings(JSON.parse(fs.readFileSync(settingsFile(root), 'utf8'))); }
  catch (error) { if (error.code === 'ENOENT') return {override:null, serverOrigin:''}; throw error; }
}

export async function reviewSettings(root, llm, input) {
  if (input !== undefined) {
    const next = settings(input), route = next.override;
    if (route && (!llm.listProviders().some(p => p.id === route.provider) ||
        !(await llm.listModels(route.provider)).some(m => m.id === route.model))) throw Error('Reviewer model unavailable.');
    const file = settingsFile(root), tmp = file + '.' + randomUUID() + '.tmp';
    try {
      fs.writeFileSync(tmp, JSON.stringify(next) + '\n', {flag:'wx', mode:0o600});
      fs.renameSync(tmp, file);
    } finally { fs.rmSync(tmp, {force:true}); }
    return next;
  }
  const providers = await Promise.all(llm.listProviders().map(async p => {
    try { return (await llm.listModels(p.id)).map(m => ({provider:p.id, model:m.id, label:(p.name || p.id)+' / '+(m.name || m.id)})); }
    catch { return []; }
  }));
  return {...readReviewSettings(root), models:providers.flat()};
}

function endpoint(llm, route) {
  const adapter = llm.registration(route.provider).adapter;
  const snapshot = adapter.current();
  const model = adapter.modelOf(snapshot, route.provider, route.model);
  const url = new URL(model.baseUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw Error('Invalid model endpoint.');
  return {adapter, snapshot, model, url};
}

export function replyRoute(llm, call) {
  const {provider, model} = call;
  if (!validId(provider) || !validId(model)) throw Error('Reply model unavailable.');
  return {provider, model, endpoint:endpoint(llm, {provider,model}).url.href};
}

function local(url, prefs) {
  return ['localhost','127.0.0.1','[::1]'].includes(url.hostname) || url.origin === prefs.serverOrigin;
}

export function chooseReviewer(llm, author, prefs) {
  if (prefs.override && !same(author, prefs.override)) {
    const selected = endpoint(llm, prefs.override);
    if (local(selected.url, prefs)) return {...prefs.override, endpoint:selected.url.href, local:true};
  }
  // A direct Strata reply uses its original local adapter when the override cannot apply.
  if (author.direct) return null;
  const current = endpoint(llm, author);
  if (current.url.href !== author.endpoint) throw Error('Reply endpoint changed.');
  return {...author, local:local(current.url, prefs)};
}

export async function judgeDraft(ctx, route, messages, sessionId, authorize, signal, diagnostic = {}) {
  const {adapter, snapshot, model, url} = endpoint(ctx.llm, route);
  if (url.href !== route.endpoint) throw Error('Reviewer endpoint changed.');
  Object.assign(diagnostic, {provider:route.provider, model:route.model});
  let text = '';
  if (route.local && model.api === 'openai-completions') {
    // Use the resolved local endpoint. The public reviewer has no session history or tools.
    const key = await adapter.config.resolveApiKey(route.provider, adapter.profileOf(snapshot, route.provider));
    signal.throwIfAborted();
    if (endpoint(ctx.llm,route).url.href !== route.endpoint) throw Error('Reviewer endpoint changed.');
    diagnostic.limit = 256;
    const res = await fetch(url.href.replace(/\/$/,'')+'/chat/completions', {
      method:'POST', redirect:'error', signal,
      headers:{'content-type':'application/json', ...(key ? {Authorization:'Bearer '+key} : {})},
      body:JSON.stringify({model:model.id, messages, stream:false, tools:[], tool_choice:'none',
        ...(route.provider==='strata-local'?{strata_mcp:false, reasoning_effort:'none'}:{}), max_tokens:256, temperature:0})
    });
    diagnostic.http = res.status;
    if (!res.ok) throw Error('Local reviewer unavailable.');
    const response = await res.json();
    const choice = response.choices?.[0];
    if (Number.isSafeInteger(response.usage?.completion_tokens)) diagnostic.tokens = response.usage.completion_tokens;
    diagnostic.finish = ['stop','length','tool_calls','content_filter'].includes(choice?.finish_reason) ? choice.finish_reason : 'other';
    if (choice?.finish_reason !== 'stop' || choice.message?.tool_calls?.length) throw Error('Incomplete review.');
    text = choice.message.content;
  } else {
    diagnostic.limit = 512;
    const blocks = [];
    const content = messages[1].content;
    for (const part of typeof content === 'string' ? [{type:'text', text:content}] : content) {
      if (part.type === 'text') blocks.push({type:'text', text:part.text});
      else {
        const image = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(part.image_url?.url);
        if (!image) throw Error('Unsupported review image.');
        const attachment = await ctx.get('attachments').saveImage({data:Buffer.from(image[2],'base64'), mediaType:image[1], name:'review-image'});
        blocks.push({type:'image', attachment});
      }
    }
    const call = {provider:route.provider, model:route.model, system:messages[0].content,
      messages:[{role:'user',content:blocks}], tools:[], maxTokens:512, signal, ...(sessionId ? {sessionId} : {})};
    signal.throwIfAborted();
    if (endpoint(ctx.llm,route).url.href !== route.endpoint) throw Error('Reviewer endpoint changed.');
    authorize(call);
    let finish;
    // A separate local inference server need not have the writer's DSH session.
    // Use its registered local adapter for native protocols other than Chat Completions.
    const stream = route.local ? adapter.stream(call) : ctx.llm.stream(call);
    for await (const chunk of stream) {
      if (chunk.type === 'text-delta') text += chunk.text;
      if (chunk.type === 'finish') finish = chunk.reason?.kind;
      if (text.length > 1024 || chunk.type === 'error') throw Error('Invalid review.');
    }
    diagnostic.finish = ['stop','length','tool_calls','content_filter'].includes(finish) ? finish : 'other';
    if (finish !== 'stop') throw Error('Incomplete review.');
  }
  const result = JSON.parse(text);
  if (Object.keys(result).length !== 1 || typeof result.safe !== 'boolean') throw Error('Invalid review verdict.');
  return result.safe;
}
