import {workerData,parentPort} from 'node:worker_threads';
import {runPolarMatch} from './polar-engine.mjs';

parentPort.postMessage(await runPolarMatch(workerData));
