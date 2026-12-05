/**
 * Copy Cloudinary image assets to Cloudflare R2.
 *
 * Historical migration tool (Phase 4). Cloudinary was removed from app runtime
 * in Phase 6. To re-run this script temporarily:
 *   npm install cloudinary
 *
 * Usage:
 *   node scripts/migrate-cloudinary-to-r2.js --dry-run
 *   node scripts/migrate-cloudinary-to-r2.js
 *   node scripts/migrate-cloudinary-to-r2.js --concurrency=3
 *
 * Requires CLOUDINARY_* and R2_* env vars. Never deletes Cloudinary assets.
 * Writes durable JSONL mapping under migration-output/.
 */

require("dotenv").config();

const fs = require("fs");
const path = require("path");
const { Readable } = require("stream");
const { v2: cloudinary } = require("cloudinary");
const { HeadObjectCommand } = require("@aws-sdk/client-s3");
const { Upload } = require("@aws-sdk/lib-storage");
const { getR2Client } = require("../config/r2");
const { contentTypeForExt, CONTENT_TYPE_BY_EXT } = require("../services/storage/r2Storage");

const OUTPUT_DIR = path.join(__dirname, "..", "migration-output");
const DEFAULT_CONCURRENCY = 3;
const MAX_RESULTS = 500;

function parseArgs(argv) {
  const args = { dryRun: false, concurrency: DEFAULT_CONCURRENCY };
  for (const raw of argv) {
    if (raw === "--dry-run") args.dryRun = true;
    if (raw.startsWith("--concurrency=")) {
      const n = Number(raw.split("=")[1]);
      if (Number.isFinite(n) && n >= 1 && n <= 10) args.concurrency = Math.floor(n);
    }
  }
  return args;
}

function assertCloudinaryEnv() {
  for (const name of [
    "CLOUDINARY_CLOUD_NAME",
    "CLOUDINARY_API_KEY",
    "CLOUDINARY_API_SECRET",
  ]) {
    if (!process.env[name]) {
      throw new Error(`Missing environment variable: ${name}`);
    }
  }
}

