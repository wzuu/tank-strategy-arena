import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {Button} from 'glisse';

const tankIcon=()=>h('svg',{viewBox:'0 0 48 21','aria-hidden':true},[
  h('use',{href:'#i-tank',key:'tank'}),h('path',{d:'m40 7 4 4 4-4',fill:'none',stroke:'currentColor',strokeWidth:'2',strokeLinecap:'round',strokeLinejoin:'round',key:'arrow'})
]);
const battleIcon=()=>h('svg',{viewBox:'0 0 24 24','aria-hidden':true},h('use',{href:'#i-gamepad'}));
const garageIcon=()=>h('svg',{viewBox:'0 0 24 24','aria-hidden':true},h('path',{d:'M4 13h16v6H4zM8 13V9h8v4m-2-4 5-4M7 16h.01M12 16h.01M17 16h.01'}));
const trophyIcon=()=>h('svg',{viewBox:'0 0 24 24','aria-hidden':true},h('use',{href:'#i-trophy'}));
const navigation=[
  {value:'/',href:'/',label:'对战',icon:battleIcon()},
  {value:'/tanks',href:'/tanks',label:'坦克',icon:garageIcon()},
  {value:'/leaderboard',href:'/leaderboard',label:'排行榜',icon:trophyIcon()}
];

export function mountMobileControls({tankHost,navHost,startHost,promptHost,tankListHost,onTankClick,onNavigate,onStartRank,onPrompt}){
  const tankRoot=createRoot(tankHost),navRoot=createRoot(navHost),startRoot=createRoot(startHost),promptRoot=createRoot(promptHost),tankListRoot=createRoot(tankListHost);
  function navButton(value,label,icon,selected){
    return h(Button,{
      key:value,type:'button',size:'lg',variant:'glass',icon,
      className:'mobile-glisse-nav-button',
      'aria-current':selected?'page':undefined,
      onClick:()=>onNavigate(value)
    },label);
  }
  function update({tankName,activePath,expanded,startVisible,startDisabled,startLabel,promptVisible}){
    const name=tankName||'配置坦克';
    tankRoot.render(h(Button,{
      id:'mobileTankButton',className:'mobile-tank-button',size:'lg',variant:'glass',icon:tankIcon(),
      'aria-label':name==='配置坦克'?name:'配置出战坦克，当前 '+name,
      'aria-haspopup':'true','aria-expanded':String(expanded),'aria-controls':'mobileTankPicker',onClick:onTankClick
    },h('span',{className:'mobile-tank-label'},name)));
    navHost.setAttribute('aria-label','手机主导航');
    navRoot.render(h('div',{className:'mobile-glisse-tabs'},navigation.map(item=>navButton(item.value,item.label,item.icon,item.value===activePath))));
    promptRoot.render(promptVisible?h(Button,{id:'mobileArenaPrompt',className:'mobile-prompt-button',size:'lg',variant:'filled',onClick:onPrompt},'复制 AI 连接指令'):null);
    startRoot.render(startVisible?h(Button,{
      id:'mobileRankButton','data-battle-start':'',className:'mobile-rank-button',size:'lg',variant:'filled',icon:battleIcon(),
      disabled:startDisabled,onClick:onStartRank
    },startLabel||'开始排位'):null);
  }
  function renderTankOptions(tanks,selectedId,onSelect,pending=false){
    tankListRoot.render(h('div',{className:'mobile-tank-options'},tanks.map(tank=>h(Button,{
      key:tank.id,type:'button',size:'lg',variant:'glass',
      className:'mobile-tank-option',
      'aria-pressed':tank.id===selectedId,disabled:pending,
      icon:h('img',{src:'/art-'+(tank.skin||'dawn')+'.webp',alt:'',className:'mobile-tank-option-image'}),
      onClick:()=>onSelect(tank)
    },h('span',{className:'mobile-tank-option-details'},
      h('strong',null,tank.name),h('small',null,tank.file_name||'未绑定策略')),
      tank.id===selectedId?h('span',{className:'mobile-tank-selected'},'当前出战'):null
    ))));
  }
  return {update,renderTankOptions};
}
