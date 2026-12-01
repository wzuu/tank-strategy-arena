import assert from 'node:assert/strict';
import crypto,{randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import pg from 'pg';
import {migrate} from '../src/migrate.mjs';
import {submitStrategy} from '../src/garage.mjs';
import {createChallenge,leaseMatch,settle} from '../src/ranking.mjs';
import {simulateJob} from '../src/worker.mjs';
import {listPersonalHistory} from '../src/personal-history.mjs';
import {listTrainingMatches} from '../src/training.mjs';
import {findSystemOpponent,rankedSystemOpponents} from '../src/system-opponents.mjs';
import {strategyData,digest} from '../src/validation.mjs';
import {EXAMPLE} from '../src/strategy-spec.mjs';

export async function testEloSystemRoster(t,postgres,pgUrl) {
  await postgres.query('CREATE DATABASE elo_roster');
  const db=role=>new pg.Pool({connectionString:pgUrl(role,'elo_roster')});
  const admin=db('postgres'),api=db('arena_api_test'),worker=db('arena_worker_test');
  try {
    await migrate(admin);
    await admin.query(await readFile(new URL('../src/roles.sql',import.meta.url),'utf8'));
    const user=randomUUID();
    await admin.query('INSERT INTO profiles(id,subject,nickname) VALUES($1,$2,$3)',[user,'roster:'+user,'选手']);
    const loadout=await submitStrategy(api,user,{source:JSON.stringify(EXAMPLE)});
    assert.equal(rankedSystemOpponents.length,4);
    for(const [choice,file,name,ruleCount,points,rawHash,strategyHash] of [
      [2,'grok4.7','grok4.7',18,[110,95,95],'4910c0591cc704881a15665313573179d66f6dbd4d49e2d0faab2ac77f80f671','4a5e297c836c4c9aeb4b156602538d1161e483a6a95181955a2db86a019ac6be'],
      [3,'deepseek4.1flash','DeepSeek 4.1Flash',12,[100,100,100],'0077d0641772a28b6a80e377436e46ce1db90fd7fac8829e0bd3882e5bea0315','ff276ee26395da35c3c74d49d32478876e49d60a2b50a18cd0cea7a56eed2455']
    ]) {
      const source=await readFile(new URL('../src/'+file+'.json',import.meta.url),'utf8');
      assert.equal(digest(source.replaceAll('\r\n','\n')),rawHash);
      assert.equal(strategyData(source).hash,strategyHash);
      const versionId=file+'-v1',match={id:randomUUID()};
      const {PREVIOUS_DUEL_ENGINE_VERSION}=await import('../public/generated/release.mjs');
      await admin.query(`INSERT INTO matches(id,season,engine_version,rule_version,seed,kind,system_opponent)
        VALUES($1,'archived-roster',$2,'tank-ranked-v2',42,'system',$3)`,[match.id,PREVIOUS_DUEL_ENGINE_VERSION,versionId]);
      await admin.query(`INSERT INTO entries(match_id,slot,user_id,tank_id,strategy_id,tank_name)
        VALUES($1,0,$2,$3,$4,$5)`,[match.id,user,loadout.tank.id,loadout.version.id,loadout.tank.name]);
      const job=await leaseMatch(worker);
      const bot=job.entries[1],strategy=bot.strategy;
      assert.deepEqual([job.id,job.round_count,bot.tank_name,strategy.version,strategy.rules.length],
        [match.id,3,name,'tank-ranked-v2',ruleCount]);
      assert.deepEqual([strategy.mobility.forward,strategy.mobility.reverse,strategy.mobility.turn],points);
      assert.equal(findSystemOpponent(versionId).strategy,strategy);
      assert.ok(Object.isFrozen(strategy.rules[0].do));
      const result=await simulateJob(job);
      assert.equal(await settle(worker,job,result),true);
      const history=(await listPersonalHistory(api,user,new URLSearchParams())).matches.find(row=>row.id===match.id);
      assert.deepEqual([history.opponent,history.system_opponent,history.rounds],[name,versionId,result.summary]);
      const exported=(await listTrainingMatches(api,user,new URLSearchParams())).matches.find(row=>row.id===match.id);
      assert.deepEqual([exported.systemOpponent,exported.players[1]],[versionId,name]);
      const replay=JSON.parse(gunzipSync((await admin.query('SELECT replay FROM matches WHERE id=$1',[match.id])).rows[0].replay));
      assert.deepEqual(replay.players,exported.players);
      assert.deepEqual(replay.rounds.map(r=>r.winner),result.summary.map(r=>r.winner));
    }
  } finally { await Promise.all([admin.end(),api.end(),worker.end()]); }
}
