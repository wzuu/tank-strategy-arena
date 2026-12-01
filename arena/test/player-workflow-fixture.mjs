import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {EXAMPLE,RULE_VERSION} from '../src/strategy-spec.mjs';
import {leaseMatch,settle} from '../src/ranking.mjs';
import {runMatch} from '../src/run-match.mjs';

const history='/api/v1/training/matches';
const uploads='/api/v1/strategy-drafts';
const drafts='/api/strategy-drafts';
const batchPath='/api/practice/batches';
const hash=text=>createHash('sha256').update(text).digest('hex');

function inspectReplay(replay) {
  assert.equal(replay.version,1);
  assert.equal(replay.rounds.length,10);
  assert.ok(replay.rounds.every(round=>round.frames.length>0 && round.durationTicks>0));
  const rounds=replay.rounds.map(({winner,durationTicks},i)=>({round:i+1,winner,durationTicks}));
  const score=[0,0];
  for(const round of rounds) if(round.winner!==null) score[round.winner]++;
  return {players:replay.players,rounds,score,digest:hash(JSON.stringify(replay))};
}

export async function testPlayerWorkflow({postgres,workerPool,request,origin}) {
  await postgres.query('UPDATE profiles SET ranked_tank_id=NULL WHERE ranked_tank_id IS NOT NULL');
  async function player(name) {
    const id=randomUUID(),token=randomBytes(32).toString('base64url');
    await postgres.query('INSERT INTO profiles(id,subject,nickname) VALUES($1,$2,$3)',[id,'guide:'+id,name]);
    await postgres.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[hash(token),id]);
    return {id,cookie:'arena_session='+token};
  }
  const owner=await player('导入者'),leader=await player('榜首玩家'),third=await player('挑战玩家');
  const web=(p,path,method='GET',body)=>request(path,{cookie:p?.cookie,method,body});
  const machine=(path,{key,body}={})=>fetch(origin+path,{
    method:body===undefined?'GET':'POST',headers:{...(key?{Authorization:'Bearer '+key}:{}),
      ...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)
  });
  async function json(pending,status) {
    const response=await pending;
    assert.equal(response.status,status);
    return response.json();
  }
  const issue=async(p,path)=>(await json(web(p,path,'POST',{}),201)).token;
  const example=JSON.stringify(EXAMPLE);
  const quiet=JSON.stringify({...EXAMPLE,rules:[],fallback:{move:'hold',shoot:'never'}});
  const validate=source=>machine('/api/v1/strategies/validate',{body:{source}});
  const upload=(key,source=example)=>machine(uploads,{key,body:{source}});
  const bind=(p,draft,choice)=>web(p,drafts+'/'+draft.id+'/bind','POST',choice);
  async function localTank(p,source,name) {
    const {draft}=await json(web(p,drafts,'POST',{source}),201);
    return json(bind(p,draft,{name}),201);
  }
  const docs=await (await machine('/training-api')).text();
  for(const endpoint of ['/api/rules','/api/v1/strategies/validate',uploads,history]) assert.ok(docs.includes(endpoint),endpoint);
  const valid=await json(validate(example),200);
  assert.equal(valid.valid,true);
  assert.equal(valid.ruleVersion,RULE_VERSION);
  assert.equal((await validate('invalid')).status,422);
  assert.equal((await validate(' '.repeat(33000))).status,413);
  const uploadKey=await issue(owner,'/api/upload-key'),oldReader=await issue(owner,'/api/history-key');
  const uploadStatus=await json(web(owner,'/api/upload-key'),200);
  assert.ok(uploadStatus.key.createdAt && !JSON.stringify(uploadStatus).includes(uploadKey));
  assert.equal((await upload(undefined)).status,401);
  assert.equal((await upload(oldReader)).status,401);
  assert.equal((await web(owner,uploads,'POST',{source:example})).status,401);
  assert.equal((await machine(history,{key:uploadKey})).status,401);
  assert.equal((await machine(drafts,{key:uploadKey})).status,401);
  assert.equal((await upload(uploadKey,'invalid')).status,422);
  const {draft}=await json(upload(uploadKey),201);
  assert.equal(draft.digest,valid.digest);
  assert.ok(!Object.hasOwn(draft,'strategy'));
  const fromPage=await json(web(owner,drafts,'POST',{source:JSON.stringify(EXAMPLE,null,2)}),201);
  assert.equal(fromPage.draft.id,draft.id);
  assert.deepEqual((await json(web(owner,drafts),200)).drafts,[draft]);
  assert.deepEqual((await json(web(leader,drafts),200)).drafts,[]);
  assert.deepEqual((await json(web(owner,drafts+'/'+draft.id),200)).draft.strategy,EXAMPLE);
  assert.equal((await web(leader,drafts+'/'+draft.id)).status,404);
  assert.equal((await web(leader,drafts+'/'+draft.id,'DELETE')).status,404);
  assert.equal((await bind(leader,draft,{name:'未授权坦克'})).status,404);
  const own=await json(bind(owner,draft,{name:'新策略坦克'}),201);
  const rebind=await json(bind(owner,draft,{tank:own.tank.id}),201);
  assert.deepEqual(rebind,own);
  assert.equal((await bind(owner,draft,{name:'重复选择',tank:own.tank.id})).status,422);
  const defending=await localTank(leader,quiet,'榜首坦克');
  const attacker=await localTank(third,example,'挑战坦克');
  assert.equal((await bind(owner,draft,{tank:defending.tank.id})).status,404);
  const nextUpload=await issue(owner,'/api/upload-key');
  assert.equal((await upload(uploadKey)).status,401);
  assert.equal((await machine(history,{key:oldReader})).status,200);
  const reader=await issue(owner,'/api/history-key');
  assert.equal((await machine(history,{key:oldReader})).status,401);
  assert.equal((await upload(nextUpload)).status,201);
  const visitorReader=await issue(leader,'/api/history-key');
  const batch=(p,binding,requestId)=>web(p,batchPath,'POST',{tank:binding.tank.id,version:binding.version.id,requestId});
  const standing=async()=>({
    board:(await json(request('/api/leaderboard?by=wins'),200)).rows,
    counts:(await postgres.query(`SELECT (SELECT count(*) FROM matches) AS matches,(SELECT count(*) FROM entries) AS entries,
      (SELECT jsonb_agg(r ORDER BY season,user_id) FROM ratings r) AS ratings`)).rows[0]
  });
  async function receive(pending) {
    const {id,fallback,replay}=await json(pending,200);
    return {id,fallback,...inspectReplay(replay)};
  }
  const publicBaseline=await standing();
  assert.deepEqual(publicBaseline.board,[]);
  assert.equal((await batch(undefined,own,randomUUID())).status,401);
  assert.equal((await batch(leader,own,randomUUID())).status,404);
  assert.equal((await batch(owner,own,'invalid')).status,422);
  const requestId=randomUUID();
  const [first,retry]=await Promise.all([receive(batch(owner,own,requestId)),receive(batch(owner,own,requestId))]);
  assert.deepEqual(first,retry);
  assert.equal(first.fallback,true);
  assert.deepEqual(first.players,[own.tank.name,'示例对手']);
  assert.deepEqual(await standing(),publicBaseline);
  const browserRows=async(p,type='all')=>(await json(web(p,'/api/history?type='+type),200)).matches;
  assert.equal((await browserRows(owner,'practice')).length,1);

  async function challenge(p,binding) {
    return (await json(web(p,'/api/challenges','POST',{tank:binding.tank.id,version:binding.version.id}),202)).match.id;
  }
  const opening=await challenge(leader,defending);
  await postgres.query('UPDATE matches SET seed=3 WHERE id=$1',[opening]);
  const initial=await leaseMatch(workerPool);
  assert.equal(initial.id,opening);
  assert.equal(await settle(workerPool,initial,runMatch(initial)),true);
  const [rankedLeader]=await browserRows(leader,'ranked');
  assert.deepEqual([rankedLeader.rank_before,rankedLeader.rank_after,rankedLeader.rating_before,rankedLeader.rating_after],[null,1,1000,1000]);
  // The leader uploads a later version without entering it in ranked play.
  await localTank(leader,example,'未参赛坦克');
  const {draft:newDefense}=await json(web(leader,drafts,'POST',{source:example}),201);
  await json(bind(leader,newDefense,{tank:defending.tank.id}),201);
  const withLeader=await standing();
  const second=await receive(batch(owner,own,randomUUID()));
  assert.equal(second.fallback,false);
  assert.deepEqual(second.players,[own.tank.name,defending.tank.name]);
  const {rows:[pinned]}=await postgres.query('SELECT opponent_strategy_id FROM practice_batches WHERE id=$1',[second.id]);
  assert.equal(pinned.opponent_strategy_id,defending.version.id);
  assert.deepEqual(await standing(),withLeader);
  assert.deepEqual(await receive(batch(owner,own,requestId)),first);
  assert.equal((await batch(owner,defending,requestId)).status,409);
  assert.equal((await web(leader,'/api/matches/'+second.id+'/replay')).status,404);
  assert.equal((await machine(history+'/'+second.id+'/replay',{key:visitorReader})).status,404);
  assert.equal((await machine(history+'/'+second.id+'/replay',{key:nextUpload})).status,401);
  const replay=await json(web(owner,'/api/matches/'+second.id+'/replay'),200);
  assert.equal(inspectReplay(replay).digest,second.digest);

  // Two different challengers settle against the same defender concurrently.
  const pair=[await challenge(owner,own),await challenge(third,attacker)];
  await postgres.query('UPDATE matches SET seed=1 WHERE id=ANY($1::uuid[])',[pair]);
  const jobs=[await leaseMatch(workerPool),await leaseMatch(workerPool)];
  assert.deepEqual(jobs.map(job=>job.id).sort(),[...pair].sort());
  const results=jobs.map(runMatch);
  assert.ok(results.every(result=>result.winner===0));
  assert.deepEqual(await Promise.all(jobs.map((job,i)=>settle(workerPool,job,results[i]))),[true,true]);
  const {rows:snapshots}=await postgres.query(`SELECT e.rank_before,e.rank_after,e.rating_before,e.rating_after
    FROM entries e JOIN matches m ON m.id=e.match_id WHERE e.user_id=$1 AND e.match_id=ANY($2::uuid[])
    ORDER BY m.completed_at,m.id`,[leader.id,pair]);
  const [earlier,later]=snapshots;
  assert.deepEqual([earlier.rank_before,earlier.rank_after,later.rank_before,later.rank_after],[1,2,2,3]);
  assert.equal(earlier.rating_before,1000);
  assert.ok(earlier.rating_after<1000);
  assert.equal(later.rating_before,earlier.rating_after);
  assert.ok(later.rating_after<later.rating_before);

  // A practice batch and a ranked match can share the same PostgreSQL microsecond.
  await postgres.query('UPDATE practice_batches SET completed_at=m.completed_at FROM matches m WHERE practice_batches.id=$1 AND m.id=$2',[second.id,pair[0]]);
  const list=(params={},key=reader)=>machine(history+'?'+new URLSearchParams(params),{key});
  const all=(await json(list({type:'all'}),200)).matches;
  assert.deepEqual(all.map(row=>row.id),[first.id,...[second.id,pair[0]].sort()]);
  assert.deepEqual((await json(list(),200)).matches.map(row=>row.id),[pair[0]]);
  assert.deepEqual((await json(list({type:'practice'}),200)).matches.map(row=>row.id),[first.id,second.id]);
  assert.deepEqual((await json(list({type:'practice'},visitorReader),200)).matches,[]);
  const expectedIds=all.map(row=>row.id);
  let slice=await json(list({type:'all',limit:'1'}),200);
  assert.equal((await list({type:'ranked',cursor:slice.nextCursor})).status,422);
  const traversed=[slice.matches[0].id];
  while(slice.nextCursor) {
    slice=await json(list({cursor:slice.nextCursor,limit:'1'}),200);
    traversed.push(slice.matches[0].id);
    assert.ok(traversed.length<=expectedIds.length);
  }
  assert.deepEqual(traversed,expectedIds);
  const personal=await browserRows(owner);
  assert.deepEqual(personal.map(row=>row.type).sort(),['practice','practice','ranked']);
  const trained=all.find(row=>row.id===second.id);
  assert.deepEqual([trained.type,trained.kind,trained.players,trained.rounds,trained.score],
    ['practice','practice',second.players,second.rounds,second.score]);
  assert.deepEqual([trained.rankBefore,trained.rankAfter,trained.ratingBefore,trained.ratingAfter],[null,null,null,null]);
  const expectedWinner=second.score[0]===second.score[1]?null:Number(second.score[1]>second.score[0]);
  assert.equal(trained.winnerSlot,expectedWinner);
  assert.equal(trained.result,expectedWinner===null?'draw':expectedWinner===0?'win':'loss');
  assert.equal(all.find(row=>row.id===first.id).systemOpponent,'builtin-example-v1');
  const ownRank=all.find(row=>row.id===pair[0]);
  assert.deepEqual([ownRank.rankBefore,ownRank.rankAfter,ownRank.ratingBefore],[null,1,1000]);
  assert.ok(ownRank.ratingAfter>1000);
  const exported=await json(machine(history+'/'+second.id+'/replay',{key:reader}),200);
  assert.deepEqual(exported.match,trained);
  assert.equal(inspectReplay(exported.replay).digest,second.digest);
  const text=JSON.stringify(exported);
  for(const secret of [nextUpload,reader,defending.version.id,owner.cookie.split('=')[1],'incomingImpactMs','"fallback"']) assert.ok(!text.includes(secret));
  const improved=await json(upload(nextUpload,quiet),201);
  const revision=await json(bind(owner,improved.draft,{tank:own.tank.id}),201);
  assert.notEqual(revision.version.id,own.version.id);
  assert.equal((await web(owner,'/api/history-key','DELETE')).status,200);
  assert.equal((await machine(history,{key:reader})).status,401);
  assert.equal((await upload(nextUpload,quiet)).status,201);
  assert.equal((await web(owner,'/api/upload-key','DELETE')).status,200);
  assert.equal((await upload(nextUpload,quiet)).status,401);
}
