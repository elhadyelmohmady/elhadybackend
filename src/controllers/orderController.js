import Order from '../models/Order.js';
import Product, { priceForQuantity } from '../models/Product.js';
import Setting from '../models/Setting.js';
import SavedLocation from '../models/SavedLocation.js';
import User from '../models/User.js';
import Coupon from '../models/Coupon.js';
import { getUserAccountSummary, recordTransaction } from '../services/accountService.js';
import { notifyNewOrder, notifyOrderCancelled } from '../services/notificationService.js';
import { reconcileOrderGifts, attachGiftOffers } from '../services/giftOfferService.js';

// Shipping types with delivery day ranges. Only normal delivery is offered;
// older app versions may still send 'express' — it is treated as normal.
const SHIPPING_TYPES = {
    normal: { min: 1, max: 5, label: 'توصيل عادي (1-5 أيام)' }
};

export const createOrder = async (req, res) => {
    const { items, address, locationId, shippingType } = req.body;
    const customerId = req.user._id;

    let orderAddress;
    let deliveryDays;

    // Get shipping type and delivery days
    if (shippingType && !['normal', 'express'].includes(shippingType)) {
        return res.status(400).json({ message: 'نوع الشحن غير صالح' });
    }
    const selectedShipping = SHIPPING_TYPES.normal;
    deliveryDays = { min: selectedShipping.min, max: selectedShipping.max };

    // Support saved location ID, partial/full address object, or fallback default address
    if (locationId) {
        const savedLocation = await SavedLocation.findOne({ _id: locationId, user: customerId });
        if (!savedLocation) {
            return res.status(404).json({ message: 'العنوان المحفوظ غير موجود' });
        }
        orderAddress = {
            lat: savedLocation.lat ?? 0,
            lng: savedLocation.lng ?? 0,
            city: savedLocation.city || 'غير محدد',
            locationDetails: savedLocation.locationDetails || 'مقر العميل'
        };
    } else if (address) {
        orderAddress = {
            lat: typeof address.lat === 'number' ? address.lat : 0,
            lng: typeof address.lng === 'number' ? address.lng : 0,
            city: address.city || 'غير محدد',
            locationDetails: address.locationDetails || (typeof address === 'string' ? address : 'مقر العميل / استلام مباشر')
        };
    } else {
        orderAddress = {
            lat: 0,
            lng: 0,
            city: 'غير محدد',
            locationDetails: 'مقر العميل / استلام مباشر'
        };
    }

    // Fetch all requested products
    const productIds = items.map(i => i.product);
    const products = await Product.find({ _id: { $in: productIds } }).lean();

    if (products.length !== productIds.length) {
        const foundIds = new Set(products.map(p => p._id.toString()));
        const missing = productIds.filter(id => !foundIds.has(id));
        return res.status(400).json({ message: 'بعض المنتجات غير موجودة', missing });
    }

    const productMap = new Map(products.map(p => [p._id.toString(), p]));
    const errors = [];

    // Gift-only items (e.g. sample bags) come with gift offers, they can't be bought
    const giftOnly = products.filter(p => p.isGiftOnly);
    if (giftOnly.length > 0) {
        return res.status(400).json({
            message: 'بعض المنتجات هدايا فقط ولا يمكن شراؤها',
            errors: giftOnly.map(p => `${p.name}: هدية فقط`)
        });
    }

    // Validate quantity limits and stock
    for (const item of items) {
        const product = productMap.get(item.product);
        if (item.quantity < product.minOrderQty) {
            errors.push(`${product.name}: الحد الأدنى للطلب ${product.minOrderQty}`);
        }
        if (item.quantity > product.maxOrderQty) {
            errors.push(`${product.name}: الحد الأقصى للطلب ${product.maxOrderQty}`);
        }
        if (item.quantity > product.stock) {
            errors.push(`${product.name}: الكمية المتوفرة ${product.stock} فقط`);
        }
    }

    if (errors.length > 0) {
        return res.status(400).json({ message: 'خطأ في الكميات', errors });
    }

    // Build order items with server-side prices (quantity offers applied) and calculate subtotal
    const orderItems = items.map(item => {
        const product = productMap.get(item.product);
        return { product: product._id, quantity: item.quantity, price: priceForQuantity(product, item.quantity) };
    });

    const subtotal = orderItems.reduce((sum, item) => sum + item.price * item.quantity, 0);

    // Check minimum order total
    const settings = await Setting.findOne({ key: 'general' }).lean();
    const minOrderTotal = settings?.minOrderTotal || 0;
    if (subtotal < minOrderTotal) {
        return res.status(400).json({
            message: `الحد الأدنى لقيمة الطلب ${minOrderTotal} جنيه. إجمالي طلبك: ${subtotal} جنيه`
        });
    }

    // Coupon validation and discount calculation
    let appliedCoupon = null;
    let discountAmount = 0;
    let finalTotal = subtotal;

    if (req.body.couponCode) {
        const couponCode = String(req.body.couponCode).trim().toUpperCase();
        const coupon = await Coupon.findOne({ code: couponCode });

        if (!coupon) {
            return res.status(400).json({ message: 'كود الكوبون غير صحيح' });
        }

        const validation = coupon.validateForUser(customerId, subtotal, orderItems);
        if (!validation.isValid) {
            return res.status(400).json({ message: validation.message });
        }

        discountAmount = validation.discountAmount;
        finalTotal = validation.finalTotal;
        appliedCoupon = coupon;
    }

    const requestedPaymentMethod = req.body.paymentMethod || 'cash_on_delivery';

    // Validate deferred / credit payment requirements
    if (requestedPaymentMethod === 'deferred' || requestedPaymentMethod === 'credit') {
        const summary = await getUserAccountSummary(customerId);
        if (!summary.user.isCreditAllowed) {
            return res.status(400).json({ message: 'عفواً، الدفع بالأجل غير مفعّل لحسابك' });
        }
        if (summary.user.creditLimit > 0) {
            const potentialBalance = summary.financials.currentBalance + finalTotal;
            if (potentialBalance > summary.user.creditLimit) {
                return res.status(400).json({
                    message: `تم تجاوز الحد الأقصى للائتمان/الأجل. الحد المسموح: ${summary.user.creditLimit} جنيه، الرصيد الحالي: ${summary.financials.currentBalance} جنيه، إجمالي الطلب: ${finalTotal} جنيه`
                });
            }
        }
    }

    // Atomically deduct stock — filter ensures we don't go negative
    const bulkOps = orderItems.map(item => ({
        updateOne: {
            filter: { _id: item.product, stock: { $gte: item.quantity } },
            update: { $inc: { stock: -item.quantity } }
        }
    }));
    const bulkResult = await Product.bulkWrite(bulkOps);

    if (bulkResult.modifiedCount !== orderItems.length) {
        // Rollback any successful deductions
        const rollbackOps = orderItems.map(item => ({
            updateOne: {
                filter: { _id: item.product },
                update: { $inc: { stock: item.quantity } }
            }
        }));
        await Product.bulkWrite(rollbackOps);
        return res.status(409).json({ message: 'تغيرت الكميات المتوفرة، يرجى المحاولة مرة أخرى' });
    }

    // Increment totalOrdered for each product
    const incrementOps = orderItems.map(item => ({
        updateOne: {
            filter: { _id: item.product },
            update: { $inc: { totalOrdered: item.quantity } }
        }
    }));
    await Product.bulkWrite(incrementOps);

    // Gift offers: the server decides the free lines. A gift problem never blocks the order.
    let giftItems = [];
    try {
        giftItems = await reconcileOrderGifts({ paidItems: orderItems });
    } catch (err) {
        console.error('Error adding gift offers to order:', err.message);
    }

    const order = await Order.create({
        customer: customerId,
        items: [...orderItems, ...giftItems],
        subtotal,
        discount: discountAmount,
        coupon: appliedCoupon ? {
            code: appliedCoupon.code,
            couponId: appliedCoupon._id,
            discountType: appliedCoupon.discountType,
            discountValue: appliedCoupon.discountValue,
            discountAmount: discountAmount
        } : undefined,
        total: finalTotal,
        status: 'pending',
        paymentMethod: requestedPaymentMethod,
        address: orderAddress,
        shippingType: 'normal',
        estimatedDeliveryDays: deliveryDays
    });

    // Record coupon usage
    if (appliedCoupon) {
        await appliedCoupon.applyUsage(customerId, order._id);
    }

    // Map Order paymentMethod enum → Transaction paymentMethod enum
    const paymentMethodMap = {
        cash_on_delivery: 'cash',
        credit: 'deferred',
        deferred: 'deferred',
        online: 'online',
        bank_transfer: 'bank_transfer',
    };
    const transactionPaymentMethod = paymentMethodMap[requestedPaymentMethod] || 'other';

    // Log financial ledger transaction for the user
    await recordTransaction({
        userId: customerId,
        type: 'order_debit',
        amount: finalTotal,
        orderId: order._id,
        paymentMethod: transactionPaymentMethod,
        transactionDate: order.createdAt,
        notes: `طلب جديد رقم #${order._id} (${requestedPaymentMethod === 'deferred' || requestedPaymentMethod === 'credit' ? 'آجل' : 'نقدي'})`
    });

    // Populate for response
    const populated = await Order.findById(order._id)
        .populate('items.product', 'name image price')
        .populate('customer', 'fullName phoneNumber username');

    // Trigger Telegram and In-App notification
    notifyNewOrder(populated, populated.customer).catch(err => {
        console.error('Error triggering new order notification:', err.message);
    });

    res.status(201).json({
        message: 'تم إنشاء الطلب بنجاح',
        data: {
            _id: populated._id,
            customer: populated.customer,
            items: populated.items,
            subtotal: populated.subtotal,
            discount: populated.discount,
            coupon: populated.coupon,
            total: populated.total,
            status: populated.status,
            paymentMethod: populated.paymentMethod,
            address: populated.address,
            shippingType: populated.shippingType,
            estimatedDeliveryDays: populated.estimatedDeliveryDays,
            createdAt: populated.createdAt,
            updatedAt: populated.updatedAt
        }
    });
};

