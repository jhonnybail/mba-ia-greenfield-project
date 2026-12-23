import { execFile } from 'child_process';
import { promisify } from 'util';
import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import videoConfig from '../config/video.config';
import {
  NotAVideoError,
  parseFfprobeOutput,
  type ParsedVideoInfo,
} from './ffprobe-metadata.parser';

const execFileAsync = promisify(execFile);
const MAX_PROBE_BUFFER_BYTES = 10 * 1024 * 1024;
const MAX_THUMBNAIL_BUFFER_BYTES = 50 * 1024 * 1024;

interface ExecFileError extends Error {
  killed?: boolean;
}

@Injectable()
export class FfmpegService {
  constructor(
    @Inject(videoConfig.KEY)
    private readonly config: ConfigType<typeof videoConfig>,
  ) {}

  async probe(url: string): Promise<ParsedVideoInfo> {
    let stdout: string;
    try {
      ({ stdout } = await execFileAsync(
        'ffprobe',
        [
          '-v',
          'error',
          '-print_format',
          'json',
          '-show_format',
          '-show_streams',
          url,
        ],
        {
          timeout: this.config.ffmpegTimeoutMs,
          maxBuffer: MAX_PROBE_BUFFER_BYTES,
        },
      ));
    } catch (error) {
      const execError = error as ExecFileError;
      if (execError.killed) {
        throw error;
      }
      throw new NotAVideoError(execError.message);
    }

    return parseFfprobeOutput(stdout);
  }

  async extractThumbnail(url: string, atSeconds: number): Promise<Buffer> {
    const { stdout } = await execFileAsync(
      'ffmpeg',
      [
        '-ss',
        String(atSeconds),
        '-i',
        url,
        '-frames:v',
        '1',
        '-vf',
        'scale=1280:-2',
        '-f',
        'image2',
        '-c:v',
        'mjpeg',
        'pipe:1',
      ],
      {
        timeout: this.config.ffmpegTimeoutMs,
        encoding: 'buffer',
        maxBuffer: MAX_THUMBNAIL_BUFFER_BYTES,
      },
    );
    return stdout;
  }
}
