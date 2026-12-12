import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';

function read(stage){
  const [header,...lines]=readFileSync(new URL(stage+'.csv',import.meta.url),'utf8').trim().split(/\r?\n/);
  const keys=header.split(',');
  return lines.map(line=>Object.fromEntries(line.split(',').map((x,i)=>[keys[i],x])));
}
export function records(stage){
  const raw=read(stage);
  if(stage!=='selected')return raw;
  // Keep the redundant runs for inspection only. Both selection and
  // reporting use the three replacements with rotated starting slots.
  const b=read('timing'),extra=read('supplement');
  const replaced=new Set(extra.map(r=>r.seed));
  assert.equal(replaced.size,3);
  assert.equal(extra.length,18);
  const result=raw.map((r,i)=>{
    for(const k of ['seed','slot','start','map','id'])assert.equal(r[k],b[i][k]);
    assert.equal(r.trajectory===b[i].trajectory,replaced.has(r.seed));
    if(!replaced.has(r.seed))return r;
    const next=extra.find(n=>n.seed===r.seed&&n.slot===r.slot);
    for(const k of ['map','start'])assert.equal(next[k],r[k]);
    assert.equal(next.id,raw.find(p=>p.seed===r.seed&&+p.slot===(+r.slot+3)%6).id);
    return next;
  });
  return result;
}
