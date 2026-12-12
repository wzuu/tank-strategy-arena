import {trioResult,seasonAwards} from '../public/trio-score.mjs';
import {issuePersonalKey} from './personal-key-fixture.mjs';
import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {EXAMPLE,RULE_VERSION} from '../src/strategy-spec.mjs';
import {leaseMatch,settle,practiceOpponent} from '../src/ranking.mjs';
import {ACTIVE_SEASON} from '../src/ranking-mode.mjs';
import {runMatch} from '../src/run-match.mjs';

const history='/api/v1/training/matches';
const uploads='/api/v1/strategy-drafts';
const drafts='/api/strategy-drafts';
const batchPath='/api/practice/batches';
const hash=text=>createHash('sha256').update(text).digest('hex');

function inspectReplay(replay) {
  assert.equal(replay.version,2);
  assert.equal(replay.rounds.length,10);
  assert.ok(replay.rounds.every(round=>round.frames.length>0 && round.durationTicks>0));
  const rounds=replay.rounds.map(({winner,durationTicks,outcome,places,scores,spawnOrder,scoringVersion,honor},i)=>({round:i+1,winner,durationTicks,outcome,places,scores,spawnOrder,scoringVersion,honor}));
  const {scores:score}=trioResult(rounds);
  return {players:replay.players,rounds,score,digest:hash(JSON.stringify(replay))};
}

