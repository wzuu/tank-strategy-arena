import {randomInt} from 'node:crypto';
import {transaction} from './db.mjs';
import {displayName,HttpError,uuid} from './validation.mjs';
import {validateFrontlineCommand} from './frontline-command.mjs';
import {inventory,rename,requireTankSkin} from './account-items.mjs';
import {lockAccount} from './polar-store-account.mjs';
import {levelForXp} from '../public/polar-rules.mjs';
import {frontlineEffects,validateFrontlineStrategy,validateFrontlineTalents,drawFrontlineBot,frontlineRules} from './frontline-rules.mjs';
import {frontlineVersions,frontlineSettings} from './frontline-versions.mjs';
import {legacyFrontlineEffects,sharedTurnEffects} from './frontline-talents.mjs';
import {frontlineBotCount} from './frontline-bots.mjs';
import {allowAiMatch,allowBattle,requireActiveAccount} from './battle-intake.mjs';

const weapons=frontlineRules.weapons;
const tanksSql=`SELECT t.id,t.slot,t.name,t.weapon,t.skin AS "skinId",t.file_id AS "fileId",t.page_id AS "pageId",t.name_chosen,
  r.id AS "strategyVersion",r.strategy,p.version AS "talentVersion",p.nodes AS talents
  FROM frontline_tanks t JOIN frontline_files f ON f.id=t.file_id AND NOT f.deleted
  JOIN frontline_file_revisions r ON r.id=f.revision_id JOIN polar_pages p ON p.user_id=t.owner_id AND p.id=t.page_id
  WHERE t.owner_id=$1 ORDER BY t.slot`;
