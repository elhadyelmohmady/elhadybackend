import mongoose from 'mongoose';

// Quantity offer: buying minQuantity or more pieces lowers the piece price
const quantityTierSchema = new mongoose.Schema({
    minQuantity: {
        type: Number,
        required: [true, 'أقل كمية للحصول على الخصم مطلوبة'],
        min: [2, 'أقل كمية يجب أن تكون 2 على الأقل']
    },
    price: {
        type: Number,
        required: [true, 'السعر المخفض للكمية مطلوب'],
        min: [0.01, 'السعر يجب أن يكون أكبر من 0']
    },
    label: {
        type: String,
        trim: true,
        default: ''
    }
}, { _id: false });

/**
 * Piece price for a quantity, applying the best matching quantity offer.
 * Works on mongoose docs and on .lean() objects.
 */
export const priceForQuantity = (product, quantity) => {
    if (!product) return 0;
    const tiers = Array.isArray(product.quantityTiers) ? product.quantityTiers : [];
    const match = [...tiers]
        .sort((a, b) => b.minQuantity - a.minQuantity)
        .find(t => quantity >= t.minQuantity);
    return match ? match.price : product.price;
};

const productSchema = new mongoose.Schema({
    local_id: {
        type: String,
        required: true,
        unique: true,
        index: true
    },
    name: {
        type: String,
        required: true,
        trim: true
    },
    price: { type: Number, required: true },
    originalPrice: { type: Number, default: null, min: 0 },
    // Dashboard-owned "best price" badge, toggled from the offers page
    isBestPrice: {
        type: Boolean,
        default: false,
        index: true
    },
    quantityTiers: [quantityTierSchema],
    // Dashboard-owned: a gift item (e.g. a sample bag) that is only ever added to
    // orders by a gift offer. Hidden from every customer listing and can't be
    // bought directly. Kept apart from `visible`, which the ERP sync rewrites.
    isGiftOnly: {
        type: Boolean,
        default: false,
        index: true
    },
    stock: { type: Number, default: 0 },
    categories: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Category'
    }],
    brand: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Brand',
        default: null
    },
    company: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Company',
        default: null
    },
    image: {
        type: String,
        default: null
    },
    minOrderQty: {
        type: Number,
        default: 1,
        min: 1
    },
    maxOrderQty: {
        type: Number,
        default: 100
    },
    keywords: [{
        type: String,
        trim: true
    }],
    description: {
        type: String,
        default: ''
    },
    visible: {
        type: Boolean,
        default: true
    },
    metadata: {
        type: mongoose.Schema.Types.Mixed,
        default: {}
    },
    totalOrdered: {
        type: Number,
        default: 0
    }
}, {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true }
});

productSchema.index({ name: 'text', keywords: 'text' });
productSchema.index({ brand: 1 });
productSchema.index({ company: 1 });
productSchema.index({ categories: 1 });

// True when the product has a valid "before" price higher than its current price
productSchema.virtual('onSale').get(function () {
    return Boolean(this.originalPrice && this.originalPrice > this.price);
});

// Rounded percentage off the original price, e.g. 25 for a 25% discount
productSchema.virtual('discountPercent').get(function () {
    if (!this.originalPrice || this.originalPrice <= this.price) return 0;
    return Math.round((1 - this.price / this.originalPrice) * 100);
});

// True when the product has quantity offers
productSchema.virtual('hasQuantityOffers').get(function () {
    return Array.isArray(this.quantityTiers) && this.quantityTiers.length > 0;
});

const Product = mongoose.model('Product', productSchema);

export default Product;
