import {selectedTankSql} from './garage.mjs';
import {COMPATIBLE_RULE_VERSIONS} from './strategy-spec.mjs';
import {POINTS_SEASON} from './ranking-mode.mjs';
import {findSystemOpponent} from './system-opponents.mjs';

const compareId=(a,b)=>a<b?-1:a>b?1:0;
const pairId=(a,b)=>a<b?a+'|'+b:b+'|'+a;

// Score candidates over the full season. Search the most human-filled lineups
// first, pruning more distant pairs after a legal one has been found. Recent
// meetings only lower a lineup's priority; they never remove it from the pool,
// so a small season keeps producing matches instead of starving.
export function choosePair(entries,initiator,points,meetings) {
  const met=(a,b)=>meetings.get(pairId(a,b)) ?? 0;
  const groups=[[],[]];
  for (const entry of entries) {
    if (entry.id===initiator) continue;
    const recent=met(entry.id,initiator);
    groups[entry.bot_key?1:0].push({...entry,gap:Math.abs(entry.points-points),recent});
  }
  for (const group of groups) group.sort((a,b)=>a.gap-b.gap || a.recent-b.recent || compareId(a.id,b.id));
  for (const [left,right] of [[groups[0],groups[0]],[groups[0],groups[1]],[groups[1],groups[1]]]) {
    let best=null;
    for (let i=0;i<left.length;i++) {
      const a=left[i],start=left===right?i+1:0;
      if (start>=right.length || (best && a.gap+right[start].gap>best.gap)) break;
      for (let j=start;j<right.length;j++) {
        const b=right[j],gap=a.gap+b.gap;
        if (best && gap>best.gap) break;
        const shared=met(a.id,b.id);
        const recent=a.recent+b.recent+shared,pair=a.id<b.id?[a,b]:[b,a];
        if (!best || (gap-best.gap || recent-best.recent || compareId(pair[0].id,best.pair[0].id) ||
            compareId(pair[1].id,best.pair[1].id))<0) best={gap,recent,pair};
        // For fixed a, later partners have a greater gap, more meetings with the
        // initiator, or a larger ID. None can beat a zero shared count here.
        if (shared===0) break;
      }
    }
    if (best) return best.pair;
  }
  return null;
}

export async function trioOpponents(client,initiator,points,qualification=false) {
  const {rows:recent}=await client.query(`
    WITH pairs AS (
      SELECT COALESCE('player:'||a.user_id,'system:'||a.bot_key) AS a,
             COALESCE('player:'||b.user_id,'system:'||b.bot_key) AS b
      FROM matches m JOIN entries a ON a.match_id=m.id JOIN entries b ON b.match_id=m.id AND a.slot<b.slot
      WHERE m.queued_at>=now()-interval '24 hours' AND m.status<>'invalid'
        AND ((a.user_id IS NOT NULL AND b.user_id IS NOT NULL) OR (m.ranking_mode='trio' AND m.season=$1))
        AND NOT (m.ranking_mode='trio' AND m.kind='qualification' AND a.slot=1 AND b.slot=2))
    SELECT least(a,b) AS a,greatest(a,b) AS b,count(*)::int AS n FROM pairs GROUP BY least(a,b),greatest(a,b)`,[POINTS_SEASON]);
  const meetings=new Map(recent.map(row=>[pairId(row.a,row.b),row.n]));
  if (qualification) {
    // Qualification always uses the same two baseline robots. Repeating them is
    // the point of a fixed baseline, so recent meetings never block it.
    const fixed=['doubao2.1-v1','muse1.3-v1'].map(findSystemOpponent);
    return fixed.map(bot=>({bot_key:bot.key,bot_version:bot.id,tank_name:bot.name}));
  }
  const {rows}=await client.query(`
    SELECT r.user_id,t.id AS tank_id,t.name AS tank_name,s.id AS strategy_id,
      NULL::text AS bot_key,NULL::text AS bot_version,r.points,'player:'||r.user_id AS id
    FROM season_points r JOIN profiles p ON p.id=r.user_id AND p.restricted_until<=now()
    JOIN LATERAL (${selectedTankSql('r.user_id','$2')}) t ON true
    JOIN LATERAL (SELECT v.id FROM strategies v WHERE v.tank_id=t.id AND (NOT t.managed OR v.id=t.active_strategy_id) AND v.rule_version=ANY($2)
      ORDER BY (v.id IS NOT DISTINCT FROM t.active_strategy_id) DESC,v.created_at DESC,v.id LIMIT 1) s ON true
    WHERE r.season=$1
    UNION ALL SELECT NULL,NULL,name,NULL,bot_key,version_id,points,'system:'||bot_key FROM season_bots WHERE season=$1`,
  [POINTS_SEASON,COMPATIBLE_RULE_VERSIONS]);
  return choosePair(rows,initiator,points,meetings);
}
