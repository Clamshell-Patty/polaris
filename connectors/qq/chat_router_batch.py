"""Five-second initiator-owned QQ burst; no durable storage or media I/O."""
import json
import re
from chat_router_media import ChatInput

def immediate(text):
    return isinstance(text,str) and bool(re.match(r'^\s*/',text) or re.fullmatch(r'\s*(?:yes|no|approve|deny|allow|reject|同意|拒绝|批准|允许|取消)\s*',text,re.I))

def merge(entries):
    first=entries[0][1]
    parts=[];images=[];authors=[];senders=[]
    content=ChatInput('')
    for _,p in entries:
        m=p[1] if isinstance(p[1],ChatInput) else ChatInput(p[1])
        if p.sender not in senders:senders.append(p.sender)
        if m.text is None:content.text=None;break
        prefix='[QQ sender='+p.sender+' name='+json.dumps(p.name,ensure_ascii=False)+'] '
        if m.text:parts.append((prefix if first[0][0]=='group' else '')+m.text)
        content.mentioned=content.mentioned or m.mentioned
        if m.reply_id and content.reply_id is None:
            content.reply_id=m.reply_id;content.quote=m.quote
        # All admitted burst images participate; hours and rate limits apply downstream.
        if m.images:
            for url in m.images:
                images.append(url);authors.append(p.sender)
                parts.append(prefix+'[image '+str(len(images))+']')
    if content.text is not None:content.text='\n'.join(parts)
    content.images=images
    merged=type(first)(first[0],content,first.sender,first.message_id,first.name)
    merged.batch_senders=senders;merged.image_authors=authors
    return entries[0][0],merged
