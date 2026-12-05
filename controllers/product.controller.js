const Product = require("../model/product.model");
const Category = require("../model/category.model");
const asyncWrapper = require("../middleware/asyncwrapper");
const {
  uploadBuffer,
  destroyByUrl,
  destroyMany,
  rollbackUploadedUrls,
} = require("../utils/mediaUpload");
const {
  DEFAULT_PAGE,
  DEFAULT_LIMIT,
  resolvePagination,
  buildPaginationMeta,
} = require("../utils/pagination");

function parseBooleanQuery(value) {
  if (value === undefined || value === null || value === "") return undefined;
  if (value === true || value === "true" || value === "1") return true;
  if (value === false || value === "false" || value === "0") return false;
  return undefined;
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildProductListFilter(query = {}) {
  const filter = {};

  if (query.category) {
    filter.category = String(query.category).trim();
  }

  const inStock = parseBooleanQuery(query.inStock);
  if (inStock !== undefined) {
    filter.inStock = inStock;
  }

  const discounted = parseBooleanQuery(query.discounted);
  if (discounted === true) {
    filter.discountPrice = { $gt: 0 };
  }

  if (query.search) {
    const pattern = escapeRegex(String(query.search).trim());
    if (pattern) {
      filter.$or = [
        { title: { $regex: pattern, $options: "i" } },
        { category: { $regex: pattern, $options: "i" } },
      ];
    }
  }

  return filter;
}

function serializeProduct(product) {
  const data = product?.toObject ? product.toObject() : product;
  if (!data) return data;

  const imageCandidates = [
    data.mainImage,
    ...(Array.isArray(data.images) ? data.images : []),
  ].filter(Boolean);

  const availableImages = imageCandidates.filter(Boolean);

  return {
    ...data,
    displayImage: availableImages[0] || data.mainImage || imageCandidates[0] || "",
    imageCandidates,
    availableImages,
  };
}

async function assertCategoryExists(categoryName) {
  if (!categoryName) return null;
  const trimmed = String(categoryName).trim();
  const category = await Category.findOne({ name: trimmed });
  if (!category) {
    const error = new Error(
      `Category "${trimmed}" does not exist. Add it in Product Categories first.`
    );
    error.status = 400;
    throw error;
  }
  return trimmed;
}

// Create Product
const createProduct = asyncWrapper(async (req, res) => {
  const {
    title,
    description,
    price,
    discountPrice,
    inStock,
    category,
    stock,
    sizes,
  } = req.body;

  const validCategory = await assertCategoryExists(category);

  if (!req.files || !req.files.mainImage || req.files.mainImage.length === 0) {
    return res.status(400).json({ message: "Main image is required" });
  }

  const uploadedUrls = [];

  try {
    const mainUpload = await uploadBuffer(req.files.mainImage[0], "products");
    uploadedUrls.push(mainUpload.url);

    const galleryFiles = req.files.images || [];
    const galleryUploads = await Promise.all(
      galleryFiles.map((file) => uploadBuffer(file, "products"))
    );
    uploadedUrls.push(...galleryUploads.map((u) => u.url));

    const stockCount = Number(stock);

    const product = new Product({
      title,
      description,
      price,
      discountPrice,
      inStock,
      category: validCategory,
      mainImage: mainUpload.url,
      images: galleryUploads.map((u) => u.url),
      stock: stockCount,
      initialStock: stockCount,
      sizes: Array.isArray(sizes) ? sizes : sizes ? [sizes] : [],
    });

    await product.save();
    res.status(201).json(serializeProduct(product));
  } catch (err) {
    await rollbackUploadedUrls(uploadedUrls);
    throw err;
  }
});

// Get All Products (paginated)
const getAllProducts = asyncWrapper(async (req, res) => {
  const page = Number(req.query.page) || DEFAULT_PAGE;
  const limit = Number(req.query.limit) || DEFAULT_LIMIT;
  const sort = req.query.sort || "newest";
  const filter = buildProductListFilter(req.query);

  const total = await Product.countDocuments(filter);
  const pagination = resolvePagination({ page, limit, total });

  let products;

  if (sort === "price_asc" || sort === "price_desc") {
    const rows = await Product.aggregate([
      { $match: filter },
      {
        $addFields: {
          sellingPrice: {
            $max: [
              0,
              {
                $subtract: [
                  { $ifNull: ["$price", 0] },
                  { $ifNull: ["$discountPrice", 0] },
                ],
              },
            ],
          },
        },
      },
      {
        $sort: {
          sellingPrice: sort === "price_asc" ? 1 : -1,
          createdAt: -1,
          _id: 1,
        },
      },
      { $skip: pagination.skip },
      { $limit: pagination.limit },
      { $project: { __v: 0, sellingPrice: 0 } },
    ]);
    products = rows;
  } else {
    products = await Product.find(filter, { __v: false })
      .sort({ createdAt: -1, _id: 1 })
      .skip(pagination.skip)
      .limit(pagination.limit)
      .lean();
  }

  res.json({
    data: products.map(serializeProduct),
    meta: buildPaginationMeta(pagination),
  });
});

// Get Product By ID
const getProductById = asyncWrapper(async (req, res) => {
  const product = await Product.findById(req.params.id, { __v: false });
  if (!product) return res.status(404).json({ message: "Product not found" });
  res.json(serializeProduct(product));
});

// Update Product
const updateProduct = asyncWrapper(async (req, res) => {
  const product = await Product.findById(req.params.id);
  if (!product) return res.status(404).json({ message: "Product not found" });

  const {
    title,
    description,
    price,
    discountPrice,
    inStock,
    category,
    stock,
    sizes,
    oldImages,
  } = req.body;

  const uploadedUrls = [];
  let previousMainImage = null;
  let removedImages = [];

  try {
    if (req.files && req.files.mainImage && req.files.mainImage.length > 0) {
      previousMainImage = product.mainImage;
      const mainUpload = await uploadBuffer(req.files.mainImage[0], "products");
      uploadedUrls.push(mainUpload.url);
      product.mainImage = mainUpload.url;
    }

    let newImages = [];
    if (req.files && req.files.images && req.files.images.length > 0) {
      const uploads = await Promise.all(
        req.files.images.map((file) => uploadBuffer(file, "products"))
      );
      newImages = uploads.map((u) => u.url);
      uploadedUrls.push(...newImages);
    }

    let oldImagesArr = [];
    if (oldImages) {
      if (Array.isArray(oldImages)) {
        oldImagesArr = oldImages;
      } else if (typeof oldImages === "string") {
        oldImagesArr = [oldImages];
      }
    } else {
      oldImagesArr = product.images || [];
    }

    removedImages = (product.images || []).filter((img) => !oldImagesArr.includes(img));
    product.images = [...oldImagesArr, ...newImages];

    product.title = title ?? product.title;
    product.description = description ?? product.description;
    product.price = price ?? product.price;
    product.discountPrice = discountPrice ?? product.discountPrice;
    product.inStock = inStock ?? product.inStock;
    if (category !== undefined && category !== null && category !== "") {
      product.category = await assertCategoryExists(category);
    }
    if (stock !== undefined && stock !== null && stock !== "") {
      const nextStock = Number(stock);
      if (nextStock !== product.stock) {
        product.initialStock = nextStock;
      }
      product.stock = nextStock;
    }
    if (sizes) {
      if (Array.isArray(sizes)) {
        product.sizes = sizes;
      } else if (typeof sizes === "string") {
        product.sizes = [sizes];
      }
    }

    await product.save();

    if (previousMainImage) {
      await destroyByUrl(previousMainImage);
    }
    await destroyMany(removedImages);

    res.json(serializeProduct(product));
  } catch (err) {
    await rollbackUploadedUrls(uploadedUrls);
    throw err;
  }
});

// Delete Product
const deleteProduct = asyncWrapper(async (req, res) => {
  const product = await Product.findById(req.params.id);
  if (!product) return res.status(404).json({ message: "Product not found" });

  await product.deleteOne();

  await destroyByUrl(product.mainImage);
  await destroyMany(product.images || []);

  res.json({ message: "Product deleted" });
});

module.exports = {
  createProduct,
  getAllProducts,
  getProductById,
  updateProduct,
  deleteProduct,
  serializeProduct,
};
