import { Test } from '@nestjs/testing';
import { FfmpegService } from '../video-processing/ffmpeg.service';
import { VideoProcessingProcessor } from '../video-processing/video-processing.processor';
import { WorkerModule } from './worker.module';

describe('WorkerModule', () => {
  it('should compile and resolve VideoProcessingProcessor and FfmpegService', async () => {
    const module = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();

    expect(module.get(VideoProcessingProcessor)).toBeInstanceOf(
      VideoProcessingProcessor,
    );
    expect(module.get(FfmpegService)).toBeInstanceOf(FfmpegService);

    await module.close();
  }, 30000);
});
