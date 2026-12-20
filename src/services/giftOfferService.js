import mongoose from 'mongoose';
import Product from '../models/Product.js';
import GiftOffer, { activeGiftOffersQuery } from '../models/GiftOffer.js';
import User from '../models/User.js';
import { createNotification, sendBulkPushNotifications } from './notificationService.js';

// Filter every customer-facing product query adds: gift-only items never show.
export const PUBLIC_PRODUCT_FILTER = { isGiftOnly: { $ne: true } };

const idOf = (v) => (v && v._id ? v._id : v)?.toString();

/**
 * Pure calculation: which gifts do these paid items earn?
 *
 * paidItems: [{ product, quantity }]
 * offers:    [{ _id, products, buyQuantity, giftProduct, giftQuantity,
 *               maxGiftsPerOrder, totalGiftLimit, giftsGiven, createdAt }]
 *
 * Quantities of all products in one offer are added up (different sizes count
 * together). Every full `buyQuantity` earns `giftQuantity`. A product counts
 * toward one offer only: the oldest offer that lists it.
 *
 * Returns [{ offer, giftProduct, quantity }] with quantity > 0.
 */
export const calculateGifts = (paidItems, offers) => {
    const qtyByProduct = new Map();
    for (const item of paidItems || []) {
        const pid = idOf(item.product);
        const qty = Number(item.quantity) || 0;
        if (pid && qty > 0) qtyByProduct.set(pid, (qtyByProduct.get(pid) || 0) + qty);
    }

    const sorted = [...(offers || [])].sort(
        (a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0)
    );
    const used = new Set();
    const gifts = [];

    for (const offer of sorted) {
        let total = 0;
        for (const p of offer.products || []) {
            const pid = idOf(p);
            if (!used.has(pid) && qtyByProduct.has(pid)) {
                total += qtyByProduct.get(pid);
                used.add(pid);
            }
        }
        const buy = Number(offer.buyQuantity);
        if (!buy || buy < 1 || total < buy) continue;

        let quantity = Math.floor(total / buy) * (Number(offer.giftQuantity) || 1);
        if (offer.maxGiftsPerOrder) quantity = Math.min(quantity, offer.maxGiftsPerOrder);
        if (offer.totalGiftLimit) {
            quantity = Math.min(quantity, Math.max(offer.totalGiftLimit - (offer.giftsGiven || 0), 0));
        }
        if (quantity > 0) {
            gifts.push({ offer: idOf(offer._id), giftProduct: idOf(offer.giftProduct), quantity });
        }
    }
    return gifts;
};

const giftKey = (offerId, productId) => `${offerId}:${productId}`;

// Take up to `wanted` pieces of a gift product's stock. Returns how many were taken.
const takeGiftStock = async (productId, wanted) => {
    for (let attempt = 0; attempt < 3; attempt++) {
        const product = await Product.findById(productId).select('stock').lean();
        const n = Math.min(wanted, product?.stock || 0);
        if (n <= 0) return 0;
        const result = await Product.bulkWrite([{
            updateOne: { filter: { _id: productId, stock: { $gte: n } }, update: { $inc: { stock: -n } } }
        }]);
        if (result.modifiedCount === 1) return n;
    }
    return 0;
};

// Count `n` more gifts against the offer's total limit, atomically. Returns true on success.
const reserveOfferLimit = async (offerId, n) => {
    const result = await GiftOffer.collection.updateOne(
        {
            _id: new mongoose.Types.ObjectId(offerId),
            $or: [
                { totalGiftLimit: null },
                { $expr: { $lte: [{ $add: ['$giftsGiven', n] }, '$totalGiftLimit'] } }
            ]
        },
        { $inc: { giftsGiven: n } }
    );
    return result.modifiedCount === 1;
};

const releaseOfferLimit = (offerId, n) =>
    GiftOffer.collection.updateOne(
        { _id: new mongoose.Types.ObjectId(offerId) },
        [{ $set: { giftsGiven: { $max: [0, { $subtract: ['$giftsGiven', n] }] } } }]
    );

const returnGiftStock = (productId, n) =>
    Product.bulkWrite([{ updateOne: { filter: { _id: productId }, update: { $inc: { stock: n } } } }]);

/**
 * Give back the stock and offer-limit places held by gift lines
 * (used when an order is cancelled).
 */
export const releaseGiftItems = async (giftItems) => {
    for (const item of giftItems || []) {
        if (!item.quantity) continue;
        await returnGiftStock(idOf(item.product), item.quantity);
        if (item.giftOffer) await releaseOfferLimit(idOf(item.giftOffer), item.quantity);
    }
};

