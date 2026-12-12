import {HttpError,uuid} from './validation.mjs';
import {validateAiMatch} from './battle-intake.mjs';
import {polarCollectionApi,polarCollectionPath} from './polar-garage.mjs';
import {getPolarAccount,savePolarPage,savePolarConfig,purchasePolarItem,createPolarMatch,
  getPolarMatch,getPolarMatchSummary,getPolarHistory,hasPolarOffline,readPolarOffline} from './polar-store.mjs';

export function polarToolScope(tail,method){
  if((method==='POST' && tail==='/polar/matches') ||
    (method==='GET' && /^\/polar\/matches\/[^/]+\/summary$/.test(tail)))return 'polar_match';
  const collection=tail.startsWith('/polar/') && polarCollectionPath.exec(tail.slice('/polar/'.length));
  if(collection)return collection[1]==='tanks'?'tanks':method==='GET'?'strategy_read':'strategies';
  if(method==='GET' && tail==='/polar/state')return 'polar';
  if(method==='PATCH' && /^\/polar\/pages\/[^/]+$/.test(tail))return 'polar';
  if(method==='POST' && tail==='/polar/training')return 'simulate';
  if(method==='GET' && /^\/polar\/training\/[^/]+$/.test(tail))return 'simulate';
  if(method==='GET' && (tail==='/polar/history' || /^\/polar\/matches\/[^/]+$/.test(tail)))return 'history';
}

export function mobileClient(headers){
  return headers['sec-ch-ua-mobile']==='?1' || /Android|iPhone|iPad|iPod|Mobile|Windows Phone/i.test(headers['user-agent']??'');
}

export async function polarApi({db,user,tool,path,req,params,readBody,throttle}){
  const method=req.method;
  if(!tool && req.headers.authorization)throw new HttpError(403,'AI 请使用获授权的账号接口。');
  if(!tool && mobileClient(req.headers))throw new HttpError(403,'极地大乱斗目前仅开放电脑版。');
  const collection=polarCollectionPath.exec(path);
  if(collection)return polarCollectionApi({db,user,tool,req,readBody,throttle},collection);
  if(method==='GET'){
    if(path==='offline' && !tool)return hasPolarOffline(db,user);
    if(path==='state')return getPolarAccount(db,user);
    if(path==='history')return getPolarHistory(db,user,params);
    const summary=/^matches\/([^/]+)\/summary$/.exec(path);
    if(tool && summary && uuid(summary[1]))return getPolarMatchSummary(db,user,summary[1]);
    const match=/^(matches|training)\/([^/]+)$/.exec(path);
    if(match && uuid(match[2])){
      const expectedMode=match[1]==='training'?'polar-training':tool?'polar':null;
      return getPolarMatch(db,user,match[2],expectedMode,!tool && params.get('view')==='battle');
    }
  }
  if(method==='POST' && path==='offline' && !tool)return readPolarOffline(db,user);
  if(method==='PATCH' && /^pages\/[1-9]\d?$/.test(path)){
    return savePolarPage(db,user,Number(path.slice(6)),await readBody(req));
  }
  if(method==='POST'){
    const body=await readBody(req);
    if(!tool && ['config','matches','training'].includes(path) &&
      (!Number.isInteger(body.desktopWidth)||body.desktopWidth<960))throw new HttpError(403,'请在电脑版界面进行此操作。');
    if(path==='config' && !tool)return savePolarConfig(db,user,body);
    if(path==='shop' && !tool)return purchasePolarItem(db,user,body);
    if(path==='training'||path==='matches'){
      if(tool && path==='matches')validateAiMatch(body);
      await throttle('polar-submit:'+user,30);
      return createPolarMatch(db,user,body,{training:path==='training',ai:Boolean(tool)});
    }
  }
  throw new HttpError(404,'找不到大乱斗接口。');
}
