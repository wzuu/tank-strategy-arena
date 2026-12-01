import {parentPort,workerData} from 'node:worker_threads';
import {simulateRound} from '../public/generated/engine.mjs';

const {strategies,seed} = workerData;
const entries = strategies.map((strategy,slot) => ({slot,strategy}));
parentPort.postMessage(simulateRound(entries,seed,false));
