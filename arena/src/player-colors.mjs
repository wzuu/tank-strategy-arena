import {HttpError} from './validation.mjs';

export function entryColors(entry) {
  return entry.tank_color || entry.bullet_color ? {tank:entry.tank_color,bullet:entry.bullet_color} : null;
}
export async function saveColors(db,user,{tank,bullet}) {
  if (![tank,bullet].every(color=>typeof color==='string' && /^#[0-9a-f]{6}$/i.test(color))) {
    throw new HttpError(422,'请选择有效的六位十六进制坦克和子弹颜色。');
  }
  const colors={tank:tank.toLowerCase(),bullet:bullet.toLowerCase()};
  await db.query('UPDATE profiles SET tank_color=$2,bullet_color=$3 WHERE id=$1',[user,colors.tank,colors.bullet]);
  return colors;
}
export async function practiceColors(db,user,opponentVersion,secondVersion) {
  // Keep the snapshot for each slot, including a human leader playing against their own strategy.
  const {rows}=await db.query(`SELECT p.tank_color,p.bullet_color FROM (VALUES (0,$1::uuid),(1,(
    SELECT t.owner_id FROM strategies s JOIN tanks t ON t.id=s.tank_id WHERE s.id=$2)),(2,(SELECT t.owner_id FROM strategies s JOIN tanks t ON t.id=s.tank_id WHERE s.id=$3))) owners(slot,id)
    LEFT JOIN profiles p ON p.id=owners.id ORDER BY owners.slot`,[user,opponentVersion,secondVersion]);
  return rows.slice(0,secondVersion===undefined?2:3).map(entryColors);
}
