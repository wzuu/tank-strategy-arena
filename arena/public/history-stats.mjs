const series=[['wins','#197354'],['draws','#ad7217'],['losses','#a64850']];
const $=id=>document.getElementById(id);

function calendarMonths(rows) {
  if (!rows.length) return [];
  const byMonth=new Map(rows.map(row=>[row.month,row]));
  const first=new Date(rows[0].month+'-01T00:00:00Z'),last=rows.at(-1).month;
  const result=[];
  for (let month=rows[0].month;month<=last;month=first.toISOString().slice(0,7)) {
    result.push(byMonth.get(month) ?? {month,games:0,wins:0,draws:0,losses:0});
    first.setUTCMonth(first.getUTCMonth()+1);
  }
  return result;
}
function canvasContext(id,height) {
  const canvas=$(id),width=canvas.clientWidth,scale=Math.min(devicePixelRatio || 1,3);
  canvas.width=Math.round(width*scale);
  canvas.height=Math.round(height*scale);
  const ctx=canvas.getContext('2d');
  ctx.scale(scale,scale);
  return {ctx,width};
}
function draw(totals,months) {
  if (!$('statsData').getBoundingClientRect().width) return;
  const distribution=canvasContext('resultChart',16);
  let left=0;
  for (const [key,color] of series) {
    const width=distribution.width*totals[key]/totals.games;
    distribution.ctx.fillStyle=color;
    distribution.ctx.fillRect(left,0,width,16);
    left+=width;
  }
  const {ctx,width}=canvasContext('trendChart',136);
  const baseline=108,margin=27,plot=width-margin-4,band=plot/months.length;
  const high=months.reduce((max,row)=>Math.max(max,row.games),1);
  ctx.fillStyle=getComputedStyle($('trendChart')).color;
  ctx.font='11px system-ui';
  ctx.fillText(String(high),0,14);
  ctx.fillText('0',0,baseline+2);
  ctx.strokeStyle='#aaa';
  ctx.beginPath();ctx.moveTo(margin,baseline+.5);ctx.lineTo(width,baseline+.5);ctx.stroke();
  months.forEach((month,i)=>{
    let y=baseline;
    const barWidth=Math.min(50,band*.8),x=margin+band*(i+.5)-barWidth/2;
    for (const [key,color] of series) {
      const height=month[key]/high*(baseline-10);
      ctx.fillStyle=color;
      ctx.fillRect(x,y-height,barWidth,height);
      y-=height;
    }
    if (i===0 || i===months.length-1) {
      ctx.fillStyle=getComputedStyle($('trendChart')).color;
      ctx.textAlign=months.length===1?'center':i===0?'left':'right';
      ctx.fillText(month.month,months.length===1?margin+plot/2:i===0?margin:width,130);
    }
  });
}

export function initHistoryStats(api,state) {
  let request=0,key='',shown=null;
  new ResizeObserver(()=>{if (shown) draw(shown.totals,shown.months);}).observe($('statsData'));
  async function refresh(force=false) {
    if (!state.user || location.pathname!=='/history') return;
    const next=state.user.id+'/'+state.historyType;
    if (!force && key===next) return;
    const sameAccount=key.startsWith(state.user.id+'/');
    key=next;
    const token=++request;
    if(!sameAccount){
      shown=null;$('statsData').hidden=true;
      $('historyOverview').textContent='正在读取战绩统计…';
    }
    $('statsRetry').hidden=true;
    $('statsStatus').textContent='正在读取战绩统计…';
    try {
      const {totals,months}=await api('/api/history/stats?type='+state.historyType+'&frontline='+(document.body.dataset.polarDesktop==='true')+'&polar='+(document.body.dataset.polarDesktop==='true'));
      if (token!==request || next!==state.user?.id+'/'+state.historyType) return;
      const labels={all:'全部',frontline:'极地战线',polar:'大乱斗',ranked:'排位',practice:'练习'};
      $('statsStatus').textContent=totals.games?'':'当前筛选没有已完成的对战。';
      const summary='共 '+totals.games+' 场　'+totals.wins+' 胜 / '+totals.draws+' 平 / '+totals.losses+' 负';
      $('historyOverview').replaceChildren(...[['总场',totals.games],['胜',totals.wins],['平',totals.draws],['负',totals.losses],['胜率',totals.games?(totals.wins*100/totals.games).toFixed(1)+'%':'—']].map(([label,n])=>{
        const metric=document.createElement('span'),value=document.createElement('b');
        value.textContent=n;metric.append(value,' '+label);return metric;
      }));
      if (!totals.games){shown=null;$('statsData').hidden=true;return;}
      $('statsTotals').textContent=labels[state.historyType]+' · '+summary;
      shown={totals,months:calendarMonths(months)};
      $('statsMonths').replaceChildren(...shown.months.map(row=>{
        const tr=document.createElement('tr');
        for (const key of ['month','games','wins','draws','losses']) {
          const cell=document.createElement(key==='month'?'th':'td');
          if (key==='month') cell.scope='row';
          cell.textContent=row[key];
          tr.append(cell);
        }
        return tr;
      }));
      $('statsData').hidden=false;
      draw(totals,shown.months);
    } catch(error) {
      if (token!==request) return;
      $('statsStatus').textContent='战绩统计加载失败。'+error.message;
      $('historyOverview').textContent=$('statsStatus').textContent;
      key='';$('statsData').hidden=true;$('statsRetry').hidden=false;
    }
  }
  $('statsRetry').addEventListener('click',()=>refresh(true));
  return {refresh};
}
