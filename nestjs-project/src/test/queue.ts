import { randomUUID } from 'crypto';
import { Queue } from 'bullmq';

process.env.VIDEO_PROCESSING_QUEUE = `test-video-processing-${randomUUID()}`;

export async function obliterateTestQueue(queue: Queue): Promise<void> {
  await queue.obliterate({ force: true });
}
