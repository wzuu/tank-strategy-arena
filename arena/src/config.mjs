import {randomBytes} from 'node:crypto';

const dev = process.env.ARENA_DEV === '1';
const publicOrigin = new URL(process.env.PUBLIC_ORIGIN || (dev ? 'http://127.0.0.1:4173' : 'https://invalid.invalid'));
const loopback = ['127.0.0.1','localhost','[::1]'];
if (publicOrigin.href !== publicOrigin.origin + '/' ||
    (dev ? !loopback.includes(publicOrigin.hostname) : !process.env.PUBLIC_ORIGIN || publicOrigin.protocol !== 'https:')) {
  throw new Error('Set PUBLIC_ORIGIN to an HTTPS origin, or a loopback origin in ARENA_DEV');
}
if (dev && process.env.NODE_ENV === 'production') throw new Error('Development login prohibited in production');
if (!dev && (!process.env.OIDC_ISSUER || !process.env.OIDC_CLIENT_ID || !process.env.OIDC_CLIENT_SECRET ||
    new URL(process.env.OIDC_ISSUER).protocol !== 'https:')) throw new Error('Configure the HTTPS OIDC provider');
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
const secret = process.env.AI_KEY_SECRET ?? (dev ? randomBytes(32).toString('base64url') : '');
if (!/^[a-zA-Z0-9_-]{43}$/.test(secret) || Buffer.from(secret,'base64url').toString('base64url')!==secret) {
  throw new Error('Set AI_KEY_SECRET to 32 random bytes encoded as unpadded base64url');
}
export const config = {
  dev, publicOrigin, host:dev ? '127.0.0.1' : process.env.HOST || '0.0.0.0',
  port:Number(process.env.PORT || 4173),
  trustedProxy:process.env.TRUST_PROXY === '1',
  aiKeySecret:Buffer.from(secret,'base64url')
};
