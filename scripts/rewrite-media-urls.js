/**
 * Rewrite Mongo media URL fields from Cloudinary → R2 using a migration JSONL map.
 *
 * Usage:
 *   node scripts/rewrite-media-urls.js --map=migration-output/cloudinary-to-r2-....jsonl --dry-run
 *   node scripts/rewrite-media-urls.js --map=migration-output/cloudinary-to-r2-....jsonl
 *
 * Updates ONLY:
 *   - products.mainImage, products.images[]
 *   - galleries.image (Mongoose model "Gallery")
 *   - customizes.image[] (Mongoose model "customize")
 *
 * Take a DB backup before running without --dry-run.
 */

require("dotenv").config();

const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const Product = require("../model/product.model");
const Gallery = require("../model/gallery.model");
const Customize = require("../model/customize.model");

const OUTPUT_DIR = path.join(__dirname, "..", "migration-output");

function parseArgs(argv) {
  const args = { dryRun: false, mapPath: null };
  for (const raw of argv) {
    if (raw === "--dry-run") args.dryRun = true;
    if (raw.startsWith("--map=")) args.mapPath = raw.slice("--map=".length);
  }
  return args;
}

function normalizeUrl(value) {
  if (!value || typeof value !== "string") return "";
  return value.trim();
}

function loadMapping(mapPath) {
  if (!mapPath || !fs.existsSync(mapPath)) {
    throw new Error(`Mapping file not found. Pass --map=path/to/file.jsonl`);
  }

  const byOldUrl = new Map();
  const byPublicId = new Map();
  let lineNo = 0;

  for (const line of fs.readFileSync(mapPath, "utf8").split("\n")) {
    lineNo += 1;
    const trimmed = line.trim();
    if (!trimmed) continue;

    let row;
    try {
      row = JSON.parse(trimmed);
    } catch {
      throw new Error(`Invalid JSON on line ${lineNo} of ${mapPath}`);
    }

    if (!row.newUrl || (row.status !== "migrated" && row.status !== "already-present")) {
      continue;
    }

    if (row.oldUrl) byOldUrl.set(normalizeUrl(row.oldUrl), row.newUrl);
    if (row.publicId) byPublicId.set(String(row.publicId), row.newUrl);
  }

  return { byOldUrl, byPublicId };
}

