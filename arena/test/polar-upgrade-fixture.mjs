import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {EXAMPLE} from '../src/strategy-spec.mjs';
import {polarExample} from '../src/polar-strategy.mjs';
import {getPolarAccount,getPolarHistory,getPolarMatch} from '../src/polar-store.mjs';

export async function seedAndUpgradePolarGarage(db,migrate){
  // Rebuild the published 033 schema from its immutable migrations before introducing user data.
  await db.query('CREATE TABLE arena_migrations(version integer PRIMARY KEY)');
  for(let version=1;version<=33;version++){
    const files=[String(version).padStart(3,'0')+'.sql'];
    if(version===5)files.push('005-practice.sql');
    if(version===13)files.push('013-bot-schedule.sql');
    for(const file of files)await db.query(await readFile(new URL('../src/'+file,import.meta.url),'utf8'));
    await db.query('INSERT INTO arena_migrations VALUES($1)',[version]);
  }
  const user=randomUUID(),tank=randomUUID(),file=randomUUID(),revision=randomUUID(),otherFile=randomUUID(),otherRevision=randomUUID();
  await db.query("INSERT INTO profiles(id,nickname,subject) VALUES($1,'迁移用户',$2)",[user,user]);
  await db.query("INSERT INTO tanks(id,owner_id,name) VALUES($1,$2,'旧出战坦克')",[tank,user]);
  for(const [id,rev,source] of [[file,revision,EXAMPLE],[otherFile,otherRevision,polarExample]]){
    await db.query("INSERT INTO strategy_files(id,owner_id,name,style) VALUES($1,$2,'旧策略','均衡型')",[id,user]);
    await db.query("INSERT INTO file_revisions(id,file_id,name,digest,strategy) VALUES($1,$2,'旧版',$3,$4)",[rev,id,rev,source]);
    await db.query('UPDATE strategy_files SET revision_id=$2 WHERE id=$1',[id,rev]);
  }
  await db.query(`INSERT INTO polar_accounts(user_id,tank_id,file_id,skin_id,page_id,coin_units,xp_units,passive)
    VALUES($1,$2,$3,'aurora',2,5400,10080,true)`,[user,tank,file]);
  await db.query("INSERT INTO polar_pages(user_id,id,name,nodes) VALUES($1,2,'旧天赋页','{\"body1\":1}')",[user]);
  await db.query("INSERT INTO polar_skins VALUES($1,'aurora')",[user]);
  await db.query("INSERT INTO polar_tank_skins VALUES($1,$2,'aurora')",[user,tank]);
  const match=randomUUID();
  await db.query(`INSERT INTO polar_matches(id,owner_id,request_id,request_body,mode,rule_version,seed,status,completed_at)
    VALUES($1,$2,$3,'{}','polar','polar-v1',41,'completed',now())`,[match,user,randomUUID()]);
  await db.query(`INSERT INTO polar_entries(match_id,slot,user_id,role,snapshot,place,score,solo_win,coin_units,xp_units)
    VALUES($1,0,$2,'active',$3,1,30,true,12480,12000)`,[match,user,{tankId:tank,strategyVersion:revision,talents:{body1:1},skinId:'aurora'}]);
  const previousTank=randomUUID(),previousMatch=randomUUID();
  await db.query("INSERT INTO tanks(id,owner_id,name) VALUES($1,$2,'曾用坦克')",[previousTank,user]);
  await db.query("INSERT INTO polar_tank_skins VALUES($1,$2,'aurora')",[user,previousTank]);
  await db.query(`INSERT INTO polar_matches(id,owner_id,request_id,request_body,mode,rule_version,seed,status,completed_at)
    VALUES($1,$2,$3,'{}','polar','polar-v1',31,'completed',now()-interval '1 day')`,[previousMatch,user,randomUUID()]);
  await db.query(`INSERT INTO polar_entries(match_id,slot,user_id,role,snapshot,place,score,solo_win,coin_units,xp_units)
    VALUES($1,0,$2,'active',$3,2,10,false,10320,11040)`,[previousMatch,user,{tankId:previousTank,strategyVersion:otherRevision,talents:{}}]);
  await migrate(db);
  const old=await getPolarAccount(db,user);
  assert.deepEqual(old.config,{tankId:tank,fileId:file,skinId:'aurora',pageId:2,passive:true,valid:true});
  assert.deepEqual([old.xp,old.coins,old.level,old.pages[1].nodes],[84,45,2,{body1:1}]);
  assert.equal(old.tankSkins[tank],'aurora');
  const imported=(await db.query('SELECT skin,file_id FROM polar_tanks WHERE id=$1',[previousTank])).rows[0];
  assert.deepEqual(imported,{skin:'aurora',file_id:otherFile});
  assert.equal((await getPolarMatch(db,user,match)).loadout.strategyVersion,revision);
  assert.equal((await getPolarHistory(db,user,new URLSearchParams({sameLoadout:'true'}))).matches[0].id,match);
  assert.equal((await db.query('SELECT revision_id FROM polar_files WHERE id=$1',[file])).rows[0].revision_id,revision);
  assert.deepEqual((await db.query('SELECT strategy FROM polar_file_revisions WHERE id=$1',[otherRevision])).rows[0].strategy,polarExample);
  assert.equal((await db.query('SELECT deleted FROM strategy_files WHERE id=$1',[otherFile])).rows[0].deleted,true);
  assert.equal((await db.query('SELECT deleted FROM strategy_files WHERE id=$1',[file])).rows[0].deleted,false);
  await db.query("UPDATE strategy_files SET name='更新排位副本' WHERE id=$1",[file]);
  assert.equal((await db.query('SELECT name FROM polar_files WHERE id=$1',[file])).rows[0].name,'旧策略');
  // Keep this migration subject out of matchmaking fixtures.
  await db.query('UPDATE polar_accounts SET passive=false WHERE user_id=$1',[user]);
}
