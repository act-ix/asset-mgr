/**
 * ClamAV scanner Lambda (P5-02, FR-123, D§12 steps 3–4). Container-image
 * Lambda with the ClamAV binary and definitions baked in (refreshed by the
 * weekly image-rebuild workflow, NFR-224). No VPC/DB access by design —
 * results are communicated exclusively through S3 object tags, which the
 * app's 5-minute sweep (P5-03) folds back into `attachments.scan_status`.
 */
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectTaggingCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { S3Event } from 'aws-lambda';
import { execFile } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { open, rm } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import { magicBytesMatch } from './magic';
import { clamResultFromExitCode, decideOutcome, quarantineKeyFor } from './pipeline';

const s3 = new S3Client({});
const MAGIC_SAMPLE_BYTES = 8192;
const CLAMSCAN_TIMEOUT_MS = 240_000;

function runClamscan(path: string): Promise<number | null> {
  return new Promise((resolve, reject) => {
    execFile(
      'clamscan',
      ['--no-summary', '--stdout', path],
      { timeout: CLAMSCAN_TIMEOUT_MS },
      (error) => {
        if (error === null) return resolve(0);
        if (typeof error.code === 'number') return resolve(error.code);
        return reject(error); // spawn failure / timeout — surfaces as ERROR
      },
    );
  });
}

async function scanObject(bucket: string, key: string): Promise<void> {
  const localPath = `/tmp/${key.replace(/\//g, '_')}`;
  try {
    const obj = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    await pipeline(obj.Body as Readable, createWriteStream(localPath));

    const fh = await open(localPath, 'r');
    const sample = Buffer.alloc(MAGIC_SAMPLE_BYTES);
    const { bytesRead } = await fh.read(sample, 0, MAGIC_SAMPLE_BYTES, 0);
    await fh.close();

    // Declared type = what the client told the API and the presigned PUT
    // signed (P5-01); S3 stored it as the object's Content-Type.
    const declaredType = obj.ContentType ?? '';
    const magicOk = magicBytesMatch(declaredType, sample.subarray(0, bytesRead));

    let clam: ReturnType<typeof clamResultFromExitCode> = 'CLEAN';
    if (magicOk) {
      try {
        clam = clamResultFromExitCode(await runClamscan(localPath));
      } catch (err) {
        console.error(`clamscan execution failed for ${key}`, err);
        clam = 'ERROR';
      }
    }

    const outcome = decideOutcome(magicOk, clam);
    const tagging = `scan=${outcome.tag}`;

    if (!outcome.quarantine) {
      await s3.send(
        new PutObjectTaggingCommand({
          Bucket: bucket,
          Key: key,
          Tagging: { TagSet: [{ Key: 'scan', Value: outcome.tag }] },
        }),
      );
    } else {
      // FR-123: infected/failed files leave the readable prefix. The
      // quarantine copy carries the verdict tag; the original is removed.
      await s3.send(
        new CopyObjectCommand({
          Bucket: bucket,
          Key: quarantineKeyFor(key),
          CopySource: `${bucket}/${encodeURIComponent(key).replace(/%2F/g, '/')}`,
          TaggingDirective: 'REPLACE',
          Tagging: tagging,
        }),
      );
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    }

    // Never log filenames or content — key UUIDs only (NFR-225 #6).
    console.log(`scanned ${key}: magic=${magicOk ? 'ok' : 'mismatch'} verdict=${outcome.tag}`);
  } finally {
    await rm(localPath, { force: true });
  }
}

export async function handler(event: S3Event): Promise<void> {
  for (const record of event.Records) {
    const bucket = record.s3.bucket.name;
    const key = decodeURIComponent(record.s3.object.key.replace(/\+/g, ' '));
    if (!key.startsWith('attachments/')) {
      console.log(`skipping key outside attachments/ prefix: ${key}`);
      continue;
    }
    await scanObject(bucket, key);
  }
}
