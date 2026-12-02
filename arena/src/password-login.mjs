import {randomBytes,randomUUID,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {transaction} from './db.mjs';
import {HttpError} from './validation.mjs';
import {giveStarterFiles} from './collection.mjs';

const derive=promisify(scrypt);
const dummy='0'.repeat(32)+':'+ '0'.repeat(128);
function username(value){
  const name=typeof value==='string'?value.trim().normalize('NFKC'):'';
  if(!/^[\p{L}\p{N}_-]{2,32}$/u.test(name))throw new HttpError(422,'用户名须为 2 至 32 个字母、汉字、数字、下划线或连字符。');
  return name;
}
function password(value){
  if(typeof value!=='string'||value.length<8||value.length>128)throw new HttpError(422,'密码长度须为 8 至 128 个字符。');
  return value;
}
async function hash(value,salt=randomBytes(16).toString('hex')){
  const key=await derive(password(value),salt,64,{N:32768,r:8,p:2,maxmem:64*1024*1024});
  return salt+':'+key.toString('hex');
}
async function matches(value,stored){
  if(typeof value!=='string'||value.length<8||value.length>128)return false;
  const actual=await hash(value,stored.split(':')[0]);
  return timingSafeEqual(Buffer.from(actual),Buffer.from(stored));
}
export function passwordLogins(db,establish){
  async function create(body,userId=null){
    const name=username(body.username),encoded=await hash(body.password);
    return transaction(db,async tx=>{
      const id=userId??randomUUID();
      if(userId){
        const {rows:[profile]}=await tx.query('SELECT subject FROM profiles WHERE id=$1',[id]);
        if(!profile||profile.subject.startsWith('invite:'))throw new HttpError(403,'邀请码账号沿用邀请码登录。');
      }else{
        await tx.query('INSERT INTO profiles(id,subject,nickname,onboarding_pending) VALUES($1,$2,$3,true)',[id,'password:'+id,name]);
      }
      const inserted=await tx.query('INSERT INTO password_logins VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING user_id',[id,name,encoded]);
      if(!inserted.rowCount)throw new HttpError(409,'用户名已被使用，或此账号已设置密码。');
      if(userId)return;
      await giveStarterFiles(tx,id);
      return establish(tx,id);
    });
  }
  async function login(body){
    const name=username(body.username);
    return transaction(db,async tx=>{
      const {rows:[row]}=await tx.query('SELECT * FROM password_logins WHERE lower(username)=lower($1) FOR SHARE',[name]);
      const ok=await matches(body.password,row?.password_hash??dummy);
      if(!ok||!row)throw new HttpError(401,'用户名或密码不正确。');
      return establish(tx,row.user_id);
    });
  }
  async function change(user,body){
    return transaction(db,async tx=>{
      const {rows:[row]}=await tx.query('SELECT password_hash FROM password_logins WHERE user_id=$1 FOR UPDATE',[user]);
      if(!row)throw new HttpError(409,'请先设置用户名和密码。');
      if(!await matches(body.currentPassword,row.password_hash))throw new HttpError(403,'当前密码不正确。');
      await tx.query('UPDATE password_logins SET password_hash=$2 WHERE user_id=$1',[user,await hash(body.password)]);
    });
  }
  return {create,login,change};
}
