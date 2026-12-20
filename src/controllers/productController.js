import mongoose from 'mongoose';
import Product from '../models/Product.js';
import GiftOffer from '../models/GiftOffer.js';
import { PUBLIC_PRODUCT_FILTER, attachGiftOffers, getActiveGiftOffers, getOfferCounts } from '../services/giftOfferService.js';

/**
 * Get products with search, category/brand filter, and pagination
 * GET /api/products
 */
export const getProducts = async (req, res) => {
    try {
        const { q, category, brand, company, sort, onSale, isBestPrice, hasQuantityOffers, giftOffer, hasGiftOffer, page = 1, limit = 10 } = req.query;

        // visible: {$ne: false} keeps legacy docs (no field) visible — ERP flag controls hiding
        const query = { stock: { $gt: 0 }, visible: { $ne: false }, ...PUBLIC_PRODUCT_FILTER };

        if (q) {
            query.$or = [
                { name: { $regex: q, $options: 'i' } },
                { keywords: { $regex: q, $options: 'i' } },
                { 'metadata.description': { $regex: q, $options: 'i' } }
            ];
        }

        if (category) {
            query.categories = category;
        }

        if (brand) {
            query.brand = brand;
        }

        if (company) {
            query.company = company;
        }

        if (onSale === 'true') {
            query.originalPrice = { $ne: null };
            query.$expr = { $gt: ['$originalPrice', '$price'] };
        }

        if (isBestPrice === 'true') {
            query.isBestPrice = true;
        }

        if (hasQuantityOffers === 'true') {
            query['quantityTiers.0'] = { $exists: true };
        }

        // Products of one gift offer (opened from a gift-offer banner)
        if (giftOffer) {
            const offer = mongoose.isValidObjectId(giftOffer)
                ? await GiftOffer.findById(giftOffer).select('products').lean()
                : null;
            query._id = { $in: offer ? offer.products : [] };
        } else if (hasGiftOffer === 'true') {
            // Products in any gift offer running now (home "عروض الهدايا" icon)
            const offers = await getActiveGiftOffers();
            query._id = { $in: [...new Set(offers.flatMap(o => o.products))] };
        }

        const sortOptions = {
            price_asc: { price: 1, _id: 1 },
            price_desc: { price: -1, _id: 1 },
            most_ordered: { totalOrdered: -1, _id: 1 },
            name_asc: { name: 1, _id: 1 },
            name_desc: { name: -1, _id: 1 }
        };
        const baseSort = sortOptions[sort] || { name: 1 };
        const sortBy = { ...baseSort, _id: 1 };

        const skip = (page - 1) * limit;

        const [products, total] = await Promise.all([
            Product.find(query)
                .collation({ locale: 'ar' })
                .populate('categories', 'name slug image')
                .populate('brand', 'name logo')
                .populate('company', 'name logo')
                .skip(skip)
                .limit(Number(limit))
                .sort(sortBy),
            Product.countDocuments(query)
        ]);

        res.status(200).json({
            success: true,
            count: products.length,
            pagination: {
                total,
                page: Number(page),
                limit: Number(limit),
                pages: Math.ceil(total / limit)
            },
            data: await attachGiftOffers(products)
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

/**
 * Get single product details
 * GET /api/products/:id
 */
export const getProductById = async (req, res) => {
    try {
        const product = await Product.findOne({ _id: req.params.id, stock: { $gt: 0 }, visible: { $ne: false }, ...PUBLIC_PRODUCT_FILTER })
            .populate('categories', 'name slug image')
            .populate('brand', 'name logo')
            .populate('company', 'name logo');

        if (!product) {
            return res.status(404).json({ success: false, message: 'Product not found' });
        }

        res.status(200).json({ success: true, data: await attachGiftOffers(product) });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

/**
 * How many products are in each offer group, for the badges on the app's
 * home offer icons.
 * GET /api/products/offer-counts
 */
export const getProductOfferCounts = async (req, res) => {
    try {
        res.status(200).json({ success: true, data: await getOfferCounts() });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
