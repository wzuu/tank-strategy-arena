import {simulateRound} from './generated/engine.mjs';
import validate from './generated/validate.mjs';
import {EXAMPLE} from './generated/strategy-spec.mjs';

self.onmessage = ({data}) => {
  if (!validate(data)) return self.postMessage({error:'策略未通过校验。'});
  try {
    const seed=crypto.getRandomValues(new Uint32Array(1))[0] || 1;
    const round=simulateRound([{slot:0,strategy:data},{slot:1,strategy:EXAMPLE}],seed,false);
    self.postMessage({version:1,players:['我的策略','示例对手'],rounds:[round]});
  } catch {
    self.postMessage({error:'浏览器练习未完成。'});
  }
};
