import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { ChannelsService } from '../channels/channels.service';
import {
  InvalidPartNumberException,
  UploadIncompleteException,
  UploadNotInProgressException,
  UploadSizeMismatchException,
  VideoTooLargeException,
} from '../common/exceptions/domain.exception';
import storageConfig from '../config/storage.config';
import videoConfig from '../config/video.config';
import { buildVideoKeys } from '../storage/storage-keys';
import { StorageService } from '../storage/storage.service';
import { VideoProcessingProducer } from '../video-processing/video-processing.producer';
import type { CreateVideoUploadDto } from './dto/create-video-upload.dto';
import type { SignUploadPartsDto } from './dto/sign-upload-parts.dto';
import { VIDEO_FAILURE_REASON, VIDEO_STATUS } from './videos.constants';
import { VideosService } from './videos.service';

export interface InitiateUploadResult {
  slug: string;
  status: string;
  part_size: number;
  part_count: number;
}

export interface SignedPart {
  part_number: number;
  url: string;
}

export interface UploadedPartSummary {
  part_number: number;
  size: number;
}

export interface SignPartsResult {
  parts: SignedPart[];
  expires_in: number;
  uploaded_parts: UploadedPartSummary[];
}

export interface CompleteUploadResult {
  slug: string;
  status: string;
}

@Injectable()
export class VideoUploadService {
  constructor(
    private readonly videosService: VideosService,
    private readonly channelsService: ChannelsService,
    private readonly storageService: StorageService,
    private readonly producer: VideoProcessingProducer,
    @Inject(videoConfig.KEY)
    private readonly video: ConfigType<typeof videoConfig>,
    @Inject(storageConfig.KEY)
    private readonly storage: ConfigType<typeof storageConfig>,
  ) {}

  async initiate(
    userId: string,
    dto: CreateVideoUploadDto,
  ): Promise<InitiateUploadResult> {
    if (dto.size_bytes > this.video.maxUploadSizeBytes) {
      throw new VideoTooLargeException();
    }

    const channel = await this.channelsService.findByUserId(userId);
    const partCount = Math.ceil(dto.size_bytes / this.video.partSizeBytes);

    const videoDraft = await this.videosService.createDraft({
      channelId: channel.id,
      filename: dto.filename,
      contentType: dto.content_type,
      declaredSizeBytes: dto.size_bytes,
      partCount,
      keyFor: (videoId) =>
        buildVideoKeys(this.storage.keyPrefix, videoId).original,
    });

    try {
      const uploadId = await this.storageService.createMultipartUpload(
        videoDraft.original_key,
        dto.content_type,
      );
      await this.videosService.setUploadId(videoDraft.id, uploadId);
    } catch (error) {
      await this.videosService.removeDraft(videoDraft.id);
      throw error;
    }

    return {
      slug: videoDraft.slug,
      status: VIDEO_STATUS.DRAFT,
      part_size: this.video.partSizeBytes,
      part_count: partCount,
    };
  }

  async signParts(
    userId: string,
    slug: string,
    dto: SignUploadPartsDto,
  ): Promise<SignPartsResult> {
    const video = await this.videosService.findOwnedBySlug(slug, userId);

    if (video.status !== VIDEO_STATUS.DRAFT) {
      throw new UploadNotInProgressException();
    }

    if (dto.part_numbers.some((partNumber) => partNumber > video.part_count)) {
      throw new InvalidPartNumberException();
    }

    const uploadId = video.upload_id!;
    const parts: SignedPart[] = await Promise.all(
      dto.part_numbers.map(async (partNumber) => ({
        part_number: partNumber,
        url: await this.storageService.signUploadPartUrl(
          video.original_key,
          uploadId,
          partNumber,
          this.video.partUrlTtlSeconds,
        ),
      })),
    );

    const uploadedParts = await this.storageService.listParts(
      video.original_key,
      uploadId,
    );

    return {
      parts,
      expires_in: this.video.partUrlTtlSeconds,
      uploaded_parts: uploadedParts.map((part) => ({
        part_number: part.partNumber,
        size: part.size,
      })),
    };
  }

  async complete(userId: string, slug: string): Promise<CompleteUploadResult> {
    const video = await this.videosService.findOwnedBySlug(slug, userId);

    if (video.status === VIDEO_STATUS.READY) {
      return { slug: video.slug, status: VIDEO_STATUS.READY };
    }

    if (video.status === VIDEO_STATUS.PROCESSING) {
      await this.producer.enqueue(video.id);
      return { slug: video.slug, status: VIDEO_STATUS.PROCESSING };
    }

    if (video.status === VIDEO_STATUS.FAILED) {
      throw new UploadNotInProgressException();
    }

    const uploadId = video.upload_id!;
    const uploadedParts = await this.storageService.listParts(
      video.original_key,
      uploadId,
    );
    if (uploadedParts.length < video.part_count) {
      throw new UploadIncompleteException();
    }

    await this.storageService.completeMultipartUpload(
      video.original_key,
      uploadId,
      uploadedParts.map((part) => ({
        partNumber: part.partNumber,
        etag: part.etag,
      })),
    );

    const { contentLength } = await this.storageService.headObject(
      video.original_key,
    );
    if (contentLength !== video.declared_size_bytes) {
      await this.videosService.markFailed(
        video.id,
        VIDEO_FAILURE_REASON.SIZE_MISMATCH,
      );
      throw new UploadSizeMismatchException();
    }

    await this.videosService.markProcessing(video.id, contentLength);
    await this.producer.enqueue(video.id);

    return { slug: video.slug, status: VIDEO_STATUS.PROCESSING };
  }
}
