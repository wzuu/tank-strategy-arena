import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {getFrontlineMatch,getFrontlineReview,getFrontlineStream} from '../src/frontline-store-queue.mjs';

const pack=value=>gzipSync(JSON.stringify(value));
const frame=t=>({t,objective:{overtime:t>=120}});
const section=(number,...times)=>({number,frames:times.map(frame),events:[]});

// Materialize only the requested rows. A full read of this recording would
// decode millions of owner decisions plus hundreds of thousands of frames.
function archive(status){
  const teams=['A','B'].map(id=>({id,name:id,slots:[{slot:1,name:id,weapon:'laser',strategy:'private'}]}));
  const interrupted=status!=='completed',segment=interrupted?3429:3431;
  const rounds=[{number:1,duration:205712,frames:[],events:[],winnerTeamId:'A'},
    {number:2,duration:100,frames:[],events:[],winnerTeamId:'A'}];
  const row={id:'game',mode:'frontline',status,slot:0,teams,segment,account_xp:0,
    coins:interrupted?0:100,xp:interrupted?0:120,
    summary:interrupted?null:{rounds,winnerTeamId:'A'},progress:interrupted?{round:1,reason:'standoff'}:null};
  const header=pack(interrupted?
    {status,teams,rounds:[],round:{number:1,tick:205692*20,tanks:[],frames:[],events:[]},
      rules:{},map:{id:'frost-docks'},score:{A:0,B:0},stopReason:'standoff'}:
    {status,rounds,teams:teams.map(t=>({...t,slots:[]})),map:{id:'frost-docks'},score:{A:2,B:0},winnerTeamId:'A'});
  const page=n=>{
    if(n===1)return [section(1,0,12)];
    if(n===3430)return [section(1,205692.25,205712),section(2,0,40)];
    if(n===3431)return [section(2,40.25,100)];
    return [section(1,12+(n-2)*60+.25,12+(n-1)*60)];
  };
  const trace=n=>page(n).map(({number})=>({number,decisions:[{teamId:'A',slot:1,t:n,hp:3}]}));
  const reads=[];
  const db={async query(sql,args){
    if(sql.includes('FROM frontline_matches')){
      if(!args.includes('owner'))return {rows:[]};
      return {rows:[{...row,header,reason:row.progress?.reason,data:args[3]===true?null:header,team_id:'A',
        recovery:interrupted?null:{round:1,afterSegment:3429},
        itinerary:row.summary?.rounds,rounds:interrupted?1:2,checkpoint:interrupted?header:null}]};
    }
    assert.match(sql,/FROM frontline_segments/);
    if(sql.includes('SELECT replay FROM')){
      reads.push(args[1]);
      return {rows:[{replay:pack(page(args[1]))}]};
    }
    assert.match(sql,/segment>\$\d AND segment<=\$\d/);
    const [start,end]=args.slice(-2);
    assert.ok(end-start<=8&&end<=segment);
    const review=args.length===4||args[1]===true;
    return {rows:Array.from({length:end-start},(_,i)=>{
      reads.push(start+i+1);return {part:pack((review?trace:page)(start+i+1))};
    })};
  }};
  return {db,reads};
}

test('long match details paginate both replay and owner review, preserving the full final summary',async()=>{
  const {db}=archive('completed');
  const get=(tool,after)=>getFrontlineMatch(db,'owner','game','frontline',tool,after);
  const first=await get(true);
  assert.deepEqual([first.cursor,first.more,first.segments],[8,true,3431]);
  assert.equal(first.review[0].decisions.length,8);
  assert.equal(first.result.winnerTeamId,'A');
  const tail=await get(true,'3429');
  assert.equal(tail.more,false);
  assert.deepEqual(tail.review.map(r=>r.decisions.map(d=>d.t)),[[3430],[3430,3431]]);
  assert.deepEqual((await get(false,'3429')).result.rounds.map(r=>r.frames.length),[2,4]);
  await assert.rejects(get(true,'3432'),{status:422});
  await assert.rejects(get(true,'-1'),{status:422});
  await assert.rejects(getFrontlineMatch(db,'other','game','frontline',true),{status:404});
});

test('direct owner review skips the entire earlier overtime',async()=>{
  const {db,reads}=archive('completed');
  const page=await getFrontlineReview(db,'owner','game',new URLSearchParams('round=2&slot=1'));
  assert.deepEqual(page.decisions.map(d=>d.t),[3430,3431]);
  assert.deepEqual(reads,[3430,3430,3431]);
  assert.equal(page.recoveryAfter,undefined);
  const first=await getFrontlineReview(db,'owner','game',new URLSearchParams('round=1&slot=1'));
  assert.equal(first.recoveryAfter,3429);
  const recovery=await getFrontlineReview(db,'owner','game',new URLSearchParams('round=1&slot=1&after='+first.recoveryAfter));
  assert.deepEqual(recovery.decisions.map(d=>d.t),[3430]);
  assert.equal(recovery.more,false);
});

for(const status of ['stalled','paused']){
  test(status+' exposes the final saved frame but no premature result, strategy or award',async()=>{
    const {db}=archive(status);
    const stream=(after,tail=null)=>getFrontlineStream(db,'owner','game','frontline',after,'1',tail);
    const first=await stream('0');
    assert.equal(first.result.rounds[0].canSeekEnd,true);
    assert.equal(first.status,'running');
    assert.equal(first.result.reason,undefined);
    const tail=await stream('0','1');
    assert.equal(tail.result.rounds[0].frames[0].t,205632);
    assert.equal(tail.status,'running');
    const end=await stream(String(tail.cursor));
    assert.deepEqual([end.status,end.more,end.cursor,end.coins,end.xp],[status,false,3429,0,0]);
    assert.equal(end.progress.seconds,205692);
    assert.equal(end.progress.reason,'standoff');
    assert.equal(end.result.winnerTeamId,null);
    const details=await getFrontlineMatch(db,'owner','game','frontline');
    assert.doesNotMatch(JSON.stringify([first,tail,end,details]),/strategy|private|checkpoint|decisions/);
    const review=await getFrontlineReview(db,'owner','game',new URLSearchParams('round=1&slot=1&tail=1'));
    assert.deepEqual(review.decisions.map(d=>d.t),[3428,3429]);
    await assert.rejects(stream('3428','1'),{status:422});
  });
}
