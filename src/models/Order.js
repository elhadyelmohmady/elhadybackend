import mongoose from 'mongoose';
import Product from './Product.js';
import { releaseGiftItems } from '../services/giftOfferService.js';

const orderItemSchema = new mongoose.Schema({
    product: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Product',
        required: true
    },
    quantity: {
        type: Number,
        required: true,
        min: 1
    },
    price: {
        type: Number,
        required: true
    },
    // Free gift line added by the server from a gift offer (price is 0)
    isGift: {
        type: Boolean,
        default: false
    },
    giftOffer: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'GiftOffer',
        default: null
    }
}, { _id: false });

const orderSchema = new mongoose.Schema({
    customer: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    items: [orderItemSchema],
    subtotal: {
        type: Number,
        default: 0,
        min: 0
    },
    discount: {
        type: Number,
        default: 0,
        min: 0
    },
    coupon: {
        code: { type: String, default: null },
        couponId: { type: mongoose.Schema.Types.ObjectId, ref: 'Coupon', default: null },
        discountType: { type: String, enum: ['percentage', 'fixed', null], default: null },
        discountValue: { type: Number, default: 0 },
        discountAmount: { type: Number, default: 0 }
    },
    total: {
        type: Number,
        required: true,
        min: 0
    },
    paidAmount: {
        type: Number,
        default: 0,
        min: 0
    },
    status: {
        type: String,
        enum: ['pending', 'partially_paid', 'processing', 'shipped', 'delivered', 'cancelled'],
        default: 'pending'
    },
    paymentMethod: {
        type: String,
        enum: ['cash_on_delivery', 'deferred', 'credit', 'online', 'bank_transfer'],
        default: 'cash_on_delivery'
    },
    address: {
        lat: {
            type: Number,
            required: false,
            default: 0
        },
        lng: {
            type: Number,
            required: false,
            default: 0
        },
        city: {
            type: String,
            required: false,
            default: 'غير محدد'
        },
        locationDetails: {
            type: String,
            required: false,
            default: 'مقر العميل / استلام مباشر'
        }
    },
    shippingType: {
        type: String,
        enum: ['normal', 'express'],
        default: 'normal'
    },
    estimatedDeliveryDays: {
        min: {
            type: Number,
            default: 3
        },
        max: {
            type: Number,
            default: 5
        }
    }
}, {
    timestamps: true
});

// Restore stock when order is cancelled (from dashboard or mobile)
orderSchema.pre('save', async function (next) {
    if (this.isModified('status') && this.status === 'cancelled') {
        const original = await Order.findById(this._id).lean();
        if (original && original.status !== 'cancelled') {
            const paidItems = this.items.filter(item => !item.isGift);
            const bulkOps = paidItems.map(item => ({
                updateOne: {
                    filter: { _id: item.product },
                    update: { $inc: { stock: item.quantity, totalOrdered: -item.quantity } }
                }
            }));
            if (bulkOps.length > 0) await Product.bulkWrite(bulkOps);
            // Gift lines: give their stock back and free their place in the offer's limit
            await releaseGiftItems(this.items.filter(item => item.isGift));
        }
    }
    next();
});

// Method to update paid amount and status
orderSchema.methods.updatePaidAmount = async function (paymentAmount) {
    this.paidAmount = (this.paidAmount || 0) + paymentAmount;

    if (this.paidAmount >= this.total) {
        this.paidAmount = this.total;
        if (this.status === 'partially_paid' || this.status === 'pending') {
            this.status = 'delivered';
        }
    } else if (this.paidAmount > 0 && this.status === 'pending') {
        this.status = 'partially_paid';
    }

    await this.save();
};

const Order = mongoose.model('Order', orderSchema);

export default Order;
