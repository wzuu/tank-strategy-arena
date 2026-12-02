import {practiceOpponents} from '../src/training-opponents.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ENGINE_VERSION} from '../public/generated/release.mjs';
import {ACTIVE_SEASON as SEASON} from '../src/ranking-mode.mjs';
import {practiceOpponent} from '../src/ranking.mjs';
import {EXAMPLE, RULE_VERSION} from '../src/strategy-spec.mjs';

const hold = {version:RULE_VERSION, rules:[], fallback:{move:'hold', shoot:'never'}};
const pursue = {...hold, fallback:{move:'pursue', shoot:'never'}};

export async function testPractice({postgres, request, createTank, addVersion, cookies}) {
  async function read(path, options) {
    const result = await request(path,options);
    assert.equal(result.status,200,path);
    return result.json();
  }

  // Give both accounts distinguishable active tanks while keeping their existing season results.
  const players = [];
  for (const [index,cookie] of cookies.entries()) {
    const name = '练习对手 ' + (index+1);
    const {user} = await read('/api/me',{cookie});
    const tank = await createTank(cookie,name);
    const held = await addVersion(tank,cookie,hold);
    const moving = await addVersion(tank,cookie,pursue);
    await postgres.query('UPDATE profiles SET ranked_tank_id=$1 WHERE id=$2',[tank,user.id]);
    players.push({name,user:user.id,tank,held,moving});
  }
  // Slot one wins the ID tiebreak under the board's ascending UUID order.
  players.sort((a,b) => a.user < b.user ? 1 : -1);
  const [first,second] = players;
  async function ranked(winner,versions,{season=SEASON,status='completed',kind='challenge',reverse=false,time}) {
    const id = randomUUID();
    await postgres.query(`
      INSERT INTO matches(id,season,engine_version,rule_version,seed,status,winner_slot,completed_at,kind,ranking_mode)
      VALUES($1,$2,$3,$4,1,$5,$6,$7,$8,'trio')`,[id,season,ENGINE_VERSION,RULE_VERSION,status,winner,time,kind]);
    await postgres.query("INSERT INTO entries(match_id,slot,tank_name,bot_key,bot_version) VALUES($1,2,'muse1.3','muse1.3','muse1.3-v1')",[id]);
    for (const [slot,player] of players.entries()) {
      await postgres.query('INSERT INTO entries(match_id,slot,user_id,tank_id,strategy_id,tank_name) VALUES($1,$2,$3,$4,$5,$6)',
        [id,reverse?1-slot:slot,player.user,player.tank,versions[slot],player.name]);
    }
  }

  async function rankedState() {
    const {rows} = await read('/api/leaderboard?by=wins');
    const {matches} = await read('/api/history',{cookie:cookies[0]});
    const {rows:tables} = await postgres.query(`
      SELECT (SELECT count(*) FROM matches) AS match_count, (SELECT count(*) FROM entries) AS entry_count,
             (SELECT jsonb_agg(q ORDER BY user_id) FROM queue q) AS queue,
             (SELECT jsonb_agg(r ORDER BY user_id,season) FROM ratings r) AS ratings`);
    return {rows,matches,tables};
  }
  async function practice(strategy,leader,cookie) {
    const before = await rankedState();
    assert.equal((await practiceOpponent(postgres))?.tank_name,leader?.name);
    const data = await read('/api/practice',{method:'POST',cookie,body:{source:JSON.stringify(strategy)}});
    assert.deepEqual(Object.keys(data).sort(),['fallback','replay']);
    const user=cookie?(await read('/api/me',{cookie})).user?.id:undefined;
    const expected=await practiceOpponents(postgres,user);
    assert.equal(data.fallback,expected.fallback);
    assert.deepEqual(data.replay.players,['我的策略',...expected.opponents.map(o=>o.tank_name)]);
    assert.equal(data.replay.version,2);
    assert.equal(data.replay.rounds.length,1);
    const serialized = JSON.stringify(data.replay);
    assert.ok(!serialized.includes(RULE_VERSION));
    assert.doesNotMatch(serialized,/enemyDistancePx|"(?:strategy|source|rules|fallback)"/);
    for (const {held,moving} of players) assert.ok(!serialized.includes(held) && !serialized.includes(moving));
    assert.deepEqual(await rankedState(),before);
    const {frames} = data.replay.rounds[0];
    assert.ok(frames.length>1);
    return frames;
  }
  async function lead(player,points) {
    await postgres.query(`INSERT INTO season_points(season,user_id,points,games,wins) VALUES($1,$2,$3,1,0)
      ON CONFLICT(season,user_id) DO UPDATE SET points=excluded.points`,[SEASON,player.user,points]);
  }

  const bothMoving = [first.moving,second.moving];
  await ranked(0,bothMoving,{season:'previous-test-season',time:'2096-01-08'});
  await ranked(null,bothMoving,{status:'invalid',time:'2096-01-09'});
  const initial=await practiceOpponent(postgres);
  await practice(EXAMPLE,{name:initial.tank_name});
  const invalid = await request('/api/practice',{method:'POST',body:{source:'invalid'}});
  assert.equal(invalid.status,422);

  await ranked(0,bothMoving,{time:'2096-01-01'});
  await lead(first,1000);
  assert.equal((await practiceOpponent(postgres)).strategy_id,first.moving);
  await practice(hold,first);

  // Insert the latest loss before the older win. Its stationary version is also older than the latest upload.
  await ranked(1,[first.held,second.moving],{time:'2096-01-03'});
  await ranked(0,bothMoving,{time:'2096-01-02'});
  assert.equal((await practiceOpponent(postgres)).strategy_id,first.held);
  await practice(hold,first,cookies[1]);
  // Practice uses the leader's latest actual appearance, including playing defense.
  await ranked(null,bothMoving,{time:'2096-01-03T12:00:00Z',kind:'challenge',reverse:true});
  assert.equal((await practiceOpponent(postgres)).strategy_id,first.moving);
  await practice(hold,first);

  await ranked(1,[first.moving,second.held],{time:'2096-01-04'});
  await lead(second,1000);
  const tied = (await read('/api/leaderboard?by=wins')).rows;
  assert.deepEqual(tied.slice(0,2).map(row=>[row.tank_name,row.points,row.rank]),
    [[second.name,1000,1],[first.name,1000,1]]);
  await practice(EXAMPLE,second);

  await ranked(0,bothMoving,{time:'2096-01-05'});
  await lead(first,1001);
  await practice(hold,first);
}
