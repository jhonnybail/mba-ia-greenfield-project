import { buildVideoKeys } from './storage-keys';

describe('buildVideoKeys', () => {
  it('should build keys with an empty prefix', () => {
    const keys = buildVideoKeys('', 'video-123');

    expect(keys).toEqual({
      original: 'videos/video-123/original',
      thumbnail: 'videos/video-123/thumbnail.jpg',
    });
  });

  it('should build keys with a suite prefix', () => {
    const keys = buildVideoKeys('test/abc/', 'video-123');

    expect(keys).toEqual({
      original: 'test/abc/videos/video-123/original',
      thumbnail: 'test/abc/videos/video-123/thumbnail.jpg',
    });
  });
});
