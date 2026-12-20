import mongoose from 'mongoose';
import GiftOffer from '../models/GiftOffer.js';
import Product from '../models/Product.js';
import Order from '../models/Order.js';
import { notifyStartedGiftOffers } from '../services/giftOfferService.js';

// Announce offers that just started (runs in the background; never blocks the save)
const announceStartedOffers = () => notifyStartedGiftOffers().catch(err =>
    console.error('[GiftOffers] Announce after save failed:', err.message)
);

const toBool = (v) => v === true || v === 'true';
const optionalPositiveInt = (v) => {
    if (v === undefined) return undefined;
    if (v === null || v === '') return null;
    const n = Number(v);
    return Number.isInteger(n) && n >= 1 ? n : NaN;
};
const optionalDate = (v) => {
    if (v === undefined) return undefined;
    if (v === null || v === '') return null;
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? NaN : d;
};
const idList = (v) => {
    if (v === undefined) return undefined;
    const list = typeof v === 'string' ? (v.trim().startsWith('[') ? JSON.parse(v) : [v]) : v;
    return Array.isArray(list) ? [...new Set(list.map(x => String(x?._id || x)))] : [];
};

// Running / scheduled / ended / paused / used up — for the dashboard list
const statusOf = (offer, now = new Date()) => {
    if (!offer.isActive) return 'paused';
    if (offer.startDate && offer.startDate > now) return 'scheduled';
    if (offer.endDate && offer.endDate < now) return 'ended';
    if (offer.totalGiftLimit && offer.giftsGiven >= offer.totalGiftLimit) return 'exhausted';
    return 'running';
};

const withStatus = (offer) => {
    const plain = typeof offer.toJSON === 'function' ? offer.toJSON() : offer;
    return { ...plain, status: statusOf(plain) };
};

const populateOffer = (query) => query
    .populate('products', 'name image price stock isGiftOnly')
    .populate('giftProduct', 'name image stock isGiftOnly');

/**
 * Reads and checks the offer fields from the request.
 * `existing` is the offer being edited (null when creating).
 * Returns { data } or { error }.
 */
