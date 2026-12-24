import { ApiProperty } from '@nestjs/swagger';
import type { VideoMetadata } from '../entities/video.entity';
import type { VideoStatus } from '../videos.constants';

export class VideoViewDto {
  @ApiProperty()
  slug: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ example: 'ready' })
  status: VideoStatus;

  @ApiProperty({ required: false, nullable: true })
  failure_reason: string | null;

  @ApiProperty({ required: false, nullable: true })
  duration_seconds: number | null;

  @ApiProperty({ required: false, nullable: true })
  width: number | null;

  @ApiProperty({ required: false, nullable: true })
  height: number | null;

  @ApiProperty({ required: false, nullable: true })
  size_bytes: number | null;

  @ApiProperty({ required: false, nullable: true, type: Object })
  metadata: VideoMetadata | null;

  @ApiProperty()
  created_at: Date;

  @ApiProperty({ required: false, nullable: true })
  thumbnail_url: string | null;
}
