import {Worker} from 'node:worker_threads';

// Keep CPU-bound simulations off the HTTP and ranked worker event loops.
export function simulate(script, workerData) {
  return new Promise((resolve,reject) => {
    const task = new Worker(script, {
      workerData, env:{},
      resourceLimits:{maxOldGenerationSizeMb:128,maxYoungGenerationSizeMb:24,stackSizeMb:4}
    });
    const timer = setTimeout(() => {
      task.terminate();
      reject(new Error('Simulation timed out'));
    },30_000);
    task.once('message', value => { clearTimeout(timer); resolve(value); });
    task.once('error', error => { clearTimeout(timer); reject(error); });
    task.once('exit', code => { clearTimeout(timer); reject(new Error('Simulator exited ' + code)); });
  });
}
