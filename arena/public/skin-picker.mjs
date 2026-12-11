import {availableSkins} from './skins.mjs';
import {paintBattle} from './replay-render.mjs';

export function skinPicker(group,current,choose,classicColors,ownedSkins,paintDefault){
  group.className='skin-cards';
  group.setAttribute('role','group');
  group.setAttribute('aria-label','坦克皮肤');
  const choices=availableSkins(ownedSkins);
  if(paintDefault)choices.push(['','默认外观']);
  if(current==='legacy')choices.push(['legacy','经典外观']);
  group.replaceChildren();
  function select(skin){
    for(const card of group.children)card.setAttribute('aria-pressed',String(card.dataset.skin===skin));
  }
  for(const [skin,title] of choices){
    const card=document.createElement('button');
    card.type='button';card.dataset.skin=skin;card.setAttribute('aria-label',title);card.title=title;
    if(skin===''){
      const canvas=document.createElement('canvas');
      canvas.width=200;canvas.height=90;
      paintDefault(canvas,null);card.append(canvas);
    }else if(skin==='legacy'){
      const canvas=document.createElement('canvas');
      canvas.width=150;canvas.height=72;
      paintBattle(canvas.getContext('2d'),150,72,{width:150,height:72,walls:[]},{tanks:[[0,46,36,0,true,0,null]],bullets:[[105,36,4,'normal',0]],lasers:[],powerups:[]},null,null,[classicColors]);
      card.append(canvas);
    }else{
      const img=new Image();img.src='/art-'+skin+'.webp';img.alt='';card.append(img);
    }
    group.append(card);
    card.onclick=()=>{select(skin);choose(skin);};
  }
  select(current);
}
