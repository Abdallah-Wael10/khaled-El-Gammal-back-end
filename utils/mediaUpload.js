const cloudinary = require("../config/cloudinary");
const r2Storage = require("../services/storage/r2Storage");

function isCloudinaryUrl(imageUrl) {
  return typeof imageUrl === "string" && /res\.cloudinary\.com/i.test(imageUrl);
}

function isR2PublicUrl(imageUrl) {
  const publicBase = (process.env.R2_PUBLIC_URL || "https://media.khaledelgammal.com").replace(
    /\/$/,
    ""
  );
  try {
    if (!imageUrl || typeof imageUrl !== "string") return false;
    const url = new URL(imageUrl);
    const base = new URL(publicBase + "/");
    return url.hostname.toLowerCase() === base.hostname.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * Extract Cloudinary public_id from a secure_url.
 * Legacy local filenames (no cloudinary host) return null.
 */
function extractPublicId(imageUrl) {
  if (!isCloudinaryUrl(imageUrl)) return null;

  try {
    const pathname = new URL(imageUrl).pathname;
    const uploadMarker = "/upload/";
    const idx = pathname.indexOf(uploadMarker);
    if (idx === -1) return null;

    let rest = pathname.slice(idx + uploadMarker.length);
    rest = rest.replace(/^v\d+\//, "");
    rest = decodeURIComponent(rest);
    return rest.replace(/\.[^/.]+$/, "");
  } catch {
    return null;
  }
}

function assertCloudinaryConfigured() {
  if (
    !process.env.CLOUDINARY_CLOUD_NAME ||
    !process.env.CLOUDINARY_API_KEY ||
    !process.env.CLOUDINARY_API_SECRET
  ) {
    const error = new Error(
      "Cloudinary is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET."
    );
    error.status = 500;
    throw error;
  }
}

/**
 * Upload a Multer memory file buffer to R2.
 * @param {{ buffer: Buffer, mimetype?: string, originalname?: string }} file
 * @param {string} folder
 * @returns {Promise<{ url: string, key: string }>}
 */
async function uploadBuffer(file, folder = "products") {
  return r2Storage.uploadBuffer(file, folder);
}

/**
 * Best-effort cleanup when Mongo save fails after a successful upload.
 */
async function rollbackUploadedUrls(urls = []) {
  const list = (Array.isArray(urls) ? urls : [urls]).filter(Boolean);
  await Promise.all(
    list.map(async (url) => {
      try {
        await destroyByUrl(url);
      } catch (err) {
        console.error("Upload rollback failed:", url, err.message || err);
      }
    })
  );
}

/**
 * Destroy an object by stored URL.
 * Dual-delete during Cloudinary → R2 overlap:
 * - Cloudinary host → Cloudinary destroy
 * - R2 public media host → R2 DeleteObject
 * - Legacy /uploads or unknown → no-op
 */
async function destroyByUrl(imageUrl) {
  if (!imageUrl || typeof imageUrl !== "string") return;

  if (isCloudinaryUrl(imageUrl)) {
    const publicId = extractPublicId(imageUrl);
    if (!publicId) return;

    try {
      if (
        !process.env.CLOUDINARY_CLOUD_NAME ||
        !process.env.CLOUDINARY_API_KEY ||
        !process.env.CLOUDINARY_API_SECRET
      ) {
        console.warn(
          "Cloudinary destroy skipped (credentials removed); leftover URL:",
          publicId
        );
        return;
      }
      assertCloudinaryConfigured();
      await cloudinary.uploader.destroy(publicId, { resource_type: "image" });
    } catch (err) {
      console.error("Cloudinary destroy failed:", publicId, err.message || err);
    }
    return;
  }

  if (isR2PublicUrl(imageUrl)) {
    try {
      await r2Storage.deleteByPublicUrl(imageUrl);
    } catch (err) {
      console.error("R2 destroy failed:", imageUrl, err.message || err);
    }
  }
}

async function destroyMany(urls = []) {
  await Promise.all(urls.filter(Boolean).map((url) => destroyByUrl(url)));
}

module.exports = {
  uploadBuffer,
  destroyByUrl,
  destroyMany,
  rollbackUploadedUrls,
  extractPublicId,
  isCloudinaryUrl,
  isR2PublicUrl,
};
