import {levelForXp,polarRules,xpForLevel} from './polar-rules.mjs';

// All rewards accumulate in 1/120 units. Use a reduced fraction when a
// repeating decimal would make the displayed ledger impossible to add exactly.
export function formatPolarAmount(value){
  const units=Math.round(Number(value)*120),remainder=units%120;
  if(remainder%3===0)return (units/120).toLocaleString('zh-CN',{maximumFractionDigits:3});
  let a=120,b=remainder;
  while(b){[a,b]=[b,a%b];}
  const whole=Math.floor(units/120),fraction=(remainder/a)+'/'+(120/a);
  return whole?whole.toLocaleString('zh-CN')+' 又 '+fraction:fraction;
}

const compactAmount=new Intl.NumberFormat('zh-CN',{notation:'compact',maximumFractionDigits:1});
const shortAmount=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2});
const arc='M 9 84 A 72 72 0 1 1 151 84';

export function accountProgress(account,compact=false){
  const gauge=document.createElement('div');
  gauge.className='account-progress'+(compact?' compact':'');
  gauge.setAttribute('role','img');
  gauge.innerHTML=`<div class="progress-dial">
    <svg viewBox="0 0 160 94" aria-hidden="true" fill="none">
      <path class="dial-scale" d="${arc}" pathLength="100"/>
      <path class="dial-track" d="${arc}"/>
      <path class="dial-fill" d="${arc}" pathLength="100"/>
    </svg>
    <div class="progress-level"><b></b><span>级</span></div>
  </div>
  <div class="progress-readings"><div class="progress-coins"><i aria-hidden="true"></i><strong></strong><span>金币</span></div>
    <small class="progress-xp"></small></div>`;
  const xp=account?.xp,coins=account?.coins;
  const known=Number.isFinite(xp),level=known?levelForXp(xp):null;
  const full=level===polarRules.xpThresholds.length;
  const earned=known?xp-xpForLevel(level):0;
  const needed=known&&!full?xpForLevel(level+1)-xpForLevel(level):0;
  const percent=full?100:needed?100*earned/needed:0;
  const fill=gauge.querySelector('.dial-fill');
  fill.setAttribute('stroke-dasharray',percent+' 100');
  if(!percent)fill.setAttribute('visibility','hidden');
  const wallet=Number.isFinite(coins)?formatPolarAmount(coins):'—';
  const balance=gauge.querySelector('.progress-coins strong');
  balance.textContent=Number.isFinite(coins)?(coins>=1000000?compactAmount.format(coins):shortAmount.format(coins)):'—';
  gauge.querySelector('.progress-level b').textContent=level??'—';
  const progress=full?'已满级':known?shortAmount.format(earned)+' / '+needed+' 经验':'经验待更新';
  gauge.querySelector('.progress-xp').textContent=progress;
  const label=known?'等级 '+level+'，累计 '+formatPolarAmount(xp)+' 经验，'+(full?'已满级':'本级 '+formatPolarAmount(earned)+' / '+needed+' 经验'):'等级与经验待更新';
  gauge.title=label+'，'+wallet+' 金币';
  gauge.setAttribute('aria-label',gauge.title);
  return gauge;
}
