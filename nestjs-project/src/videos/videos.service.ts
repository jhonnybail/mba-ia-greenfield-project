import { randomUUID } from 'crypto';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { VideoNotFoundException } from '../common/exceptions/domain.exception';
import { Video, type VideoMetadata } from './entities/video.entity';
import { generateVideoSlug } from './slug.util';
import { VIDEO_STATUS } from './videos.constants';

const PG_UNIQUE_VIOLATION = '23505';
const SLUG_COLUMN = 'slug';
const MAX_SLUG_RETRIES = 5;

interface PgQueryFailedError extends QueryFailedError {
  code?: string;
  detail?: string;
}

function isPgUniqueViolationOnColumn(err: unknown, column: string): boolean {
  if (!(err instanceof QueryFailedError)) return false;
  const e = err as PgQueryFailedError;
  return (
    e.code === PG_UNIQUE_VIOLATION &&
    typeof e.detail === 'string' &&
    e.detail.includes(column)
  );
}

function deriveTitle(filename: string): string {
  const lastDot = filename.lastIndexOf('.');
  return lastDot > 0 ? filename.slice(0, lastDot) : filename;
}

export interface CreateDraftInput {
  channelId: string;
  filename: string;
  contentType: string;
  declaredSizeBytes: number;
  partCount: number;
  keyFor: (videoId: string) => string;
}

export interface MarkReadyOutputs {
  durationSeconds: number;
  width: number;
  height: number;
  metadata: VideoMetadata;
  thumbnailKey: string;
}

@Injectable()
export class VideosService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
  ) {}

  async createDraft(input: CreateDraftInput): Promise<Video> {
    const id = randomUUID();
    const title = deriveTitle(input.filename);

    for (let attempt = 0; attempt <= MAX_SLUG_RETRIES; attempt++) {
      try {
        return await this.videoRepository.save(
          this.videoRepository.create({
            id,
            channel_id: input.channelId,
            slug: generateVideoSlug(),
            title,
            original_filename: input.filename,
            content_type: input.contentType,
            declared_size_bytes: input.declaredSizeBytes,
            part_count: input.partCount,
            original_key: input.keyFor(id),
          }),
        );
      } catch (err) {
        if (
          isPgUniqueViolationOnColumn(err, SLUG_COLUMN) &&
          attempt < MAX_SLUG_RETRIES
        ) {
          continue;
        }
        throw err;
      }
    }

    throw new Error('Slug conflict could not be resolved after max retries');
  }

  async setUploadId(id: string, uploadId: string): Promise<void> {
    await this.videoRepository.update({ id }, { upload_id: uploadId });
  }

  async removeDraft(id: string): Promise<void> {
    await this.videoRepository.delete({ id, status: VIDEO_STATUS.DRAFT });
  }

  async findOwnedBySlug(slug: string, userId: string): Promise<Video> {
    const video = await this.videoRepository.findOne({
      where: { slug },
      relations: ['channel'],
    });

    if (!video || video.channel.user_id !== userId) {
      throw new VideoNotFoundException();
    }

    return video;
  }

  async findById(id: string): Promise<Video | null> {
    return this.videoRepository.findOneBy({ id });
  }

  async markProcessing(id: string, sizeBytes: number): Promise<void> {
    await this.videoRepository.update(
      { id, status: VIDEO_STATUS.DRAFT },
      {
        status: VIDEO_STATUS.PROCESSING,
        size_bytes: sizeBytes,
        upload_id: null,
      },
    );
  }

  async markReady(id: string, outputs: MarkReadyOutputs): Promise<void> {
    await this.videoRepository.update(
      { id, status: VIDEO_STATUS.PROCESSING },
      {
        status: VIDEO_STATUS.READY,
        duration_seconds: outputs.durationSeconds,
        width: outputs.width,
        height: outputs.height,
        metadata: outputs.metadata,
        thumbnail_key: outputs.thumbnailKey,
      },
    );
  }

  async markFailed(id: string, reason: string): Promise<void> {
    await this.videoRepository.update(
      { id },
      { status: VIDEO_STATUS.FAILED, failure_reason: reason },
    );
  }
}
