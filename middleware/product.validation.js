const { body, param, query } = require('express-validator');
const { MAX_LIMIT } = require('../utils/pagination');

const discountAmountValidation = body('discountPrice')
  .custom((value, { req }) => {
    const discount = Number(value);
    const price = Number(req.body.price);
    if (Number.isNaN(discount) || discount <= 0) return true;
    if (Number.isNaN(price)) return true;
    if (discount >= price) {
      throw new Error('Discount cannot exceed price');
    }
    return true;
  });

exports.createProductValidation = [
  body('title').isString().trim().notEmpty().withMessage('Title is required').escape(),
  body('description').isString().trim().notEmpty().withMessage('Description is required').escape(),
  body('price').isFloat({ min: 0 }).withMessage('Price must be a positive number'),
  body('discountPrice').isFloat({ min: 0 }).withMessage('Discount amount must be a positive number'),
  discountAmountValidation,
  body('inStock').isBoolean().withMessage('inStock must be boolean'),
  body('category').isString().trim().notEmpty().withMessage('Category is required').escape(),
  body('stock').isInt({ min: 0 }).withMessage('Stock must be a positive integer'),
  body('sizes').optional().custom((value) => {
    if (Array.isArray(value)) return true;
    if (typeof value === "string") return true;
    return false;
  }).withMessage('Sizes must be an array or string'),
];

exports.updateProductValidation = [
  body('title').optional().isString().trim().escape(),
  body('description').optional().isString().trim().escape(),
  body('price').optional().isFloat({ min: 0 }),
  body('discountPrice').optional().isFloat({ min: 0 }).withMessage('Discount amount must be a positive number'),
  body('discountPrice').custom((value, { req }) => {
    const discount = Number(value);
    if (value === undefined || value === null || value === '' || Number.isNaN(discount) || discount <= 0) {
      return true;
    }
    const price = Number(req.body.price);
    if (Number.isNaN(price)) return true;
    if (discount >= price) {
      throw new Error('Discount cannot exceed price');
    }
    return true;
  }),
  body('inStock').optional().isBoolean(),
  body('category').optional().isString().trim().escape(),
  body('stock').optional().isInt({ min: 0 }),
  body('sizes').optional().custom((value) => {
    if (Array.isArray(value)) return true;
    if (typeof value === "string") return true;
    return false;
  }).withMessage('Sizes must be an array or string'),
];

exports.idValidation = [
  param('id').isMongoId().withMessage('Invalid product ID')
];

exports.listProductsValidation = [
  query('page')
    .optional({ values: 'falsy' })
    .isInt({ min: 1 })
    .withMessage('page must be an integer >= 1')
    .toInt(),
  query('limit')
    .optional({ values: 'falsy' })
    .isInt({ min: 1, max: MAX_LIMIT })
    .withMessage(`limit must be an integer between 1 and ${MAX_LIMIT}`)
    .toInt(),
  query('category')
    .optional({ values: 'falsy' })
    .isString()
    .trim()
    .isLength({ max: 120 })
    .withMessage('category must be a string'),
  query('inStock')
    .optional({ values: 'falsy' })
    .isIn(['true', 'false', '1', '0'])
    .withMessage('inStock must be true or false'),
  query('search')
    .optional({ values: 'falsy' })
    .isString()
    .trim()
    .isLength({ max: 200 })
    .withMessage('search must be a string up to 200 characters'),
  query('discounted')
    .optional({ values: 'falsy' })
    .isIn(['true', 'false', '1', '0'])
    .withMessage('discounted must be true or false'),
  query('sort')
    .optional({ values: 'falsy' })
    .isIn(['newest', 'price_asc', 'price_desc'])
    .withMessage('sort must be newest, price_asc, or price_desc'),
];
