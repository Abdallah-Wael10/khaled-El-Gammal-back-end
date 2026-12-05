const express = require("express");
const router = express.Router();
const productController = require("../controllers/product.controller");
const Product = require("../model/product.model");
const verfiyToken = require("../middleware/verfiytoken");
const upload = require("../middleware/upload");
const asyncWrapper = require("../middleware/asyncwrapper");
const {
  createProductValidation,
  updateProductValidation,
  idValidation,
  listProductsValidation,
} = require("../middleware/product.validation");
const validate = require("../middleware/validate");
const isAdmin = require("../middleware/isAdmin");
const {
  uploadBuffer,
  destroyByUrl,
  rollbackUploadedUrls,
} = require("../utils/mediaUpload");

const MAX_GALLERY_IMAGES = 10;

function getImageQuery(req) {
  const raw = req.query.image;
  if (!raw || typeof raw !== "string") return "";
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

// Create Product (protected)
router.post(
  "/",
  verfiyToken,
  isAdmin,
  upload.fields([
    { name: "mainImage", maxCount: 1 },
    { name: "images", maxCount: 10 },
  ]),
  createProductValidation,
  validate,
  productController.createProduct
);

// Get All Products (paginated)
router.get("/", listProductsValidation, validate, productController.getAllProducts);

// Get Product By ID
router.get("/:id", idValidation, validate, productController.getProductById);

// Update Product (protected)
router.put(
  "/:id",
  verfiyToken,
  isAdmin,
  upload.fields([
    { name: "mainImage", maxCount: 1 },
    { name: "images", maxCount: 10 },
  ]),
  updateProductValidation,
  idValidation,
  validate,
  productController.updateProduct
);

// Delete Product (protected)
router.delete(
  "/:id",
  verfiyToken,
  isAdmin,
  idValidation,
  validate,
  productController.deleteProduct
);

// Add a new image to images array
router.post(
  "/:id/images",
  verfiyToken,
  isAdmin,
  upload.single("image"),
  asyncWrapper(async (req, res) => {
    const product = await Product.findById(req.params.id);
    if (!product) return res.status(404).json({ message: "Product not found" });
    if (!req.file) return res.status(400).json({ message: "No image uploaded" });
    if (product.images.length >= MAX_GALLERY_IMAGES) {
      return res.status(400).json({ message: "Maximum 10 gallery images allowed" });
    }

    const uploaded = await uploadBuffer(req.file, "products");
    try {
      product.images.push(uploaded.url);
      await product.save();
      res.json(productController.serializeProduct(product));
    } catch (err) {
      await rollbackUploadedUrls([uploaded.url]);
      throw err;
    }
  })
);

// Replace a specific image — identify via ?image=<encodeURIComponent(url)>
router.put(
  "/:id/images",
  verfiyToken,
  isAdmin,
  upload.single("image"),
  asyncWrapper(async (req, res) => {
    const product = await Product.findById(req.params.id);
    if (!product) return res.status(404).json({ message: "Product not found" });

    const imageUrl = getImageQuery(req);
    if (!imageUrl) {
      return res.status(400).json({ message: "Query param image is required" });
    }

    const idx = product.images.indexOf(imageUrl);
    if (idx === -1) return res.status(404).json({ message: "Image not found" });
    if (!req.file) return res.status(400).json({ message: "No image uploaded" });

    const previousUrl = product.images[idx];
    const uploaded = await uploadBuffer(req.file, "products");
    try {
      product.images[idx] = uploaded.url;
      await product.save();
      await destroyByUrl(previousUrl);
      res.json(productController.serializeProduct(product));
    } catch (err) {
      await rollbackUploadedUrls([uploaded.url]);
      throw err;
    }
  })
);

// Delete a specific image — identify via ?image=<encodeURIComponent(url)>
router.delete(
  "/:id/images",
  verfiyToken,
  isAdmin,
  asyncWrapper(async (req, res) => {
    const product = await Product.findById(req.params.id);
    if (!product) return res.status(404).json({ message: "Product not found" });

    const imageUrl = getImageQuery(req);
    if (!imageUrl) {
      return res.status(400).json({ message: "Query param image is required" });
    }

    const idx = product.images.indexOf(imageUrl);
    if (idx === -1) return res.status(404).json({ message: "Image not found" });

    const removedUrl = product.images[idx];
    product.images.splice(idx, 1);
    await product.save();
    await destroyByUrl(removedUrl);

    res.json(productController.serializeProduct(product));
  })
);

module.exports = router;