export const getMyOrders = async (req, res) => {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const skip = (page - 1) * limit;

    const [orders, count] = await Promise.all([
        Order.find({ customer: req.user._id })
            .populate('items.product', 'name image price')
            .sort({ createdAt: -1, _id: 1 })
            .skip(skip)
            .limit(limit),
        Order.countDocuments({ customer: req.user._id })
    ]);

    res.json({
        count,
        pagination: { page, limit, pages: Math.ceil(count / limit) },
        data: orders.map(order => ({
            _id: order._id,
            customer: order.customer,
            items: order.items,
            total: order.total,
            status: order.status,
            paymentMethod: order.paymentMethod,
            address: order.address,
            shippingType: order.shippingType,
            estimatedDeliveryDays: order.estimatedDeliveryDays,
            createdAt: order.createdAt,
            updatedAt: order.updatedAt
        }))
    });
};

export const getOrderById = async (req, res) => {
    const order = await Order.findOne({ _id: req.params.id, customer: req.user._id })
        .populate('items.product', 'name image price brand')
        .populate('customer', 'fullName phoneNumber');

    if (!order) {
        return res.status(404).json({ message: 'الطلب غير موجود' });
    }

    res.json({
        data: {
            _id: order._id,
            customer: order.customer,
            items: order.items,
            total: order.total,
            status: order.status,
            paymentMethod: order.paymentMethod,
            address: order.address,
            shippingType: order.shippingType,
            estimatedDeliveryDays: order.estimatedDeliveryDays,
            createdAt: order.createdAt,
            updatedAt: order.updatedAt
        }
    });
};