/**
 * Work out the gift lines an order should have now, and apply the stock and
 * offer-limit changes from what it had before.
 *
 * paidItems:     the order's paid lines [{ product, quantity }]
 * existingGifts: the order's current gift lines (empty for a new order)
 *
 * Offers already in the order keep counting even if they ended since, so an
 * admin edit doesn't take away a gift the customer was promised.
 * Gifts never block an order: when stock or the limit runs short, fewer are given.
 *
 * Returns the new gift lines: [{ product, quantity, price: 0, isGift: true, giftOffer }]
 */
export const reconcileOrderGifts = async ({ paidItems, existingGifts = [] }) => {
    const existingOfferIds = [...new Set(existingGifts.map(g => idOf(g.giftOffer)).filter(Boolean))];
    // includeDeleted: an offer deleted after the order was placed still counts for that order
    const offers = await GiftOffer.find({
        $or: [
            { ...activeGiftOffersQuery(), deleteFlag: { $ne: 1 } },
            { _id: { $in: existingOfferIds } }
        ]
    }).setOptions({ includeDeleted: true }).lean();

    // The order's own gifts don't count against its offer's remaining limit
    const heldByOffer = new Map();
    for (const g of existingGifts) {
        const oid = idOf(g.giftOffer);
        if (oid) heldByOffer.set(oid, (heldByOffer.get(oid) || 0) + g.quantity);
    }
    const adjusted = offers.map(o => ({
        ...o,
        giftsGiven: Math.max((o.giftsGiven || 0) - (heldByOffer.get(idOf(o._id)) || 0), 0)
    }));

    const desired = new Map();
    for (const g of calculateGifts(paidItems, adjusted)) {
        desired.set(giftKey(g.offer, g.giftProduct), g);
    }
    const current = new Map();
    for (const g of existingGifts) {
        const key = giftKey(idOf(g.giftOffer), idOf(g.product));
        const prev = current.get(key);
        current.set(key, {
            offer: idOf(g.giftOffer),
            giftProduct: idOf(g.product),
            quantity: (prev?.quantity || 0) + g.quantity
        });
    }

    const result = [];
    const keys = new Set([...desired.keys(), ...current.keys()]);
    for (const key of keys) {
        const want = desired.get(key);
        const have = current.get(key);
        const offer = want?.offer || have.offer;
        const giftProduct = want?.giftProduct || have.giftProduct;
        const wantQty = want?.quantity || 0;
        const haveQty = have?.quantity || 0;
        let finalQty = haveQty;

        if (wantQty < haveQty) {
            const extra = haveQty - wantQty;
            await returnGiftStock(giftProduct, extra);
            await releaseOfferLimit(offer, extra);
            finalQty = wantQty;
        } else if (wantQty > haveQty) {
            const more = wantQty - haveQty;
            if (await reserveOfferLimit(offer, more)) {
                const taken = await takeGiftStock(giftProduct, more);
                if (taken < more) await releaseOfferLimit(offer, more - taken);
                finalQty = haveQty + taken;
            }
        }

        if (finalQty > 0) {
            result.push({ product: giftProduct, quantity: finalQty, price: 0, isGift: true, giftOffer: offer });
        }
    }
    return result;
};

// ─── What the app sees ───

// Offers running now whose gift is still available, with what the app needs to show them
export const getActiveGiftOffers = async () => {
    const offers = await GiftOffer.find(activeGiftOffersQuery())
        .populate('giftProduct', 'name image stock')
        .sort({ createdAt: 1 })
        .lean();

    return offers
        .filter(o => o.giftProduct && o.giftProduct.stock > 0)
        .filter(o => !o.totalGiftLimit || (o.giftsGiven || 0) < o.totalGiftLimit)
        .map(o => ({
            _id: o._id,
            title: o.title,
            subtitle: o.subtitle,
            badgeText: o.badgeText,
            buyQuantity: o.buyQuantity,
            giftQuantity: o.giftQuantity,
            maxGiftsPerOrder: o.maxGiftsPerOrder,
            showOnProductCard: o.showOnProductCard,
            endDate: o.endDate,
            products: (o.products || []).map(idOf),
            gift: { _id: o.giftProduct._id, name: o.giftProduct.name, image: o.giftProduct.image }
        }));
};

/**
 * Add `giftOffer` (or null) to each product, for product cards and details.
 * Accepts mongoose docs or plain objects; returns plain objects.
 */
