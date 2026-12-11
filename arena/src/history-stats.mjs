import {HttpError} from './validation.mjs';

export async function historyStats(db,user,params) {
  const type=params.get('type') ?? 'all';
  if (!['all','ranked','practice','polar','frontline'].includes(type) || params.getAll('type').length>1) throw new HttpError(422,'请选择有效的记录类型。');
  const ranked=`SELECT m.completed_at,CASE
    WHEN m.winner_slot=e.slot THEN 'win'
    WHEN m.winner_slot IS NULL AND (m.ranking_mode<>'trio' OR e.match_place=1) THEN 'draw'
    ELSE 'loss' END AS result FROM entries e JOIN matches m ON m.id=e.match_id
    WHERE e.user_id=$1 AND m.status='completed' AND m.completed_at IS NOT NULL`;
  const practice=`SELECT completed_at,CASE WHEN winner_slot=0 THEN 'win'
    WHEN winner_slot IS NULL AND (participants IS NULL OR (participants->0->>'place')::integer=1) THEN 'draw' ELSE 'loss' END AS result FROM practice_batches WHERE user_id=$1`;
  const polar=`SELECT m.completed_at,CASE WHEN e.solo_win THEN 'win' WHEN e.place=1 THEN 'draw' ELSE 'loss' END AS result
    FROM polar_entries e JOIN polar_matches m ON m.id=e.match_id WHERE e.user_id=$1 AND m.mode='polar' AND m.status='completed'`;
  const frontline=`SELECT m.completed_at,CASE WHEN m.teams->(e.slot::int)->>'id'=m.summary->>'winnerTeamId' THEN 'win' ELSE 'loss' END AS result
    FROM frontline_matches m JOIN frontline_entries e ON e.match_id=m.id WHERE m.mode='frontline' AND m.status='completed' AND e.user_id=$1`;
  const source=type==='all'?[ranked,practice,...(params.get('polar')==='true'?[polar]:[]),...(params.get('frontline')==='true'?[frontline]:[])].join(' UNION ALL '):{ranked,practice,polar,frontline}[type];
  const {rows:months}=await db.query(`SELECT to_char(completed_at AT TIME ZONE 'Asia/Shanghai','YYYY-MM') AS month,
    count(*)::int AS games,count(*) FILTER (WHERE result='win')::int AS wins,
    count(*) FILTER (WHERE result='draw')::int AS draws,count(*) FILTER (WHERE result='loss')::int AS losses
    FROM (${source}) results GROUP BY 1 ORDER BY 1`,[user]);
  const totals={games:0,wins:0,draws:0,losses:0};
  for (const month of months) for (const key of Object.keys(totals)) totals[key]+=month[key];
  return {totals,months};
}