// @desc    Preview re-ordering a past order — returns each item with its current price/stock
//          so the app can show what changed before adding it back to the cart
// @route   GET /api/orders/:id/reorder
// @access  Private (authenticated user)
export const getReorderPreview = async (req, res) => {
    const order = await Order.findOne({ _id: req.params.id, customer: req.user._id }).lean();

    if (!order) {
        return res.status(404).json({ message: 'الطلب غير موجود' });
    }

    // Gift lines come back by themselves with the offer — don't re-add them to the cart
    const paidItems = order.items.filter(i => !i.isGift);
    const productIds = paidItems.map(i => i.product);
    const products = await Product.find({ _id: { $in: productIds } }).lean();
    const productMap = new Map(products.map(p => [p._id.toString(), p]));

    const items = paidItems.map(item => {
        const product = productMap.get(item.product.toString());

        if (!product || product.isGiftOnly) {
            return {
                product: item.product,
                orderedQuantity: item.quantity,
                orderedPrice: item.price,
                available: false,
                reason: 'المنتج لم يعد متوفراً'
            };
        }

        const quantity = Math.min(item.quantity, product.stock);
        let available = product.stock > 0;
        let reason = null;

        if (!available) {
            reason = 'نفدت الكمية';
        } else if (quantity < item.quantity) {
            reason = `الكمية المتوفرة الآن ${product.stock} فقط`;
        } else if (item.quantity < product.minOrderQty) {
            available = false;
            reason = `الحد الأدنى للطلب أصبح ${product.minOrderQty}`;
        }

        return {
            product: {
                _id: product._id,
                name: product.name,
                image: product.image,
                price: product.price,
                stock: product.stock,
                minOrderQty: product.minOrderQty,
                maxOrderQty: product.maxOrderQty
            },
            orderedQuantity: item.quantity,
            orderedPrice: item.price,
            quantity,
            priceChanged: product.price !== item.price,
            available,
            reason
        };
    });

    res.json({
        data: {
            _id: order._id,
            createdAt: order.createdAt,
            items
        }
    });
};

