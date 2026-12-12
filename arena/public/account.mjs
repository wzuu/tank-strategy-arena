import {confirmAction} from './confirm-action.mjs';
import {selectRoomTab} from './room-tabs.mjs';
const $=id=>document.getElementById(id);
let glisseStylesRequest;
export function ensureGlisseStyles(){
  const existing=$('glisse-styles');
  if(existing?.dataset.loaded==='true' || existing?.sheet)return Promise.resolve();
  if(glisseStylesRequest)return glisseStylesRequest;
  const link=existing??document.createElement('link');
  if(!existing){link.id='glisse-styles';link.rel='stylesheet';link.href='/generated/glisse.css';}
  glisseStylesRequest=new Promise((resolve,reject)=>{
    link.addEventListener('load',()=>{link.dataset.loaded='true';resolve();},{once:true});
    link.addEventListener('error',()=>reject(new Error('Glisse 样式加载失败。')),{once:true});
    if(!existing)document.head.prepend(link);
  }).catch(error=>{
    link.remove();glisseStylesRequest=null;throw error;
  });
  return glisseStylesRequest;
}
export function accountPage({api,bind,initAccount,battle,onNickname}){
  let registering=false,selected=null;
  const choices={passwordLoginChoice:'账号登录',inviteChoice:'邀请码登录',registerChoice:'注册账号'};
  const page=$('loginPage'),mobileChoices=$('mobileLoginChoices');
  const mobile=matchMedia('(max-width:959px)');
  function showMethod(view,{method=null,focus}={}){
    const form=$('passwordLoginForm');
    page.dataset.loginView=view;
    registering=method==='registerChoice';
    $('loginChoices').hidden=view==='form';
    $('loginBack').hidden=view==='start';
    $('loginBack').lastChild.textContent=view==='methods'?'返回':'返回登录方式';
    $('inviteLogin').hidden=method!=='inviteChoice';
    form.hidden=!(registering || method==='passwordLoginChoice');
    form.elements.password.autocomplete=registering?'new-password':'current-password';
    form.elements.password.value='';
    $('invite').value='';
    $('passwordAction').textContent=registering?'注册并登录':'登录';
    $('loginHeading').textContent=choices[method]??'登录竞技场';
    $('accountFeedback').textContent='';
    focus?.focus({preventScroll:true});
  }
  function openMethod(method,opener=method){
    selected=opener;
    const focus=method==='inviteChoice'?$('invite'):$('passwordLoginForm').elements.username;
    showMethod('form',{method,focus});
  }
  for(const id of Object.keys(choices))$(id).onclick=()=>openMethod(id);
  mobileChoices.onclick=e=>{
    const button=e.target.closest('button');
    if(button?.id==='mobileLoginStart')showMethod('methods',{focus:$('googleLogin')});
    if(button?.id==='mobileInviteChoice')openMethod('inviteChoice',button.id);
  };
  $('loginBack').onclick=()=>{
    if(!mobile.matches){
      showMethod('start',{focus:$(selected==='mobileInviteChoice'?'inviteChoice':selected)});
    }else if(page.dataset.loginView==='methods' || selected==='mobileInviteChoice'){
      showMethod('start',{focus:$(page.dataset.loginView==='methods'?'mobileLoginStart':selected)});
    }else{
      showMethod('methods',{focus:$(selected==='inviteChoice'?'googleLogin':selected)});
    }
  };
  let enhanced=false;
  async function enhanceMobileLogin(){
    if(!mobile.matches || !document.body.classList.contains('signed-out') || enhanced)return;
    enhanced=true;
    try{
      await ensureGlisseStyles();
      const {mount}=await import('/generated/mobile-login.mjs');
      mount(mobileChoices);
    }catch{
      enhanced=false;
    }
  }
  mobile.addEventListener('change',enhanceMobileLogin);
  bind('passwordLoginForm','submit',async e=>{
    e.preventDefault();
    const form=e.currentTarget,button=$('passwordAction');
    button.disabled=true;
    try{
      await api(registering?'/api/auth/register':'/api/auth/password','POST',Object.fromEntries(new FormData(form)));
      form.reset();await initAccount();
    }finally{button.disabled=false;}
  });
  function tab(button){
    selectRoomTab(button);
    $('sessionFeedback').textContent='';
    if(button.id==='accountBattleTab')battle();
  }
  let nicknameRevision=0,profile={},resume=null,pendingName=null;
  const nicknameInput=$('editNickname').elements.nickname;
  function cardCount(){
    const count=profile.renameCards??0;
    $('nicknameCards').textContent='持有改名卡 '+count+' 张 · '+(profile.name_chosen?'修改昵称消耗 1 张':'首次命名免费');
    if(!count&&profile.renamePrice===null)$('nicknameCards').textContent+=' · 改名卡商品已下架';
    $('nicknameShop').hidden=count>0||profile.renamePrice===null;
    $('nicknameShop').textContent='前往商城购买改名卡'+(profile.renamePrice?' · '+profile.renamePrice.toLocaleString('zh-CN')+' 金币':'');
    $('accountCoins').textContent='当前余额 '+(profile.coins??0).toLocaleString('zh-CN',{maximumFractionDigits:3})+' 金币';
  }
  async function refreshCards(){
    const current=profile,revision=nicknameRevision;
    const {renameCards,renamePrice,coins}=await api('/api/account/inventory');
    if(profile!==current||revision!==nicknameRevision||location.pathname!=='/account')return false;
    Object.assign(profile,{renameCards,renamePrice,coins});cardCount();return true;
  }
  nicknameInput.addEventListener('focus',()=>{void refreshCards().catch(()=>{});});
  $('nicknameShop').addEventListener('click',()=>{resume={owner:profile.nickname,name:nicknameInput.value};});
  bind('redeemCode','submit',async e=>{
    e.preventDefault();const form=e.currentTarget,button=form.querySelector('button');button.disabled=true;
    try{
      if(form.elements.code.value.trim()==='superadmin'){window.open('/management','_blank','noopener,noreferrer');form.reset();return;}
      const reward=await api('/api/account/redeem','POST',{code:form.elements.code.value});
      Object.assign(profile,reward);cardCount();form.reset();
      $('redeemReward').textContent='兑换成功，获得 '+reward.quantity+(reward.reward==='coins'?' 金币':' 张改名卡')+'。当前余额 '+reward.coins+' 金币，持有改名卡 '+reward.renameCards+' 张。';
    }catch(e){$('redeemReward').textContent=e.message;}finally{button.disabled=false;}
  });

  bind('editNickname','submit',async e=>{
    e.preventDefault();
    const form=e.currentTarget,input=form.elements.nickname,button=form.querySelector('button');
    if(button.disabled)return;
    button.disabled=true;nicknameRevision++;
    try{
      const value=input.value.normalize('NFKC').trim();
      const changed=profile.nickname!==value;
      if(changed && profile.name_chosen){
        if(!await refreshCards()||input.value.normalize('NFKC').trim()!==value)return;
        if(!profile.renameCards)throw Error(profile.renamePrice===null?'改名卡不足，商品已下架。':'改名卡不足，请先去商城购买。');
        if(!await confirmAction({title:'修改玩家昵称？',description:'将使用 1 张改名卡，把昵称改为「'+value+'」。',accept:'使用改名卡'}))return;
      }
      if(pendingName?.name!==value)pendingName={name:value,id:crypto.randomUUID()};
      let result;
      try{result=await api('/api/account/nickname','PATCH',{nickname:value,renameRequestId:pendingName.id});}
      catch(error){
        if(error.message.includes('改名卡不足'))await refreshCards().catch(()=>{});
        throw error;
      }
      pendingName=null;const {nickname}=result;
      Object.assign(profile,result,{name_chosen:profile.name_chosen||changed});cardCount();
      input.value=nickname;onNickname(nickname);$('sessionFeedback').textContent='昵称已保存。';
    }finally{nicknameRevision++;button.disabled=false;}
  },'sessionFeedback');
  async function refresh(){
    const revision=nicknameRevision;
    const settings=await api('/api/account/settings');
    if(revision===nicknameRevision){
      profile=settings;cardCount();nicknameInput.value=resume?.owner===settings.nickname?resume.name:settings.nickname;resume=null;
      if(new URLSearchParams(location.search).get('edit')==='nickname')nicknameInput.focus();
      $('accountIdentity').textContent=settings.nickname;
    }
    const methods=[settings.username && '用户名和密码（'+settings.username+'）',settings.google && 'Google',settings.invite && '邀请码'].filter(Boolean);
    $('loginMethods').textContent='登录方式 · '+(methods.join('、') || '本地测试');
    $('bindGoogle').hidden=!settings.username||settings.google;
    $('setPassword').hidden=Boolean(settings.username)||settings.invite;
    $('changePassword').hidden=!settings.username;
    $('needsPassword').hidden=Boolean(settings.username)||settings.invite;
    $('invitePasswordNote').hidden=!settings.invite;
  }
  $('accountTabs').onclick=e=>{if(e.target.matches('[role=tab]'))tab(e.target);};
  $('needsPassword').onclick=()=>{tab($('accountUserTab'));$('accountUserTab').focus();};
  bind('bindGoogle','click',async()=>{const {url}=await api('/api/account/google','POST',{});location.assign(url);},'sessionFeedback');
  for(const [id,path] of [['setPassword','password'],['changePassword','change-password']]){
    bind(id,'submit',async e=>{
      e.preventDefault();const form=e.currentTarget,data=Object.fromEntries(new FormData(form));
      if(id==='changePassword' && data.confirmation!==data.password)throw new Error('两次输入的新密码不一致。');
      await api('/api/account/'+path,'POST',data);
      form.reset();await refresh();$('sessionFeedback').textContent='密码已保存。';
    },'sessionFeedback');
  }
  return {enhanceMobileLogin,async open(){
    $('redeemReward').textContent='';$('redeemCode').reset();$('changePassword').reset();$('setPassword').reset();tab($('accountUserTab'));await refresh();
    const result=new URLSearchParams(location.search).get('google');
    if(result){
      $('sessionFeedback').textContent=({linked:'Google 账号已绑定。',conflict:'这个 Google 账号已被绑定，请选择其他账号。',cancelled:'已取消 Google 授权，可重新绑定。',expired:'登录已过期，请重新登录后绑定。'})[result]??'Google 绑定未完成。';
      history.replaceState(history.state,'',location.pathname);
    }
  }};
}
