import {simulateRound} from './generated/engine.mjs';
import {roundScores} from './trio-score.mjs';
import {EXAMPLE} from './generated/strategy-spec.mjs';

self.onmessage = () => {
  try {
    const seed=crypto.getRandomValues(new Uint32Array(1))[0] || 1;
    const round=simulateRound([0,1,2].map(slot=>({slot,strategy:EXAMPLE})),seed,false);
    round.frames.length=1;
    round.scores=roundScores(round.places,round.scoringVersion);
    self.postMessage({version:2,players:['我的策略','示例对手 1','示例对手 2'],rounds:[round]});
  } catch {
    self.postMessage({error:'战场预览未完成。'});
  }
};
