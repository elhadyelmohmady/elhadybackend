import mongoose from 'mongoose';

// "Buy N, get a gift" offer, managed from the dashboard.
// Every `buyQuantity` pieces bought from `products` (summed across all of them,
// e.g. different sizes) earn `giftQuantity` of `giftProduct`, added to the order
// at price 0 by the server.
const giftOfferSchema = new mongoose.Schema({
    // Internal name for the dashboard list
    name: {
        type: String,
        required: [true, 'اسم العرض مطلوب'],
        trim: true
    },
    // Texts shown in the app (banner, popup, product card)
    title: { type: String, default: '', trim: true },
    subtitle: { type: String, default: '', trim: true },
    badgeText: { type: String, default: 'هدية مجانية', trim: true },
    // Who pays for the offer — for reports
    sponsor: { type: String, default: '', trim: true },

    products: {
        type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Product' }],
        validate: {
            validator: (v) => Array.isArray(v) && v.length > 0,
            message: 'اختر منتجاً واحداً على الأقل للعرض'
        }
    },
    buyQuantity: {
        type: Number,
        required: [true, 'الكمية المطلوبة للهدية مطلوبة'],
        min: [1, 'الكمية المطلوبة يجب أن تكون 1 على الأقل']
    },
    giftProduct: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Product',
        required: [true, 'منتج الهدية مطلوب']
    },
    giftQuantity: {
        type: Number,
        default: 1,
        min: [1, 'كمية الهدية يجب أن تكون 1 على الأقل']
    },
    // null = no cap
    maxGiftsPerOrder: { type: Number, default: null, min: 1 },
    totalGiftLimit: { type: Number, default: null, min: 1 },
    // Gifts currently held by non-cancelled orders
    giftsGiven: { type: Number, default: 0, min: 0 },

    startDate: { type: Date, default: null },
    endDate: { type: Date, default: null },
    isActive: { type: Boolean, default: true, index: true },
    showOnProductCard: { type: Boolean, default: true },
    // Tell every customer (push + in-app) when the offer starts — once per offer
    notifyOnStart: { type: Boolean, default: true },
    startNotifiedAt: { type: Date, default: null }
}, {
    timestamps: true
});

giftOfferSchema.index({ products: 1 });

// Query for offers that are running right now
export const activeGiftOffersQuery = (now = new Date()) => ({
    isActive: true,
    $and: [
        { $or: [{ startDate: null }, { startDate: { $lte: now } }] },
        { $or: [{ endDate: null }, { endDate: { $gte: now } }] }
    ]
});

const GiftOffer = mongoose.model('GiftOffer', giftOfferSchema);

export default GiftOffer;
