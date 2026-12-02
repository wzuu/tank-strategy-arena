const palettes={dawn:['#ae8b54','#fff1ad','#98621e'],frost:['#a6cdde','#dbffff','#42bce3'],forge:['#ae5940','#ffd799','#ef5727']};
export function skinColors(skin){
  if(!Object.hasOwn(palettes,skin))return null;
  const [tank,bullet,trail]=palettes[skin];return {skin,tank,bullet,trail};
}
