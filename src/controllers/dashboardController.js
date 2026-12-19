import mongoose from 'mongoose';
import Admin from '../models/Admin.js';
import User from '../models/User.js';
import Order from '../models/Order.js';
import Product, { priceForQuantity } from '../models/Product.js';
import Category from '../models/Category.js';
import Brand from '../models/Brand.js';
import Company from '../models/Company.js';
import Coupon from '../models/Coupon.js';
import Ad from '../models/Ad.js';
import Setting from '../models/Setting.js';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { processProductImage, processCategoryImage, processBrandLogo, processCompanyLogo, processAdImage, deleteFile } from '../utils/imageUpload.js';
import { notifyOrderStatusChanged, notifyNewUser, notifyNewPayment } from '../services/notificationService.js';
import { recordTransaction, processUserPayment } from '../services/accountService.js';
import { reconcileOrderGifts } from '../services/giftOfferService.js';
import GiftOffer from '../models/GiftOffer.js';

// @desc    Admin login
// @route   POST /api/dashboard/auth/login
// @access  Public
export const login = async (req, res) => {
    const { username, password } = req.body;

    if (!username || !password) {
        return res.status(400).json({ success: false, message: 'يرجى إدخال اسم المستخدم وكلمة المرور' });
    }

    const admin = await Admin.findOne({ username });
    if (!admin) {
        return res.status(401).json({ success: false, message: 'بيانات الدخول غير صحيحة' });
    }

    const isMatch = await admin.comparePassword(password);
    if (!isMatch) {
        return res.status(401).json({ success: false, message: 'بيانات الدخول غير صحيحة' });
    }

    const token = jwt.sign(
        { id: admin._id, role: admin.role },
        process.env.JWT_SECRET || 'dashboard-secret-key',
        { expiresIn: '24h' }
    );

    res.json({
        success: true,
        data: {
            token,
            admin: {
                id: admin._id,
                username: admin.username,
                fullName: admin.fullName,
                role: admin.role,
                permissions: admin.permissions
            }
        }
    });
};

// @desc    Get current admin info
// @route   GET /api/dashboard/auth/me
// @access  Private
export const getCurrentAdmin = async (req, res) => {
    res.json({
        success: true,
        data: {
            id: req.admin._id,
            username: req.admin.username,
            fullName: req.admin.fullName,
            role: req.admin.role,
            permissions: req.admin.permissions
        }
    });
};

// @desc    Get dashboard statistics
// @route   GET /api/dashboard/stats
// @access  Private
export const getDashboardStats = async (req, res) => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const thisMonth = new Date();
    thisMonth.setDate(1);
    thisMonth.setHours(0, 0, 0, 0);

    const dateFilter = {};
    if (req.query.startDate) {
        dateFilter.$gte = new Date(req.query.startDate);
    }
    if (req.query.endDate) {
        const end = new Date(req.query.endDate);
        end.setHours(23, 59, 59, 999);
        dateFilter.$lte = end;
    }
    const dateQuery = Object.keys(dateFilter).length > 0 ? { createdAt: dateFilter } : {};

    const stats = await Promise.all([
        // Total users
        User.countDocuments(dateQuery),
        // Active users
        User.countDocuments({ isActive: true, ...dateQuery }),
        // Total orders
        Order.countDocuments(dateQuery),
        // Total products
        Product.countDocuments(dateQuery),
        // Low stock products
        Product.countDocuments({ stock: { $lt: 10 }, ...dateQuery }),
        // Total revenue
        Order.aggregate([
            { $match: { status: { $ne: 'cancelled' }, ...dateQuery } },
            { $group: { _id: null, total: { $sum: '$total' } } }
        ]),
        // Today's orders
        Order.countDocuments({ createdAt: { $gte: today } }),
        // This month's orders
        Order.countDocuments({ createdAt: { $gte: thisMonth } }),
        // Recent orders (last 5)
        Order.find(dateQuery).sort('-createdAt').limit(5).populate('customer', 'username fullName phoneNumber'),
        // Revenue this month
        Order.aggregate([
            { $match: { createdAt: { $gte: thisMonth }, status: { $ne: 'cancelled' } } },
            { $group: { _id: null, total: { $sum: '$total' } } }
        ]),
        // Total categories
        Category.countDocuments(dateQuery),
        // Total brands
        Brand.countDocuments(dateQuery)
    ]);

    res.json({
        success: true,
        data: {
            totalUsers: stats[0],
            activeUsers: stats[1],
            totalOrders: stats[2],
            totalProducts: stats[3],
            lowStockProducts: stats[4],
            totalRevenue: stats[5][0]?.total || 0,
            todayOrders: stats[6],
            thisMonthOrders: stats[7],
            recentOrders: stats[8],
            thisMonthRevenue: stats[9][0]?.total || 0,
            totalCategories: stats[10],
            totalBrands: stats[11]
        }
    });
};

// @desc    Get all admins
// @route   GET /api/dashboard/admins
// @access  Private (manageAdmins permission)
export const getAdmins = async (req, res) => {
    const admins = await Admin.find().select('-password').sort('-createdAt');
    res.json({ success: true, data: admins });
};

// @desc    Create new admin
// @route   POST /api/dashboard/admins
// @access  Private (manageAdmins permission)
export const createAdmin = async (req, res) => {
    const { username, password, fullName, role, permissions } = req.body;

    const existingAdmin = await Admin.findOne({ username });
    if (existingAdmin) {
        return res.status(400).json({ success: false, message: 'اسم المستخدم موجود بالفعل' });
    }

    const admin = await Admin.create({ username, password, fullName, role, permissions });
    res.status(201).json({ success: true, data: admin });
};

// @desc    Update admin
// @route   PUT /api/dashboard/admins/:id
// @access  Private (manageAdmins permission)
export const updateAdmin = async (req, res) => {
    const { username, fullName, role, permissions } = req.body;

    const admin = await Admin.findById(req.params.id);
    if (!admin) {
        return res.status(404).json({ success: false, message: 'المدير غير موجود' });
    }

    if (username) admin.username = username;
    if (fullName) admin.fullName = fullName;
    if (role) admin.role = role;
    if (permissions) admin.permissions = permissions;

    await admin.save();
    res.json({ success: true, data: admin });
};

// @desc    Delete admin
// @route   DELETE /api/dashboard/admins/:id
// @access  Private (manageAdmins permission)
export const deleteAdmin = async (req, res) => {
    const admin = await Admin.findByIdAndUpdate(req.params.id, { deleteFlag: 1 }, { new: true });
    if (!admin) {
        return res.status(404).json({ success: false, message: 'المدير غير موجود' });
    }
    res.json({ success: true, message: 'تم حذف المدير بنجاح' });
};

// @desc    Get users list
// @route   GET /api/dashboard/users
// @access  Private (viewUsers permission)
export const getUsers = async (req, res) => {
    const { page = 1, limit = 20, search, isActive } = req.query;
    const query = {};

    if (search) {
        query.$or = [
            { username: { $regex: search, $options: 'i' } },
            { fullName: { $regex: search, $options: 'i' } },
            { phoneNumber: { $regex: search, $options: 'i' } }
        ];
    }

    if (isActive !== undefined) {
        query.isActive = isActive === 'true';
    }

    const users = await User.find(query)
        .select('-password')
        .sort({ createdAt: -1, _id: 1 })
        .limit(limit * 1)
        .skip((page - 1) * limit);

    const total = await User.countDocuments(query);

    res.json({
        success: true,
        data: users,
        pagination: {
            page: parseInt(page),
            limit: parseInt(limit),
            total,
            pages: Math.ceil(total / limit)
        }
    });
};

// @desc    Toggle user active status
// @route   PUT /api/dashboard/users/:id/toggle-status
// @access  Private (manageUsers permission)
export const toggleUserStatus = async (req, res) => {
    const user = await User.findById(req.params.id);
    if (!user) {
        return res.status(404).json({ success: false, message: 'المستخدم غير موجود' });
    }

    user.isActive = !user.isActive;
    await user.save();

    res.json({ success: true, data: user });
};

// @desc    Get single user
// @route   GET /api/dashboard/users/:id
// @access  Private (viewUsers permission)
export const getUser = async (req, res) => {
    const user = await User.findById(req.params.id).select('-password');
    if (!user) {
        return res.status(404).json({ success: false, message: 'المستخدم غير موجود' });
    }

    res.json({ success: true, data: user });
};

// @desc    Create new user
// @route   POST /api/dashboard/users
// @access  Private (manageUsers permission)
export const createUser = async (req, res) => {
    const { username, password, fullName, phoneNumber, firstName, lastName } = req.body;

    const existingUser = await User.findOne({ $or: [{ username }, { phoneNumber }] });
    if (existingUser) {
        return res.status(400).json({ success: false, message: 'اسم المستخدم أو رقم الهاتف موجود بالفعل' });
    }

    const user = await User.create({
        username,
        password,
        fullName,
        phoneNumber,
        firstName,
        lastName
    });

    res.status(201).json({ success: true, data: user.select('-password') });
};

