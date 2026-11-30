"""Owner metadata only. Eligibility never authorizes a transmission."""
def cloud_policy(tags):
    values=[t[11:] for t in tags if t.startswith('ppis.cloud:')]
    return 'eligible' if values==['eligible'] else 'local_only'

def preview_cloud_policy(changes, reader, args):
    policy=args['policy']
    if policy not in ('local_only','eligible'):raise ValueError('Invalid eligibility')
    revision,content=reader.read(args['slug'])
    if not content or revision!=args['revision']:raise ValueError('Memory changed; read again')
    section=next((s for s in content.get('sections',[]) if s['sid']==args['sid']),None)
    if not section:raise ValueError('Section missing')
    tags=[t for t in section.get('tags',[]) if not t.startswith('ppis.cloud:')]
    tags.append('ppis.cloud:'+policy)
    return changes.preview(args['slug'],{'op':'set_tags','sid':args['sid'],'tags':tags,
        'reason':'Owner changed cloud eligibility metadata; no transmission authorized'},expected_revision=revision)
