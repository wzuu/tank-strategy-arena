import {paintBattle} from './replay-render.mjs';
import {createReplayMotion} from './replay-motion.mjs';
import {createReplayTimeline} from './replay-effects.mjs';
import {clockTime} from './match-view.mjs';
import {trioResult,viewerOrder,displayScore} from './trio-score.mjs';

export const width=640,header=56,fps=20;
const font='"Noto Sans CJK SC","Microsoft YaHei","PingFang SC",sans-serif';

// Both encoders consume one monotonically increasing, fixed-rate timeline.
export function videoScene(clip,number,viewerSlot,polar){
  const round=clip.rounds[number-1],plan=createReplayTimeline(round);
  if (!round.frames?.length || plan.durationMs>(polar?481000:100000)) throw new Error('Invalid round duration');
  const motion=createReplayMotion(round);
  const boardHeight=polar?2*Math.round(width*round.height/round.width/2):408;
  const trio=clip.players.length===3,order=viewerOrder(clip.players.length,viewerSlot);
  const prior=clip.rounds.slice(0,number-1);
  const before=trio?trioResult(prior).scores:[0,0];
  if (!trio) for (const r of prior) if (r.winner!==null) before[r.winner]++;
  const count=Math.ceil(plan.durationMs*fps/1000)+1+fps;
  let index=0;
  function draw(ctx,i){
    const ms=Math.min(plan.durationMs,i*1000/fps),tick=plan.tickAt(ms);
    while (index+1<round.frames.length && round.frames[index+1].tick<=tick+1e-5) index++;
    const frame=motion.sample(index,tick),score=[...before];
    if (!polar && ms>=plan.durationMs) {
      if (trio) round.scores.forEach((value,slot)=>{score[slot]+=value;});
      else if (round.winner!==null) score[round.winner]++;
    }
    ctx.fillStyle='#faf8f2';ctx.fillRect(0,0,width,header);
    ctx.textBaseline='middle';ctx.font='bold 18px '+font;ctx.fillStyle='#242627';
    if (polar) {
      ctx.textAlign='center';ctx.fillText('极地大乱斗',width/2,20);
    } else if (trio) {
      ctx.textAlign='center';
      order.forEach((slot,i)=>ctx.fillText(clip.players[slot]+'  '+displayScore(score[slot]),(i+.5)*width/3,20,width/3-12));
    } else {
      ctx.textAlign='left';ctx.fillText(clip.players[viewerSlot],12,20,width/2-65);
      ctx.textAlign='right';ctx.fillText(clip.players[1-viewerSlot],width-12,20,width/2-65);
      ctx.textAlign='center';ctx.fillText(score[viewerSlot]+' : '+score[1-viewerSlot],width/2,20);
    }
    ctx.font='14px '+font;ctx.fillText((polar?'':'第 '+number+' / '+clip.rounds.length+' 局    ')+clockTime(frame.tick),width/2,43);
    ctx.save();ctx.translate(0,header);
    paintBattle(ctx,width,boardHeight,round,frame,clip.players,plan.effectAt(ms),clip.colors,1,false,motion.recentHits(tick));
    ctx.restore();
  }
  return {round,plan,count,height:boardHeight+header,draw};
}
