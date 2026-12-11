// A null player-tank skin inherits the first starter when preparing a new polar match.
export const defaultTankSkin='dawn';
export const starterSkinNames={dawn:'熔金曙光',frost:'霜境前哨',forge:'赤炉之心'};
export const shopSkins=[
  ['white-patrol','白夜巡哨','雪白窄炮塔、橙色识别带，暖白弹芯','#eee9dc','#fff2cd'],
  ['aurora','极光织幕','墨绿弧甲、青紫灯槽，青色短弹尾','#245353','#6bf0ec'],
  ['icebreaker','赤锈破冰船','铁锈红楔形车首、船舷编号，铜色弹芯','#944936','#db9567'],
  ['driller','冰芯钻探者','工程黄钻头护罩、黑色履带，琥珀短尾','#e3b14f','#ffbf52'],
  ['prism','玄冰棱镜','黑蓝折面装甲、细冰裂纹，蓝白菱形弹芯','#243b55','#bedfff'],
  ['rescue','雪线救援','朱红圆顶、白色探照灯，橙白脉冲弹','#cd5147','#ffc59e'],
  ['buoy','深海浮标','海军蓝密封舱、橘色浮筒，淡蓝环形弹尾','#274a68','#a4e1ff'],
  ['falcon','霜羽游隼','银灰后掠侧甲、细长炮塔，银白短尾','#aebec4','#f0f6ff'],
  ['hammer','冻土重锤','深褐宽履带、铆接前甲，赭金弹芯','#695247','#d49c56'],
  ['observatory','长夜天文台','靛蓝穹顶、黄铜星轨，淡金星点弹尾','#474b82','#fde3a0']
].map(([id,name,description,tank,bullet])=>({id,name,description,tank,bullet,price:6300}));
export const skinNames={...starterSkinNames,...Object.fromEntries(shopSkins.map(s=>[s.id,s.name]))};
export function availableSkins(owned=[]){
  return Object.entries(skinNames).filter(([id])=>Object.hasOwn(starterSkinNames,id)||owned.includes(id));
}
const styles={
  'white-patrol':{detail:'stripe',trim:'#ef9b54',nose:11},
  aurora:{detail:'arc',trim:'#94dfda',nose:12},
  icebreaker:{detail:'prow',trim:'#d7a178',nose:17},
  driller:{detail:'drill',trim:'#52565a',nose:17},
  prism:{detail:'facet',trim:'#93d6ef',nose:15,shot:'diamond'},
  rescue:{detail:'lamp',trim:'#f6e9c6',dome:true},
  buoy:{detail:'float',trim:'#ff9858',dome:true,shot:'ring'},
  falcon:{detail:'wing',trim:'#bdcddd',nose:16},
  hammer:{detail:'rivets',trim:'#d3b18a',nose:11},
  observatory:{detail:'orbit',trim:'#cbb174',dome:true,shot:'star'}
};
const palettes={dawn:['#ae8b54','#fff1ad','#98621e'],frost:['#a6cdde','#dbffff','#42bce3'],forge:['#ae5940','#ffd799','#ef5727']};
export function skinColors(skin){
  if(!Object.hasOwn(palettes,skin)){
    const item=shopSkins.find(s=>s.id===skin);
    if(!item)return null;
    return {skin,tank:item.tank,bullet:item.bullet,trail:item.bullet+'88',style:styles[skin]};
  }
  const [tank,bullet,trail]=palettes[skin];return {skin,tank,bullet,trail};
}