const readOfferInput = async (body, existing = null) => {
    const data = {};
    let products;
    try {
        products = idList(body.products);
    } catch {
        return { error: 'قائمة المنتجات غير صالحة' };
    }

    for (const key of ['name', 'title', 'subtitle', 'badgeText', 'sponsor']) {
        if (body[key] !== undefined) data[key] = String(body[key] ?? '').trim();
    }
    if (products !== undefined) data.products = products;
    if (body.giftProduct !== undefined) data.giftProduct = String(body.giftProduct?._id || body.giftProduct || '');

    for (const key of ['buyQuantity', 'giftQuantity']) {
        if (body[key] !== undefined) {
            const n = Number(body[key]);
            if (!Number.isInteger(n) || n < 1) return { error: 'الكميات يجب أن تكون أرقاماً صحيحة 1 أو أكثر' };
            data[key] = n;
        }
    }
    for (const key of ['maxGiftsPerOrder', 'totalGiftLimit']) {
        const n = optionalPositiveInt(body[key]);
        if (Number.isNaN(n)) return { error: 'حدود الهدايا يجب أن تكون أرقاماً صحيحة 1 أو أكثر، أو فارغة' };
        if (n !== undefined) data[key] = n;
    }
    for (const key of ['startDate', 'endDate']) {
        const d = optionalDate(body[key]);
        if (Number.isNaN(d)) return { error: 'تاريخ غير صالح' };
        if (d !== undefined) data[key] = d;
    }
    for (const key of ['isActive', 'showOnProductCard', 'notifyOnStart']) {
        if (body[key] !== undefined) data[key] = toBool(body[key]);
    }

    const merged = { ...(existing ? existing.toObject() : {}), ...data };
    if (!merged.name) return { error: 'اسم العرض مطلوب' };
    if (!merged.products || merged.products.length === 0) return { error: 'اختر منتجاً واحداً على الأقل للعرض' };
    if (!merged.buyQuantity) return { error: 'الكمية المطلوبة للهدية مطلوبة' };
    if (!merged.giftProduct) return { error: 'منتج الهدية مطلوب' };
    if (merged.startDate && merged.endDate && merged.endDate < merged.startDate) {
        return { error: 'تاريخ النهاية يجب أن يكون بعد تاريخ البداية' };
    }

    const productIds = merged.products.map(String);
    const giftId = String(merged.giftProduct);
    const allIds = [...productIds, giftId];
    if (!allIds.every(id => mongoose.isValidObjectId(id))) return { error: 'معرّف منتج غير صالح' };

    const found = await Product.find({ _id: { $in: allIds } }).select('name isGiftOnly').lean();
    const byId = new Map(found.map(p => [p._id.toString(), p]));
    const gift = byId.get(giftId);
    if (!gift) return { error: 'منتج الهدية غير موجود' };
    if (!gift.isGiftOnly) return { error: `منتج الهدية "${gift.name}" لازم يكون معلَّم "هدية فقط" من صفحة المنتجات` };
    if (productIds.includes(giftId)) return { error: 'منتج الهدية لا يمكن أن يكون ضمن منتجات العرض' };
    const missing = productIds.filter(id => !byId.has(id));
    if (missing.length > 0) return { error: 'بعض منتجات العرض غير موجودة' };
    const giftOnlyInList = productIds.map(id => byId.get(id)).filter(p => p.isGiftOnly);
    if (giftOnlyInList.length > 0) {
        return { error: `منتجات الهدايا لا تدخل في العرض: ${giftOnlyInList.map(p => p.name).join('، ')}` };
    }

    // A product can be in one active offer at a time (when their dates overlap)
    if (merged.isActive !== false) {
        const overlapping = await GiftOffer.find({
            _id: { $ne: existing?._id || null },
            isActive: true,
            products: { $in: productIds },
            $and: [
                { $or: [{ endDate: null }, ...(merged.startDate ? [{ endDate: { $gte: merged.startDate } }] : [{}])] },
                { $or: [{ startDate: null }, ...(merged.endDate ? [{ startDate: { $lte: merged.endDate } }] : [{}])] }
            ]
        }).select('name products').lean();
        if (overlapping.length > 0) {
            const clash = overlapping[0];
            const names = clash.products
                .map(id => id.toString())
                .filter(id => productIds.includes(id))
                .map(id => byId.get(id)?.name)
                .filter(Boolean);
            return { error: `المنتجات دي موجودة بالفعل في عرض شغال "${clash.name}": ${names.join('، ')}` };
        }
    }

    return { data };
};

// @route   GET /api/dashboard/gift-offers
export const getGiftOffers = async (req, res) => {
    const { search, status } = req.query;
    const query = {};
    if (search) {
        query.$or = [
            { name: { $regex: search, $options: 'i' } },
            { sponsor: { $regex: search, $options: 'i' } }
        ];
    }
    const offers = await populateOffer(GiftOffer.find(query).sort({ createdAt: -1 }));
    let data = offers.map(withStatus);
    if (status) data = data.filter(o => o.status === status);
    res.json({ success: true, count: data.length, data });
};

// @route   GET /api/dashboard/gift-offers/:id
export const getGiftOffer = async (req, res) => {
    const offer = await populateOffer(GiftOffer.findById(req.params.id));
    if (!offer) return res.status(404).json({ success: false, message: 'العرض غير موجود' });
    res.json({ success: true, data: withStatus(offer) });
};

// @route   POST /api/dashboard/gift-offers
export const createGiftOffer = async (req, res) => {
    const { data, error } = await readOfferInput(req.body);
    if (error) return res.status(400).json({ success: false, message: error });
    const offer = await GiftOffer.create({ ...data, giftsGiven: 0 });
    announceStartedOffers();
    const populated = await populateOffer(GiftOffer.findById(offer._id));
    res.status(201).json({ success: true, data: withStatus(populated) });
};

