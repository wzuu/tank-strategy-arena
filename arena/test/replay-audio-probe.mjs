// Put a neutral analyser on the actual speaker path; no replacement audio engine.
export function installReplayAudioProbe() {
  const probe={peak:0,context:null};
  window.arenaAudioProbe=probe;
  const connect=AudioNode.prototype.connect;
  AudioNode.prototype.connect=function(destination,...ports) {
    if (this instanceof GainNode && destination===this.context.destination && !probe.context) {
      probe.context=this.context;
      const analyser=this.context.createAnalyser();
      analyser.fftSize=512;
      const wave=new Float32Array(analyser.fftSize);
      connect.call(this,analyser,...ports);
      connect.call(analyser,destination);
      setInterval(()=>{
        analyser.getFloatTimeDomainData(wave);
        for (const value of wave) probe.peak=Math.max(probe.peak,Math.abs(value));
      },8);
      return destination;
    }
    return connect.call(this,destination,...ports);
  };
}
