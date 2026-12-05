const r2Storage = require("../services/storage/r2Storage");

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
 * Destroy an object by stored URL (R2 only).
 * - R2 public media host → R2 DeleteObject
 * - Leftover Cloudinary / legacy /uploads / unknown → no-op (warn for Cloudinary)
 */
async function destroyByUrl(imageUrl) {
  if (!imageUrl || typeof imageUrl !== "string") return;

  if (/res\.cloudinary\.com/i.test(imageUrl)) {
    console.warn(
      "Cloudinary destroy skipped (runtime decommissioned); leftover URL:",
      imageUrl
    );
    return;
  }

  if (!isR2PublicUrl(imageUrl)) return;

  try {
    await r2Storage.deleteByPublicUrl(imageUrl);
  } catch (err) {
    console.error("R2 destroy failed:", imageUrl, err.message || err);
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
  isR2PublicUrl,
};
