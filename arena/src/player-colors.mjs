import {HttpError} from './validation.mjs';

import {skinColors} from '../public/skins.mjs';
export function entryColors(entry) {
  if(entry.skin)return skinColors(entry.skin);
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
export async function practiceColors(db,user,opponentVersion,secondVersion,ownTank=null) {
  const {rows}=await db.query(`SELECT p.tank_color,p.bullet_color,t.skin FROM (VALUES
    (0,$1::uuid,COALESCE($4::uuid,(SELECT ranked_tank_id FROM profiles WHERE id=$1))),
    (1,NULL,(SELECT tank_id FROM strategies WHERE id=$2)),
    (2,NULL,(SELECT tank_id FROM strategies WHERE id=$3))) seats(slot,owner,tank)
    LEFT JOIN tanks t ON t.id=seats.tank LEFT JOIN profiles p ON p.id=COALESCE(seats.owner,t.owner_id) ORDER BY slot`,
    [user,opponentVersion,secondVersion,ownTank]);
  return rows.slice(0,secondVersion===undefined?2:3).map(entryColors);
}
