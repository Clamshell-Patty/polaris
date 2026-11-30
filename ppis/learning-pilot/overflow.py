"""Local metadata-only report; no memory mutation or model call."""
import json
import sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'ppis/memory'))
sys.path.insert(0,str(ROOT))
from runtime import open_owner_store
from recall import Recall, mood_budget, preview_budget, correction_budget, people_budget
from ppis.assembly.assemble import always_overflow, assemble

if __name__=='__main__':
    store=open_owner_store()
    owner='polaris'
    settings=json.loads((ROOT/'.private/cmps/settings.json').read_text(encoding='utf-8-sig'))
    recall=Recall(store,owner)
    recall.semantic=None
    context={'destination':'local','interlocutor':'owner','role':settings.get('role'),'persona':settings.get('persona')}
    context['face_start']=True;context['face_private']=True
    selection=recall.select(context)
    print(json.dumps({'always_overflow':always_overflow(selection,correction_budget=correction_budget()),'lanes':assemble(selection,mood_budget=mood_budget(),preview_budget=preview_budget(),correction_budget=correction_budget(),people_budget=people_budget())['lanes'],'context':'current owner face/role; conversation-start simulation'},ensure_ascii=True,indent=2))
