// Percentage points from permanent movement nodes only. Timed effects add afterwards.
export function computeTravelBonus(percent){
  return Math.min(6,percent)+Math.max(0,percent-6)/2;
}
