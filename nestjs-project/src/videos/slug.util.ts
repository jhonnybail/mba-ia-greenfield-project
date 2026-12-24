import { randomBytes } from 'crypto';
import { VIDEO_SLUG_LENGTH } from './videos.constants';

const ALPHABET =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
// 256 - (256 % 62) — bytes at or above this value are discarded so each
// of the 62 symbols keeps the same probability (rejection sampling).
const REJECTION_THRESHOLD = 248;

export function generateVideoSlug(): string {
  let slug = '';

  while (slug.length < VIDEO_SLUG_LENGTH) {
    const bytes = randomBytes(VIDEO_SLUG_LENGTH - slug.length);
    for (const byte of bytes) {
      if (byte >= REJECTION_THRESHOLD) {
        continue;
      }
      slug += ALPHABET[byte % ALPHABET.length];
      if (slug.length === VIDEO_SLUG_LENGTH) {
        break;
      }
    }
  }

  return slug;
}
