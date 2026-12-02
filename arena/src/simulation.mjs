import {Worker} from 'node:worker_threads';

// Keep CPU-bound simulations off the HTTP and ranked worker event loops.
export function simulate(script, workerData,onOpening) {
  return new Promise((resolve,reject) => {
    const task = new Worker(script, {
      workerData, env:{},
      resourceLimits:{maxOldGenerationSizeMb:128,maxYoungGenerationSizeMb:24,stackSizeMb:4}
    });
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
