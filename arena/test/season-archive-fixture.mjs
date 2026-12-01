import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {EXAMPLE} from '../src/strategy-spec.mjs';
import {PREVIOUS_DUEL_ENGINE_VERSION} from '../public/generated/release.mjs';
import {leaderboard,leaseMatch,settle} from '../src/ranking.mjs';
import {runMatch} from '../src/run-match.mjs';

export async function testSeasonArchives(db,migrate) {
  // 017 changes data only. Restore the actual v16 schema marker and populate the
  // erroneous archive it used to assign the last global loadout to every season.
  await db.query('DELETE FROM arena_migrations WHERE version=17');
  async function player(name) {
    const user=randomUUID();
    await db.query('INSERT INTO profiles(id,subject,nickname) VALUES($1,$2,$2)',[user,name]);
    const tanks=[];
    for(const suffix of ['A','B','C']) {
      const tank=randomUUID(),strategy=randomUUID(),label=name+'-'+suffix;
      await db.query('INSERT INTO tanks(id,owner_id,name) VALUES($1,$2,$3)',[tank,user,label]);
      await db.query('INSERT INTO strategies(id,tank_id,rule_version,digest,strategy) VALUES($1,$2,$3,$4,$5)',
        [strategy,tank,EXAMPLE.version,strategy,EXAMPLE]);
      tanks.push({user,tank,strategy,label,nickname:name});
    }
    await db.query('UPDATE profiles SET ranked_tank_id=$2 WHERE id=$1',[user,tanks[2].tank]);
    return tanks;
  }
  const [a,b,c]=await player('archive-owner'),[p,q,r]=await player('archive-rival');
  const elo='archive-elo',points='archive-points';
  async function match({id=randomUUID(),season=elo,kind='challenge',time,status='completed',winner=0},entries) {
    const mode=season===points?'points':'elo';
    await db.query(`INSERT INTO matches(id,season,engine_version,rule_version,seed,ranking_mode,kind,
      status,winner_slot,queued_at,completed_at) VALUES($1,$2,$3,$4,37,$5,$6,$7,$8,$9,
      CASE WHEN $7='completed' THEN $9::timestamptz+interval '3 seconds' END)`,[id,season,PREVIOUS_DUEL_ENGINE_VERSION,
        EXAMPLE.version,mode,kind,status,status==='completed'?winner:null,'2001-01-01T00:00:'+time+'Z']);
    for(const [slot,e] of entries.entries()) await db.query(`INSERT INTO entries(match_id,slot,user_id,tank_id,strategy_id,tank_name)
      VALUES($1,$2,$3,$4,$5,$6)`,[id,slot,e.user,e.tank,e.strategy,e.label]);
    return id;
  }
  // Equal creation times: the greater UUID wins and both legacy queue slots are active.
  await match({id:'00000000-0000-4000-8000-000000000001',kind:'legacy',time:'01'},[b,p]);
  await match({id:'00000000-0000-4000-8000-000000000002',kind:'legacy',time:'01',winner:1},[p,a]);
  await match({time:'02'},[p,b]); // A later passive tank must not displace A.
  await match({time:'03',status:'invalid'},[c,r]);
  await match({season:points,time:'01'},[a,p]);
  await match({season:points,time:'02'},[a,q]);
  // The owner's final accepted points match selected B. The rival was always a defender;
  // Q is its latest actual snapshot, superseding P in the same season.
  const pendingPoints=await match({season:points,time:'05',status:'queued'},[b,q]);
  const pendingElo=await match({time:'04',status:'queued'},[p,b]);
  for(const [user,value] of [[a.user,126],[p.user,114]]) {
    await db.query('INSERT INTO season_points(season,user_id,points,games,wins) VALUES($1,$2,$3,2,1)',[points,user,value]);
  }
  await db.query(`INSERT INTO archived_ranked_tanks(season,user_id,tank_id)
    SELECT DISTINCT m.season,p.id,p.ranked_tank_id FROM matches m JOIN entries e ON e.match_id=m.id JOIN profiles p ON p.id=e.user_id
    WHERE m.season=ANY($1)`,[[elo,points]]);
  const board=(season,user)=>leaderboard(db,'wins',user,season);
  const row=(result,entry)=>result.rows.find(v=>v.nickname===entry.nickname);
  assert.equal(row(await board(elo,a.user),a),undefined);
  assert.equal(row(await board(points,a.user),a).tank_name,c.label);
  const pinned=await db.query('SELECT * FROM matches WHERE id=ANY($1) ORDER BY id',[[pendingElo,pendingPoints]]);
  await migrate(db);
  assert.deepEqual((await db.query('SELECT * FROM matches WHERE id=ANY($1) ORDER BY id',[[pendingElo,pendingPoints]])).rows,pinned.rows);
  const oldElo=await board(elo,a.user),line=row(oldElo,a);
  assert.deepEqual([line.tank_name,line.games,line.wins,line.rank,oldElo.standing.rank],[a.label,1,1,1,1]);
  const oldPoints=await board(points,a.user);
  assert.deepEqual([row(oldPoints,a).tank_name,row(oldPoints,p).tank_name,oldPoints.standing.rank,oldPoints.standing.points],[b.label,q.label,1,126]);

  // Settle each pre-upgrade reservation with its real frozen runner and source entries.
  for(const [id,rounds] of [[pendingElo,3],[pendingPoints,5]]) {
    const job=await leaseMatch(db);
    assert.equal(job.id,id);
    assert.equal(job.engine_version,PREVIOUS_DUEL_ENGINE_VERSION);
    const result=runMatch(job);
    assert.equal(result.summary.length,rounds);
    assert.equal(await settle(db,job,result),true);
    const {rows:snapshots}=await db.query('SELECT rank_before,rank_after,points_before,points_after,rating_before,rating_after FROM entries WHERE match_id=$1 ORDER BY slot',[id]);
    if(id===pendingPoints) {
      const margin=result.summary.reduce((sum,r)=>sum+(r.winner===0?1:r.winner===1?-1:0),0);
      assert.deepEqual(snapshots.map(s=>[s.points_before,s.points_after,s.rank_before]),[[126,126+2*margin,1],[114,114-2*margin,2]]);
      const archived=await board(points,a.user);
      assert.deepEqual([row(archived,a).tank_name,archived.standing.points,archived.standing.rank],[b.label,126+2*margin,snapshots[0].rank_after]);
    } else {
      assert.ok(snapshots.every(entry=>entry.rating_before===1000 && Number.isInteger(entry.rating_after)));
      assert.equal(row(await board(elo,a.user),a).tank_name,a.label);
    }
  }
  assert.equal((await db.query('SELECT ranked_tank_id FROM profiles WHERE id=$1',[a.user])).rows[0].ranked_tank_id,c.tank);
}
