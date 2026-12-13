import {el,button} from './frontline-garage.mjs';

const tasks={anchor:'主占',push:'跟进',support:'支援',guard:'守门',intercept:'拦截',flank:'绕后',heal:'补给',position:'定点'};
const actions={objective:'争夺目标',flank:'绕侧',intercept:'拦截',health:'取血包',enemy:'接敌',hold:'守位',cover:'掩护',ally:'交接',position:'定点',order:'执行队令'};
const routes={left:'左路',direct:'中路',right:'右路'};
const reasons={following:'执行队令','tank-rule':'按本车策略行动',blocked:'前路受阻',unreachable:'目标不可达',
  unassigned:'未分配任务','no-pack':'无可用血包',expired:'队令到期',released:'达到解除条件'};
const point=p=>p?p.x.toFixed(1)+', '+p.y.toFixed(1):'—';
const time=s=>Math.floor(s/60)+':'+(s%60).toFixed(2).padStart(5,'0');
const rule=i=>i<0?'默认':'规则 '+(i+1);
const task=o=>(tasks[o.task]??'无任务')+(o.route?' · '+routes[o.route]:'');
const ultimates={body13:'断尾求生',fire13:'转火整备',tactic13:'补给援护'};
function talentAction(record){
  const {effect,targetSlot,targetHp,duration,reloadSaved,readySaved}=record;
  if(effect==='survive')return '保留 1 血';
  if(effect==='retarget')return '转向敌方 '+targetSlot+' 号，加快瞄准 '+duration+' 秒'+
    (readySaved?'，提前 '+readySaved+' 秒就绪':readySaved===0?'，就绪时间不变':'');
  if(effect==='reload')return '装填缩短 '+reloadSaved+' 秒';
  if(effect==='aid')return (record.source==='relief'?'争夺接应，':record.source==='pack'?'拾包援护，':'')+'我方 '+targetSlot+' 号恢复 1 血，现有 '+targetHp+' 血';
  return '天赋生效';
}
function fill(body,records){
  let previous;
  for(const record of records){
    const {t,hp,ruleIndex,move,order}=record;
    const row=body.insertRow();
    const cell=(text,extra)=>{
      const td=row.insertCell();td.textContent=text;
      if(extra)td.append(el('small',extra));
    };
    cell(time(t),hp+' 血');
    if(record.type==='talent'){
      cell(ultimates[record.talentId]??'终极天赋','第 '+record.count+' 次'+(record.effect==='reload'?' · 装填结算':'触发'));
      cell(talentAction(record));
      cell(point(record),'我方 '+record.slot+' 号');
      // The next decision still follows the preceding order, not this event.
      continue;
    }
    if(order){
      const changed=previous && previous.task && order.task && task(previous)!==task(order);
      cell((changed?'改派 · ':'')+task(order),rule(order.plan)+(order.priority!=null?' · 优先 '+order.priority:''));
      cell(actions[move]??move,reasons[order.reason]??'');
      cell(point(order.position),'去往 '+point(order.destination));
    }else{
      cell('自主行动');
      cell(actions[move]??move,rule(ruleIndex));
      cell('未记录');
    }
    previous=order;
  }
}

// Requests are initiated only by opening the owner's history panel. Decisions
// stay out of playback packets, including the first segment and the archive.
export function frontlineReview(item,api){
  const own=item.participants?.find(team=>team.slot===item.slot);
  if(!own?.tanks?.length)return null;
  const panel=el('details',null,'frontline-review');
  const filters=el('div',null,'review-filters'),round=el('select'),slot=el('select');
  round.setAttribute('aria-label','复盘局号');slot.setAttribute('aria-label','复盘坦克');
  for(const r of item.rounds)round.add(new Option('第 '+r.number+' 局',r.number));
  for(const t of own.tanks)slot.add(new Option(t.slot+' 号 · '+t.name,t.slot));
  filters.append(round,slot);
  const status=el('div');status.setAttribute('role','status');
  const scroll=el('div',null,'review-scroll'),table=el('table',null,'report-table');
  const header=table.createTHead().insertRow(),body=table.createTBody();
  for(const title of ['时间','队令 / 天赋','实际动作','位置与目的地'])header.append(el('th',title));
  scroll.append(table);
  let request,loaded=false,cursors=[0],page=0,tail=false,recoveryAfter=0;
  const jump=button('查看本局末段',()=>reset(!tail));
  jump.hidden=true;filters.append(jump);
  const next=button('下一段',()=>load(page+1));
  const prev=button('上一段',()=>load(page-1));
  const retry=button('重试',()=>load(page));
  const nav=el('div',null,'review-pages');
  nav.append(prev,status,retry,next);
  panel.append(el('summary','我方决策复盘'),filters,nav,scroll);
  function reset(end=false){
    tail=end;cursors=[tail?recoveryAfter:0];loaded=false;void load(0);
  }
  async function load(index){
    page=index;
    request?.abort();
    request=new AbortController();
    const {signal}=request;
    const params=new URLSearchParams({round:round.value,slot:slot.value,after:cursors[index]});
    if(tail&&!index&&!cursors[0])params.set('tail','1');
    scroll.hidden=retry.hidden=prev.hidden=next.hidden=jump.hidden=true;
    status.textContent='正在读取决策…';
    loaded=false;
    try{
      let data;
      do{
        data=await api('/api/frontline/matches/'+item.id+'/review?'+params,'GET',undefined,signal);
        if(signal.aborted || !panel.isConnected)return;
        params.set('after',data.cursor);
        params.delete('tail');
      }while(data.more && !data.decisions.length);
      loaded=true;
      recoveryAfter=data.recoveryAfter??0;
      jump.textContent=tail?'回到本局开头':recoveryAfter?'查看续算决策':'查看本局末段';
      jump.hidden=!data.canSeekEnd&&!recoveryAfter;
      cursors.length=index+1;
      body.replaceChildren();fill(body,data.decisions);
      scroll.hidden=!data.decisions.length;
      scroll.scrollTop=0;
      status.textContent=data.decisions.length?(data.commanded?'启用指挥':'未启用指挥')+' · 本段 '+data.decisions.length+' 条记录':'本段暂无决策记录。';
      prev.hidden=index===0;
      next.hidden=!data.more;
      if(data.more)cursors.push(data.cursor);
    }catch(error){
      if(signal.aborted || !panel.isConnected)return;
      status.textContent=error.message;retry.hidden=false;
    }
  }
  panel.ontoggle=()=>{
    if(!panel.open)request?.abort();
    else if(!loaded)reset();
  };
  round.onchange=()=>reset();
  slot.onchange=()=>reset(tail);
  return panel;
}
