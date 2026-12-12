import {createHash} from 'node:crypto';
import presets from './polar-bots.json' with {type:'json'};

const hash=value=>createHash('sha256').update(value).digest('hex');
const roster=presets.map(preset=>({...preset,
  strategyVersion:preset.id+'-'+hash(JSON.stringify(preset.strategy)).slice(0,16)
}));

// A random seed gives every identity the same draw weight. Sorting independent
// scores produces a permutation, so a draw never repeats a bot within a match.
export function drawPolarBots(seed,count) {
  if(!count)return [];
  return roster.map(bot=>({bot,key:hash('polar-roster-v1/'+seed+'/'+bot.id)}))
    .sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:a.bot.id.localeCompare(b.bot.id))
    .slice(0,count).map(({bot})=>({role:'system',userId:null,botId:bot.id,name:bot.name,
      level:bot.level,difficulty:bot.difficulty,strategyVersion:bot.strategyVersion,strategy:bot.strategy,talents:bot.talents,
      pageId:null,skinId:null,tankId:null}));
}
