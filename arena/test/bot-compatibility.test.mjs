import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {ENGINE_VERSION} from '../public/generated/release.mjs';
import {rankedSystemOpponents} from '../src/system-opponents.mjs';
import {polarRules} from '../public/polar-rules.mjs';
import {drawPolarBots} from '../src/polar-bots.mjs';
import {frontlineSettings} from '../src/frontline-versions.mjs';
import {frontlineRules} from '../src/frontline-rules.mjs';
import {FRONTLINE_MAPS} from '../src/frontline-maps.mjs';
import {drawFrontlineBot,frontlineBotCount} from '../src/frontline-bots.mjs';

// Keep the validated gameplay and system strategies together. See AGENTS.md
// for the required paired matches before accepting a new combination.
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,16);
const {version,base,talents,weapons,healing}=polarRules;
const approved={
  ranked:['abab2c305420984c7579927e','28a0b4b5f5ce1dbd'],
  polar:['10aedce31fceb1d7','e3ed285b3b4cccab'],
  frontline:['5bf9203919349dd2','6e4821a31fc1575e']
};
const live={
  ranked:[ENGINE_VERSION,digest(rankedSystemOpponents)],
  polar:[digest([version,base,talents,weapons,healing]),digest(drawPolarBots(83,12))],
  frontline:[digest([frontlineSettings(frontlineRules.version),frontlineRules.talents,FRONTLINE_MAPS]),
    digest(Array.from({length:frontlineBotCount},(_,i)=>drawFrontlineBot(i)))]
};
for(const [mode,pair] of Object.entries(live)){
  test(mode+' rules and system roster match the tested release',()=>{
    assert.deepEqual(pair,approved[mode],'请同步更新对应模式的人机策略、复测并记录结果，再登记规则和阵容指纹。');
  });
}
