import {transaction} from './db.mjs';
import {HttpError,uuid} from './validation.mjs';
import {aiEditor,revisions,editLibraryFile,listLibraryFiles} from './collection.mjs';
import {validateAiMatch} from './battle-intake.mjs';
import {mobileClient} from './polar-api.mjs';
import {frontlineRules,frontlineSchema,frontlineExample,frontlineSquadExample} from './frontline-rules.mjs';
import {FRONTLINE_MAPS} from './frontline-maps.mjs';
import {HZ} from './frontline-engine-combat.mjs';
import {getFrontlineState,saveFrontlineTeam,renameFrontlineTank,createFrontlineMatchJob} from './frontline-store.mjs';
import {getFrontlineHistory,getFrontlineMatch,getFrontlineMatchSummary,getFrontlineReview,getFrontlineStream} from './frontline-store-queue.mjs';

const filePath=/^collection\/files(?:\/([^/]+)(\/versions)?)?$/;
// Derive the same discrete, concurrent timers used by attack() for all legal
// passive reload bonuses. Transient buffs are described separately by node.
const maxReduction=frontlineRules.talents.filter(t=>t.effect==='reload'&&!t.conditional)
  .reduce((sum,t)=>sum+t.perRank*t.max,0);
const firingTiming=Object.fromEntries(FRONTLINE_MAPS.map(map=>[map.id,Object.fromEntries(
  frontlineRules.weapons.filter(w=>w!=='shield').map(weapon=>{
    const config={...frontlineRules.equipment[weapon],...(map.mode==='capture'?frontlineRules.captureEquipment[weapon]:{}),
      ...frontlineRules.mapTuning[map.id]?.equipment?.[weapon]};
    const delay=Array.from({length:maxReduction+1},(_,percent)=>
      Math.max(Math.ceil(config.interval*HZ),Math.ceil(config.reload*((100-percent)/100)*HZ),1)/HZ);
    return [weapon,{interval:config.interval,reload:config.reload,emptyDelayByReduction:delay}];
  })
)]));
export const frontlineDiscovery=()=>({...frontlineRules,firingTiming,simulationHz:HZ,
  firingTimingGuide:'各图、各装备的 emptyDelayByReduction 按常驻装填缩短百分数索引，从 0 开始。数值为弹匣打空到下一发的最短秒数，假定瞄准就绪、持续开火、无临时增益。射击间隔和装填同时计时。无限火力期间免装填，攻击间隔统一采用 overtimePolicy.fireInterval，护盾不变。',
  schema:frontlineSchema,example:frontlineExample,squadExample:frontlineSquadExample,
  maps:Object.values(FRONTLINE_MAPS),guideUrl:'/training-api/frontline',promptUrl:'/strategy-prompt/frontline'});
export function frontlineScope(tail,method){
  if(!tail.startsWith('/frontline/'))return;
  const path=tail.slice('/frontline/'.length);
  if(filePath.test(path))return method==='GET'?'strategy_read':'strategies';
  if(path==='state' && method==='GET'||path==='team' && method==='POST')return 'tanks';
  if(path==='training' && method==='POST'||/^training\/[^/]+$/.test(path)&&method==='GET')return 'simulate';
  if((path==='history'||/^matches\/[^/]+$/.test(path)) && method==='GET')return 'history';
  if((path==='matches' && method==='POST') ||
    (method==='GET' && /^matches\/[^/]+\/summary$/.test(path)))return 'frontline_match';
}
export async function frontlineApi({db,user,tool,path,req,params,readBody,throttle}){
  const method=req.method;
  if(mobileClient(req.headers))throw new HttpError(403,'该模式暂仅支持电脑版');
  if(!tool&&req.headers.authorization)throw new HttpError(403,'AI 请使用授权账号接口。');
  const f=filePath.exec(path);
  if(f){
    const [,id,versions]=f;
    if(id&&!uuid(id))throw new HttpError(404,'找不到极地战线策略。');
    if(method==='GET'){
      if(versions)return {versions:await revisions(db,user,id,'frontline')};
      const files=await listLibraryFiles(db,user,'frontline');
      if(!id)return {files};
      const row=files.find(f=>f.id===id);
      if(!row)throw new HttpError(404,'找不到本人策略。');
      return row;
    }
    if(!versions && (method==='POST'&&!id || ['PATCH','DELETE'].includes(method)&&id)){
      await throttle('frontline-library:'+user,60);
      const body=method==='DELETE'?{}:await readBody(req);
      const editor=tool&&method!=='DELETE'?aiEditor(body):undefined;
      return transaction(db,async c=>{
        await c.query('SELECT pg_advisory_xact_lock(812036)');
        return editLibraryFile(c,user,id,method,body,editor,'frontline');
      });
    }
  }
  if(method==='GET'){
    if(path==='state')return getFrontlineState(db,user);
    if(path==='history')return getFrontlineHistory(db,user,params);
    const summary=/^matches\/([^/]+)\/summary$/.exec(path);
    if(tool && summary && uuid(summary[1]))return getFrontlineMatchSummary(db,user,summary[1]);
    const review=/^matches\/([^/]+)\/review$/.exec(path);
    if(!tool && review && uuid(review[1]))return getFrontlineReview(db,user,review[1],params);
    const m=/^(matches|training)\/([^/]+)(\/stream)?$/.exec(path);
    if(m&&uuid(m[2])){
      const mode=m[1]==='training'?'training':'frontline';
      if(params.getAll('after').length>1)throw new HttpError(422,'重复的起始位置。');
      if(!m[3])return getFrontlineMatch(db,user,m[2],mode,Boolean(tool),params.get('after')??'0');
      if(!tool){
        if(params.getAll('round').length>1||params.getAll('tail').length>1)throw new HttpError(422,'回放位置无效。');
        return getFrontlineStream(db,user,m[2],mode,params.get('after')??'0',params.get('round'),params.get('tail'));
      }
    }
  }
  if(method==='POST'){
    const body=await readBody(req);
    if(!tool && (!Number.isInteger(body.desktopWidth)||body.desktopWidth<960))throw new HttpError(403,'该模式暂仅支持电脑版');
    if(path==='team')return saveFrontlineTeam(db,user,body);
    if(path==='team/rename'&&!tool)return renameFrontlineTank(db,user,body);
    if(path==='training'||path==='matches'){
      if(tool && path==='matches')validateAiMatch(body);
      await throttle('frontline-submit:'+user,30);
      return createFrontlineMatchJob(db,user,body,path==='training',{ai:Boolean(tool)});
    }
  }
  throw new HttpError(404,'找不到极地战线接口。');
}