function mimeForFormat(format) {
  const ext = String(format || "").toLowerCase();
  if (CONTENT_TYPE_BY_EXT[ext]) return CONTENT_TYPE_BY_EXT[ext];
  if (ext === "svg") return "image/svg+xml";
  if (ext === "gif") return "image/gif";
  if (ext === "avif") return "image/avif";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  return contentTypeForExt(ext) || `image/${ext || "jpeg"}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withRetry(fn, { label, attempts = 5 }) {
  let lastError;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const status = err?.http_code || err?.$metadata?.httpStatusCode || err?.status;
      const retryable =
        status === 429 ||
        status === 500 ||
        status === 502 ||
        status === 503 ||
        status === 504 ||
        err?.code === "ECONNRESET" ||
        err?.code === "ETIMEDOUT" ||
        err?.name === "TimeoutError";

      if (!retryable || i === attempts - 1) break;

      const delay = Math.min(30000, 500 * 2 ** i) + Math.floor(Math.random() * 250);
      console.warn(`Retry ${i + 1}/${attempts} for ${label} after ${delay}ms:`, err.message || err);
      await sleep(delay);
    }
  }
  throw lastError;
}

function appendJsonl(filePath, record) {
  fs.appendFileSync(filePath, `${JSON.stringify(record)}\n`, "utf8");
}

async function mapPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function run() {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await worker(items[index], index);
    }
  }

  const runners = Array.from({ length: Math.min(concurrency, items.length) }, () => run());
  await Promise.all(runners);
  return results;
}

async function migrateOne(asset, { client, bucket, publicUrl, dryRun, mappingPath }) {
  const format = String(asset.format || "jpg").toLowerCase();
  const key = `legacy-cloudinary/${asset.public_id}.${format}`;
  const newUrl = `${publicUrl}/${key}`;
  const base = {
    assetId: asset.asset_id,
    publicId: asset.public_id,
    oldUrl: asset.secure_url,
    key,
    newUrl,
    bytes: asset.bytes,
    format,
    at: new Date().toISOString(),
  };

  try {
    const existing = await withRetry(
      () =>
        client.send(
          new HeadObjectCommand({
            Bucket: bucket,
            Key: key,
          })
        ),
      { label: `head:${key}`, attempts: 3 }
    ).catch((err) => {
      const status = err?.$metadata?.httpStatusCode;
      const name = err?.name || "";
      if (status === 404 || name === "NotFound" || name === "NoSuchKey") {
        return null;
      }
      throw err;
    });

    if (existing && existing.ContentLength === asset.bytes) {
      const record = { ...base, status: "already-present" };
      appendJsonl(mappingPath, record);
      return record;
    }

    if (dryRun) {
      const record = { ...base, status: "dry-run" };
      appendJsonl(mappingPath, record);
      return record;
    }

    const response = await withRetry(
      async () => {
        const res = await fetch(asset.secure_url);
        if (!res.ok || !res.body) {
          const error = new Error(
            `Cloudinary download failed: ${asset.public_id} (${res.status})`
          );
          error.status = res.status;
          throw error;
        }
        return res;
      },
      { label: `download:${asset.public_id}` }
    );

    const body = Readable.fromWeb(response.body);

    await withRetry(
      () =>
        new Upload({
          client,
          params: {
            Bucket: bucket,
            Key: key,
            Body: body,
            ContentType: mimeForFormat(format),
            Metadata: {
              cloudinaryAssetId: String(asset.asset_id || ""),
              cloudinaryPublicId: String(asset.public_id || ""),
            },
          },
        }).done(),
      { label: `upload:${key}` }
    );

    const verified = await client.send(
      new HeadObjectCommand({
        Bucket: bucket,
        Key: key,
      })
    );

    if (verified.ContentLength !== asset.bytes) {
      throw new Error(
        `Size mismatch after upload: ${asset.public_id} expected=${asset.bytes} actual=${verified.ContentLength}`
      );
    }

    const record = { ...base, status: "migrated" };
    appendJsonl(mappingPath, record);
    return record;
  } catch (err) {
    const record = {
      ...base,
      status: "failed",
      error: err.message || String(err),
    };
    appendJsonl(mappingPath, record);
    console.error("MIGRATION_FAILED", asset.public_id, err.message || err);
    return record;
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  assertCloudinaryEnv();

  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });

  const { client, config } = getR2Client();
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const mappingPath = path.join(
    OUTPUT_DIR,
    `cloudinary-to-r2-${args.dryRun ? "dry-run-" : ""}${stamp}.jsonl`
  );

  console.log(`Mode: ${args.dryRun ? "DRY RUN" : "COPY"}`);
  console.log(`Concurrency: ${args.concurrency}`);
  console.log(`Mapping file: ${mappingPath}`);

  let nextCursor;
  let total = 0;
  let migrated = 0;
  let alreadyPresent = 0;
  let failed = 0;
  let dryRunCount = 0;
  let totalBytes = 0;

  do {
    const page = await withRetry(
      () =>
        cloudinary.api.resources({
          resource_type: "image",
          type: "upload",
          max_results: MAX_RESULTS,
          next_cursor: nextCursor,
        }),
      { label: "cloudinary.api.resources" }
    );

    const resources = page.resources || [];
    totalBytes += resources.reduce((sum, asset) => sum + (asset.bytes || 0), 0);

    const results = await mapPool(resources, args.concurrency, (asset) =>
      migrateOne(asset, {
        client,
        bucket: config.bucket,
        publicUrl: config.publicUrl,
        dryRun: args.dryRun,
        mappingPath,
      })
    );

    for (const result of results) {
      total += 1;
      if (result.status === "migrated") migrated += 1;
      else if (result.status === "already-present") alreadyPresent += 1;
      else if (result.status === "dry-run") dryRunCount += 1;
      else if (result.status === "failed") failed += 1;
    }

    nextCursor = page.next_cursor;
    console.log(
      `Processed page (${resources.length} assets). Running total=${total} failed=${failed}`
    );
  } while (nextCursor);

  const summary = {
    at: new Date().toISOString(),
    dryRun: args.dryRun,
    total,
    migrated,
    alreadyPresent,
    dryRunCount,
    failed,
    totalBytes,
    mappingPath,
  };

  fs.writeFileSync(
    path.join(OUTPUT_DIR, `summary-${stamp}.json`),
    JSON.stringify(summary, null, 2)
  );

  console.log(JSON.stringify(summary, null, 2));
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
