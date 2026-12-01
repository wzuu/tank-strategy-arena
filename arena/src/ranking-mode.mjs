import {SEASON} from '../public/generated/release.mjs';

// The prior Elo/points setting only described historical two-player matches.
export const RANKED_MODE='trio';
export const INITIAL_POINTS=100;
export const POINTS_SEASON='trio-v1-'+SEASON;
export const ACTIVE_SEASON=POINTS_SEASON;
export const RANKED_ROUNDS=3;
