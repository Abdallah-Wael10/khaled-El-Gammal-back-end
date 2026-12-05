/**
 * Scan Mongo for remaining Cloudinary image URLs.
 * Use before Phase 6 decommission (removing Cloudinary package / env).
 *
 * Usage:
 *   node scripts/check-cloudinary-refs.js
 */

require("dotenv").config();

const mongoose = require("mongoose");
const Product = require("../model/product.model");
const Gallery = require("../model/gallery.model");
const Customize = require("../model/customize.model");

function isCloudinaryUrl(value) {
  return typeof value === "string" && /res\.cloudinary\.com/i.test(value);
}

async function main() {
  if (!process.env.MONGO_URL) {
    throw new Error("Missing environment variable: MONGO_URL");
  }

  await mongoose.connect(process.env.MONGO_URL);

  const refs = [];

  try {
    for await (const product of Product.find({}).cursor()) {
      if (isCloudinaryUrl(product.mainImage)) {
        refs.push({
          collection: "products",
          id: String(product._id),
          field: "mainImage",
          url: product.mainImage,
        });
      }
      (product.images || []).forEach((url, i) => {
        if (isCloudinaryUrl(url)) {
          refs.push({
            collection: "products",
            id: String(product._id),
            field: `images[${i}]`,
            url,
          });
        }
      });
    }

    for await (const item of Gallery.find({}).cursor()) {
      if (isCloudinaryUrl(item.image)) {
        refs.push({
          collection: "galleries",
          id: String(item._id),
          field: "image",
          url: item.image,
        });
      }
    }

    for await (const item of Customize.find({}).cursor()) {
      (item.image || []).forEach((url, i) => {
        if (isCloudinaryUrl(url)) {
          refs.push({
            collection: "customizes",
            id: String(item._id),
            field: `image[${i}]`,
            url,
          });
        }
      });
    }
  } finally {
    await mongoose.disconnect();
  }

  const summary = {
    at: new Date().toISOString(),
    remainingCloudinaryRefs: refs.length,
    refs,
    readyToDecommission: refs.length === 0,
  };

  console.log(JSON.stringify(summary, null, 2));
  if (refs.length > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
