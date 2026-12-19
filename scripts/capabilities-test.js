import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile,access } from 'node:fs/promises';
import { capabilityTotals,capabilities,reviewStates,supportReport,selectChecks,auditVersion,capabilityGroups } from '../src/core/studio-capabilities.js';
import { validateAutomationRequest } from '../src/core/studio-automation.js';
import { collection } from './forge-collection.js';

test('scope inventory covers all reference positions without collapsing duplicates or inflating support',async()=>{
  assert.equal(JSON.parse(await readFile('package.json','utf8')).version,auditVersion);
  assert.deepEqual(capabilityGroups.map(g=>g.count),[42,23,13,15,44,27,20,12,16,27,13,24,15,14,12,17,11]);
  assert.equal(new Set(capabilities.map(t=>t.id)).size,345);
  assert.deepEqual(capabilityTotals(),{V:86,C:13,P:91,A:6,N:133,D:16});
  assert.deepEqual(selectChecks('cloud shadow').map(t=>[t.id,t.state]),[['SH12','V'],['SK12','V']]);
});
test('code anchors and review materials are real; gaps never return fake evidence',async()=>{
  const cache=new Map();
  for(const item of capabilities){
    const {id,file,symbol,state,proof,detail}=item;
    assert(Object.hasOwn(reviewStates,state)&&detail.length>7,id);
    if(!cache.has(file))cache.set(file,await readFile(file,'utf8'));
    assert(cache.get(file).includes(symbol),id+' : '+file+' # '+symbol);
    if(state==='N')assert.equal(proof,null);
    else if(proof.startsWith('示范工程 '))assert(collection[Number(proof.slice(-2))-1],id);
    else await access(proof);
  }
});
test('terminology search separates approximations, read-only GLB support and unavailable features',()=>{
  for(const [search,level] of [['SSGI','P'],['RT03','P'],['RT04','P'],['GE14','V'],['SK06','V'],['SK07','V'],['CA05','V'],['ssao','V'],['Pcss','V'],['DLSS','N'],['LT06','V'],['LT10','P'],['Lumen','N'],['xess','N'],['nanite','N'],['ddgi','N'],
    ['clearcoat','A'],['WA03','P'],['WA05','V'],['fresnel','V'],['Hardware Ray Tracing','N'],['PBR (physical shading)','V'],['AN16','V'],['AN13','V'],['retarget','V'],['AN02','P'],['SH06','V'],['HRTF','N'],['GI','']]){
    const r=supportReport(search);
    if(level)assert(r.matches&&r.results.every(row=>row.state===level),search);
  }
  for(const [tag,level] of [['kelvin','V'],['bent normal','V'],['rayleigh','V'],['mie','P'],['moss','P'],['csm','P'],['sky occlusion','V'],['taa','P'],['temporal reprojection','P'],['AA02','N']]){
    const found=selectChecks(tag);
    assert(found.length&&found.every(v=>v.state===level),tag);
  }
  assert.equal(selectChecks('地形雕刻')[0].state,'V');
  assert.equal(selectChecks('积雪').find(c=>c.label==='积雪').state,'P');
  assert.equal(supportReport('Lumen').matches,1);
  assert.equal(supportReport('全局光照').matches,supportReport('GI').matches);
  assert(!selectChecks('gi').some(t=>t.state==='V'));
  assert.deepEqual(selectChecks('','RT','V'),[]);
  assert.equal(supportReport('absent-tag-123').matches,0);
  assert.equal(supportReport('＊'.normalize('NFKC')).matches,345);
  assert.equal(supportReport('SH06').results[0].id,'SH06');
});
test('support queries remain read-only, bounded and opt-in',()=>{
  validateAutomationRequest('scene_catalog',{});
  validateAutomationRequest('scene_catalog',{support:'SSAO'});
  assert.throws(()=>validateAutomationRequest('scene_catalog',{support:12}));
  assert.throws(()=>validateAutomationRequest('scene_catalog',{support:'x'.repeat(129)}));
  assert.throws(()=>validateAutomationRequest('scene_catalog',{support:'x',project:'ignored'}));
  assert.throws(()=>supportReport('y'.repeat(130)));
  assert.deepEqual(selectChecks('prototype'),[]);
});
