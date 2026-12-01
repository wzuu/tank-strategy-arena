import {createHash} from 'node:crypto';
import validate from '../public/generated/validate.mjs';
import {LIMITS} from './strategy-spec.mjs';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const digest = value => createHash('sha256').update(value).digest('hex');
export function parseStrategy(source) {
  if (typeof source !== 'string' || Buffer.byteLength(source) > LIMITS.bytes) {
    throw new HttpError(413, '策略文件最大为 32 KiB。');
  }
  let parsed;
  try { parsed = JSON.parse(source); } catch { throw new HttpError(422, '策略必须是有效的 JSON。'); }
  if (!validate(parsed)) {
    const {instancePath, keyword, params} = validate.errors[0];
    const location = instancePath + (keyword === 'required' ? '/' + params.missingProperty :
      keyword === 'additionalProperties' ? '/' + params.additionalProperty : '');
    throw new HttpError(422, `策略字段 ${location || '/'} 无效。`);
  }
  return parsed;
}
export function strategyData(source) {
  const normalized = JSON.stringify(parseStrategy(source), (key, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(name => [name, value[name]])) : value);
  return {strategy: normalized, hash: digest(normalized)};
}
export function displayName(value) {
  if (typeof value !== 'string' || !value.trim() || Array.from(value.trim()).length > 32 ||
      /[\p{Cc}\p{Cf}]/u.test(value)) throw new HttpError(422, '名称须包含 1 至 32 个可见字符。');
  return value.trim();
}
export const uuid = value => typeof value === 'string' && /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(value);
