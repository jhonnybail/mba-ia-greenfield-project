import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ChannelsModule } from '../channels/channels.module';
import { StorageModule } from '../storage/storage.module';
import { VideoProcessingQueueModule } from '../video-processing/video-processing-queue.module';
import { Video } from './entities/video.entity';
import { VideoDeliveryService } from './video-delivery.service';
import { VideoUploadsController } from './video-uploads.controller';
import { VideoUploadService } from './video-upload.service';
import { VideosController } from './videos.controller';
import { VideosService } from './videos.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Video]),
    StorageModule,
    VideoProcessingQueueModule,
    ChannelsModule,
  ],
  controllers: [VideoUploadsController, VideosController],
  providers: [VideosService, VideoUploadService, VideoDeliveryService],
  exports: [TypeOrmModule, VideosService],
})
export class VideosModule {}
