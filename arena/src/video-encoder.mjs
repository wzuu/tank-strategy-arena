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
import {audioRate,mixReplayPcm} from '../public/replay-audio.mjs';
import {videoScene,width,fps} from '../public/video-scene.mjs';

const require=createRequire(import.meta.url);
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
  const scene=videoScene(clip,number,viewerSlot,Boolean(polarLineup));
  const {round,plan,count,height}=scene;
  const canvas=createCanvas(width,height),ctx=canvas.getContext('2d');
  const directory=await mkdtemp(join(tmpdir(),'arena-mp4-'));
  const output=join(directory,'round.mp4');
  try {
    const ffmpeg=encoderPath();
    let audio=['-an'];
    if (renderVersion===2) {
      signal.throwIfAborted();
      const raw=join(directory,'round.pcm'),pcm=mixReplayPcm(round,plan,count*1000/fps);
      await writeFile(raw,Buffer.from(pcm.buffer),{signal});
      audio=['-f','s16le','-ar',String(audioRate),'-ac','1','-i',raw,'-map','0:v:0','-map','1:a:0',
        '-c:a','aac','-profile:a','aac_low','-b:a','64k'];
    }
    const child=spawn(ffmpeg,['-hide_banner','-loglevel','error','-nostdin','-f','rawvideo','-pixel_format','rgba',
      '-video_size',width+'x'+height,'-framerate',String(fps),'-i','pipe:0',...audio,'-c:v','libx264',
      '-preset','ultrafast','-threads','1','-crf','23',...(polarLineup?['-maxrate','325k','-bufsize','650k']:[]),'-pix_fmt','yuv420p','-profile:v','baseline','-movflags','+faststart',
      '-map_metadata','-1',output],{stdio:['pipe','ignore','ignore'],windowsHide:true});
    const closed=once(child,'close');
    // On a failed spawn the process and pipe can reject before a frame is ready.
    closed.catch(()=>{});
    try {
      async function* frames() {
        for (let i=0;i<count;i++) {
          signal.throwIfAborted();
          scene.draw(ctx,i);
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
