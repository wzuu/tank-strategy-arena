import {setTimeout as delay} from 'node:timers/promises';
import {transaction} from './db.mjs';
import {POINTS_SEASON,RANKED_MODE} from './ranking-mode.mjs';
import {rankedSystemOpponents} from './system-opponents.mjs';

const slotMs=10*60*1000;

// Always start at a future boundary. Unused positions in a short roster are
// idle; a roster larger than six advances continuously across hour boundaries.
export function nextBotSlot(after,bots=rankedSystemOpponents) {
  if (!bots.length) return null;
  let number=Math.floor(after.getTime()/slotMs)+1;
  if (bots.length<=6 && number%6>=bots.length) number+=6-number%6;
  const index=bots.length<=6?number%6:number%bots.length;
  return {botKey:bots[index].key,at:new Date(number*slotMs)};
}

async function databaseTime(db) {
  const {rows:[{now}]}=await db.query('SELECT clock_timestamp() AS now');
  return now;
}

export function dispatchBotSlot(db,slot,createMatch,season=POINTS_SEASON) {
  return transaction(db,async client=>{
    // Human challenges and settlements take the same lock before touching
    // ranked data. Check the clock after any lock wait, then claim this slot.
    await client.query('SELECT pg_advisory_xact_lock(812036)');
    const late=(await databaseTime(client)).getTime()-slot.at.getTime();
    if (late<0 || late>=60000) return;
    const claimed=await client.query(`INSERT INTO bot_challenge_slots(season,slot_at,bot_key)
      VALUES ($1,$2,$3) ON CONFLICT (season,slot_at) DO NOTHING`,[season,slot.at,slot.botKey]);
    if (!claimed.rowCount) return;
    const match=await createMatch(client,slot.botKey,slot.at);
    if (match) await client.query('UPDATE bot_challenge_slots SET match_id=$3 WHERE season=$1 AND slot_at=$2',[season,slot.at,match]);
  });
}

export async function runBotSchedule(db,signal,createMatch) {
  if (RANKED_MODE!=='points') return;
  while (!signal.aborted) {
    try {
      const now=await databaseTime(db);
      const slot=nextBotSlot(now);
      if (!slot) return;
      await delay(slot.at.getTime()-now.getTime(),undefined,{signal});
      if (!signal.aborted) await dispatchBotSlot(db,slot,createMatch);
    } catch (error) {
      if (signal.aborted) return;
      console.error('bot_schedule_error',/^[A-Z0-9]{5}$/.test(error?.code)?error.code:'unknown');
      try {await delay(2000,undefined,{signal});} catch {return;}
    }
  }
}