export async function testPlayerWorkflow({postgres,workerPool,request,origin}) {
  async function player(name) {
    const id=randomUUID(),token=randomBytes(32).toString('base64url');
    await postgres.query('INSERT INTO profiles(id,subject,nickname,tool_mode) VALUES($1,$2,$3,false)',[id,'guide:'+id,name]);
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
  const key=p=>issuePersonalKey((path,body)=>web(p,path,'POST',body));
  const revoke=(p,id)=>web(p,'/api/personal-keys/'+id,'DELETE');
  const example=JSON.stringify(EXAMPLE);
  const quiet=JSON.stringify({...EXAMPLE,rules:[],fallback:{move:'hold',shoot:'never'}});
  const validate=source=>machine('/api/v1/strategies/validate',{body:{source}});
  const upload=(key,source=example)=>machine(uploads,{key,body:{source,modelVersion:'Test v1'}});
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
  const {token:firstKey,id:firstId}=await key(owner);
  const keyStatus=await json(web(owner,'/api/personal-keys'),200);
  assert.ok(keyStatus.keys[0].created_at && !JSON.stringify(keyStatus).includes(firstKey));
  assert.equal((await upload(undefined)).status,401);
  assert.equal((await web(owner,uploads,'POST',{source:example})).status,401);
  assert.deepEqual((await json(machine(history,{key:firstKey}),200)).matches,[]);
  assert.equal((await machine(drafts,{key:firstKey})).status,401);
  assert.equal((await upload(firstKey,'invalid')).status,422);
  const {draft}=await json(upload(firstKey),201);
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
  await revoke(owner,firstId);
  const {token:reader,id:readerId}=await key(owner);
  assert.equal((await upload(firstKey)).status,401);
  assert.equal((await machine(history,{key:firstKey})).status,401);
  assert.equal((await upload(reader)).status,201);
  const {token:visitorReader}=await key(leader);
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
  const initialLeader=await practiceOpponent(postgres);
  assert.ok(initialLeader);
  assert.equal((await batch(undefined,own,randomUUID())).status,401);
  assert.equal((await batch(leader,own,randomUUID())).status,404);
  assert.equal((await batch(owner,own,'invalid')).status,422);
  const requestId=randomUUID();
  const [first,retry]=await Promise.all([receive(batch(owner,own,requestId)),receive(batch(owner,own,requestId))]);
  assert.deepEqual(first,retry);
  assert.equal(first.fallback,false);
  assert.deepEqual(first.players.slice(0,2),[own.tank.name,initialLeader.tank_name]);
  assert.deepEqual(await standing(),publicBaseline);
  const browserRows=async(p,type='ranked')=>(await json(web(p,'/api/history?type='+type),200)).matches;
  assert.equal((await browserRows(owner,'practice')).length,1);

  async function challenge(p,binding) {
    return (await json(web(p,'/api/challenges','POST',{tank:binding.tank.id,version:binding.version.id}),202)).match.id;
  }
  const opening=await challenge(leader,defending);
  // The defender loses this map against either system opponent, starting the standings with zero wins.
  await postgres.query('UPDATE matches SET seed=4 WHERE id=$1',[opening]);
  const initial=await leaseMatch(workerPool);
  assert.equal(initial.id,opening);
  assert.equal(await settle(workerPool,initial,runMatch(initial)),true);
  const [rankedLeader]=await browserRows(leader,'ranked');
  assert.equal(rankedLeader.points_before,100);
  assert.equal(rankedLeader.participants.length,3);
  await postgres.query('UPDATE season_points SET points=10000 WHERE season=$1 AND user_id=$2',[ACTIVE_SEASON,leader.id]);
  // The leader uploads a later version without entering it in ranked play.
  await localTank(leader,example,'未参赛坦克');
  const {draft:newDefense}=await json(web(leader,drafts,'POST',{source:example}),201);
  await json(bind(leader,newDefense,{tank:defending.tank.id}),201);
  const withLeader=await standing();
  const second=await receive(batch(owner,own,randomUUID()));
  assert.equal(second.fallback,false);
  assert.deepEqual(second.players.slice(0,2),[own.tank.name,defending.tank.name]);
  const {rows:[pinned]}=await postgres.query('SELECT opponent_strategy_id FROM practice_batches WHERE id=$1',[second.id]);
  assert.equal(pinned.opponent_strategy_id,defending.version.id);
  assert.deepEqual(await standing(),withLeader);
  assert.deepEqual(await receive(batch(owner,own,requestId)),first);
  assert.equal((await batch(owner,defending,requestId)).status,409);
  assert.equal((await web(leader,'/api/matches/'+second.id+'/replay')).status,404);
  assert.equal((await machine(history+'/'+second.id+'/replay',{key:visitorReader})).status,404);
  assert.equal((await machine(history+'/'+second.id+'/replay',{key:firstKey})).status,401);
  const replay=await json(web(owner,'/api/matches/'+second.id+'/replay'),200);
  assert.equal(inspectReplay(replay).digest,second.digest);

  // Two newcomers can qualify concurrently against the same opponents. Each receipt sees its own score changes.
  const pair=[await challenge(owner,own),await challenge(third,attacker)];
  const jobs=[await leaseMatch(workerPool),await leaseMatch(workerPool)];
  assert.deepEqual(jobs.map(job=>job.id).sort(),[...pair].sort());
  const results=jobs.map(runMatch);
  assert.deepEqual(await Promise.all(jobs.map((job,i)=>settle(workerPool,job,results[i]))),[true,true]);
  const {rows:snapshots}=await postgres.query(`SELECT e.points_before,e.points_after FROM entries e JOIN matches m ON m.id=e.match_id
    WHERE e.bot_key='doubao2.1' AND e.match_id=ANY($1::uuid[]) ORDER BY m.completed_at,m.id`,[pair]);
  assert.equal(snapshots[0].points_after,snapshots[1].points_before);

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
  assert.deepEqual((await browserRows(owner)).map(row=>row.type),['ranked']);
  assert.deepEqual((await browserRows(owner,'practice')).map(row=>row.type),['practice','practice']);
  const trained=all.find(row=>row.id===second.id);
  assert.deepEqual([trained.type,trained.kind,trained.players,trained.rounds,trained.score],
    ['practice','practice',second.players,second.rounds,second.score]);
  assert.deepEqual([trained.rankBefore,trained.rankAfter,trained.ratingBefore,trained.ratingAfter],[null,null,null,null]);
  const expectedWinner=trioResult(second.rounds).winner;
  assert.equal(trained.winnerSlot,expectedWinner);
  assert.equal(trained.result,trioResult(second.rounds).places[0]===1?(expectedWinner===null?'draw':'win'):'loss');
  assert.equal(all.find(row=>row.id===first.id).players[1],initialLeader.tank_name);
  const ownRank=all.find(row=>row.id===pair[0]);
  assert.equal(ownRank.rankBefore,null);
  assert.equal(ownRank.pointsBefore,100);
  assert.equal(ownRank.pointsAfter,100+seasonAwards(ownRank.places)[ownRank.viewerSlot]);
  const exported=await json(machine(history+'/'+second.id+'/replay',{key:reader}),200);
  assert.deepEqual(exported.match,trained);
  assert.equal(inspectReplay(exported.replay).digest,second.digest);
  const text=JSON.stringify(exported);
  for(const secret of [firstKey,reader,defending.version.id,owner.cookie.split('=')[1],'incomingImpactMs','"fallback"']) assert.ok(!text.includes(secret));
  const improved=await json(upload(reader,quiet),201);
  const revision=await json(bind(owner,improved.draft,{tank:own.tank.id}),201);
  assert.notEqual(revision.version.id,own.version.id);
  assert.equal((await revoke(owner,readerId)).status,200);
  assert.equal((await machine(history,{key:reader})).status,401);
  assert.equal((await upload(reader,quiet)).status,401);
}
