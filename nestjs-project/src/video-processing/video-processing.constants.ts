export const VIDEO_PROCESSING_QUEUE =
  process.env.VIDEO_PROCESSING_QUEUE ?? 'video-processing';

export const PROCESS_VIDEO_JOB = 'process-video';

export const VIDEO_PROCESSING_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 10000 },
  removeOnComplete: { age: 86400, count: 1000 },
  removeOnFail: { age: 604800 },
} as const;
