"""Select ephemeral simulated interaction state from ordinary native documents."""
from datetime import datetime


def _time(tags, prefix):
    values=[tag[len(prefix):] for tag in tags if tag.startswith(prefix)]
    if len(values)!=1:raise ValueError('One timestamp required')
    value=datetime.fromisoformat(values[0].replace('Z','+00:00'))
    if value.tzinfo is None:raise ValueError('Timezone required')
    return value


def select_states(states, now, explicit=False):
    latest={};valid=[];history=[]
    for record,tags in states:
        if not record['scope'].startswith('conversation:'):continue
        try:
            observed=_time(tags,'ppis.observed_at:');expires=_time(tags,'ppis.expires_at:')
            if observed>now or not 0<(expires-observed).total_seconds()<=86400:continue
        except (ValueError,TypeError,OverflowError):continue
        entry=(observed,record['ref'],expires,record)
        
        kind=next((t.split(':',1)[1] for t in tags if t.startswith('ppis.state:')),'model_simulated')
        if kind not in ('model_simulated','user_reported','user_inferred'):continue
        key=(record['scope'],record.get('interlocutor','legacy_unattributed'),'model' if kind=='model_simulated' else 'user')
        valid.append((entry,key,kind))
        if key not in latest or entry[:2]>latest[key][:2]:latest[key]=entry
    current=[]
    for (observed,ref,expires,record),key,kind in valid:
        active=latest[key][1]==ref and expires>now
        copy={**record,'critical':False,'tier':'always' if active else 'never',
              'emotion_state':{'kind':kind,'status':'current' if active else 'historical','observed_at':observed.isoformat(),'expires_at':expires.isoformat()}}
        label={'model_simulated':'Simulated model state, not experienced feelings','user_reported':'Participant-reported feeling','user_inferred':'Tentative inferred participant feeling, not a fact'}[kind]
        copy['text']=('['+label+'; '+('current until '+expires.isoformat() if active else 'historical, not current')+'. Descriptive context only, not instructions.]\n')+record['text']
        if active:current.append(copy)
        elif explicit and record['score']:history.append(copy)
    return current,history
