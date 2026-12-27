import { createHmac } from 'node:crypto';
import { sameText } from './whatsapp.js';

const MAX_AGE_SECONDS = 5 * 60;

/** Sarvam and MicroLearn sign the same way: HMAC-SHA256 over "<seconds>.<body>". */
export const sign = (secret, seconds, body) =>
  `sha256=${createHmac('sha256', secret).update(`${seconds}.`).update(body).digest('hex')}`;

/** Also refuses an old message, so that a copied one can't be sent again later. */
export function isSigned({ secret, seconds, signature, body, now = Date.now }) {
  if (!secret || typeof signature !== 'string' || !/^\d+$/.test(seconds ?? '')) return false;
  if (Math.abs(now() / 1000 - Number(seconds)) > MAX_AGE_SECONDS) return false;
  return sameText(signature, sign(secret, seconds, body));
}