// @route   PUT /api/dashboard/gift-offers/:id
export const updateGiftOffer = async (req, res) => {
    const offer = await GiftOffer.findById(req.params.id);
    if (!offer) return res.status(404).json({ success: false, message: 'العرض غير موجود' });

    const { data, error } = await readOfferInput(req.body, offer);
    if (error) return res.status(400).json({ success: false, message: error });

    if (data.totalGiftLimit && data.totalGiftLimit < offer.giftsGiven) {
        return res.status(400).json({
            success: false,
            message: `تم توزيع ${offer.giftsGiven} هدية بالفعل، الحد لا يمكن أن يكون أقل من كده`
        });
    }

    Object.assign(offer, data);
    await offer.save();
    announceStartedOffers();
    const populated = await populateOffer(GiftOffer.findById(offer._id));
    res.json({ success: true, data: withStatus(populated) });
};

// @route   PATCH /api/dashboard/gift-offers/:id/toggle-status
export const toggleGiftOfferStatus = async (req, res) => {
    const offer = await GiftOffer.findById(req.params.id);
    if (!offer) return res.status(404).json({ success: false, message: 'العرض غير موجود' });

    if (!offer.isActive) {
        // Turning it back on: make sure its products aren't in another running offer
        const { error } = await readOfferInput({ isActive: true }, offer);
        if (error) return res.status(400).json({ success: false, message: error });
    }
    offer.isActive = !offer.isActive;
    await offer.save();
    if (offer.isActive) announceStartedOffers();
    res.json({
        success: true,
        data: withStatus(offer),
        message: offer.isActive ? 'تم تفعيل العرض' : 'تم إيقاف العرض'
    });
};

// @route   DELETE /api/dashboard/gift-offers/:id   (soft delete; orders keep their gifts)
export const deleteGiftOffer = async (req, res) => {
    const offer = await GiftOffer.findByIdAndUpdate(req.params.id, { deleteFlag: 1, isActive: false }, { new: true });
    if (!offer) return res.status(404).json({ success: false, message: 'العرض غير موجود' });
    res.json({ success: true, message: 'تم حذف العرض' });
};

// @desc    Results of one offer, e.g. to send to the sponsor
// @route   GET /api/dashboard/gift-offers/:id/stats
export const getGiftOfferStats = async (req, res) => {
    const offer = await GiftOffer.findById(req.params.id).setOptions({ includeDeleted: true }).lean();
    if (!offer) return res.status(404).json({ success: false, message: 'العرض غير موجود' });

    const offerId = offer._id;
    const productIds = offer.products;

    const [giftStats] = await Order.aggregate([
        { $match: { status: { $ne: 'cancelled' }, 'items.giftOffer': offerId } },
        {
            $project: {
                customer: 1,
                gifts: {
                    $sum: {
                        $map: {
                            input: { $filter: { input: '$items', cond: { $eq: ['$$this.giftOffer', offerId] } } },
                            in: '$$this.quantity'
                        }
                    }
                }
            }
        },
        {
            $group: {
                _id: null,
                orders: { $sum: 1 },
                gifts: { $sum: '$gifts' },
                customers: { $addToSet: '$customer' }
            }
        }
    ]);

    // Sales of the offer's products while it ran (all non-cancelled orders in its window)
    const window = {};
    if (offer.startDate) window.$gte = offer.startDate;
    if (offer.endDate) window.$lte = offer.endDate;
    const [salesStats] = await Order.aggregate([
        {
            $match: {
                status: { $ne: 'cancelled' },
                createdAt: Object.keys(window).length ? window : { $gte: offer.createdAt },
                'items.product': { $in: productIds }
            }
        },
        { $unwind: '$items' },
        { $match: { 'items.product': { $in: productIds }, 'items.isGift': { $ne: true } } },
        {
            $group: {
                _id: null,
                pieces: { $sum: '$items.quantity' },
                revenue: { $sum: { $multiply: ['$items.quantity', '$items.price'] } }
            }
        }
    ]);

    res.json({
        success: true,
        data: {
            offer: { _id: offer._id, name: offer.name, sponsor: offer.sponsor, status: statusOf(offer) },
            ordersWithGift: giftStats?.orders || 0,
            customersWithGift: giftStats?.customers?.length || 0,
            giftsGiven: giftStats?.gifts || 0,
            giftsLeft: offer.totalGiftLimit ? Math.max(offer.totalGiftLimit - (offer.giftsGiven || 0), 0) : null,
            piecesSold: salesStats?.pieces || 0,
            salesAmount: salesStats?.revenue || 0
        }
    });
};
