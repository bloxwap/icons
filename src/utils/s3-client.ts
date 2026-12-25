import { config } from "dotenv";
config();

import {
  S3Client,
  HeadObjectCommand,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  type GetObjectCommandOutput,
} from "@aws-sdk/client-s3";
import { withTimeout } from "./async-timeout";
import { sanitizeLogValue } from "./admin-auth";

const MAX_S3_OBJECT_BYTES = 10 * 1024 * 1024;

const S3_ENDPOINT = process.env.S3_ENDPOINT as string;
const S3_BUCKET = process.env.S3_BUCKET as string;
const S3_ACCESS_KEY_ID = process.env.S3_ACCESS_KEY_ID as string;
const S3_SECRET_ACCESS_KEY = process.env.S3_SECRET_ACCESS_KEY as string;

const S3_CLIENT = new S3Client({
  region: "auto",
  endpoint: S3_ENDPOINT,
  maxAttempts: 1,
  credentials: {
    accessKeyId: S3_ACCESS_KEY_ID,
    secretAccessKey: S3_SECRET_ACCESS_KEY,
  },
});
const S3_TIMEOUT_MS = 3000;

const isNotFoundError = (error: unknown) => {
  const err = error as { Code?: string; name?: string; $metadata?: { httpStatusCode?: number } } | null;
  return err?.Code === "NoSuchKey" || err?.name === "NotFound" || err?.name === "NoSuchKey" || err?.$metadata?.httpStatusCode === 404;
};

const sendS3Command = async <T = unknown>(
  command: HeadObjectCommand | PutObjectCommand | GetObjectCommand | DeleteObjectCommand,
  label: string,
): Promise<T> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), S3_TIMEOUT_MS);
  try {
    return (await withTimeout(
      S3_CLIENT.send(command as any, { abortSignal: controller.signal }),
      S3_TIMEOUT_MS,
      label,
    )) as T;
  } finally {
    clearTimeout(timer);
  }
};

// principals -
// to optimize for speed, we don't do retries, so failures to get from S3 due to whatever reason are treated as misses.
// writes are attempted without guarantees, so failures just mean its not in S3 and next time we try to rewrite it.
// no local state or directory is maintained, so we don't have to worry about consistency between local and S3.
// no errors are ever thrown, just simple returns of null or true/false.

export const doesFileExistInS3 = async (key: string) => {
  try {
    const command = new HeadObjectCommand({ Bucket: S3_BUCKET, Key: key });
    await sendS3Command(command, "S3 head");
    return true;
  } catch (error) {
    if (isNotFoundError(error)) {
      return false;
    }
    console.error("[error] [S3] [failed to check] %s", sanitizeLogValue(key));
    console.error(error);
    return false;
  }
};

export const saveFileToS3 = async ({ Key, Body, ContentType }: { Key: string; Body?: Buffer; ContentType: string }) => {
  try {
    const command = new PutObjectCommand({ Bucket: S3_BUCKET, Key, Body, ContentType });
    await sendS3Command(command, "S3 put");
    return true;
  } catch (error) {
    console.error("[error] [S3] [failed to save] %s", sanitizeLogValue(Key));
    console.error(error);
    return false;
  }
};

export const getFileFromS3 = async (key: string) => {
  try {
    const command = new GetObjectCommand({ Bucket: S3_BUCKET, Key: key });
    const res = await sendS3Command<GetObjectCommandOutput>(command, "S3 get");
    if (typeof res.ContentLength === "number" && res.ContentLength > MAX_S3_OBJECT_BYTES) {
      return null;
    }
    const data = await withTimeout(res.Body?.transformToByteArray() ?? Promise.resolve(undefined), S3_TIMEOUT_MS, "S3 body");
    const ContentType = res.ContentType;

    if (!data || !ContentType || data.length === 0 || data.length > MAX_S3_OBJECT_BYTES) {
      return null;
    }

    return { Body: Buffer.from(data), ContentType };
  } catch (error) {
    if (isNotFoundError(error)) {
      return null;
    }
    console.error("[error] [S3] [failed to get] %s", sanitizeLogValue(key));
    console.error(error);
    return null;
  }
};

export const deleteFileFromS3 = async (key: string) => {
  try {
    const command = new DeleteObjectCommand({ Bucket: S3_BUCKET, Key: key });
    await sendS3Command(command, "S3 delete");
    return true;
  } catch (error) {
    console.error("[error] [S3] [failed to delete] %s", sanitizeLogValue(key));
    console.error(error);
    return false;
  }
};
