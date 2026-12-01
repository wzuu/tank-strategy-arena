import {SEASON} from '../public/generated/release.mjs';

export const RANKED_MODE=process.env.RANKED_MODE ?? 'points';
if (!['points','elo'].includes(RANKED_MODE)) throw new Error('RANKED_MODE must be points or elo');
export const INITIAL_POINTS=100;
export const POINTS_SEASON='points-five-v1-'+SEASON;
export const ACTIVE_SEASON=RANKED_MODE==='points' ? POINTS_SEASON : SEASON;
export const RANKED_ROUNDS=RANKED_MODE==='points' ? 5 : 3;
