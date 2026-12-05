const Customize = require("../model/customize.model");
const asyncWrapper = require("../middleware/asyncwrapper");
const {
  uploadBuffer,
  destroyMany,
  rollbackUploadedUrls,
} = require("../utils/mediaUpload");

// Create Customize (user fills form with images)
const createCustomize = asyncWrapper(async (req, res) => {
  const { name, email, phone, comment, status } = req.body;
  const uploadedUrls = [];

  try {
    let images = [];
    if (req.files && req.files.length > 0) {
      const uploads = await Promise.all(
        req.files.map((file) => uploadBuffer(file, "customize"))
      );
      images = uploads.map((u) => u.url);
      uploadedUrls.push(...images);
    }

    const customize = new Customize({
      name,
      email,
      phone,
      comment,
      image: images,
      status,
    });
    await customize.save();
    res.status(201).json(customize);
  } catch (err) {
    await rollbackUploadedUrls(uploadedUrls);
    throw err;
  }
});

// Get All Customizes (protected)
const getAllCustomizes = asyncWrapper(async (req, res) => {
  const customizes = await Customize.find({}, { __v: false });
  res.json(customizes);
});

// Get Customize By ID (protected)
const getCustomizeById = asyncWrapper(async (req, res) => {
  const customize = await Customize.findById(req.params.id, { __v: false });
  if (!customize) return res.status(404).json({ message: "Customize item not found" });
  res.json(customize);
});

// Delete Customize (protected)
const deleteCustomize = asyncWrapper(async (req, res) => {
  const customize = await Customize.findById(req.params.id);
  if (!customize) return res.status(404).json({ message: "Customize item not found" });

  await customize.deleteOne();
  await destroyMany(customize.image || []);

  res.json({ message: "Customize deleted" });
});

// Update Customize (protected)
const updateCustomize = asyncWrapper(async (req, res) => {
  const customize = await Customize.findById(req.params.id);
  if (!customize) return res.status(404).json({ message: "Customize item not found" });

  const { name, email, phone, comment, status } = req.body;
  const uploadedUrls = [];
  let previousImages = null;

  try {
    let images = customize.image;
    if (req.files && req.files.length > 0) {
      previousImages = customize.image || [];
      const uploads = await Promise.all(
        req.files.map((file) => uploadBuffer(file, "customize"))
      );
      images = uploads.map((u) => u.url);
      uploadedUrls.push(...images);
    }

    customize.name = name ?? customize.name;
    customize.email = email ?? customize.email;
    customize.phone = phone ?? customize.phone;
    customize.comment = comment ?? customize.comment;
    customize.status = status ?? customize.status;
    customize.image = images;

    await customize.save();

    if (previousImages) {
      await destroyMany(previousImages);
    }

    res.json(customize);
  } catch (err) {
    await rollbackUploadedUrls(uploadedUrls);
    throw err;
  }
});

module.exports = {
  createCustomize,
  getAllCustomizes,
  getCustomizeById,
  deleteCustomize,
  updateCustomize,
};
