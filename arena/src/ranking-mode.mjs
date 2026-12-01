import {PREVIOUS_TRIO_ENGINE_VERSION} from '../public/generated/release.mjs';

// The prior Elo/points setting only described historical two-player matches.
export const RANKED_MODE='trio';
export const INITIAL_POINTS=100;
// The corridor repair keeps the existing trio ladder. Engine hashes still pin individual games.
export const POINTS_SEASON='trio-v1-tank-ranked-v2-'+PREVIOUS_TRIO_ENGINE_VERSION;
export const ACTIVE_SEASON=POINTS_SEASON;
export const RANKED_ROUNDS=3;
