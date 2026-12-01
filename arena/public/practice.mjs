import {simulateRound} from './generated/engine.mjs';
import {EXAMPLE} from './generated/strategy-spec.mjs';

self.onmessage = () => {
  try {
    const seed=crypto.getRandomValues(new Uint32Array(1))[0] || 1;
    const round=simulateRound([{slot:0,strategy:EXAMPLE},{slot:1,strategy:EXAMPLE}],seed,false);
    round.frames.length=1;
    self.postMessage({version:1,players:['我的策略','示例对手'],rounds:[round]});
  } catch {
    self.postMessage({error:'战场预览未完成。'});
  }
};
