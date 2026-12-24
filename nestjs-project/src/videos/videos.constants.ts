export const VIDEO_STATUS = {
  DRAFT: 'draft',
  PROCESSING: 'processing',
  READY: 'ready',
  FAILED: 'failed',
} as const;

export type VideoStatus = (typeof VIDEO_STATUS)[keyof typeof VIDEO_STATUS];

export const VIDEO_ALLOWED_CONTENT_TYPES = [
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-matroska',
] as const;

export type VideoAllowedContentType =
  (typeof VIDEO_ALLOWED_CONTENT_TYPES)[number];

export const VIDEO_SLUG_LENGTH = 11;

export const VIDEO_FAILURE_REASON = {
  NOT_A_VIDEO: 'The uploaded file is not a valid video',
  SIZE_MISMATCH: 'Uploaded size does not match the declared size',
  PROCESSING_FAILED: 'Video processing failed after multiple attempts',
} as const;
