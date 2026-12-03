import {HttpError} from './validation.mjs';

export function nickname(value){
  const name=typeof value==='string'?value.normalize('NFKC').trim():'';
  if(!name || [...name].length>8 || /[\p{Cc}\p{Cf}]/u.test(name))throw new HttpError(422,'昵称须为 1 至 8 个可见字符。');
  return name;
}

// A concurrent registration can claim the same display name after the first read.
export async function createProfile(client,id,subject,preferred){
  const base=typeof preferred==='string'?preferred.normalize('NFKC').trim():'';
  const chars=[...(base && !/[\p{Cc}\p{Cf}]/u.test(base)?base:'玩家'+id.slice(0,6))];
  for(let n=1;;n++){
    const suffix=n===1?'':String(n);
    const name=chars.slice(0,8-suffix.length).join('').trimEnd()+suffix;
    const {rowCount}=await client.query(`INSERT INTO profiles(id,subject,nickname,onboarding_pending) VALUES($1,$2,$3,true)
      ON CONFLICT (arena_name_key(nickname)) DO NOTHING`,[id,subject,name]);
    if(rowCount)return;
  }
}
