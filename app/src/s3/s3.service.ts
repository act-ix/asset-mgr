import { Injectable } from '@nestjs/common';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  GetObjectTaggingCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { ConfigService } from '../config/config.service';

/** Presigned URLs live ≤ 5 minutes (FR-122, D§12). */
export const PRESIGN_EXPIRY_SECONDS = 300;

/**
 * Attachments-bucket access (P5-01, FR-122, D§12). Only presigned URLs are
 * handed to clients — uploads and downloads go browser↔S3 directly, so
 * binary content never transits the app container. In AWS the default
 * credential chain resolves the ECS task role (prefix-scoped by Terraform);
 * locally a dummy static credential keeps presigning — which is pure
 * offline crypto — working for dev and integration tests.
 */
@Injectable()
export class S3Service {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(config: ConfigService) {
    this.bucket = config.attachmentsBucket;
    this.client = new S3Client({
      region: config.awsRegion,
      ...(config.isAws
        ? {}
        : {
            credentials: {
              accessKeyId: 'local-dev-not-a-real-key',
              secretAccessKey: 'local-dev-not-a-real-secret',
            },
          }),
    });
  }

  /**
   * Presigned PUT for a fresh upload (D§12 step 1). Content type and length
   * are part of the signature, so the browser must send exactly what the
   * API validated — a bigger or re-typed body fails S3's signature check.
   */
  async presignUpload(key: string, contentType: string, sizeBytes: number): Promise<string> {
    return getSignedUrl(
      this.client,
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ContentType: contentType,
        ContentLength: sizeBytes,
      }),
      {
        expiresIn: PRESIGN_EXPIRY_SECONDS,
        // Make both *signed headers* (the presigner drops them from the
        // signature by default) so the browser must send exactly the
        // validated type and length or S3 rejects the signature.
        signableHeaders: new Set(['content-type', 'content-length']),
      },
    );
  }

  /**
   * Presigned GET for a CLEAN attachment (P5-04, FR-122, D§12 download):
   * ≤ 5 minutes, forced `attachment` disposition with the original
   * filename (sanitized — the S3 key itself never derives from it).
   */
  async presignDownload(key: string, filename: string): Promise<string> {
    return getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ResponseContentDisposition: `attachment; filename="${filename.replace(/["\\\r\n]/g, '_')}"`,
      }),
      { expiresIn: PRESIGN_EXPIRY_SECONDS },
    );
  }

  /** Immediate object removal on soft delete (D§12, NFR-207). Idempotent —
   *  S3 DeleteObject on a missing key succeeds. */
  async deleteObject(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  /**
   * The `scan` verdict tag the ClamAV Lambda leaves on an object (P5-02
   * contract): `clean` at the original key; `infected`/`failed` on the
   * mirrored `quarantine/` copy (the original is deleted on quarantine).
   * Returns null when the object is missing or not yet tagged — i.e.
   * still pending.
   */
  async getScanVerdict(key: string): Promise<string | null> {
    // { missing: true } distinguishes "object gone" (check quarantine)
    // from "object present but untagged" (still pending).
    const tagAt = async (k: string): Promise<{ verdict: string | null; missing: boolean }> => {
      try {
        const res = await this.client.send(
          new GetObjectTaggingCommand({ Bucket: this.bucket, Key: k }),
        );
        return {
          verdict: res.TagSet?.find((t) => t.Key === 'scan')?.Value ?? null,
          missing: false,
        };
      } catch (err) {
        if ((err as { name?: string }).name === 'NoSuchKey')
          return { verdict: null, missing: true };
        throw err;
      }
    };

    const original = await tagAt(key);
    if (!original.missing) return original.verdict;
    const quarantined = await tagAt(`quarantine/${key.replace(/^attachments\//, '')}`);
    return quarantined.verdict;
  }
}