function extractCloudinaryPublicId(imageUrl) {
  if (!imageUrl || !/res\.cloudinary\.com/i.test(imageUrl)) return null;
  try {
    const pathname = new URL(imageUrl).pathname;
    const idx = pathname.indexOf("/upload/");
    if (idx === -1) return null;
    let rest = pathname.slice(idx + "/upload/".length);
    rest = rest.replace(/^v\d+\//, "");
    rest = decodeURIComponent(rest);
    return rest.replace(/\.[^/.]+$/, "");
  } catch {
    return null;
  }
}

function resolveNewUrl(oldUrl, mapping) {
  const clean = normalizeUrl(oldUrl);
  if (!clean) return { status: "empty", newUrl: null };

  if (!/res\.cloudinary\.com/i.test(clean)) {
    return { status: "skipped-non-cloudinary", newUrl: null };
  }

  if (mapping.byOldUrl.has(clean)) {
    return { status: "matched-url", newUrl: mapping.byOldUrl.get(clean) };
  }

  const publicId = extractCloudinaryPublicId(clean);
  if (publicId && mapping.byPublicId.has(publicId)) {
    return { status: "matched-public-id", newUrl: mapping.byPublicId.get(publicId) };
  }

  return { status: "missing", newUrl: null };
}

function appendJsonl(filePath, record) {
  fs.appendFileSync(filePath, `${JSON.stringify(record)}\n`, "utf8");
}

async function rewriteProducts(mapping, { dryRun, reportPath, stats }) {
  const cursor = Product.find({}).cursor();
  for await (const product of cursor) {
    let changed = false;
    const before = {
      mainImage: product.mainImage,
      images: [...(product.images || [])],
    };

    const mainResolved = resolveNewUrl(product.mainImage, mapping);
    if (mainResolved.status.startsWith("matched")) {
      if (!dryRun) product.mainImage = mainResolved.newUrl;
      changed = true;
      stats.updated += 1;
      appendJsonl(reportPath, {
        collection: "products",
        id: String(product._id),
        field: "mainImage",
        oldUrl: before.mainImage,
        newUrl: mainResolved.newUrl,
        status: dryRun ? "would-update" : "updated",
        match: mainResolved.status,
      });
    } else if (mainResolved.status === "missing") {
      stats.missing += 1;
      appendJsonl(reportPath, {
        collection: "products",
        id: String(product._id),
        field: "mainImage",
        oldUrl: before.mainImage,
        status: "missing",
      });
    } else {
      stats.skipped += 1;
    }

    const nextImages = [];
    for (let i = 0; i < (product.images || []).length; i++) {
      const oldUrl = product.images[i];
      const resolved = resolveNewUrl(oldUrl, mapping);
      if (resolved.status.startsWith("matched")) {
        nextImages.push(resolved.newUrl);
        changed = true;
        stats.updated += 1;
        appendJsonl(reportPath, {
          collection: "products",
          id: String(product._id),
          field: `images[${i}]`,
          oldUrl,
          newUrl: resolved.newUrl,
          status: dryRun ? "would-update" : "updated",
          match: resolved.status,
        });
      } else if (resolved.status === "missing") {
        nextImages.push(oldUrl);
        stats.missing += 1;
        appendJsonl(reportPath, {
          collection: "products",
          id: String(product._id),
          field: `images[${i}]`,
          oldUrl,
          status: "missing",
        });
      } else {
        nextImages.push(oldUrl);
        stats.skipped += 1;
      }
    }

    if (changed && !dryRun) {
      product.images = nextImages;
      try {
        await product.save();
      } catch (err) {
        stats.failed += 1;
        appendJsonl(reportPath, {
          collection: "products",
          id: String(product._id),
          status: "failed",
          error: err.message || String(err),
          before,
        });
      }
    }
  }
}

async function rewriteGallery(mapping, { dryRun, reportPath, stats }) {
  const cursor = Gallery.find({}).cursor();
  for await (const item of cursor) {
    const resolved = resolveNewUrl(item.image, mapping);
    if (resolved.status.startsWith("matched")) {
      appendJsonl(reportPath, {
        collection: "galleries",
        id: String(item._id),
        field: "image",
        oldUrl: item.image,
        newUrl: resolved.newUrl,
        status: dryRun ? "would-update" : "updated",
        match: resolved.status,
      });
      stats.updated += 1;
      if (!dryRun) {
        try {
          item.image = resolved.newUrl;
          await item.save();
        } catch (err) {
          stats.failed += 1;
          appendJsonl(reportPath, {
            collection: "galleries",
            id: String(item._id),
            status: "failed",
            error: err.message || String(err),
          });
        }
      }
    } else if (resolved.status === "missing") {
      stats.missing += 1;
      appendJsonl(reportPath, {
        collection: "galleries",
        id: String(item._id),
        field: "image",
        oldUrl: item.image,
        status: "missing",
      });
    } else {
      stats.skipped += 1;
    }
  }
}

async function rewriteCustomize(mapping, { dryRun, reportPath, stats }) {
  const cursor = Customize.find({}).cursor();
  for await (const item of cursor) {
    let changed = false;
    const nextImages = [];

    for (let i = 0; i < (item.image || []).length; i++) {
      const oldUrl = item.image[i];
      const resolved = resolveNewUrl(oldUrl, mapping);
      if (resolved.status.startsWith("matched")) {
        nextImages.push(resolved.newUrl);
        changed = true;
        stats.updated += 1;
        appendJsonl(reportPath, {
          collection: "customizes",
          id: String(item._id),
          field: `image[${i}]`,
          oldUrl,
          newUrl: resolved.newUrl,
          status: dryRun ? "would-update" : "updated",
          match: resolved.status,
        });
      } else if (resolved.status === "missing") {
        nextImages.push(oldUrl);
        stats.missing += 1;
        appendJsonl(reportPath, {
          collection: "customizes",
          id: String(item._id),
          field: `image[${i}]`,
          oldUrl,
          status: "missing",
        });
      } else {
        nextImages.push(oldUrl);
        stats.skipped += 1;
      }
    }

    if (changed && !dryRun) {
      try {
        item.image = nextImages;
        await item.save();
      } catch (err) {
        stats.failed += 1;
        appendJsonl(reportPath, {
          collection: "customizes",
          id: String(item._id),
          status: "failed",
          error: err.message || String(err),
        });
      }
    }
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!process.env.MONGO_URL) {
    throw new Error("Missing environment variable: MONGO_URL");
  }

  const mapping = loadMapping(args.mapPath);
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const reportPath = path.join(
    OUTPUT_DIR,
    `rewrite-report-${args.dryRun ? "dry-run-" : ""}${stamp}.jsonl`
  );

  const stats = {
    updated: 0,
    missing: 0,
    skipped: 0,
    failed: 0,
  };

  console.log(`Mode: ${args.dryRun ? "DRY RUN" : "REWRITE"}`);
  console.log(`Map: ${args.mapPath}`);
  console.log(`Mapped old URLs: ${mapping.byOldUrl.size}`);
  console.log(`Mapped public IDs: ${mapping.byPublicId.size}`);
  console.log(`Report: ${reportPath}`);
  console.log("Ensure a Mongo backup exists before applying a non-dry-run rewrite.");

  await mongoose.connect(process.env.MONGO_URL);

  try {
    await rewriteProducts(mapping, { dryRun: args.dryRun, reportPath, stats });
    await rewriteGallery(mapping, { dryRun: args.dryRun, reportPath, stats });
    await rewriteCustomize(mapping, { dryRun: args.dryRun, reportPath, stats });
  } finally {
    await mongoose.disconnect();
  }

  const summary = {
    at: new Date().toISOString(),
    dryRun: args.dryRun,
    mapPath: args.mapPath,
    reportPath,
    ...stats,
  };

  fs.writeFileSync(
    path.join(OUTPUT_DIR, `rewrite-summary-${stamp}.json`),
    JSON.stringify(summary, null, 2)
  );

  console.log(JSON.stringify(summary, null, 2));
  if (stats.failed > 0 || stats.missing > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
