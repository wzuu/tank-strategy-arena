import {selectRoomTab} from './room-tabs.mjs';
const $=id=>document.getElementById(id);
export function accountPage({api,bind,initAccount,battle,onNickname}){
  let registering=false;
  const choices={passwordLoginChoice:'账号登录',inviteChoice:'邀请码登录',registerChoice:'注册账号'};
  let selected=null;
  function showMethod(id){
    const form=$('passwordLoginForm');
    registering=id==='registerChoice';
    $('loginChoices').hidden=Boolean(id);
    $('loginBack').hidden=!id;
    $('inviteLogin').hidden=id!=='inviteChoice';
    form.hidden=!(registering || id==='passwordLoginChoice');
    form.elements.password.autocomplete=registering?'new-password':'current-password';
    form.elements.password.value='';
    $('invite').value='';
    $('passwordAction').textContent=registering?'注册并登录':'登录';
    $('loginHeading').textContent=choices[id]??'登录竞技场';
    $('accountFeedback').textContent='';
    const focus=id?(id==='inviteChoice'?$('invite'):form.elements.username):$(selected??'googleLogin');
    selected=id;
    focus.focus({preventScroll:true});
  }
  for(const id of Object.keys(choices))$(id).onclick=()=>showMethod(id);
  $('loginBack').onclick=()=>showMethod(null);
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
  let nicknameRevision=0;
  bind('editNickname','submit',async e=>{
    e.preventDefault();
    const form=e.currentTarget,input=form.elements.nickname,button=form.querySelector('button');
    if(button.disabled)return;
    button.disabled=true;nicknameRevision++;
    try{
      const {nickname}=await api('/api/account/nickname','PATCH',{nickname:input.value});
      input.value=nickname;onNickname(nickname);$('sessionFeedback').textContent='昵称已保存。';
    }finally{nicknameRevision++;button.disabled=false;}
  },'sessionFeedback');
  async function refresh(){
    const revision=nicknameRevision;
    const settings=await api('/api/account/settings');
    if(revision===nicknameRevision){
      $('editNickname').elements.nickname.value=settings.nickname;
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
  return {async open(){
    $('changePassword').reset();$('setPassword').reset();tab($('accountUserTab'));await refresh();
    const result=new URLSearchParams(location.search).get('google');
    if(result){
      $('sessionFeedback').textContent=({linked:'Google 账号已绑定。',conflict:'这个 Google 账号已被绑定，请选择其他账号。',cancelled:'已取消 Google 授权，可重新绑定。',expired:'登录已过期，请重新登录后绑定。'})[result]??'Google 绑定未完成。';
      history.replaceState(history.state,'',location.pathname);
    }
  }};
}
