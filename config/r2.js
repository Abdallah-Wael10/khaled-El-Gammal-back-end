const { S3Client } = require("@aws-sdk/client-s3");
const { NodeHttpHandler } = require("@smithy/node-http-handler");

function required(name) {
  const value = process.env[name];
  if (!value) {
    const error = new Error(`Missing environment variable: ${name}`);
    error.status = 500;
    throw error;
  }
  return value;
}

function getR2Config() {
  const timeoutMs = Number(process.env.R2_REQUEST_TIMEOUT_MS || 30000);

  return {
    bucket: required("R2_BUCKET_NAME"),
    publicUrl: required("R2_PUBLIC_URL").replace(/\/$/, ""),
    maxImageSizeBytes: Number(process.env.R2_MAX_IMAGE_SIZE_BYTES || 10 * 1024 * 1024),
    region: process.env.R2_REGION || "auto",
    endpoint: required("R2_ENDPOINT"),
    accessKeyId: required("R2_ACCESS_KEY_ID"),
    secretAccessKey: required("R2_SECRET_ACCESS_KEY"),
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 30000,
  };
}

let cachedClient = null;
let cachedConfig = null;

function getR2Client() {
  const config = getR2Config();

  if (
    cachedClient &&
    cachedConfig &&
    cachedConfig.endpoint === config.endpoint &&
    cachedConfig.accessKeyId === config.accessKeyId &&
    cachedConfig.bucket === config.bucket
  ) {
    return { client: cachedClient, config };
  }

  cachedConfig = config;
  cachedClient = new S3Client({
    region: config.region,
    endpoint: config.endpoint,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
    requestHandler: new NodeHttpHandler({
      connectionTimeout: config.timeoutMs,
      requestTimeout: config.timeoutMs,
    }),
  });

  return { client: cachedClient, config };
}

module.exports = {
  getR2Client,
  getR2Config,
};
