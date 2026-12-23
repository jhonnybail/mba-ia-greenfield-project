import {
  NotAVideoError,
  parseFfprobeOutput,
  thumbnailTimestamp,
} from './ffprobe-metadata.parser';

function ffprobeJson(overrides: {
  duration?: string;
  withAudio?: boolean;
}): string {
  const streams: Record<string, unknown>[] = [
    {
      codec_type: 'video',
      codec_name: 'h264',
      width: 1280,
      height: 720,
      r_frame_rate: '30/1',
    },
  ];
  if (overrides.withAudio) {
    streams.push({ codec_type: 'audio', codec_name: 'aac' });
  }

  return JSON.stringify({
    format: {
      format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
      duration: overrides.duration ?? '5.000000',
      bit_rate: '123456',
    },
    streams,
  });
}

describe('parseFfprobeOutput', () => {
  it('normalizes a valid ffprobe summary with audio', () => {
    const result = parseFfprobeOutput(ffprobeJson({ withAudio: true }));

    expect(result).toEqual({
      duration_seconds: 5,
      width: 1280,
      height: 720,
      metadata: {
        container: 'mov,mp4,m4a,3gp,3g2,mj2',
        bit_rate: 123456,
        video_codec: 'h264',
        frame_rate: 30,
        audio_codec: 'aac',
      },
    });
  });

  it('returns a null audio_codec when there is no audio stream', () => {
    const result = parseFfprobeOutput(ffprobeJson({ withAudio: false }));

    expect(result.metadata.audio_codec).toBeNull();
  });

  it('throws NotAVideoError when there is no video stream', () => {
    const json = JSON.stringify({
      format: { format_name: 'wav', duration: '2.000000' },
      streams: [{ codec_type: 'audio', codec_name: 'pcm_s16le' }],
    });

    expect(() => parseFfprobeOutput(json)).toThrow(NotAVideoError);
  });

  it('throws NotAVideoError when the JSON is unreadable', () => {
    expect(() => parseFfprobeOutput('not json at all')).toThrow(NotAVideoError);
  });
});

describe('thumbnailTimestamp', () => {
  it('returns half the duration for a short video', () => {
    expect(thumbnailTimestamp(0.5)).toBe(0.25);
  });

  it('caps at 1 second for a long video', () => {
    expect(thumbnailTimestamp(10)).toBe(1);
  });
});