// @desc    Update user
// @route   PUT /api/dashboard/users/:id
// @access  Private (manageUsers permission)
export const updateUser = async (req, res) => {
    const { username, fullName, phoneNumber, firstName, lastName, password } = req.body;

    const user = await User.findById(req.params.id);
    if (!user) {
        return res.status(404).json({ success: false, message: 'المستخدم غير موجود' });
    }

    // Check for duplicate username/phone
    if (username && username !== user.username) {
        const existing = await User.findOne({ username });
        if (existing) {
            return res.status(400).json({ success: false, message: 'اسم المستخدم موجود بالفعل' });
        }
    }

    if (phoneNumber && phoneNumber !== user.phoneNumber) {
        const existing = await User.findOne({ phoneNumber });
        if (existing) {
            return res.status(400).json({ success: false, message: 'رقم الهاتف موجود بالفعل' });
        }
    }

    if (username) user.username = username;
    if (fullName) user.fullName = fullName;
    if (phoneNumber) user.phoneNumber = phoneNumber;
    if (firstName) user.firstName = firstName;
    if (lastName) user.lastName = lastName;
    if (password) user.password = password;

    await user.save();
    const userObj = user.toObject();
    delete userObj.password;
    res.json({ success: true, data: userObj });
};

// @desc    Delete user
// @route   DELETE /api/dashboard/users/:id
// @access  Private (manageUsers permission)
export const deleteUser = async (req, res) => {
    const user = await User.findByIdAndUpdate(req.params.id, { deleteFlag: 1 }, { new: true });
    if (!user) {
        return res.status(404).json({ success: false, message: 'المستخدم غير موجود' });
    }
    res.json({ success: true, message: 'تم حذف المستخدم بنجاح' });
};

// @desc    Get orders list
// @route   GET /api/dashboard/orders
// @access  Private (viewOrders permission)
export const getOrders = async (req, res) => {
    const { page = 1, limit = 20, status, search } = req.query;
    const query = {};

    if (status) {
        query.status = status;
    }

    if (search) {
        const customerIds = await User.find({
            $or: [
                { username: { $regex: search, $options: 'i' } },
                { fullName: { $regex: search, $options: 'i' } },
                { phoneNumber: { $regex: search, $options: 'i' } }
            ]
        }).distinct('_id');

        query.customer = { $in: customerIds };
    }

    const orders = await Order.find(query)
        .populate('customer', 'username fullName phoneNumber')
        .populate('items.product', 'name image price stock minOrderQty maxOrderQty')
        .sort({ createdAt: -1, _id: 1 })
        .limit(limit * 1)
        .skip((page - 1) * limit);

    const total = await Order.countDocuments(query);

    res.json({
        success: true,
        data: orders,
        pagination: {
            page: parseInt(page),
            limit: parseInt(limit),
            total,
            pages: Math.ceil(total / limit)
        }
    });
};

// @desc    Get single order
// @route   GET /api/dashboard/orders/:id
// @access  Private (viewOrders permission)
export const getOrder = async (req, res) => {
    const order = await Order.findById(req.params.id)
        .populate('customer', 'username fullName phoneNumber')
        .populate('items.product', 'name image price stock minOrderQty maxOrderQty');

    if (!order) {
        return res.status(404).json({ success: false, message: 'الطلب غير موجود' });
    }

    res.json({ success: true, data: order });
};

// Cleans quantity offers sent by the dashboard (JSON string or array).
// Returns { tiers } or { error }.
const parseQuantityTiers = (raw, basePrice) => {
    if (raw === undefined || raw === null || raw === '') return { tiers: [] };
    let list;
    try {
        list = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
        return { error: 'بيانات عروض الكميات غير صالحة' };
    }
    if (!Array.isArray(list)) return { error: 'بيانات عروض الكميات غير صالحة' };

    const tiers = [];
    const seen = new Set();
    for (const t of list) {
        const minQuantity = Number(t?.minQuantity);
        const price = Number(t?.price);
        if (!Number.isInteger(minQuantity) || minQuantity < 2) {
            return { error: 'أقل كمية في عرض الكميات يجب أن تكون 2 أو أكثر' };
        }
        if (!Number.isFinite(price) || price <= 0) {
            return { error: 'سعر عرض الكميات يجب أن يكون أكبر من 0' };
        }
        if (basePrice !== undefined && Number.isFinite(Number(basePrice)) && price >= Number(basePrice)) {
            return { error: 'سعر عرض الكميات يجب أن يكون أقل من سعر المنتج' };
        }
        if (seen.has(minQuantity)) {
            return { error: 'لا يمكن تكرار نفس الكمية في عروض الكميات' };
        }
        seen.add(minQuantity);
        tiers.push({ minQuantity, price, label: typeof t?.label === 'string' ? t.label.trim() : '' });
    }
    tiers.sort((a, b) => a.minQuantity - b.minQuantity);
    return { tiers };
};

// @desc    Pay the whole remaining amount of an order in cash ("سداد على الفاتورة")
// @route   POST /api/dashboard/orders/:id/pay-full
// @access  Private (manageOrders permission)
export const payOrderInFull = async (req, res) => {
    const order = await Order.findById(req.params.id);
    if (!order) {
        return res.status(404).json({ success: false, message: 'الطلب غير موجود' });
    }
    if (order.status === 'cancelled') {
        return res.status(400).json({ success: false, message: 'لا يمكن سداد طلب ملغى' });
    }

    // Computed on the server so a double click can never pay twice
    const remaining = Math.round((order.total - (order.paidAmount || 0)) * 100) / 100;
    if (remaining <= 0) {
        return res.status(400).json({ success: false, message: 'تم سداد هذا الطلب بالكامل بالفعل' });
    }

    const result = await processUserPayment({
        userId: order.customer,
        amount: remaining,
        orderId: order._id,
        paymentMethod: 'cash',
        paymentDate: new Date(),
        recordedById: req.admin?._id || null,
        notes: 'سداد على الفاتورة'
    });

    const updatedOrder = await Order.findById(order._id)
        .populate('customer', 'username fullName phoneNumber')
        .populate('items.product', 'name image price stock minOrderQty maxOrderQty');

    notifyNewPayment(result.payment, updatedOrder, updatedOrder?.customer, req.admin).catch(err => {
        console.error('Error sending payment notification:', err.message);
    });

    res.status(201).json({
        success: true,
        message: `تم سداد ${remaining} جنيه على الفاتورة`,
        data: updatedOrder
    });
};

// @desc    Update order status
// @route   PUT /api/dashboard/orders/:id/status
// @access  Private (manageOrders permission)
export const updateOrderStatus = async (req, res) => {
    const { status } = req.body;
    const validStatuses = ['pending', 'processing', 'shipped', 'delivered', 'cancelled'];

    if (!validStatuses.includes(status)) {
        return res.status(400).json({ success: false, message: 'حالة الطلب غير صالحة' });
    }

    const order = await Order.findById(req.params.id);
    if (!order) {
        return res.status(404).json({ success: false, message: 'الطلب غير موجود' });
    }

    const oldStatus = order.status;
    order.status = status;
    await order.save();

    // If cancelled and was not cancelled, restore stock and coupon usage
    if (status === 'cancelled' && oldStatus !== 'cancelled') {
        const bulkOps = order.items.map(item => ({
            updateOne: {
                filter: { _id: item.product },
                update: { $inc: { stock: item.quantity, totalOrdered: -item.quantity } }
            }
        }));
        await Product.bulkWrite(bulkOps);

        if (order.coupon && order.coupon.couponId) {
            const coupon = await Coupon.findById(order.coupon.couponId);
            if (coupon) {
                await coupon.revertUsage(order.customer, order._id);
            }
        }
    }

    if (oldStatus !== status) {
        const populatedOrder = await Order.findById(order._id).populate('customer', 'fullName username phoneNumber');
        notifyOrderStatusChanged(order, populatedOrder?.customer, oldStatus, status).catch(err => {
            console.error('Error sending order status notification:', err.message);
        });
    }

    res.json({ success: true, data: order });
};

