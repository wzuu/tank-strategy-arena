import {createElement as element} from 'react';
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';
import {Button} from 'glisse';

export function mount(choices){
  const focused=choices.contains(document.activeElement)?document.activeElement.id:null;
  const root=createRoot(choices);
  const props={className:'mobile-login-button',size:'lg',variant:'filled'};
  flushSync(()=>root.render([
    element(Button,{...props,key:'login',id:'mobileLoginStart'},'登录'),
    element(Button,{...props,key:'invite',id:'mobileInviteChoice'},'邀请码登录')
  ]));
  if(focused)document.getElementById(focused)?.focus({preventScroll:true});
}
