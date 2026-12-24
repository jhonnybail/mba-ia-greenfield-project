import { VIDEO_SLUG_LENGTH } from './videos.constants';
import { generateVideoSlug } from './slug.util';

describe('generateVideoSlug', () => {
  it('should generate a slug of the configured length', () => {
    expect(generateVideoSlug()).toHaveLength(VIDEO_SLUG_LENGTH);
  });

  it('should only use base62 characters', () => {
    for (let i = 0; i < 100; i++) {
      expect(generateVideoSlug()).toMatch(/^[0-9A-Za-z]+$/);
    }
  });

  it('should not repeat across 1000 generations', () => {
    const slugs = new Set(Array.from({ length: 1000 }, generateVideoSlug));
    expect(slugs.size).toBe(1000);
  });
});
