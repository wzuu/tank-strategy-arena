import {audioRate,mixReplayPcm} from './replay-audio.mjs';
import {videoScene,width,fps} from './video-scene.mjs';
import {muxVideo} from './video-mp4.mjs';

const limit=24*1024*1024;

function collect(track,chunk,metadata){
  if(metadata?.decoderConfig?.description){
    const description=new Uint8Array(metadata.decoderConfig.description);
    if(track.description && (description.length!==track.description.length || description.some((v,i)=>track.description[i]!==v))){
      throw Error('Encoder configuration changed');
    }
    track.description=description;
  }
  track.bytes+=chunk.byteLength;
  if(track.bytes>limit)throw Error('Local file too large');
  if(track.video){
    if(track.lastTimestamp>=chunk.timestamp)throw Error('Reordered video frames');
    track.lastTimestamp=chunk.timestamp;
    if(chunk.type==='key')track.keys.push(track.samples.length+1);
  }
  const bytes=new Uint8Array(chunk.byteLength);
  chunk.copyTo(bytes);
  track.samples.push(bytes);
}

async function encode({clip,number,viewer,polar}){
  const scene=videoScene(clip,number,viewer,polar);
  const {height,count,round,plan}=scene;
  const videoConfig={codec:'avc1.42001f',width,height,framerate:fps,latencyMode:'realtime',
    bitrate:polar?280000:1200000,avc:{format:'avc'}};
  // Some platform AAC encoders require 48 kHz and 128 kbps. The simulator
  // produces 24 kHz mono. Interpolate adjacent samples at twice that rate.
  const audioConfig={codec:'mp4a.40.2',sampleRate:audioRate*2,numberOfChannels:1,bitrate:128000};
  const [avc,aac]=await Promise.all([VideoEncoder.isConfigSupported(videoConfig),AudioEncoder.isConfigSupported(audioConfig)]);
  if(!aac.supported || !avc.supported)throw Error('Unsupported codecs');
  const video={width,height,video:true,samples:[],bytes:0,keys:[],rate:fps,step:1};
  const audio={samples:[],bytes:0,rate:audioConfig.sampleRate,step:1024,bitrate:audioConfig.bitrate};
  let failure;
  const callbacks=track=>({
    output(chunk,metadata){
      if(failure)return;
      try{collect(track,chunk,metadata);}catch(error){failure=error;}
    },
    error(error){failure=error;}
  });
  const images=new VideoEncoder(callbacks(video)),sound=new AudioEncoder(callbacks(audio));
  try{
    sound.configure(audioConfig);
    const pcm=mixReplayPcm(round,plan,count*1000/fps);
    const batch=audio.step*8;
    for(let start=0;start<pcm.length*2;start+=batch){
      const data=new Int16Array(Math.min(batch,pcm.length*2-start));
      for(let i=0;i<data.length;i+=2){
        const j=(start+i)/2;
        data[i]=pcm[j];data[i+1]=(pcm[j]+(pcm[j+1]??0))/2;
      }
      const frame=new AudioData({format:'s16',sampleRate:audio.rate,numberOfChannels:1,numberOfFrames:data.length,
        timestamp:Math.round(start*1e6/audio.rate),data});
      try{sound.encode(frame);}finally{frame.close();}
      if(sound.encodeQueueSize>16)await sound.flush();
      if(failure)throw failure;
    }
    await sound.flush();
    if(!audio.description || audio.samples.length*audio.step<pcm.length*2-audio.step)throw Error('Incomplete AAC track');
    images.configure(videoConfig);
    const canvas=new OffscreenCanvas(width,height),ctx=canvas.getContext('2d',{alpha:false});
    for(let i=0;i<count;i++){
      scene.draw(ctx,i);
      const frame=new VideoFrame(canvas,{timestamp:i*1e6/fps,duration:1e6/fps});
      try{images.encode(frame,{keyFrame:i%(fps*2)===0});}finally{frame.close();}
      if(images.encodeQueueSize>8)await new Promise(resolve=>images.addEventListener('dequeue',resolve,{once:true}));
      if(failure)throw failure;
      if(i%fps===0)postMessage({percent:Math.floor(100*i/count)});
    }
    await images.flush();
    if(failure || video.samples.length!==count || video.keys[0]!==1 || !video.description)throw Error('Incomplete AVC track');
    const file=muxVideo(video,audio);
    if(file.size>limit)throw Error('Local file too large');
    postMessage({file,duration:count/fps,width,height});
  }finally{
    if(sound.state!=='closed')sound.close();
    if(images.state!=='closed')images.close();
  }
}

self.onmessage=event=>encode(event.data).catch(()=>postMessage({failed:true}));