export const cancelOrder = async (req, res) => {
    const order = await Order.findOne({ _id: req.params.id, customer: req.user._id });

    if (!order) {
        return res.status(404).json({ message: 'الطلب غير موجود' });
    }

    if (order.status !== 'pending') {
        return res.status(400).json({ message: 'لا يمكن إلغاء الطلب إلا إذا كان في حالة انتظار' });
    }

    order.status = 'cancelled';
    await order.save(); // pre-save hook restores stock

    // Revert coupon usage if applied
    if (order.coupon && order.coupon.couponId) {
        const coupon = await Coupon.findById(order.coupon.couponId);
        if (coupon) {
            await coupon.revertUsage(req.user._id, order._id);
        }
    }

    // Revert debt in user account ledger
    await recordTransaction({
        userId: req.user._id,
        type: 'adjustment_credit',
        amount: order.total,
        orderId: order._id,
        notes: `إلغاء الطلب رقم #${order._id}`
    });

    // Trigger Telegram notification
    notifyOrderCancelled(order, req.user, 'العميل').catch(err => {
        console.error('Error triggering order cancelled notification:', err.message);
    });

    res.json({ message: 'تم إلغاء الطلب بنجاح', data: order });
};

// @desc    Get products the current user orders most often (for a "frequent items" / quick reorder shelf)
// @route   GET /api/orders/frequent-items
// @access  Private (authenticated user)
export const getFrequentItems = async (req, res) => {
    const limit = parseInt(req.query.limit) || 10;

    const results = await Order.aggregate([
        { $match: { customer: req.user._id, status: { $ne: 'cancelled' } } },
        { $unwind: '$items' },
        { $match: { 'items.isGift': { $ne: true } } },
        {
            $group: {
                _id: '$items.product',
                totalQuantity: { $sum: '$items.quantity' },
                orderCount: { $sum: 1 },
                lastOrderedAt: { $max: '$createdAt' }
            }
        },
        { $sort: { totalQuantity: -1 } },
        { $limit: limit },
        {
            $lookup: {
                from: 'products',
                localField: '_id',
                foreignField: '_id',
                as: 'product'
            }
        },
        { $unwind: '$product' },
        { $match: { 'product.isGiftOnly': { $ne: true } } },
        {
            $project: {
                _id: 0,
                product: {
                    _id: '$product._id',
                    name: '$product.name',
                    image: '$product.image',
                    price: '$product.price',
                    stock: '$product.stock',
                    minOrderQty: '$product.minOrderQty',
                    maxOrderQty: '$product.maxOrderQty'
                },
                totalQuantity: 1,
                orderCount: 1,
                lastOrderedAt: 1
            }
        }
    ]);

    const productsWithOffers = await attachGiftOffers(results.map(r => r.product));
    res.json({ data: results.map((r, i) => ({ ...r, product: productsWithOffers[i] })) });
};

export const getOrderSettings = async (req, res) => {
    const settings = await Setting.findOne({ key: 'general' }).lean();
    res.json({
        data: {
            minOrderTotal: settings?.minOrderTotal || 0,
            shippingTypes: Object.entries(SHIPPING_TYPES).map(([key, value]) => ({
                type: key,
                ...value
            }))
        }
    });
};
