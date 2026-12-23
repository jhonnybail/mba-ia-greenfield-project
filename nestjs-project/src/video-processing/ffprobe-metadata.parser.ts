export class NotAVideoError extends Error {
  constructor(message = 'No video stream found') {
    super(message);
    this.name = 'NotAVideoError';
  }
}

export interface FfprobeMetadata {
  container: string;
  bit_rate: number | null;
  video_codec: string;
  frame_rate: number | null;
  audio_codec: string | null;
}

export interface ParsedVideoInfo {
  duration_seconds: number;
  width: number;
  height: number;
  metadata: FfprobeMetadata;
}

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  r_frame_rate?: string;
}

interface FfprobeFormat {
  format_name?: string;
  duration?: string;
  bit_rate?: string;
}

interface FfprobeOutput {
  format?: FfprobeFormat;
  streams?: FfprobeStream[];
}

function parseFrameRate(rate: string | undefined): number | null {
  if (!rate) {
    return null;
  }
  const [numerator, denominator] = rate.split('/').map(Number);
  if (!denominator) {
    return null;
  }
  const value = numerator / denominator;
  return Number.isFinite(value) ? value : null;
}

export function parseFfprobeOutput(json: string): ParsedVideoInfo {
  let parsed: FfprobeOutput;
  try {
    parsed = JSON.parse(json) as FfprobeOutput;
  } catch {
    throw new NotAVideoError('Could not parse ffprobe output');
  }

  const videoStream = parsed.streams?.find(
    (stream) => stream.codec_type === 'video',
  );
  if (
    !videoStream ||
    videoStream.width === undefined ||
    videoStream.height === undefined
  ) {
    throw new NotAVideoError();
  }

  const audioStream = parsed.streams?.find(
    (stream) => stream.codec_type === 'audio',
  );

  return {
    duration_seconds: Number(parsed.format?.duration ?? 0),
    width: videoStream.width,
    height: videoStream.height,
    metadata: {
      container: parsed.format?.format_name ?? '',
      bit_rate: parsed.format?.bit_rate ? Number(parsed.format.bit_rate) : null,
      video_codec: videoStream.codec_name ?? '',
      frame_rate: parseFrameRate(videoStream.r_frame_rate),
      audio_codec: audioStream?.codec_name ?? null,
    },
  };
}

export function thumbnailTimestamp(durationSeconds: number): number {
  return Math.min(1, durationSeconds / 2);
}