// @desc    Edit order items (quantities, add/remove products) — recalculates total,
//          reconciles product stock and records a ledger adjustment for the total difference
// @route   PUT /api/dashboard/orders/:id
// @access  Private (manageOrders permission)
export const updateOrder = async (req, res) => {
    const { items } = req.body;

    if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ success: false, message: 'يجب أن يحتوي الطلب على منتج واحد على الأقل' });
    }

    const order = await Order.findById(req.params.id);
    if (!order) {
        return res.status(404).json({ success: false, message: 'الطلب غير موجود' });
    }

    if (['delivered', 'cancelled'].includes(order.status)) {
        return res.status(400).json({ success: false, message: 'لا يمكن تعديل طلب تم تسليمه أو إلغاؤه' });
    }

    // Normalize & merge duplicate product entries from the request
    const requestedMap = new Map();
    for (const raw of items) {
        // Gift lines are managed by the server from the gift offers, not edited by hand
        if (raw && raw.isGift) continue;
        const pid = String(raw.product?._id || raw.product);
        const quantity = Number(raw.quantity);
        if (!pid || !Number.isInteger(quantity) || quantity < 1) {
            return res.status(400).json({ success: false, message: 'بيانات المنتجات غير صالحة' });
        }
        requestedMap.set(pid, (requestedMap.get(pid) || 0) + quantity);
    }

    const oldGiftItems = order.items.filter(i => i.isGift);
    const oldItemsMap = new Map(order.items.filter(i => !i.isGift).map(i => [i.product.toString(), i]));

    const productIds = [...requestedMap.keys()];
    const products = await Product.find({ _id: { $in: productIds } }).lean();
    if (products.length !== productIds.length) {
        const foundIds = new Set(products.map(p => p._id.toString()));
        const missing = productIds.filter(id => !foundIds.has(id));
        return res.status(400).json({ success: false, message: 'بعض المنتجات غير موجودة', missing });
    }
    const productMap = new Map(products.map(p => [p._id.toString(), p]));

    // A gift-only item sent back as a normal line (older dashboard) is a gift line: skip it
    for (const p of products) {
        if (p.isGiftOnly) requestedMap.delete(p._id.toString());
    }
    if (requestedMap.size === 0) {
        return res.status(400).json({ success: false, message: 'يجب أن يحتوي الطلب على منتج واحد على الأقل' });
    }

    const errors = [];
    const newItems = [];
    const stockDeltas = []; // { productId, delta } — delta = change to APPLY to product.stock

    for (const [pid, quantity] of requestedMap) {
        const product = productMap.get(pid);
        if (quantity < product.minOrderQty) {
            errors.push(`${product.name}: الحد الأدنى للطلب ${product.minOrderQty}`);
        }
        if (quantity > product.maxOrderQty) {
            errors.push(`${product.name}: الحد الأقصى للطلب ${product.maxOrderQty}`);
        }

        const oldItem = oldItemsMap.get(pid);
        const oldQty = oldItem ? oldItem.quantity : 0;
        const qtyDelta = quantity - oldQty; // positive = needs more stock deducted
        const availableStock = product.stock + oldQty; // stock pool excluding this order's existing reservation

        if (quantity > availableStock) {
            errors.push(`${product.name}: الكمية المتوفرة ${availableStock} فقط`);
        }

        if (qtyDelta !== 0) {
            stockDeltas.push({ productId: product._id, delta: -qtyDelta });
        }

        // Existing items keep their original locked-in price; newly added items use current price
        const price = oldItem ? oldItem.price : priceForQuantity(product, quantity);
        newItems.push({ product: product._id, quantity, price });
    }

    // Items removed entirely from the order — restore their full reserved stock
    for (const [pid, oldItem] of oldItemsMap) {
        if (!requestedMap.has(pid)) {
            stockDeltas.push({ productId: oldItem.product, delta: oldItem.quantity });
        }
    }

    if (errors.length > 0) {
        return res.status(400).json({ success: false, message: 'خطأ في الكميات', errors });
    }

    const deductOps = stockDeltas
        .filter(op => op.delta < 0)
        .map(op => ({
            updateOne: {
                filter: { _id: op.productId, stock: { $gte: -op.delta } },
                update: { $inc: { stock: op.delta, totalOrdered: -op.delta } }
            }
        }));
    const restoreOps = stockDeltas
        .filter(op => op.delta > 0)
        .map(op => ({
            updateOne: {
                filter: { _id: op.productId },
                update: { $inc: { stock: op.delta, totalOrdered: -op.delta } }
            }
        }));

    if (deductOps.length > 0) {
        const result = await Product.bulkWrite(deductOps);
        if (result.modifiedCount !== deductOps.length) {
            // Race condition — stock changed underneath us. Roll back whatever succeeded.
            const rollbackOps = stockDeltas
                .filter(op => op.delta < 0)
                .map(op => ({
                    updateOne: {
                        filter: { _id: op.productId },
                        update: { $inc: { stock: -op.delta, totalOrdered: op.delta } }
                    }
                }));
            await Product.bulkWrite(rollbackOps);
            return res.status(409).json({ success: false, message: 'تغيرت الكميات المتوفرة، يرجى المحاولة مرة أخرى' });
        }
    }

    if (restoreOps.length > 0) {
        await Product.bulkWrite(restoreOps);
    }

    // Recalculate the order's gifts for the new quantities
    let giftItems = oldGiftItems;
    try {
        giftItems = await reconcileOrderGifts({ paidItems: newItems, existingGifts: oldGiftItems });
    } catch (err) {
        console.error('Error updating gift offers for order:', err.message);
    }

    const oldTotal = order.total;
    const newTotal = newItems.reduce((sum, item) => sum + item.price * item.quantity, 0);

    order.items = [...newItems, ...giftItems];
    order.total = newTotal;
    await order.save();

    const totalDiff = newTotal - oldTotal;
    if (totalDiff !== 0) {
        await recordTransaction({
            userId: order.customer,
            type: totalDiff > 0 ? 'adjustment_debit' : 'adjustment_credit',
            amount: Math.abs(totalDiff),
            orderId: order._id,
            recordedById: req.admin?._id,
            notes: `تعديل الطلب رقم #${order._id} بواسطة الإدارة (الإجمالي من ${oldTotal} إلى ${newTotal})`
        });
    }

    const populated = await Order.findById(order._id)
        .populate('customer', 'username fullName phoneNumber')
        .populate('items.product', 'name image price stock minOrderQty maxOrderQty');

    res.json({ success: true, data: populated });
};

// @desc    Get products list
// @route   GET /api/dashboard/products
// @access  Private (viewProducts permission)
export const getProducts = async (req, res) => {
    const { page = 1, limit = 20, search, brand, category, company, lowStock, sort } = req.query;
    const query = {};

    if (search) {
        query.name = { $regex: search, $options: 'i' };
    }

    if (brand) {
        query.brand = brand;
    }

    if (company) {
        query.company = company;
    }

    if (category) {
        query.categories = category;
    }

    if (lowStock === 'true') {
        query.stock = { $lt: 10 };
    }

    if (req.query.onSale === 'true') {
        query.originalPrice = { $ne: null };
        query.$expr = { $gt: ['$originalPrice', '$price'] };
    }

    if (req.query.isBestPrice === 'true') {
        query.isBestPrice = true;
    }

    // ?isGiftOnly=true → only gift items, false → hide them (for pickers)
    if (req.query.isGiftOnly === 'true') {
        query.isGiftOnly = true;
    } else if (req.query.isGiftOnly === 'false') {
        query.isGiftOnly = { $ne: true };
    }

    if (req.query.hasQuantityOffers === 'true') {
        query['quantityTiers.0'] = { $exists: true };
    }

    const sortOptions = {
        name_asc: { name: 1, _id: 1 },
        name_desc: { name: -1, _id: 1 },
        price_asc: { price: 1, _id: 1 },
        price_desc: { price: -1, _id: 1 },
        created_desc: { createdAt: -1, _id: 1 }
    };
    const sortBy = sortOptions[sort] || { name: 1, _id: 1 };

    const products = await Product.find(query)
        .collation({ locale: 'ar' })
        .populate('brand', 'name logo')
        .populate('company', 'name logo')
        .populate('categories', 'name')
        .sort(sortBy)
        .limit(limit * 1)
        .skip((page - 1) * limit);

    const total = await Product.countDocuments(query);

    res.json({
        success: true,
        data: products,
        pagination: {
            page: parseInt(page),
            limit: parseInt(limit),
            total,
            pages: Math.ceil(total / limit)
        }
    });
};

// @desc    Get single product
// @route   GET /api/dashboard/products/:id
// @access  Private (viewProducts permission)
export const getProduct = async (req, res) => {
    const product = await Product.findById(req.params.id)
        .populate('brand', 'name logo')
        .populate('company', 'name logo')
        .populate('categories', 'name');

    if (!product) {
        return res.status(404).json({ success: false, message: 'المنتج غير موجود' });
    }

    res.json({ success: true, data: product });
};

