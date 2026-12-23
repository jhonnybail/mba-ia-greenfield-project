import { registerAs } from '@nestjs/config';

export default registerAs('video', () => ({
  maxUploadSizeBytes: parseInt(
    process.env.UPLOAD_MAX_SIZE_BYTES || '10737418240',
    10,
  ),
  partSizeBytes: parseInt(process.env.UPLOAD_PART_SIZE_BYTES || '67108864', 10),
  partUrlTtlSeconds: parseInt(
    process.env.UPLOAD_PART_URL_TTL_SECONDS || '3600',
    10,
  ),
  ffmpegTimeoutMs: parseInt(process.env.FFMPEG_TIMEOUT_MS || '120000', 10),
}));
