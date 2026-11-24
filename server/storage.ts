import { S3Client, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';

const s3 = process.env.S3_ENDPOINT
  ? new S3Client({
      region: process.env.S3_REGION || 'auto',
      endpoint: process.env.S3_ENDPOINT,
      credentials: {
        accessKeyId: process.env.S3_ACCESS_KEY_ID!,
        secretAccessKey: process.env.S3_SECRET_ACCESS_KEY!,
      },
    })
  : null;

const bucket = process.env.S3_BUCKET || 'whiteboard-assets';
const publicUrlBase = process.env.S3_PUBLIC_URL || '';

export function isStorageEnabled(): boolean {
  return s3 !== null;
}

/** `extension` must come from the asset type allowlist, never from client input. */
export function storageKeyForAsset(userId: string, assetId: string, extension: string): string {
  return `${userId}/${assetId}.${extension}`;
}

export function publicUrl(key: string): string {
  return `${publicUrlBase}/${key}`;
}

export async function uploadAsset(key: string, data: Buffer, mimeType: string, cacheControl?: string): Promise<void> {
  if (!s3) throw new Error('S3 storage not configured');
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: data,
      ContentType: mimeType,
      ...(cacheControl ? { CacheControl: cacheControl } : {}),
    }),
  );
}

export async function deleteAsset(key: string): Promise<void> {
  if (!s3) throw new Error('S3 storage not configured');
  await s3.send(
    new DeleteObjectCommand({
      Bucket: bucket,
      Key: key,
    }),
  );
}