// @desc    Create new product
// @route   POST /api/dashboard/products
// @access  Private (manageProducts permission)
export const createProduct = async (req, res) => {
    try {
        const { name, price, originalPrice, isBestPrice, isGiftOnly, quantityTiers, stock, brand, categories, keywords, metadata, description, minOrderQty, maxOrderQty } = req.body;
        const parsedTiers = parseQuantityTiers(quantityTiers, price);
        if (parsedTiers.error) {
            return res.status(400).json({ success: false, message: parsedTiers.error });
        }
        let image = req.body.image || null;

        // Process uploaded image if present
        if (req.file) {
            try {
                image = await processProductImage(req.file);
            } catch (error) {
                return res.status(500).json({
                    success: false,
                    message: 'Failed to process product image'
                });
            }
        }

        const product = await Product.create({
            local_id: `dashboard_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            name,
            price,
            originalPrice: originalPrice !== undefined && originalPrice !== '' ? originalPrice : null,
            stock,
            brand,
            categories: categories ? (Array.isArray(categories) ? categories : [categories]) : [],
            keywords: keywords ? (Array.isArray(keywords) ? keywords : [keywords]) : [],
            image,
            metadata: metadata ? (typeof metadata === 'string' ? JSON.parse(metadata) : metadata) : {},
            description: typeof description === 'string' ? description.trim() : '',
            isBestPrice: isBestPrice === true || isBestPrice === 'true',
            isGiftOnly: isGiftOnly === true || isGiftOnly === 'true',
            quantityTiers: parsedTiers.tiers,
            minOrderQty: minOrderQty !== undefined ? minOrderQty : 1,
            maxOrderQty: maxOrderQty !== undefined ? maxOrderQty : 100
        });

        res.status(201).json({ success: true, data: product });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Update product
// @route   PUT /api/dashboard/products/:id
// @access  Private (manageProducts permission)
export const updateProduct = async (req, res) => {
    try {
        const { name, price, originalPrice, isBestPrice, isGiftOnly, quantityTiers, stock, brand, categories, keywords, metadata, description, minOrderQty, maxOrderQty } = req.body;

        const product = await Product.findById(req.params.id);
        if (!product) {
            return res.status(404).json({ success: false, message: 'المنتج غير موجود' });
        }

        let parsedTiers = null;
        if (quantityTiers !== undefined) {
            parsedTiers = parseQuantityTiers(quantityTiers, price !== undefined ? price : product.price);
            if (parsedTiers.error) {
                return res.status(400).json({ success: false, message: parsedTiers.error });
            }
        }

        let image = product.image;

        // Process uploaded image if present
        if (req.file) {
            try {
                // Delete old image if exists
                if (product.image) {
                    await deleteFile(product.image);
                }
                
                // Process new image
                image = await processProductImage(req.file);
            } catch (error) {
                return res.status(500).json({ 
                    success: false, 
                    message: 'Failed to process product image' 
                });
            }
        }

        if (name) product.name = name;
        if (price !== undefined) product.price = price;
        if (originalPrice !== undefined) product.originalPrice = originalPrice === '' ? null : originalPrice;
        if (stock !== undefined) product.stock = stock;
        if (brand !== undefined) product.brand = brand;
        if (categories !== undefined) product.categories = Array.isArray(categories) ? categories : [categories];
        if (keywords !== undefined) product.keywords = Array.isArray(keywords) ? keywords : [keywords];
        if (image !== undefined) product.image = image;
        if (metadata !== undefined) product.metadata = typeof metadata === 'string' ? JSON.parse(metadata) : metadata;
        if (description !== undefined) product.description = String(description).trim();
        if (isBestPrice !== undefined) product.isBestPrice = isBestPrice === true || isBestPrice === 'true';
        if (isGiftOnly !== undefined) product.isGiftOnly = isGiftOnly === true || isGiftOnly === 'true';
        if (parsedTiers) product.quantityTiers = parsedTiers.tiers;
        if (minOrderQty !== undefined) product.minOrderQty = minOrderQty;
        if (maxOrderQty !== undefined) product.maxOrderQty = maxOrderQty;

        await product.save();
        res.json({ success: true, data: product });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Delete product
// @route   DELETE /api/dashboard/products/:id
// @access  Private (manageProducts permission)
export const deleteProduct = async (req, res) => {
    const product = await Product.findByIdAndUpdate(req.params.id, { deleteFlag: 1 }, { new: true });
    if (!product) {
        return res.status(404).json({ success: false, message: 'المنتج غير موجود' });
    }
    res.json({ success: true, message: 'تم حذف المنتج بنجاح' });
};

// @desc    Get revenue statistics
// @route   GET /api/dashboard/revenue
// @access  Private (viewDashboard permission)
export const getRevenueStats = async (req, res) => {
    const { period = 'month' } = req.query;

    let groupBy;
    let startDate;

    switch (period) {
        case 'week':
            startDate = new Date();
            startDate.setDate(startDate.getDate() - 7);
            groupBy = { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } };
            break;
        case 'month':
            startDate = new Date();
            startDate.setMonth(startDate.getMonth() - 1);
            groupBy = { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } };
            break;
        case 'year':
            startDate = new Date();
            startDate.setFullYear(startDate.getFullYear() - 1);
            groupBy = { $dateToString: { format: '%Y-%m', date: '$createdAt' } };
            break;
        default:
            startDate = new Date();
            startDate.setMonth(startDate.getMonth() - 1);
            groupBy = { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } };
    }

    const revenueData = await Order.aggregate([
        {
            $match: {
                createdAt: { $gte: startDate },
                status: { $ne: 'cancelled' }
            }
        },
        {
            $group: {
                _id: groupBy,
                revenue: { $sum: '$total' },
                orders: { $sum: 1 }
            }
        },
        { $sort: { _id: 1 } }
    ]);

    res.json({
        success: true,
        data: revenueData
    });
};

// ==================== CATEGORY MANAGEMENT ====================

// @desc    Get all categories
// @route   GET /api/dashboard/categories
// @access  Private (viewCategories permission)
export const getCategories = async (req, res) => {
    const { page = 1, limit = 50, search, isActive, parentCategory, onlyParents } = req.query;
    const query = {};

    if (search) {
        query.name = { $regex: search, $options: 'i' };
    }

    if (isActive !== undefined) {
        query.isActive = isActive === 'true';
    }

    if (parentCategory !== undefined) {
        query.parentCategory = parentCategory === 'null' || parentCategory === '' ? null : parentCategory;
    } else if (onlyParents === 'true') {
        query.parentCategory = null;
    }

    const categories = await Category.find(query)
        .populate('parentCategory', 'name slug image')
        .populate('subcategories', 'name slug image isActive')
        .sort({ createdAt: -1, _id: 1 })
        .limit(limit * 1)
        .skip((page - 1) * limit);

    const total = await Category.countDocuments(query);

    res.json({
        success: true,
        data: categories,
        pagination: {
            page: parseInt(page),
            limit: parseInt(limit),
            total,
            pages: Math.ceil(total / limit)
        }
    });
};

// @desc    Get single category
// @route   GET /api/dashboard/categories/:id
// @access  Private (viewCategories permission)
export const getCategory = async (req, res) => {
    const category = await Category.findById(req.params.id)
        .populate('parentCategory', 'name slug image')
        .populate('subcategories', 'name slug image isActive');
    if (!category) {
        return res.status(404).json({ success: false, message: 'التصنيف غير موجود' });
    }

    res.json({ success: true, data: category });
};

// @desc    Get subcategories of a category
// @route   GET /api/dashboard/categories/:id/subcategories
// @access  Private (viewCategories permission)
export const getCategorySubcategories = async (req, res) => {
    try {
        const category = await Category.findById(req.params.id);
        if (!category) {
            return res.status(404).json({ success: false, message: 'التصنيف غير موجود' });
        }

        const subcategories = await Category.find({ parentCategory: req.params.id })
            .populate('parentCategory', 'name slug image')
            .sort({ name: 1 });

        res.json({
            success: true,
            parentCategory: { _id: category._id, name: category.name, slug: category.slug },
            count: subcategories.length,
            data: subcategories
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Create new category
// @route   POST /api/dashboard/categories
// @access  Private (manageCategories permission)
export const createCategory = async (req, res) => {
    try {
        const { name, slug, description, image, parentCategory, isActive } = req.body;

        const generatedSlug = slug && slug.trim() !== '' 
            ? slug.trim().replace(/\s+/g, '-') 
            : name.trim().replace(/\s+/g, '-');

        const existingCategory = await Category.findOne({
            $or: [{ slug: generatedSlug }, { name: name.trim() }]
        });
        if (existingCategory) {
            return res.status(400).json({ success: false, message: 'التصنيف أو الرابط موجود بالفعل' });
        }

        const cleanParent = parentCategory && parentCategory !== '' && parentCategory !== 'null' && parentCategory !== 'undefined'
            ? parentCategory
            : null;

        let imagePath = image || null;
        if (req.file) {
            imagePath = await processCategoryImage(req.file);
        }

        const category = await Category.create({
            name: name.trim(),
            slug: generatedSlug,
            description: description && description.trim() !== '' ? description.trim() : null,
            image: imagePath,
            parentCategory: cleanParent,
            isActive: isActive !== undefined ? (isActive === 'true' || isActive === true) : true
        });

        const populatedCategory = await Category.findById(category._id)
            .populate('parentCategory', 'name slug image')
            .populate('subcategories', 'name slug image isActive');

        res.status(201).json({ success: true, data: populatedCategory });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Update category
// @route   PUT /api/dashboard/categories/:id
// @access  Private (manageCategories permission)
export const updateCategory = async (req, res) => {
    try {
        const { name, slug, description, image, parentCategory, isActive } = req.body;

        const category = await Category.findById(req.params.id);
        if (!category) {
            return res.status(404).json({ success: false, message: 'التصنيف غير موجود' });
        }

        // Check for duplicate slug
        if (slug && slug.trim() !== '' && slug !== category.slug) {
            const cleanSlug = slug.trim().replace(/\s+/g, '-');
            const existing = await Category.findOne({ slug: cleanSlug, _id: { $ne: category._id } });
            if (existing) {
                return res.status(400).json({ success: false, message: 'الرابط موجود بالفعل' });
            }
            category.slug = cleanSlug;
        }

        if (name && name.trim() !== '') {
            category.name = name.trim();
        }

        if (description !== undefined) {
            category.description = description && description.trim() !== '' ? description.trim() : null;
        }

        if (req.file) {
            if (category.image) {
                await deleteFile(category.image);
            }
            category.image = await processCategoryImage(req.file);
        } else if (image !== undefined) {
            category.image = image || null;
        }

        if (parentCategory !== undefined) {
            category.parentCategory = parentCategory && parentCategory !== '' && parentCategory !== 'null' && parentCategory !== 'undefined'
                ? parentCategory
                : null;
        }

        if (isActive !== undefined) {
            category.isActive = isActive;
        }

        await category.save();

        const populatedCategory = await Category.findById(category._id)
            .populate('parentCategory', 'name slug image')
            .populate('subcategories', 'name slug image isActive');

        res.json({ success: true, data: populatedCategory });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Delete category
// @route   DELETE /api/dashboard/categories/:id
// @access  Private (manageCategories permission)
export const deleteCategory = async (req, res) => {
    const category = await Category.findByIdAndUpdate(req.params.id, { deleteFlag: 1 }, { new: true });
    if (!category) {
        return res.status(404).json({ success: false, message: 'التصنيف غير موجود' });
    }
    res.json({ success: true, message: 'تم حذف التصنيف بنجاح' });
};

// ==================== BRAND MANAGEMENT ====================

// @desc    Get all brands
// @route   GET /api/dashboard/brands
// @access  Private (viewBrands permission)
export const getBrands = async (req, res) => {
    const { page = 1, limit = 50, search, category } = req.query;
    const query = {};

    if (search) {
        query.name = { $regex: search, $options: 'i' };
    }

    if (category) {
        const subCategoryIds = await Category.find({ parentCategory: category }).distinct('_id');
        const allCategoryIds = [category, ...subCategoryIds];
        const productBrandIds = await Product.find({
            categories: { $in: allCategoryIds },
            brand: { $ne: null },
            deleteFlag: { $ne: 1 }
        }).distinct('brand');
        query.$or = [
            { categories: { $in: allCategoryIds } },
            { _id: { $in: productBrandIds } }
        ];
    }

    const brands = await Brand.find(query)
        .populate('categories', 'name slug image')
        .populate('company', 'name logo')
        .sort({ createdAt: -1, _id: 1 })
        .limit(limit * 1)
        .skip((page - 1) * limit);

    const total = await Brand.countDocuments(query);

    res.json({
        success: true,
        data: brands,
        pagination: {
            page: parseInt(page),
            limit: parseInt(limit),
            total,
            pages: Math.ceil(total / limit)
        }
    });
};

// @desc    Get single brand
// @route   GET /api/dashboard/brands/:id
// @access  Private (viewBrands permission)
export const getBrand = async (req, res) => {
    const brand = await Brand.findById(req.params.id)
        .populate('categories', 'name slug image')
        .populate('company', 'name logo');
    if (!brand) {
        return res.status(404).json({ success: false, message: 'العلامة التجارية غير موجودة' });
    }

    res.json({ success: true, data: brand });
};

// @desc    Get brands for a category (dashboard)
// @route   GET /api/dashboard/categories/:id/brands
// @access  Private (viewBrands permission)
export const getCategoryBrands = async (req, res) => {
    try {
        const categoryId = req.params.id;
        const category = await Category.findById(categoryId);
        if (!category) {
            return res.status(404).json({ success: false, message: 'التصنيف غير موجود' });
        }

        const subCategoryIds = await Category.find({ parentCategory: categoryId }).distinct('_id');
        const allCategoryIds = [categoryId, ...subCategoryIds];
        const productBrandIds = await Product.find({
            categories: { $in: allCategoryIds },
            brand: { $ne: null },
            deleteFlag: { $ne: 1 }
        }).distinct('brand');
        const brands = await Brand.find({
            $or: [
                { categories: { $in: allCategoryIds } },
                { _id: { $in: productBrandIds } }
            ]
        }).populate('categories', 'name slug image').sort({ name: 1 });

        res.json({
            success: true,
            category: { _id: category._id, name: category.name, slug: category.slug },
            count: brands.length,
            data: brands
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Create new brand
// @route   POST /api/dashboard/brands
// @access  Private (manageBrands permission)
export const createBrand = async (req, res) => {
    try {
        const { name, slug, description, categories, company } = req.body;
        let logo = req.body.logo || null;

        // Process uploaded logo if present
        if (req.file) {
            try {
                logo = await processBrandLogo(req.file);
            } catch (error) {
                return res.status(500).json({ 
                    success: false, 
                    message: 'Failed to process brand logo' 
                });
            }
        }

        const existingBrand = await Brand.findOne({ slug });
        if (existingBrand) {
            return res.status(400).json({ success: false, message: 'الرابط موجود بالفعل' });
        }

        let parsedCategories = [];
        if (categories) {
            if (Array.isArray(categories)) {
                parsedCategories = categories;
            } else if (typeof categories === 'string') {
                try {
                    parsedCategories = JSON.parse(categories);
                } catch {
                    parsedCategories = [categories];
                }
            }
        }

        const brand = await Brand.create({
            name,
            slug,
            description,
            categories: parsedCategories,
            company: company || null,
            logo
        });

        if (company) {
            await Company.findByIdAndUpdate(company, { $addToSet: { brands: brand._id } });
        }

        const populatedBrand = await Brand.findById(brand._id)
            .populate('categories', 'name slug image')
            .populate('company', 'name logo');
        res.status(201).json({ success: true, data: populatedBrand });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Update brand
// @route   PUT /api/dashboard/brands/:id
// @access  Private (manageBrands permission)
export const updateBrand = async (req, res) => {
    try {
        const { name, slug, description, categories, company } = req.body;

        const brand = await Brand.findById(req.params.id);
        if (!brand) {
            return res.status(404).json({ success: false, message: 'العلامة التجارية غير موجودة' });
        }

        // Check for duplicate slug
        if (slug && slug !== brand.slug) {
            const existing = await Brand.findOne({ slug });
            if (existing) {
                return res.status(400).json({ success: false, message: 'الرابط موجود بالفعل' });
            }
        }

        // Process uploaded logo if present
        if (req.file) {
            try {
                // Delete old logo if exists
                if (brand.logo) {
                    await deleteFile(brand.logo);
                }
                
                // Process new logo
                brand.logo = await processBrandLogo(req.file);
            } catch (error) {
                return res.status(500).json({ 
                    success: false, 
                    message: 'Failed to process brand logo' 
                });
            }
        }

        if (name) brand.name = name;
        if (slug) brand.slug = slug;
        if (description !== undefined) brand.description = description;

        if (company !== undefined) {
            const oldCompany = brand.company;
            const newCompany = company || null;
            brand.company = newCompany;
            if (oldCompany && String(oldCompany) !== String(newCompany)) {
                await Company.findByIdAndUpdate(oldCompany, { $pull: { brands: brand._id } });
            }
            if (newCompany && String(oldCompany) !== String(newCompany)) {
                await Company.findByIdAndUpdate(newCompany, { $addToSet: { brands: brand._id } });
            }
        }

        if (categories !== undefined) {
            if (Array.isArray(categories)) {
                brand.categories = categories;
            } else if (typeof categories === 'string') {
                try {
                    brand.categories = JSON.parse(categories);
                } catch {
                    brand.categories = [categories];
                }
            } else {
                brand.categories = [];
            }
        }

        await brand.save();
        const populatedBrand = await Brand.findById(brand._id)
            .populate('categories', 'name slug image')
            .populate('company', 'name logo');
        res.json({ success: true, data: populatedBrand });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Delete brand
// @route   DELETE /api/dashboard/brands/:id
// @access  Private (manageBrands permission)
export const deleteBrand = async (req, res) => {
    const brand = await Brand.findByIdAndUpdate(req.params.id, { deleteFlag: 1 }, { new: true });
    if (!brand) {
        return res.status(404).json({ success: false, message: 'العلامة التجارية غير موجودة' });
    }
    res.json({ success: true, message: 'تم حذف العلامة التجارية بنجاح' });
};

// ==================== COMPANIES MANAGEMENT ====================

// @desc    Get all companies (dashboard)
// @route   GET /api/dashboard/companies
// @access  Private (viewCompanies permission)
export const getDashboardCompanies = async (req, res) => {
    try {
        const { page = 1, limit = 50, search, category, brand } = req.query;
        const query = {};

        if (search) {
            query.$or = [
                { name: { $regex: search, $options: 'i' } },
                { description: { $regex: search, $options: 'i' } }
            ];
        }

        if (category) {
            query.categories = category;
        }

        if (brand) {
            query.brands = brand;
        }

        const companies = await Company.find(query)
            .populate('brands', 'name logo')
            .populate('categories', 'name slug image')
            .sort({ createdAt: -1, _id: 1 })
            .limit(Number(limit))
            .skip((Number(page) - 1) * Number(limit));

        const total = await Company.countDocuments(query);

        res.json({
            success: true,
            data: companies,
            pagination: {
                page: parseInt(page),
                limit: parseInt(limit),
                total,
                pages: Math.ceil(total / Number(limit))
            }
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Get single company (dashboard)
// @route   GET /api/dashboard/companies/:id
// @access  Private (viewCompanies permission)
export const getDashboardCompany = async (req, res) => {
    try {
        const company = await Company.findById(req.params.id)
            .populate('brands', 'name logo description')
            .populate('categories', 'name slug image');

        if (!company) {
            return res.status(404).json({ success: false, message: 'الشركة غير موجودة' });
        }

        res.json({ success: true, data: company });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Create new company (dashboard)
// @route   POST /api/dashboard/companies
// @access  Private (manageCompanies permission)
export const createDashboardCompany = async (req, res) => {
    try {
        const { name, slug, description, brands, categories, isActive } = req.body;
        let logo = req.body.logo || null;

        if (req.file) {
            try {
                logo = await processCompanyLogo(req.file);
            } catch (error) {
                return res.status(500).json({
                    success: false,
                    message: 'Failed to process company logo'
                });
            }
        }

        const existingCompany = await Company.findOne({ name });
        if (existingCompany) {
            return res.status(400).json({ success: false, message: 'اسم الشركة موجود بالفعل' });
        }

        let parsedBrands = [];
        if (brands) {
            if (Array.isArray(brands)) {
                parsedBrands = brands;
            } else if (typeof brands === 'string') {
                try { parsedBrands = JSON.parse(brands); } catch { parsedBrands = [brands]; }
            }
        }

        let parsedCategories = [];
        if (categories) {
            if (Array.isArray(categories)) {
                parsedCategories = categories;
            } else if (typeof categories === 'string') {
                try { parsedCategories = JSON.parse(categories); } catch { parsedCategories = [categories]; }
            }
        }

        const company = await Company.create({
            name,
            slug: slug || name.trim().replace(/\s+/g, '-'),
            description,
            brands: parsedBrands,
            categories: parsedCategories,
            logo,
            isActive: isActive !== undefined ? isActive : true
        });

        // Update brands to reference this company
        if (parsedBrands.length > 0) {
            await Brand.updateMany(
                { _id: { $in: parsedBrands } },
                { $set: { company: company._id } }
            );
        }

        const populatedCompany = await Company.findById(company._id)
            .populate('brands', 'name logo')
            .populate('categories', 'name slug image');

        res.status(201).json({ success: true, data: populatedCompany });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Update company (dashboard)
// @route   PUT /api/dashboard/companies/:id
// @access  Private (manageCompanies permission)
export const updateDashboardCompany = async (req, res) => {
    try {
        const { name, slug, description, brands, categories, isActive } = req.body;

        const company = await Company.findById(req.params.id);
        if (!company) {
            return res.status(404).json({ success: false, message: 'الشركة غير موجودة' });
        }

        if (slug && slug !== company.slug) {
            const existing = await Company.findOne({ slug });
            if (existing) {
                return res.status(400).json({ success: false, message: 'الرابط موجود بالفعل' });
            }
        }

        if (req.file) {
            try {
                if (company.logo) {
                    await deleteFile(company.logo);
                }
                company.logo = await processCompanyLogo(req.file);
            } catch (error) {
                return res.status(500).json({
                    success: false,
                    message: 'Failed to process company logo'
                });
            }
        }

        if (name) company.name = name;
        if (slug) company.slug = slug;
        if (description !== undefined) company.description = description;
        if (isActive !== undefined) company.isActive = isActive;

        if (brands !== undefined) {
            let parsedBrands = [];
            if (Array.isArray(brands)) {
                parsedBrands = brands;
            } else if (typeof brands === 'string') {
                try { parsedBrands = JSON.parse(brands); } catch { parsedBrands = [brands]; }
            }
            company.brands = parsedBrands;

            // Remove company ref from brands not in parsedBrands
            await Brand.updateMany(
                { company: company._id, _id: { $nin: parsedBrands } },
                { $set: { company: null } }
            );
            // Add company ref to brands in parsedBrands
            if (parsedBrands.length > 0) {
                await Brand.updateMany(
                    { _id: { $in: parsedBrands } },
                    { $set: { company: company._id } }
                );
            }
        }

        if (categories !== undefined) {
            let parsedCategories = [];
            if (Array.isArray(categories)) {
                parsedCategories = categories;
            } else if (typeof categories === 'string') {
                try { parsedCategories = JSON.parse(categories); } catch { parsedCategories = [categories]; }
            }
            company.categories = parsedCategories;
        }

        await company.save();

        const populatedCompany = await Company.findById(company._id)
            .populate('brands', 'name logo')
            .populate('categories', 'name slug image');

        res.json({ success: true, data: populatedCompany });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Delete company (dashboard)
// @route   DELETE /api/dashboard/companies/:id
// @access  Private (manageCompanies permission)
export const deleteDashboardCompany = async (req, res) => {
    try {
        const company = await Company.findById(req.params.id);
        if (!company) {
            return res.status(404).json({ success: false, message: 'الشركة غير موجودة' });
        }

        // Unlink brands and products
        await Brand.updateMany({ company: company._id }, { $set: { company: null } });
        await Product.updateMany({ company: company._id }, { $set: { company: null } });

        await Company.findByIdAndDelete(req.params.id);

        res.json({ success: true, message: 'تم حذف الشركة بنجاح' });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ==================== SETTINGS MANAGEMENT ====================

// @desc    Get global settings
// @route   GET /api/dashboard/settings
// @access  Private (viewSettings permission)
export const getSettings = async (req, res) => {
    let setting = await Setting.findOne({ key: 'general' });
    if (!setting) {
        setting = await Setting.create({ key: 'general', minOrderTotal: 100 });
    }
    res.json({ success: true, data: setting });
};

// @desc    Update global settings
// @route   PUT /api/dashboard/settings
// @access  Private (manageSettings permission)
export const updateSettings = async (req, res) => {
    const {
        minOrderTotal,
        maintenanceMode,
        maintenanceMessage,
        minRequiredVersion,
        latestVersion,
        updateMessage,
        androidStoreUrl,
        iosStoreUrl,
        whatsappNumber,
        supportPhone,
        supportEmail
    } = req.body;
    let setting = await Setting.findOne({ key: 'general' });
    if (!setting) {
        setting = new Setting({ key: 'general' });
    }

    if (minOrderTotal !== undefined) setting.minOrderTotal = minOrderTotal;
    if (maintenanceMode !== undefined) setting.maintenanceMode = maintenanceMode;
    if (maintenanceMessage !== undefined) setting.maintenanceMessage = maintenanceMessage;
    if (minRequiredVersion !== undefined) setting.minRequiredVersion = minRequiredVersion;
    if (latestVersion !== undefined) setting.latestVersion = latestVersion;
    if (updateMessage !== undefined) setting.updateMessage = updateMessage;
    if (androidStoreUrl !== undefined) setting.androidStoreUrl = androidStoreUrl;
    if (iosStoreUrl !== undefined) setting.iosStoreUrl = iosStoreUrl;
    if (whatsappNumber !== undefined) setting.whatsappNumber = whatsappNumber;
    if (supportPhone !== undefined) setting.supportPhone = supportPhone;
    if (supportEmail !== undefined) setting.supportEmail = supportEmail;

    await setting.save();
    res.json({ success: true, data: setting });
};

// ==================== COUPON MANAGEMENT ====================

// @desc    Get all coupons with filtering & pagination
// @route   GET /api/dashboard/coupons
// @access  Private (viewCoupons permission)
export const getCoupons = async (req, res) => {
    const { page = 1, limit = 20, search, isActive, status } = req.query;
    const query = {};
    const now = new Date();

    if (search) {
        query.$or = [
            { code: { $regex: search, $options: 'i' } },
            { description: { $regex: search, $options: 'i' } }
        ];
    }

    if (isActive !== undefined) {
        query.isActive = isActive === 'true';
    }

    if (status === 'active') {
        query.isActive = true;
        query.expiryDate = { $gte: now };
        query.startDate = { $lte: now };
    } else if (status === 'expired') {
        query.expiryDate = { $lt: now };
    } else if (status === 'upcoming') {
        query.startDate = { $gt: now };
    }

    const coupons = await Coupon.find(query)
        .populate('applicableCategories', 'name slug')
        .populate('applicableBrands', 'name logo')
        .sort({ createdAt: -1, _id: 1 })
        .limit(Number(limit))
        .skip((Number(page) - 1) * Number(limit));

    const total = await Coupon.countDocuments(query);

    res.json({
        success: true,
        data: coupons,
        pagination: {
            page: parseInt(page),
            limit: parseInt(limit),
            total,
            pages: Math.ceil(total / limit)
        }
    });
};

// @desc    Get single coupon details with usage stats
// @route   GET /api/dashboard/coupons/:id
// @access  Private (viewCoupons permission)
export const getCoupon = async (req, res) => {
    const coupon = await Coupon.findById(req.params.id)
        .populate('applicableCategories', 'name slug')
        .populate('applicableBrands', 'name logo')
        .populate('applicableProducts', 'name price image')
        .populate('usersUsed.user', 'fullName phoneNumber username');

    if (!coupon) {
        return res.status(404).json({ success: false, message: 'الكوبون غير موجود' });
    }

    res.json({ success: true, data: coupon });
};

// @desc    Create new coupon
// @route   POST /api/dashboard/coupons
// @access  Private (manageCoupons permission)
export const createCoupon = async (req, res) => {
    try {
        const {
            code,
            description,
            discountType = 'percentage',
            discountValue,
            maxDiscountAmount,
            minOrderAmount = 0,
            startDate,
            expiryDate,
            usageLimit,
            userUsageLimit = 1,
            applicableCategories,
            applicableBrands,
            applicableProducts,
            isActive = true
        } = req.body;

        if (!code || !expiryDate || discountValue === undefined) {
            return res.status(400).json({
                success: false,
                message: 'يرجى إدخال كود الكوبون، قيمة الخصم، وتاريخ الانتهاء'
            });
        }

        const normalizedCode = String(code).trim().toUpperCase();

        const existingCoupon = await Coupon.findOne({ code: normalizedCode });
        if (existingCoupon) {
            return res.status(400).json({
                success: false,
                message: 'كود الكوبون مستخدم بالفعل، يرجى اختيار كود آخر'
            });
        }

        if (discountType === 'percentage' && (discountValue <= 0 || discountValue > 100)) {
            return res.status(400).json({
                success: false,
                message: 'نسبة الخصم يجب أن تكون بين 1% و 100%'
            });
        }

        if (discountType === 'fixed' && discountValue <= 0) {
            return res.status(400).json({
                success: false,
                message: 'قيمة الخصم الثابت يجب أن تكون أكبر من 0'
            });
        }

        const start = startDate ? new Date(startDate) : new Date();
        const expiry = new Date(expiryDate);

        if (expiry <= start) {
            return res.status(400).json({
                success: false,
                message: 'تاريخ الانتهاء يجب أن يكون بعد تاريخ البدء'
            });
        }

        const coupon = await Coupon.create({
            code: normalizedCode,
            description,
            discountType,
            discountValue: Number(discountValue),
            maxDiscountAmount: maxDiscountAmount ? Number(maxDiscountAmount) : null,
            minOrderAmount: Number(minOrderAmount) || 0,
            startDate: start,
            expiryDate: expiry,
            usageLimit: usageLimit ? Number(usageLimit) : null,
            userUsageLimit: Number(userUsageLimit) || 1,
            applicableCategories: applicableCategories || [],
            applicableBrands: applicableBrands || [],
            applicableProducts: applicableProducts || [],
            isActive: Boolean(isActive)
        });

        res.status(201).json({ success: true, data: coupon });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Update coupon
// @route   PUT /api/dashboard/coupons/:id
// @access  Private (manageCoupons permission)
export const updateCoupon = async (req, res) => {
    try {
        const coupon = await Coupon.findById(req.params.id);
        if (!coupon) {
            return res.status(404).json({ success: false, message: 'الكوبون غير موجود' });
        }

        const {
            code,
            description,
            discountType,
            discountValue,
            maxDiscountAmount,
            minOrderAmount,
            startDate,
            expiryDate,
            usageLimit,
            userUsageLimit,
            applicableCategories,
            applicableBrands,
            applicableProducts,
            isActive
        } = req.body;

        if (code) {
            const normalizedCode = String(code).trim().toUpperCase();
            if (normalizedCode !== coupon.code) {
                const existing = await Coupon.findOne({ code: normalizedCode });
                if (existing) {
                    return res.status(400).json({ success: false, message: 'كود الكوبون مستخدم بالفعل' });
                }
                coupon.code = normalizedCode;
            }
        }

        if (discountType !== undefined) coupon.discountType = discountType;
        if (discountValue !== undefined) {
            const val = Number(discountValue);
            if (coupon.discountType === 'percentage' && (val <= 0 || val > 100)) {
                return res.status(400).json({ success: false, message: 'نسبة الخصم يجب أن تكون بين 1% و 100%' });
            }
            if (coupon.discountType === 'fixed' && val <= 0) {
                return res.status(400).json({ success: false, message: 'قيمة الخصم يجب أن تكون أكبر من 0' });
            }
            coupon.discountValue = val;
        }

        if (description !== undefined) coupon.description = description;
        if (maxDiscountAmount !== undefined) coupon.maxDiscountAmount = maxDiscountAmount === '' ? null : Number(maxDiscountAmount);
        if (minOrderAmount !== undefined) coupon.minOrderAmount = Number(minOrderAmount);
        if (startDate !== undefined) coupon.startDate = new Date(startDate);
        if (expiryDate !== undefined) coupon.expiryDate = new Date(expiryDate);
        if (usageLimit !== undefined) coupon.usageLimit = usageLimit === '' ? null : Number(usageLimit);
        if (userUsageLimit !== undefined) coupon.userUsageLimit = Number(userUsageLimit);
        if (applicableCategories !== undefined) coupon.applicableCategories = applicableCategories;
        if (applicableBrands !== undefined) coupon.applicableBrands = applicableBrands;
        if (applicableProducts !== undefined) coupon.applicableProducts = applicableProducts;
        if (isActive !== undefined) coupon.isActive = Boolean(isActive);

        if (coupon.expiryDate <= coupon.startDate) {
            return res.status(400).json({ success: false, message: 'تاريخ الانتهاء يجب أن يكون بعد تاريخ البدء' });
        }

        await coupon.save();
        res.json({ success: true, data: coupon });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Toggle coupon active status
// @route   PATCH /api/dashboard/coupons/:id/toggle-status
// @access  Private (manageCoupons permission)
export const toggleCouponStatus = async (req, res) => {
    const coupon = await Coupon.findById(req.params.id);
    if (!coupon) {
        return res.status(404).json({ success: false, message: 'الكوبون غير موجود' });
    }

    coupon.isActive = !coupon.isActive;
    await coupon.save();

    res.json({
        success: true,
        message: coupon.isActive ? 'تم تفعيل الكوبون بنجاح' : 'تم تعطيل الكوبون بنجاح',
        data: { _id: coupon._id, code: coupon.code, isActive: coupon.isActive }
    });
};

// @desc    Delete coupon (soft-delete)
// @route   DELETE /api/dashboard/coupons/:id
// @access  Private (manageCoupons permission)
export const deleteCoupon = async (req, res) => {
    const coupon = await Coupon.findByIdAndUpdate(req.params.id, { deleteFlag: 1 }, { new: true });
    if (!coupon) {
        return res.status(404).json({ success: false, message: 'الكوبون غير موجود' });
    }

    res.json({ success: true, message: 'تم حذف الكوبون بنجاح' });
};

// @desc    Get detailed user usage log for a coupon
// @route   GET /api/dashboard/coupons/:id/usages
// @access  Private (viewCoupons permission)
export const getCouponUsages = async (req, res) => {
    const coupon = await Coupon.findById(req.params.id)
        .populate('usersUsed.user', 'fullName phoneNumber username')
        .populate({
            path: 'usersUsed.orders',
            select: 'total status createdAt paymentMethod'
        });

    if (!coupon) {
        return res.status(404).json({ success: false, message: 'الكوبون غير موجود' });
    }

    res.json({
        success: true,
        data: {
            code: coupon.code,
            usedCount: coupon.usedCount,
            usageLimit: coupon.usageLimit,
            userUsageLimit: coupon.userUsageLimit,
            users: coupon.usersUsed
        }
    });
};

// ==================== ADS MANAGEMENT (slider banners + popup) ====================

// Parses the mixed-type params field coming from multipart form (JSON string) or JSON body
const parseAdParams = (params) => {
    if (params === undefined || params === null || params === '') return {};
    if (typeof params === 'object') return params;
    try {
        const parsed = JSON.parse(params);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
        return {};
    }
};

const parseOptionalDate = (value) => {
    if (value === undefined) return undefined;          // field not sent — keep current
    if (value === null || value === '') return null;    // field cleared
    const date = new Date(value);
    return isNaN(date.getTime()) ? null : date;
};

const parseOptionalString = (value) => {
    if (value === undefined) return undefined;
    if (value === null || value === '') return null;
    return String(value).trim() || null;
};

// @desc    Get all ads (both types) with filters
// @route   GET /api/dashboard/ads
// @access  Private (viewAds permission)
export const getAds = async (req, res) => {
    const { page = 1, limit = 50, search, type, isActive } = req.query;
    const query = {};

    if (search) {
        query.$or = [
            { title: { $regex: search, $options: 'i' } },
            { advertiser: { $regex: search, $options: 'i' } }
        ];
    }

    if (type === 'slider' || type === 'popup') {
        query.type = type;
    }

    if (isActive !== undefined) {
        query.isActive = isActive === 'true';
    }

    const ads = await Ad.find(query)
        .sort({ type: 1, order: 1, createdAt: -1 })
        .limit(limit * 1)
        .skip((page - 1) * limit);

    const total = await Ad.countDocuments(query);

    res.json({
        success: true,
        data: ads,
        pagination: {
            page: parseInt(page),
            limit: parseInt(limit),
            total,
            pages: Math.ceil(total / limit)
        }
    });
};

// @desc    Get single ad
// @route   GET /api/dashboard/ads/:id
// @access  Private (viewAds permission)
export const getAd = async (req, res) => {
    const ad = await Ad.findById(req.params.id);
    if (!ad) {
        return res.status(404).json({ success: false, message: 'الإعلان غير موجود' });
    }
    res.json({ success: true, data: ad });
};

// Reads template/giftOffer for an ad. Returns { template, giftOffer } or { error }.
const readAdTemplate = async (template, giftOffer) => {
    if (template !== 'gift_offer') return { template: 'image', giftOffer: null };
    const id = parseOptionalString(giftOffer);
    if (!id || !mongoose.isValidObjectId(id)) return { error: 'اختر عرض الهدية للإعلان' };
    const offer = await GiftOffer.findById(id).select('_id').lean();
    if (!offer) return { error: 'عرض الهدية غير موجود' };
    return { template: 'gift_offer', giftOffer: offer._id };
};

// @desc    Create new ad
// @route   POST /api/dashboard/ads
// @access  Private (manageAds permission)
export const createAd = async (req, res) => {
    try {
        const {
            title, subtitle, advertiser, type, image, ctaText,
            screen, params, externalUrl, order, isActive,
            startDate, endDate, popupFrequency, template, giftOffer
        } = req.body;

        const adTemplate = await readAdTemplate(template, giftOffer);
        if (adTemplate.error) {
            return res.status(400).json({ success: false, message: adTemplate.error });
        }

        let imagePath = parseOptionalString(image);
        if (req.file) {
            imagePath = await processAdImage(req.file);
        }
        if (!imagePath && adTemplate.template === 'image') {
            return res.status(400).json({ success: false, message: 'صورة الإعلان مطلوبة' });
        }

        const adType = type === 'popup' ? 'popup' : 'slider';

        const ad = await Ad.create({
            title: title ? String(title).trim() : '',
            subtitle: subtitle ? String(subtitle).trim() : '',
            advertiser: advertiser ? String(advertiser).trim() : '',
            type: adType,
            template: adTemplate.template,
            giftOffer: adTemplate.giftOffer,
            image: imagePath || null,
            ctaText: ctaText ? String(ctaText).trim() : '',
            screen: parseOptionalString(screen),
            params: parseAdParams(params),
            externalUrl: parseOptionalString(externalUrl),
            order: order !== undefined && order !== null && order !== '' ? Number(order) : 0,
            isActive: isActive !== undefined ? (isActive === 'true' || isActive === true) : true,
            startDate: parseOptionalDate(startDate) ?? null,
            endDate: parseOptionalDate(endDate) ?? null,
            popupFrequency: ['once', 'daily', 'every_launch'].includes(popupFrequency) ? popupFrequency : 'every_launch'
        });

        res.status(201).json({ success: true, data: ad });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Update ad
// @route   PUT /api/dashboard/ads/:id
// @access  Private (manageAds permission)
export const updateAd = async (req, res) => {
    try {
        const {
            title, subtitle, advertiser, type, image, ctaText,
            screen, params, externalUrl, order, isActive,
            startDate, endDate, popupFrequency, template, giftOffer
        } = req.body;

        const ad = await Ad.findById(req.params.id);
        if (!ad) {
            return res.status(404).json({ success: false, message: 'الإعلان غير موجود' });
        }

        if (template !== undefined || giftOffer !== undefined) {
            const adTemplate = await readAdTemplate(
                template !== undefined ? template : ad.template,
                giftOffer !== undefined ? giftOffer : ad.giftOffer?.toString()
            );
            if (adTemplate.error) {
                return res.status(400).json({ success: false, message: adTemplate.error });
            }
            ad.template = adTemplate.template;
            ad.giftOffer = adTemplate.giftOffer;
        }

        if (title !== undefined) ad.title = title ? String(title).trim() : '';
        if (subtitle !== undefined) ad.subtitle = subtitle ? String(subtitle).trim() : '';
        if (advertiser !== undefined) ad.advertiser = advertiser ? String(advertiser).trim() : '';
        if (type !== undefined) ad.type = type === 'popup' ? 'popup' : 'slider';
        if (ctaText !== undefined) ad.ctaText = ctaText ? String(ctaText).trim() : '';
        if (popupFrequency !== undefined && ['once', 'daily', 'every_launch'].includes(popupFrequency)) {
            ad.popupFrequency = popupFrequency;
        }

        if (req.file) {
            // Only delete the old file if it lives on our server (not an external URL)
            if (ad.image && !/^https?:\/\//i.test(ad.image)) {
                await deleteFile(ad.image);
            }
            ad.image = await processAdImage(req.file);
        } else if (image !== undefined) {
            const nextImage = parseOptionalString(image);
            if (!nextImage && ad.image && !/^https?:\/\//i.test(ad.image)) {
                await deleteFile(ad.image);
            }
            // A gift-offer ad may drop its (fallback) image; an image ad keeps its last one
            ad.image = nextImage || (ad.template === 'gift_offer' ? null : ad.image);
        }

        if (screen !== undefined) ad.screen = parseOptionalString(screen);
        if (params !== undefined) ad.params = parseAdParams(params);
        if (externalUrl !== undefined) ad.externalUrl = parseOptionalString(externalUrl);
        if (order !== undefined && order !== null && order !== '') ad.order = Number(order);
        if (isActive !== undefined) ad.isActive = isActive === 'true' || isActive === true;

        const nextStart = parseOptionalDate(startDate);
        if (nextStart !== undefined) ad.startDate = nextStart;
        const nextEnd = parseOptionalDate(endDate);
        if (nextEnd !== undefined) ad.endDate = nextEnd;

        await ad.save();

        res.json({ success: true, data: ad });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Delete ad (soft delete)
// @route   DELETE /api/dashboard/ads/:id
// @access  Private (manageAds permission)
export const deleteAd = async (req, res) => {
    const ad = await Ad.findByIdAndUpdate(req.params.id, { deleteFlag: 1, isActive: false }, { new: true });
    if (!ad) {
        return res.status(404).json({ success: false, message: 'الإعلان غير موجود' });
    }
    res.json({ success: true, message: 'تم حذف الإعلان بنجاح' });
};

// @desc    Toggle ad active status
// @route   PATCH /api/dashboard/ads/:id/toggle-status
// @access  Private (manageAds permission)
export const toggleAdStatus = async (req, res) => {
    const ad = await Ad.findById(req.params.id);
    if (!ad) {
        return res.status(404).json({ success: false, message: 'الإعلان غير موجود' });
    }
    ad.isActive = !ad.isActive;
    await ad.save();
    res.json({ success: true, data: ad, message: ad.isActive ? 'تم تفعيل الإعلان' : 'تم تعطيل الإعلان' });
};

// ==================== OFFERS (best price) ====================

// @desc    Toggle product best price flag
// @route   PATCH /api/dashboard/products/:id/toggle-best-price
// @access  Private (manageProducts permission)
export const toggleBestPrice = async (req, res) => {
    try {
        const product = await Product.findById(req.params.id);
        if (!product) {
            return res.status(404).json({ success: false, message: 'المنتج غير موجود' });
        }

        product.isBestPrice = !product.isBestPrice;
        await product.save();

        res.json({
            success: true,
            message: product.isBestPrice ? 'تم تفعيل شارة أفضل سعر للمنتج' : 'تم إلغاء شارة أفضل سعر',
            data: { _id: product._id, name: product.name, isBestPrice: product.isBestPrice }
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Offers summary for the dashboard offers page
// @route   GET /api/dashboard/offers
// @access  Private (viewProducts permission)
export const getOffersSummary = async (req, res) => {
    try {
        const onSaleQuery = { originalPrice: { $ne: null }, $expr: { $gt: ['$originalPrice', '$price'] } };
        const bestPriceQuery = { isBestPrice: true };
        const quantityTiersQuery = { 'quantityTiers.0': { $exists: true } };
        const populateList = (query) => Product.find(query)
            .populate('brand', 'name logo')
            .populate('company', 'name logo')
            .populate('categories', 'name')
            .sort({ updatedAt: -1 })
            .limit(50);

        const [totalOnSale, totalBestPrice, totalQuantityTiers, onSale, bestPrice, quantityTiers] = await Promise.all([
            Product.countDocuments(onSaleQuery),
            Product.countDocuments(bestPriceQuery),
            Product.countDocuments(quantityTiersQuery),
            populateList(onSaleQuery),
            populateList(bestPriceQuery),
            populateList(quantityTiersQuery)
        ]);

        res.json({
            success: true,
            data: {
                counts: { totalOnSale, totalBestPrice, totalQuantityTiers },
                sampleOffers: { onSale, bestPrice, quantityTiers }
            }
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
