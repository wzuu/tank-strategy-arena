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
export function accountPage({api,bind,initAccount,battle}){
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
  function tab(name){
    for(const el of $('accountTabs').querySelectorAll('button'))el.setAttribute('aria-pressed',String(el.dataset.tab===name));
    $('accountUser').hidden=name!=='user';$('accountChange').hidden=name!=='change';$('accountBattle').hidden=name!=='battle';
    $('sessionFeedback').textContent='';
    if(name==='battle')battle();
  }
  async function refresh(){
    const settings=await api('/api/account/settings');
    $('accountIdentity').textContent=settings.nickname;
    const methods=[settings.username && '用户名和密码（'+settings.username+'）',settings.google && 'Google',settings.invite && '邀请码'].filter(Boolean);
    $('loginMethods').textContent='登录方式 · '+(methods.join('、') || '本地测试');
    $('bindGoogle').hidden=!settings.username||settings.google;
    $('setPassword').hidden=Boolean(settings.username)||settings.invite;
    $('changePassword').hidden=!settings.username;
    $('needsPassword').hidden=Boolean(settings.username)||settings.invite;
    $('invitePasswordNote').hidden=!settings.invite;
  }
  $('accountTabs').onclick=e=>{if(e.target.dataset.tab)tab(e.target.dataset.tab);};
  $('needsPassword').onclick=()=>tab('user');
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
    $('changePassword').reset();$('setPassword').reset();tab('user');await refresh();
    const result=new URLSearchParams(location.search).get('google');
    if(result){
      $('sessionFeedback').textContent=({linked:'Google 账号已绑定。',conflict:'这个 Google 账号已被绑定，请选择其他账号。',cancelled:'已取消 Google 授权，可重新绑定。',expired:'登录已过期，请重新登录后绑定。'})[result]??'Google 绑定未完成。';
      history.replaceState(history.state,'',location.pathname);
    }
  }};
}
