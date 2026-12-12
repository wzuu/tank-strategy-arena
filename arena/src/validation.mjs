import {validateFrontlineStrategy} from './frontline-rules.mjs';
import {commandVersion,validateFrontlineCommand} from './frontline-command.mjs';
import {createHash} from 'node:crypto';
import validate from '../public/generated/validate.mjs';
import validatePolar from '../public/generated/validate-polar.mjs';
import {strategyError} from '../public/strategy-error.mjs';
import {LIMITS} from './strategy-spec.mjs';

export class HttpError extends Error {
  constructor(status, message, details={}) {
    super(message);
    this.status = status;
    this.details = details;
  }
}
export const digest = value => createHash('sha256').update(value).digest('hex');
export const frontlineFileType = strategy => strategy?.version===commandVersion?'command':'tank';
export function parseStrategy(source,{allowPolar=false,frontline=false}={}) {
  if (typeof source !== 'string' || Buffer.byteLength(source) > LIMITS.bytes) {
    throw new HttpError(413, '策略文件最大为 32 KiB。');
  }
  let parsed;
  try { parsed = JSON.parse(source); } catch { throw new HttpError(422, '策略必须是有效的 JSON。'); }
  if(frontline){
    const error=frontlineFileType(parsed)==='command'?validateFrontlineCommand(parsed):validateFrontlineStrategy(parsed);
    if(error)throw new HttpError(422,error);
    return parsed;
  }
  const validator=allowPolar && parsed?.version==='polar-v1' ? validatePolar : validate;
  if (!validator(parsed)) {
    throw new HttpError(422,strategyError(validator.errors));
  }
  return parsed;
}
export function strategyData(source,options) {
  const parsed=parseStrategy(source,options);
  const normalized = JSON.stringify(parsed, (key, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(name => [name, value[name]])) : value);
  return {strategy: normalized, hash:digest(normalized), ruleVersion:parsed.version};
}
export function displayName(value) {
  if (typeof value !== 'string' || !value.trim() || Array.from(value.trim()).length > 32 ||
      /[\p{Cc}\p{Cf}]/u.test(value)) throw new HttpError(422, '名称须包含 1 至 32 个可见字符。');
  return value.trim();
}
export const uuid = value => typeof value === 'string' && /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(value);
