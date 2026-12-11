import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,rm,stat,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {gunzipSync} from 'node:zlib';
import {createCanvas} from '@napi-rs/canvas';
import {skinColors} from '../public/skins.mjs';
import {paintBattle} from '../public/replay-render.mjs';
import {createReplayTimeline} from '../public/replay-effects.mjs';
import {audioRate,mixReplayPcm} from '../public/replay-audio.mjs';
import {clockTime} from '../public/match-view.mjs';
import {trioResult,viewerOrder,displayScore} from '../public/trio-score.mjs';

const require=createRequire(import.meta.url);
const width=640,header=56,fps=20;
const font='"Noto Sans CJK SC","Microsoft YaHei","PingFang SC",sans-serif';
const maxFile=24*1024*1024;
let localEncoder;

export function encoderPath() {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  if (localEncoder) return localEncoder;
  let bundled;
  try {bundled=require('@ffmpeg-installer/ffmpeg').path;} catch {}
  const candidates=process.platform==='darwin'?['ffmpeg',bundled]:[bundled,'ffmpeg'];
  for (const binary of candidates.filter(Boolean)) {
    // Optional native packages and system FFmpeg builds vary by platform.
    // Encode one black RGBA frame before choosing a local binary for this worker.
    const probe=spawnSync(binary,['-v','error','-nostdin','-f','rawvideo','-pixel_format','rgba','-video_size','16x16',
      '-i','pipe:0','-f','lavfi','-i','anullsrc=r=24000:cl=mono','-t','0.05','-c:a','aac','-profile:a','aac_low','-c:v','libx264','-threads','1','-pix_fmt','yuv420p','-profile:v','baseline','-f','null','-'],
      {input:Buffer.alloc(16*16*4),stdio:['pipe','ignore','ignore'],windowsHide:true,timeout:5000});
    if (probe.status===0) return localEncoder=binary;
  }
  throw Object.assign(new Error('No H.264/AAC encoder available'),{code:'FFMPEG_UNAVAILABLE'});
}

export async function encodeVideo(compressed,number,signal,viewerSlot=0,renderVersion=2,polarLineup=null) {
  const saved=JSON.parse(gunzipSync(compressed,{maxOutputLength:96*1024*1024}).toString());
  const clip=polarLineup?{rounds:[{...saved,...saved.map,mode:'polar'}],players:polarLineup.map(p=>p.name),
    colors:polarLineup.map(p=>skinColors(p.skinId))}:saved;
  const round=clip.rounds[number-1],plan=createReplayTimeline(round);
  if (!round.frames?.length || plan.durationMs>(polarLineup?481000:100000)) throw new Error('Invalid round duration');
  const boardHeight=polarLineup?2*Math.round(width*round.height/round.width/2):408;
  const canvas=createCanvas(width,boardHeight+header),ctx=canvas.getContext('2d');
  const trio=clip.players.length===3,order=viewerOrder(clip.players.length,viewerSlot);
  const prior=clip.rounds.slice(0,number-1);
  const before=trio?trioResult(prior).scores:[0,0];
  if (!trio) for (const r of prior) if (r.winner!==null) before[r.winner]++;
  const directory=await mkdtemp(join(tmpdir(),'arena-mp4-'));
  const output=join(directory,'round.mp4');
  try {
    const ffmpeg=encoderPath();
    const count=Math.ceil(plan.durationMs*fps/1000)+1+fps;
    let audio=['-an'];
    if (renderVersion===2) {
      signal.throwIfAborted();
      const raw=join(directory,'round.pcm'),pcm=mixReplayPcm(round,plan,count*1000/fps);
      await writeFile(raw,Buffer.from(pcm.buffer),{signal});
      audio=['-f','s16le','-ar',String(audioRate),'-ac','1','-i',raw,'-map','0:v:0','-map','1:a:0',
        '-c:a','aac','-profile:a','aac_low','-b:a','64k'];
    }
    const child=spawn(ffmpeg,['-hide_banner','-loglevel','error','-nostdin','-f','rawvideo','-pixel_format','rgba',
      '-video_size',width+'x'+(boardHeight+header),'-framerate',String(fps),'-i','pipe:0',...audio,'-c:v','libx264',
      '-preset','ultrafast','-threads','1','-crf','23',...(polarLineup?['-maxrate','325k','-bufsize','650k']:[]),'-pix_fmt','yuv420p','-profile:v','baseline','-movflags','+faststart',
      '-map_metadata','-1',output],{stdio:['pipe','ignore','ignore'],windowsHide:true});
    const closed=once(child,'close');
    // On a failed spawn the process and pipe can reject before a frame is ready.
    closed.catch(()=>{});
    try {
      async function* frames() {
        let index=0;
        for (let i=0;i<count;i++) {
          signal.throwIfAborted();
          const ms=Math.min(plan.durationMs,i*1000/fps),tick=plan.tickAt(ms);
          while (index+1<round.frames.length && round.frames[index+1].tick<=tick) index++;
          const frame=round.frames[index],score=[...before];
          if (!polarLineup && ms>=plan.durationMs) {
            if (trio) round.scores.forEach((value,slot)=>{score[slot]+=value;});
            else if (round.winner!==null) score[round.winner]++;
          }
          ctx.fillStyle='#faf8f2';ctx.fillRect(0,0,width,header);
          ctx.textBaseline='middle';ctx.font='bold 18px '+font;ctx.fillStyle='#242627';
          if (polarLineup) {
            ctx.textAlign='center';ctx.fillText('极地大乱斗',width/2,20);
          } else if (trio) {
            ctx.textAlign='center';
            order.forEach((slot,i)=>ctx.fillText(clip.players[slot]+'  '+displayScore(score[slot]),(i+.5)*width/3,20,width/3-12));
          } else {
            ctx.textAlign='left';ctx.fillText(clip.players[viewerSlot],12,20,width/2-65);
            ctx.textAlign='right';ctx.fillText(clip.players[1-viewerSlot],width-12,20,width/2-65);
            ctx.textAlign='center';ctx.fillText(score[viewerSlot]+' : '+score[1-viewerSlot],width/2,20);
          }
          ctx.font='14px '+font;ctx.fillText((polarLineup?'':'第 '+number+' / '+clip.rounds.length+' 局    ')+clockTime(frame.tick),width/2,43);
          ctx.save();ctx.translate(0,header);
          paintBattle(ctx,width,boardHeight,round,frame,clip.players,plan.effectAt(ms),clip.colors);
          ctx.restore();
          yield Buffer.from(canvas.data());
        }
      }
      await pipeline(frames(),child.stdin,{signal});
      const [code]=await closed;
      if (code!==0) throw Object.assign(new Error('Video encoder exited'),{code:'FFMPEG_EXIT',exitCode:code});
      if ((await stat(output)).size>maxFile) throw Object.assign(new Error('Video exceeds size limit'),{code:'VIDEO_SIZE'});
      return await readFile(output);
    } finally {
      if (child.exitCode===null && child.signalCode===null) child.kill('SIGKILL');
      await closed.catch(()=>{});
    }
  } finally {
    await rm(directory,{force:true,recursive:true,maxRetries:10,retryDelay:100});
  }
}
