// Compare the ends of the same completed physics step for both participants.
// A static item or objective uses its current position at both ends.
export function rangeChange(actor,target) {
  if(!target || !actor.motion)return 0;
  const a=actor.motion,b=target.motion;
  const before=Math.hypot(a.x0-(b?.x0??target.x),a.y0-(b?.y0??target.y));
  const after=Math.hypot(a.x1-(b?.x1??target.x),a.y1-(b?.y1??target.y));
  return after-before;
}
