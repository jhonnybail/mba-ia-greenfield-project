import { Controller, Get, Param, Redirect } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { VideoViewDto } from './dto/video-view.dto';
import { VideoDeliveryService } from './video-delivery.service';

interface RedirectResponse {
  url: string;
  statusCode: number;
}

@ApiTags('videos')
@SkipThrottle()
@Controller('videos')
export class VideosController {
  constructor(private readonly videoDeliveryService: VideoDeliveryService) {}

  @Get(':slug')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Get a video',
    description:
      "Returns the owner's view of a video: status, processing outputs and thumbnail.",
  })
  @ApiResponse({ status: 200, description: 'Video found', type: VideoViewDto })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found, or it belongs to another user',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async getOwnerView(
    @CurrentUser() user: JwtPayload,
    @Param('slug') slug: string,
  ): Promise<VideoViewDto> {
    return this.videoDeliveryService.getOwnerView(user.sub, slug);
  }

  @Get(':slug/stream')
  @Redirect()
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Stream a video',
    description:
      'Redirects to a presigned URL that serves the video with Range support, for playback without a full download.',
  })
  @ApiResponse({
    status: 302,
    description: 'Redirect to a presigned streaming URL',
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found, or it belongs to another user',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'The video is not ready yet',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async stream(
    @CurrentUser() user: JwtPayload,
    @Param('slug') slug: string,
  ): Promise<RedirectResponse> {
    const url = await this.videoDeliveryService.getStreamUrl(user.sub, slug);
    return { url, statusCode: 302 };
  }

  @Get(':slug/download')
  @Redirect()
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Download a video',
    description:
      'Redirects to a presigned URL that serves the video as an attachment.',
  })
  @ApiResponse({
    status: 302,
    description: 'Redirect to a presigned download URL',
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found, or it belongs to another user',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'The video is not ready yet',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async download(
    @CurrentUser() user: JwtPayload,
    @Param('slug') slug: string,
  ): Promise<RedirectResponse> {
    const url = await this.videoDeliveryService.getDownloadUrl(user.sub, slug);
    return { url, statusCode: 302 };
  }
}
