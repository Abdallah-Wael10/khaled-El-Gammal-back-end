const {
  PutObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
} = require("@aws-sdk/client-s3");
const path = require("path");
const crypto = require("crypto");
const { getR2Client } = require("../../config/r2");

const ALLOWED_EXTENSIONS = new Set(["jpeg", "jpg", "png", "webp"]);

const CONTENT_TYPE_BY_EXT = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

function extensionFromFile(file) {
  const fromName = path.extname(file.originalname || "").toLowerCase().replace(".", "");
  if (fromName && ALLOWED_EXTENSIONS.has(fromName)) {
    return fromName === "jpeg" ? "jpg" : fromName;
  }

  const mime = (file.mimetype || "").toLowerCase();
  if (mime === "image/jpeg") return "jpg";
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";

  return null;
}

function contentTypeForExt(ext) {
  return CONTENT_TYPE_BY_EXT[ext] || "application/octet-stream";
}

function publicUrlForKey(key, publicUrlBase) {
  const base = (publicUrlBase || "").replace(/\/$/, "");
  return `${base}/${key}`;
}

/**
 * Extract object key from a public R2 media URL.
 * Returns null if the URL is not on our public media host.
 */
function extractR2Key(imageUrl, publicUrlBase) {
  if (!imageUrl || typeof imageUrl !== "string") return null;

  try {
    const base = new URL(publicUrlBase.replace(/\/$/, "") + "/");
    const url = new URL(imageUrl);
    if (url.hostname.toLowerCase() !== base.hostname.toLowerCase()) return null;

    const key = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
    return key || null;
  } catch {
    return null;
  }
}

async function uploadBuffer(file, folder = "products") {
  const { client, config } = getR2Client();

  if (!file || !file.buffer) {
    const error = new Error("No file buffer to upload");
    error.status = 400;
    throw error;
  }

  if (file.buffer.length > config.maxImageSizeBytes) {
    const error = new Error(
      `Image must be under ${Math.round(config.maxImageSizeBytes / (1024 * 1024))}MB`
    );
    error.status = 413;
    throw error;
  }

  const ext = extensionFromFile(file);
  if (!ext) {
    const error = new Error("Only images are allowed (jpeg, jpg, png, webp)!");
    error.status = 400;
    throw error;
  }

  const safeFolder = String(folder || "products").replace(/[^a-z0-9_-]/gi, "");
  const key = `${safeFolder}/${crypto.randomUUID()}.${ext}`;
  const contentType = contentTypeForExt(ext);

  await client.send(
    new PutObjectCommand({
      Bucket: config.bucket,
      Key: key,
      Body: file.buffer,
      ContentType: contentType,
      ContentLength: file.buffer.length,
    })
  );

  return {
    url: publicUrlForKey(key, config.publicUrl),
    key,
    contentType,
    size: file.buffer.length,
  };
}

async function headObject(key) {
  const { client, config } = getR2Client();
  const result = await client.send(
    new HeadObjectCommand({
      Bucket: config.bucket,
      Key: key,
    })
  );

  return {
    contentType: result.ContentType,
    contentLength: result.ContentLength,
    etag: result.ETag,
  };
}

async function deleteObject(key) {
  if (!key) return;

  const { client, config } = getR2Client();
  try {
    await client.send(
      new DeleteObjectCommand({
        Bucket: config.bucket,
        Key: key,
      })
    );
  } catch (err) {
    const status = err?.$metadata?.httpStatusCode;
    const name = err?.name || "";
    if (status === 404 || name === "NotFound" || name === "NoSuchKey") {
      return;
    }
    throw err;
  }
}

async function deleteByPublicUrl(imageUrl) {
  const { config } = getR2Client();
  const key = extractR2Key(imageUrl, config.publicUrl);
  if (!key) return;
  await deleteObject(key);
}

module.exports = {
  uploadBuffer,
  headObject,
  deleteObject,
  deleteByPublicUrl,
  publicUrlForKey,
  extractR2Key,
  contentTypeForExt,
  CONTENT_TYPE_BY_EXT,
};
