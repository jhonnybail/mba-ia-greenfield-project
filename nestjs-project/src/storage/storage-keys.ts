export interface VideoKeys {
  original: string;
  thumbnail: string;
}

export function buildVideoKeys(keyPrefix: string, videoId: string): VideoKeys {
  return {
    original: `${keyPrefix}videos/${videoId}/original`,
    thumbnail: `${keyPrefix}videos/${videoId}/thumbnail.jpg`,
  };
}
