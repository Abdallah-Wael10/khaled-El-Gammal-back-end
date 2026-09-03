const cloudinary = require("../config/cloudinary");
const path = require("path");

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
 * Upload a Multer memory file buffer to Cloudinary.
 * @param {{ buffer: Buffer, mimetype?: string, originalname?: string }} file
 * @param {string} folder
 * @returns {Promise<{ url: string, publicId: string }>}
 */
function uploadBuffer(file, folder = "products") {
  assertCloudinaryConfigured();

  if (!file || !file.buffer) {
    const error = new Error("No file buffer to upload");
    error.status = 400;
    throw error;
  }

  const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
  const ext = path.extname(file.originalname || "").toLowerCase().replace(".", "");
  const publicId = uniqueSuffix;

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder,
        public_id: publicId,
        resource_type: "image",
        ...(ext ? { format: ext === "jpg" ? "jpg" : ext } : {}),
      },
      (err, result) => {
        if (err) {
          return reject(err);
        }
        resolve({
          url: result.secure_url,
          publicId: result.public_id,
        });
      }
    );
    stream.end(file.buffer);
  });
}

/**
 * Extract Cloudinary public_id from a secure_url.
 * Legacy local filenames (no cloudinary host) return null.
 */
function extractPublicId(imageUrl) {
  if (!imageUrl || typeof imageUrl !== "string") return null;
  if (!/res\.cloudinary\.com/i.test(imageUrl)) return null;

  try {
    const pathname = new URL(imageUrl).pathname;
    // /<cloud>/image/upload/v123/folder/name.ext  OR  /<cloud>/image/upload/folder/name.ext
    const uploadMarker = "/upload/";
    const idx = pathname.indexOf(uploadMarker);
    if (idx === -1) return null;

    let rest = pathname.slice(idx + uploadMarker.length);
    // drop version segment v123456
    rest = rest.replace(/^v\d+\//, "");
    // drop transformation segments if present (e.g. w_500/)
    // for our uploads there are none; keep simple
    rest = decodeURIComponent(rest);
    // remove extension
    return rest.replace(/\.[^/.]+$/, "");
  } catch {
    return null;
  }
}

/**
 * Destroy a Cloudinary asset by its stored URL.
 * No-ops for legacy /uploads filenames or missing URLs.
 */
async function destroyByUrl(imageUrl) {
  const publicId = extractPublicId(imageUrl);
  if (!publicId) return;

  try {
    assertCloudinaryConfigured();
    await cloudinary.uploader.destroy(publicId, { resource_type: "image" });
  } catch (err) {
    console.error("Cloudinary destroy failed:", publicId, err.message || err);
  }
}

async function destroyMany(urls = []) {
  await Promise.all(urls.filter(Boolean).map((url) => destroyByUrl(url)));
}

module.exports = {
  uploadBuffer,
  destroyByUrl,
  destroyMany,
  extractPublicId,
};
