import path from 'node:path';
import {trustView,refreshTrust,changeTrust} from '../Polaris-DSH/PPIS/trust.mjs';
import {scoreFolder} from '../ppis/learning-pilot/draft-score.mjs';
export function trustPageData(root){
 refreshTrust(root);const view=trustView(root),drafts=scoreFolder(path.join(root,'.private/learning-pilot/drafts'));
 return {...view,areas:view.areas.map(row=>({...row,drafts:drafts.byArea.find(d=>d.area===row.area)??{used:0,edited:0,rejected:0,pending:0,usedUnchangedRate:null}}))};
}
export function trustPageAction(root,value){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['action','revision','area','level','id'].includes(k)))throw Error('Invalid trust request');
 changeTrust(root,value);return trustPageData(root);
}
