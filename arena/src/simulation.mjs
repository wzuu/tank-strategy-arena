import {Worker} from 'node:worker_threads';

const options={env:{},resourceLimits:{maxOldGenerationSizeMb:128,maxYoungGenerationSizeMb:24,stackSizeMb:4}};

// One-shot runners use workerData. A reusable runner accepts one message at a
// time and reconstructs every match exclusively from that message.
export function serialRunner({timeout=30_000,maxJobs=256,idleMs=60_000}={}){
  let task,current,expiry,uses=0;
  function discard(error){
    clearTimeout(expiry);
    const old=task;
    task=null;
    if(old)void old.terminate();
    if(current){
      const {reject}=current;
      current=null;
      reject(error);
    }
  }
  function run(script,job){
    if(current)return Promise.reject(new Error('Simulator is busy'));
    clearTimeout(expiry);
    if(task && (task.runnerUrl!==script.href || uses>=maxJobs))discard();
    if(!task){
      const worker=new Worker(script,{...options,workerData:null});
      task=worker;uses=0;
      worker.runnerUrl=script.href;
      worker.on('error',e=>{if(worker===task)discard(e);});
      worker.once('exit',code=>{if(worker===task)discard(new Error('Simulator exited '+code));});
      worker.on('message',value=>{
        if(worker!==task || !current)return;
        clearTimeout(expiry);
        const {resolve}=current;
        current=null;
        worker.unref();
        expiry=setTimeout(discard,idleMs);
        expiry.unref();
        resolve(value);
      });
    }
    return new Promise((resolve,reject)=>{
      current={resolve,reject};
      task.ref();uses++;
      expiry=setTimeout(()=>discard(new Error('Simulation timed out')),timeout);
      try{task.postMessage(job);}catch(error){discard(error);}
    });
  }
  return {run,close:()=>discard(new Error('Simulator closed'))};
}

// Keep CPU-bound simulations off the HTTP and ranked worker event loops.
export function simulate(script,workerData,onOpening) {
  return new Promise((resolve,reject) => {
    const task = new Worker(script,{...options,workerData});
    const timer = setTimeout(() => {
      task.terminate();
      reject(new Error('Simulation timed out'));
    },30_000);
    let publication;
    task.on('message',value=>{
      if(value.opening && onOpening){
        publication=Promise.resolve().then(()=>onOpening(value.opening));
        publication.catch(reject);
      }else{
        clearTimeout(timer);
        resolve(Promise.resolve(publication).then(()=>value));
      }
    });
    task.once('error', error => { clearTimeout(timer); reject(error); });
    task.once('exit', code => { clearTimeout(timer); reject(new Error('Simulator exited ' + code)); });
  });
}