export const attachGiftOffers = async (products) => {
    const list = Array.isArray(products) ? products : [products];
    if (list.length === 0) return products;

    let offers = [];
    try {
        offers = await getActiveGiftOffers();
    } catch {
        offers = []; // offer info is decoration — never break product listings over it
    }
    const byProduct = new Map();
    for (const offer of offers) {
        for (const pid of offer.products) {
            if (!byProduct.has(pid)) byProduct.set(pid, offer);
        }
    }

    const withOffers = list.map(p => {
        if (!p) return p;
        const plain = typeof p.toJSON === 'function' ? p.toJSON() : p;
        return { ...plain, giftOffer: byProduct.get(idOf(plain._id)) || null };
    });
    return Array.isArray(products) ? withOffers : withOffers[0];
};

// ─── "A new offer started" notification ───

// An offer that started more than this long ago is not announced
// (e.g. offers that already existed before notifications were added).
const ANNOUNCE_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;

export const offerHeadline = (offer) => {
    if (offer.title) return offer.title;
    const gift = offer.giftProduct?.name || 'هدية';
    const giftPart = offer.giftQuantity > 1 ? `${offer.giftQuantity} ${gift}` : gift;
    return `اشترِ ${offer.buyQuantity} واحصل على ${giftPart} مجاناً`;
};

/**
 * Announce gift offers that are running now and haven't been announced yet:
 * one in-app notification for everyone plus a push to every active customer.
 * Each offer is claimed atomically first, so it is never announced twice
 * (even if the scheduler and a dashboard save run at the same moment).
 * Returns how many offers were announced.
 */
export const notifyStartedGiftOffers = async () => {
    const now = new Date();
    const candidates = await GiftOffer.find({
        ...activeGiftOffersQuery(now),
        notifyOnStart: { $ne: false },
        startNotifiedAt: null
    }).populate('giftProduct', 'name stock').lean();

    let announced = 0;
    for (const offer of candidates) {
        const startedAt = offer.startDate || offer.createdAt;
        if (!startedAt || now - new Date(startedAt) > ANNOUNCE_WINDOW_MS) continue;
        if (!offer.giftProduct || offer.giftProduct.stock <= 0) continue; // nothing to give yet
        if (offer.totalGiftLimit && (offer.giftsGiven || 0) >= offer.totalGiftLimit) continue;

        const claimed = await GiftOffer.updateOne(
            { _id: offer._id, startNotifiedAt: null },
            { $set: { startNotifiedAt: now } }
        );
        if (claimed.modifiedCount !== 1) continue;

        const title = '🎁 عرض جديد: هدية مجانية!';
        const message = offerHeadline(offer) + (offer.subtitle ? ` — ${offer.subtitle}` : '');
        try {
            await createNotification({
                title,
                message,
                type: 'system_event',
                recipientType: 'all',
                recipientModel: 'User',
                metadata: { giftOfferId: offer._id, kind: 'gift_offer_started' },
                sendTelegram: false
            });
            const users = await User.find({ isActive: true, fcmToken: { $nin: [null, ''] } }).select('fcmToken').lean();
            await sendBulkPushNotifications(users.map(u => u.fcmToken), title, message);
            announced++;
        } catch (err) {
            console.error('[GiftOffers] Announcing offer failed:', err.message);
        }
    }
    return announced;
};

// Checks every few minutes so scheduled offers are announced when they start
export const startGiftOfferScheduler = (intervalMs = 5 * 60 * 1000) => {
    const run = () => notifyStartedGiftOffers().catch(err =>
        console.error('[GiftOffers] Scheduler error:', err.message)
    );
    setTimeout(run, 30 * 1000); // shortly after boot, once the DB is connected
    return setInterval(run, intervalMs);
};

// ─── Counts for the app's home offer icons ───

/**
 * How many products customers can see in each offer group.
 * giftOffers = products that are in a running gift offer.
 */
export const getOfferCounts = async () => {
    const base = { stock: { $gt: 0 }, visible: { $ne: false }, ...PUBLIC_PRODUCT_FILTER };
    const offers = await getActiveGiftOffers();
    const giftProductIds = [...new Set(offers.flatMap(o => o.products))];
    const [quantityOffers, bestPrice, onSale, giftOffers] = await Promise.all([
        Product.countDocuments({ ...base, 'quantityTiers.0': { $exists: true } }),
        Product.countDocuments({ ...base, isBestPrice: true }),
        Product.countDocuments({ ...base, originalPrice: { $ne: null }, $expr: { $gt: ['$originalPrice', '$price'] } }),
        giftProductIds.length
            ? Product.countDocuments({ ...base, _id: { $in: giftProductIds } })
            : 0
    ]);
    return { quantityOffers, bestPrice, onSale, giftOffers, giftOfferCount: offers.length };
};
