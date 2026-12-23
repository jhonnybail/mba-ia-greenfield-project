import { randomUUID } from 'crypto';
import {
  CreateBucketCommand,
  DeleteObjectsCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  S3Client,
} from '@aws-sdk/client-s3';

process.env.S3_KEY_PREFIX = `test/${randomUUID()}/`;
process.env.S3_PUBLIC_ENDPOINT = process.env.S3_ENDPOINT ?? 'http://minio:9000';

function testClient(): S3Client {
  return new S3Client({
    endpoint: process.env.S3_ENDPOINT ?? 'http://minio:9000',
    region: process.env.S3_REGION ?? 'us-east-1',
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY_ID ?? '',
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? '',
    },
  });
}

function bucketName(): string {
  return process.env.S3_BUCKET ?? 'streamtube';
}

export async function ensureTestBucket(): Promise<void> {
  const client = testClient();
  const bucket = bucketName();

  try {
    await client.send(new HeadBucketCommand({ Bucket: bucket }));
  } catch (error) {
    const statusCode = (
      error as { $metadata?: { httpStatusCode?: number } } | null
    )?.$metadata?.httpStatusCode;
    if (statusCode !== 404) {
      throw error;
    }
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
  }
}

export async function deleteTestPrefix(): Promise<void> {
  const client = testClient();
  const bucket = bucketName();
  const prefix = process.env.S3_KEY_PREFIX ?? '';

  if (!prefix) {
    return;
  }

  let continuationToken: string | undefined;
  let isTruncated = true;

  while (isTruncated) {
    const result = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        ContinuationToken: continuationToken,
      }),
    );

    const objects = (result.Contents ?? [])
      .map((object) => object.Key)
      .filter((key): key is string => !!key)
      .map((Key) => ({ Key }));

    if (objects.length > 0) {
      await client.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: { Objects: objects },
        }),
      );
    }

    isTruncated = result.IsTruncated ?? false;
    continuationToken = result.NextContinuationToken;
  }
}
