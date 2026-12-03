export const PODIUM='trio-podium-v2';

function sharedAwards(places,awards){
  return places.map(place=>{
    const tied=places.filter(other=>other===place).length;
    return awards.slice(place-1,place-1+tied).reduce((sum,n)=>sum+n,0)/tied;
  });
}

export function seasonAwards(places){return sharedAwards(places,[4,0,-4]);}

export function roundScores(places,version){
  if(version===PODIUM)return sharedAwards(places,[18,6,0]).map(units=>units/6);
  return places.map(place=>places.reduce((score,other)=>score+Math.sign(other-place),0));
}

export function displayScore(n){
  if(n==null)return '—';
  if(Number.isInteger(n))return String(n);
  const units=Math.round(n*6),divisor=units%3===0?3:units%2===0?2:1;
  return (units/divisor)+'/'+(6/divisor);
}

export function trioResult(rounds){
  const totals=[0,0,0],wins=[0,0,0],slots=[0,1,2];
  const modern=rounds[0]?.scoringVersion===PODIUM;
  for(const {places,scoringVersion} of rounds){
    if((scoringVersion===PODIUM)!==modern || !Array.isArray(places) || places.length!==3 ||
       places.some(place=>place!==1+places.filter(other=>other<place).length))throw Error('Invalid three-player round places');
    roundScores(places,scoringVersion).forEach((value,slot)=>{totals[slot]+=Math.round(value*6);});
    if(places.filter(p=>p===1).length===1)wins[places.indexOf(1)]++;
  }
  function rivals(slot,group){
    return rounds.reduce((sum,r)=>sum+group.reduce((net,other)=>net+Math.sign(r.places[other]-r.places[slot]),0),0);
  }
  const keys=slots.map(slot=>{
    if(!modern)return [totals[slot]];
    const group=slots.filter(i=>totals[i]===totals[slot] && wins[i]===wins[slot]);
    const direct=rivals(slot,group);
    const remaining=group.filter(i=>rivals(i,group)===direct);
    const pair=group.length===3 && remaining.length===2?rivals(slot,remaining):0;
    return [totals[slot],wins[slot],direct,pair];
  });
  const places=keys.map(key=>1+keys.filter(other=>{
    const i=key.findIndex((v,i)=>v!==other[i]);
    return i>=0 && other[i]>key[i];
  }).length);
  const first=places.indexOf(1);
  return {scores:totals.map(n=>n/6),places,winner:places.lastIndexOf(1)===first?first:null};
}

export function viewerOrder(count,viewer=0) {
  return [viewer,...Array.from({length:count},(_,i)=>i).filter(i=>i!==viewer)];
}
