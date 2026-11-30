def public_place(context):
    if not isinstance(context, dict):
        return True
    if context.get('source_platform') == 'qq' or any(context.get(k) for k in ('qq_chat','qq_sender','qq_kind','qq_owner')):
        return True
    if str(context.get('conversation','')).startswith(('qq:','onebot-')):
        return True
    return context.get('place') == 'public'
