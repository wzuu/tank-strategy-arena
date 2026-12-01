export function roundScores(places) {
  return places.map(place=>places.reduce((score,other)=>score+Math.sign(other-place),0));
}

export function trioResult(rounds) {
  const scores=[0,0,0];
  for (const round of rounds) {
    const places=round.places;
    if (!Array.isArray(places) || places.length!==3 || places.some(place=>
      !Number.isInteger(place) || place!==1+places.filter(other=>other<place).length)) {
      throw new Error('Invalid three-player round places');
    }
    roundScores(places).forEach((score,slot)=>{scores[slot]+=score;});
  }
  const places=scores.map(score=>1+scores.filter(other=>other>score).length);
  const first=places.indexOf(1);
  return {scores,places,winner:places.lastIndexOf(1)===first?first:null};
}

export function viewerOrder(count,viewer=0) {
  return [viewer,...Array.from({length:count},(_,i)=>i).filter(i=>i!==viewer)];
}