async function teamState(c,user){
  const {rows:[team]}=await c.query(`SELECT t.id,t.name,t.passive,t.elo,t.version,
    t.command_file_id AS "commandFileId",f.revision_id AS "commandVersion"
    FROM frontline_teams t LEFT JOIN frontline_files f ON f.id=t.command_file_id AND NOT f.deleted
    WHERE t.owner_id=$1`,[user]);
  if(!team)return null;
  const {rows:tanks}=await c.query(tanksSql,[user]);
  return {...team,tanks};
}
async function state(c,user){
  await lockAccount(c,user);
  const {rows:pages}=await c.query('SELECT id,name,nodes,version FROM polar_pages WHERE user_id=$1 ORDER BY id',[user]);
  const wallet=await inventory(c,user);
  const team=await teamState(c,user);
  if(team)team.tanks=team.tanks.map(({id,slot,name,weapon,fileId,pageId,skinId,name_chosen})=>({id,slot,name,weapon,fileId,pageId,skinId,name_chosen}));
  const {rows:[activeMatch]}=await c.query(`SELECT m.id,m.status,m.progress FROM frontline_entries e JOIN frontline_matches m ON m.id=e.match_id
    WHERE e.user_id=$1 AND m.mode='frontline' AND m.status IN ('queued','running') ORDER BY e.slot,m.created_at DESC,m.id DESC LIMIT 1`,[user]);
  return {...wallet,level:levelForXp(wallet.xp),pages,team,activeMatch:activeMatch??null};
}
export const getFrontlineState=(db,user)=>transaction(db,c=>state(c,user));
async function commandRevision(c,user,fileId){
  if(!uuid(fileId))return null;
  const {rows:[revision]}=await c.query(`SELECT r.id,r.strategy FROM frontline_files f
    JOIN frontline_file_revisions r ON r.id=f.revision_id AND r.file_id=f.id
    WHERE f.owner_id=$1 AND f.id=$2 AND NOT f.deleted`,[user,fileId]);
  return revision && !validateFrontlineCommand(revision.strategy)?revision:null;
}
export const saveFrontlineTeam=(db,user,body)=>transaction(db,async c=>{
  await c.query('SELECT pg_advisory_xact_lock(812036)');
  const current=await state(c,user);
  const {team,pages,level}=current;
  if(team && body.version!==team.version)throw new HttpError(409,'战队已更新，请刷新后编辑。');
  if(!Array.isArray(body.tanks)||body.tanks.length!==5||typeof body.passive!=='boolean')
    throw new HttpError(422,'请输入五辆坦克和被动参赛设置。');
  const name=displayName(body.name);
  // Pre-command clients omit the property. Only an explicit null disables it.
  const commandFileId=body.commandFileId===undefined?team?.commandFileId??null:body.commandFileId;
  if(commandFileId!==null && !await commandRevision(c,user,commandFileId))
    throw new HttpError(422,'请选择本人极地战线指挥策略，或关闭指挥。');
  await c.query(`INSERT INTO frontline_teams(owner_id,name,passive,command_file_id) VALUES($1,$2,$3,$4)
    ON CONFLICT(owner_id) DO UPDATE SET name=EXCLUDED.name,passive=EXCLUDED.passive,command_file_id=EXCLUDED.command_file_id,
      version=frontline_teams.version+1`,[user,name,body.passive,commandFileId]);
  for(const [i,t] of body.tanks.entries()){
    if(!t||t.slot!==i+1||!weapons.includes(t.weapon)||!uuid(t.fileId))throw new HttpError(422,'槽位、武器或策略无效。');
    const page=pages.find(p=>p.id===t.pageId);
    if(!page||validateFrontlineTalents(page.nodes,level))throw new HttpError(422,'请选择有效的本人天赋页。');
    const {rows:[f]}=await c.query(`SELECT r.strategy FROM frontline_files f JOIN frontline_file_revisions r ON r.id=f.revision_id
      WHERE f.id=$1 AND f.owner_id=$2 AND NOT f.deleted`,[t.fileId,user]);
    if(!f||validateFrontlineStrategy(f.strategy))throw new HttpError(422,'请选择本人极地战线坦克策略。');
    const tankName=displayName(t.name);
    if(team && team.tanks[i]?.name!==tankName)throw new HttpError(409,'请单独提交坦克改名。');
    const skin=t.skinId??'dawn';
    await requireTankSkin(c,user,skin);
    await c.query(`INSERT INTO frontline_tanks(owner_id,slot,name,weapon,skin,file_id,page_id) VALUES($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(owner_id,slot) DO UPDATE SET weapon=EXCLUDED.weapon,skin=EXCLUDED.skin,file_id=EXCLUDED.file_id,page_id=EXCLUDED.page_id`,
      [user,i+1,tankName,t.weapon,skin,t.fileId,t.pageId]);
  }
  return state(c,user);
});
export const renameFrontlineTank=(db,user,body)=>transaction(db,async c=>{
  await c.query('SELECT pg_advisory_xact_lock(812036)');
  const current=await state(c,user),tank=current.team?.tanks.find(t=>t.slot===body.slot);
  if(!tank || !uuid(body.requestId))throw new HttpError(422,'改名请求或槽位无效。');
  const name=displayName(body.name);
  await rename(c,user,'frontline',tank.id,name,body.requestId);
  if(tank.name!==name)await c.query('UPDATE frontline_teams SET version=version+1 WHERE owner_id=$1',[user]);
  return state(c,user);
});
async function roster(c,user){
  const team=await teamState(c,user);
  if(!team||team.tanks.length!==5)return null;
  const command=team.commandFileId?await commandRevision(c,user,team.commandFileId):null;
  if(team.commandFileId && !command)return null;
  const wallet=await inventory(c,user),level=levelForXp(wallet.xp);
  const slots=[];
  for(const t of team.tanks){
    if(validateFrontlineStrategy(t.strategy)||validateFrontlineTalents(t.talents,level))return null;
    if(t.skinId && !['dawn','frost','forge',...wallet.ownedSkins].includes(t.skinId))return null;
    slots.push({...t,level,effects:frontlineEffects(t.talents,t.weapon),effectVersion:frontlineRules.talentVersion});
  }
  return {id:team.id,name:team.name,elo:team.elo,userId:user,slots,
    commandFileId:team.commandFileId,commandVersion:command?.id??null,command:command?.strategy??null};
}
async function opponent(c,active){
  const [near,middle,far]=frontlineRules.elo.windows;
  const {rows}=await c.query(`SELECT t.owner_id FROM frontline_teams t JOIN profiles p ON p.id=t.owner_id
    WHERE t.owner_id<>$1 AND t.passive AND p.restricted_until<=now() AND abs(t.elo-$2)<=$5
    ORDER BY CASE WHEN abs(t.elo-$2)<=$3 THEN 1 WHEN abs(t.elo-$2)<=$4 THEN 2 ELSE 3 END,random()`,[active.userId,active.elo,near,middle,far]);
  for(const row of rows){
    const candidate=await roster(c,row.owner_id);
    if(candidate)return candidate;
  }
  return drawFrontlineBot();
}
export function createFrontlineMatchJob(db,user,body,training,{ai=false}={}){
  if(!uuid(body.requestId))throw new HttpError(422,'请提供 UUID 请求编号。');
  if(!training && (body.seed!==undefined||body.mapId!==undefined||body.referenceId!==undefined))throw new HttpError(422,'正式地图和对手由系统抽取。');
  if(body.seed!==undefined && (!Number.isInteger(body.seed)||body.seed<1||body.seed>0xffffffff))throw new HttpError(422,'种子无效。');
  if(body.mapId!==undefined && (typeof body.mapId!=='string'||!body.mapId))throw new HttpError(422,'未知地图。');
  if(body.useCurrentTeam!==undefined && (typeof body.useCurrentTeam!=='boolean'||!body.referenceId))throw new HttpError(422,'替换己方配置需要参考场次。');
  if(body.referenceId!==undefined&&!uuid(body.referenceId))throw new HttpError(422,'参考场次无效。');
  const mode=training?'training':'frontline',request={mode,seed:body.seed??null,mapId:body.mapId??null,referenceId:body.referenceId??null,useCurrentTeam:body.useCurrentTeam??false};
  return transaction(db,async c=>{
    await c.query('SELECT pg_advisory_xact_lock_shared(812036)');
    await c.query('SELECT pg_advisory_xact_lock(812081)');
    const {rows:[prior]}=await c.query('SELECT id,status,request=$3::jsonb AS same FROM frontline_matches WHERE owner_id=$1 AND request_id=$2',[user,body.requestId,request]);
    if(prior){
      if(!prior.same)throw new HttpError(409,'该请求编号已用于其他比赛。');
      return {id:prior.id,status:prior.status};
    }
    if(ai && !training)await allowAiMatch(c,'frontline');
    await allowBattle(c);
    await requireActiveAccount(c,user);
    let seed=body.seed??randomInt(1,0x100000000);
    let version=frontlineRules.version,settings=frontlineSettings(version),mapSnapshot,teams,playerSlot=0;
    if(body.referenceId){
      const {rows:[prev]}=await c.query(`SELECT m.seed,m.teams,m.map_snapshot,m.rules_snapshot,m.rule_version,e.slot FROM frontline_matches m JOIN frontline_entries e ON e.match_id=m.id
        WHERE m.id=$1 AND e.user_id=$2 AND m.status='completed'`,[body.referenceId,user]);
      if(!prev)throw new HttpError(404,'找不到本人已完成的场次。');
      teams=prev.teams;seed=body.seed??Number(prev.seed);playerSlot=prev.slot;
      version=prev.rule_version;settings=prev.rules_snapshot;
      if(!body.mapId||body.mapId===prev.map_snapshot.id)mapSnapshot=prev.map_snapshot;
      if(body.useCurrentTeam){
        const own=await roster(c,user);
        if(!own)throw new HttpError(422,'请先保存有效的五车战队。');
        // Replacing the participant must not upgrade an archived match's talent rules.
        if(!['frontline-v6','frontline-v7',frontlineRules.version].includes(version)){
          const convert=version==='frontline-v1'||version==='frontline-v2'?legacyFrontlineEffects:sharedTurnEffects;
          for(const slot of own.slots){
            slot.effects=convert(slot.talents,slot.weapon);
            slot.effectVersion=settings.talentVersion??'frontline-talents-v1';
          }
        }
        teams[playerSlot]=own;
      }
    }else{
      const active=await roster(c,user);
      if(!active)throw new HttpError(422,'请先保存完整且有效的五车战队。');
      teams=[active,training?drawFrontlineBot(seed%frontlineBotCount):await opponent(c,active)];
    }
    const maps=frontlineVersions[version]?.maps;
    if(!maps)throw new HttpError(409,'此历史引擎暂无法重跑。');
    mapSnapshot??=body.mapId?maps.find(m=>m.id===body.mapId):maps[seed%maps.length];
    if(!mapSnapshot)throw new HttpError(422,'未知地图。');
    const {rows:[job]}=await c.query(`INSERT INTO frontline_matches(owner_id,request_id,request,mode,seed,teams,map_id,rule_version,map_snapshot,rules_snapshot)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id,status`,[user,body.requestId,request,mode,seed,JSON.stringify(teams),mapSnapshot.id,version,mapSnapshot,settings]);
    for(const [slot,t] of teams.entries())if(t.userId && (!training||slot===playerSlot))
      await c.query('INSERT INTO frontline_entries(match_id,user_id,slot) VALUES($1,$2,$3)',[job.id,t.userId,slot]);
    return job;
  });
}
