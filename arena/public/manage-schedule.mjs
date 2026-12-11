import {confirmAction} from './confirm-action.mjs';
const $=id=>document.getElementById(id);
function localInput(value){
  if(!value)return '';
  const date=new Date(value);
  return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);
}
const show=value=>value?new Date(value).toLocaleString('zh-CN'):'';
export function schedulePanel({api,safe,activity,feedback}){
  const notice=$('noticeSchedule'),pause=$('pauseSchedule');
  function endField(){
    const custom=pause.elements.duration.value==='custom';
    $('pauseEndField').hidden=!custom;pause.elements.end.required=custom;
  }
  pause.elements.duration.onchange=endField;
  function load(s){
    notice.elements.text.value=s.announcement;notice.elements.start.value=localInput(s.notice_start);notice.elements.end.value=localInput(s.notice_end);
    pause.elements.text.value=s.pause_reason;pause.elements.start.value=localInput(s.pause_start);pause.elements.end.value=localInput(s.pause_end);
    pause.elements.duration.value=s.pause_set?(s.pause_end?'custom':'manual'):'hour';endField();
  }
  function status(s){
    const period=(start,end)=>(show(start)||'立即开始')+' 至 '+(show(end)||'手动取消');
    const ended=t=>t&&Date.parse(t)<=Date.now();
    $('noticeStatus').textContent=s.announcement?(s.notice?'显示中':ended(s.notice_end)?'已结束':'待显示')+' · '+period(s.notice_start,s.notice_end):'暂无公告';
    $('pauseStatus').textContent=s.pause_set?(!s.open?'停赛中':ended(s.pause_end)?'已结束':'待停赛')+' · '+period(s.pause_start,s.pause_end):'暂无停赛安排';
    $('withdrawNotice').disabled=!s.announcement;$('cancelPause').disabled=!s.pause_set;
  }
  for(const [kind,form,clearButton] of [['notice',notice,$('withdrawNotice')],['pause',pause,$('cancelPause')]]){
    async function save(clear){
      const f=form.elements;
      let payload={clear:true};
      if(!clear){
        const start=f.start.value?new Date(f.start.value).toISOString():null;
        const mode=f.duration?.value;
        const end=mode==='hour'?new Date((start?Date.parse(start):Date.now())+3600000).toISOString():
          mode!=='manual'&&f.end.value?new Date(f.end.value).toISOString():null;
        payload={text:f.text.value,start,end};
        if(kind==='pause'&&!await confirmAction({title:'保存停赛安排？',description:'进行中的对局可继续完成。',accept:'确认停赛安排'}))return;
      }
      const s=await api('intake/'+kind,payload);activity(s);
      // Refresh only the submitted form. Keep any draft in the other form.
      if(clear){form.reset();if(kind==='pause')endField();}
      feedback(kind==='notice'?(clear?'公告已撤下。':'公告已保存。'):(clear?'停赛安排已取消。':'停赛安排已保存。'));
    }
    form.onsubmit=e=>{e.preventDefault();safe(()=>save(false));};
    clearButton.onclick=()=>safe(()=>save(true));
  }
  return {load,status};
}
