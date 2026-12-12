import {test} from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {readFrontlineArchive} from '../src/frontline-archive.mjs';

const section=(number,...ticks)=>({number,frames:ticks.map(t=>({t})),events:[{t:ticks[0]}]});
function fixture(rounds,pages){
  const reads=[];
  const db={async query(sql,[id,index]){
    assert.equal(id,'match');
    assert.match(sql,/SELECT replay FROM frontline_segments WHERE match_id=\$1 AND segment=\$2/);
    reads.push(index);
    const page=pages[index-1];
    return {rows:page?[{replay:gzipSync(JSON.stringify(page))}]:[]};
  }};
  return {reads,get:(n,after=0,tail=false)=>readFrontlineArchive(db,'match',rounds.map(duration=>({duration})),pages.length,n,after,tail)};
}

test('a 3,429-segment overtime seeks its own last minute, retaining the transition to the next round',async()=>{
  const pages=[];
  pages[3428]=[section(1,205632.25,205652,205652.25,205692)];
  pages[3429]=[section(1,205692.25,205712.1),section(2,0,39.75)];
  pages[3430]=[section(2,40,60)];
  const {get,reads}=fixture([205712.1,60],pages);
  const tail=await get(1,0,true);
  assert.equal(tail.cursor,3429);
  assert.deepEqual(tail.sections[0].frames.map(f=>f.t),[205652,205652.25,205692]);
  assert.deepEqual(tail.sections[0].events,[]);
  assert.deepEqual((await get(1,tail.cursor)).sections,pages[3429]);
  assert.deepEqual((await get(2)).sections,[pages[3429][1]]);
  assert.deepEqual(reads,[3429,3430,3430]);
});

test('direct seek retains a round opening at an exact cut and omits earlier frames and sounds',async()=>{
  const {get,reads}=fixture([72,60,16],[
    [section(1,0,12)],[section(1,12.25,72),section(2,0)],
    [section(2,.25,60),section(3,0)],[section(3,.25,16)]
  ]);
  assert.deepEqual(await get(3),{cursor:3,sections:[section(3,0)]});
  assert.deepEqual(reads,[3]);
  assert.deepEqual(await get(3,3),{cursor:4,sections:[section(3,.25,16)]});
  assert.deepEqual(await get(2),{cursor:2,sections:[section(2,0)]});
});

test('older one-minute openings and nonstandard archived cuts find the selected frame without replaying prior rounds',async()=>{
  const old=fixture([41,83],[
    [section(1,0,41),section(2,0,19)],[section(2,19.25,79)],[section(2,79.25,83)]
  ]);
  assert.deepEqual(await old.get(2),{cursor:1,sections:[section(2,0,19)]});
  await assert.rejects(old.get(3),{status:422});
  const custom=fixture([92,35],[
    [section(1,0,20)],[section(1,20.25,40)],[section(1,40.25,60)],[section(1,60.25,80)],
    [section(1,80.25,92),section(2,0,8)],[section(2,8.25,35)]
  ]);
  assert.equal((await custom.get(2)).cursor,5);
  assert.ok(custom.reads.length<=3);
  await assert.rejects(fixture([70,10],[[section(1,0,70)],[section(2,.25,10)]]).get(2),{status:503});
});
