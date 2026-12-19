import express from 'express';
import {
    getGiftOffers,
    getGiftOffer,
    createGiftOffer,
    updateGiftOffer,
    toggleGiftOfferStatus,
    deleteGiftOffer,
    getGiftOfferStats
} from '../controllers/giftOfferController.js';
import {
    login,
    getCurrentAdmin,
    getDashboardStats,
    getAdmins,
    createAdmin,
    updateAdmin,
    deleteAdmin,
    getUsers,
    getUser,
    createUser,
    updateUser,
    deleteUser,
    toggleUserStatus,
    getOrders,
    getOrder,
    updateOrderStatus,
    updateOrder,
    payOrderInFull,
    getProducts,
    getProduct,
    createProduct,
    updateProduct,
    deleteProduct,
    getRevenueStats,
    getCategories,
    getCategory,
    getCategorySubcategories,
    createCategory,
    updateCategory,
    deleteCategory,
    getCategoryBrands,
    getBrands,
    getBrand,
    createBrand,
    updateBrand,
    deleteBrand,
    getDashboardCompanies,
    getDashboardCompany,
    createDashboardCompany,
    updateDashboardCompany,
    deleteDashboardCompany,
    getCoupons,
    getCoupon,
    createCoupon,
    updateCoupon,
    deleteCoupon,
    toggleCouponStatus,
    getCouponUsages,
    getAds,
    getAd,
    createAd,
    updateAd,
    deleteAd,
    toggleAdStatus,
    getSettings,
    updateSettings,
    toggleBestPrice,
    getOffersSummary
} from '../controllers/dashboardController.js';
import { authenticateDashboard, requirePermission, requireRole } from '../middleware/dashboardAuth.js';
import { productUpload, categoryUpload, brandUpload, companyUpload, adUpload, handleUploadError } from '../middleware/uploadMiddleware.js';

import accountRoutes from './accountRoutes.js';
import { getFinancialOverview } from '../controllers/accountController.js';
import { getCompanyProducts, getCompanyBrands } from '../controllers/companyController.js';
import {
    getDashboardNotifications,
    getDashboardUnreadCount,
    markDashboardNotificationAsRead,
    markAllDashboardNotificationsAsRead,
    deleteDashboardNotification,
    getTelegramConfig,
    updateTelegramConfig,
    testTelegramConfig,
    sendBroadcastNotification
} from '../controllers/notificationController.js';

const router = express.Router();

// Public routes
router.post('/auth/login', login);

// Protected routes - all require authentication
router.use(authenticateDashboard);

// Auth routes
router.get('/auth/me', getCurrentAdmin);

// Dashboard stats & Financial Overview
router.get('/stats', requirePermission('viewDashboard'), getDashboardStats);
router.get('/revenue', requirePermission('viewDashboard'), getRevenueStats);
router.get('/financial-overview', getFinancialOverview);

// Accounts management routes alias under dashboard
router.use('/accounts', accountRoutes);

// ==================== ADMIN MANAGEMENT ====================
router.get('/admins', requirePermission('manageAdmins'), getAdmins);
router.post('/admins', requirePermission('manageAdmins'), createAdmin);
router.put('/admins/:id', requirePermission('manageAdmins'), updateAdmin);
router.delete('/admins/:id', requirePermission('manageAdmins'), deleteAdmin);

// ==================== USER MANAGEMENT ====================
router.get('/users', requirePermission('viewUsers'), getUsers);
router.get('/users/:id', requirePermission('viewUsers'), getUser);
router.post('/users', requirePermission('manageUsers'), createUser);
router.put('/users/:id', requirePermission('manageUsers'), updateUser);
router.delete('/users/:id', requirePermission('manageUsers'), deleteUser);
router.put('/users/:id/toggle-status', requirePermission('manageUsers'), toggleUserStatus);

// ==================== ORDER MANAGEMENT ====================
router.get('/orders', requirePermission('viewOrders'), getOrders);
router.get('/orders/:id', requirePermission('viewOrders'), getOrder);
router.put('/orders/:id/status', requirePermission('manageOrders'), updateOrderStatus);
router.put('/orders/:id', requirePermission('manageOrders'), updateOrder);
router.post('/orders/:id/pay-full', requirePermission('manageOrders'), payOrderInFull);

// ==================== PRODUCT MANAGEMENT ====================
router.get('/products', requirePermission('viewProducts'), getProducts);
router.get('/products/:id', requirePermission('viewProducts'), getProduct);
router.post('/products', requirePermission('manageProducts'), productUpload.single('image'), handleUploadError, createProduct);
router.put('/products/:id', requirePermission('manageProducts'), productUpload.single('image'), handleUploadError, updateProduct);
router.delete('/products/:id', requirePermission('manageProducts'), deleteProduct);
router.patch('/products/:id/toggle-best-price', requirePermission('manageProducts'), toggleBestPrice);

// ==================== OFFERS ====================
router.get('/offers', requirePermission('viewProducts'), getOffersSummary);

// ==================== GIFT OFFERS (buy N, get a gift) ====================
router.get('/gift-offers', requirePermission('viewProducts'), getGiftOffers);
router.get('/gift-offers/:id', requirePermission('viewProducts'), getGiftOffer);
router.get('/gift-offers/:id/stats', requirePermission('viewProducts'), getGiftOfferStats);
router.post('/gift-offers', requirePermission('manageProducts'), createGiftOffer);
router.put('/gift-offers/:id', requirePermission('manageProducts'), updateGiftOffer);
router.patch('/gift-offers/:id/toggle-status', requirePermission('manageProducts'), toggleGiftOfferStatus);
router.delete('/gift-offers/:id', requirePermission('manageProducts'), deleteGiftOffer);

// ==================== CATEGORY MANAGEMENT ====================
router.get('/categories', requirePermission('viewCategories'), getCategories);
router.get('/categories/:id', requirePermission('viewCategories'), getCategory);
router.get('/categories/:id/brands', requirePermission('viewCategories'), getCategoryBrands);
router.get('/categories/:id/subcategories', requirePermission('viewCategories'), getCategorySubcategories);
router.post('/categories', requirePermission('manageCategories'), categoryUpload.single('image'), handleUploadError, createCategory);
router.put('/categories/:id', requirePermission('manageCategories'), categoryUpload.single('image'), handleUploadError, updateCategory);
router.delete('/categories/:id', requirePermission('manageCategories'), deleteCategory);

// ==================== BRAND MANAGEMENT ====================
router.get('/brands', requirePermission('viewBrands'), getBrands);
router.get('/brands/:id', requirePermission('viewBrands'), getBrand);
router.post('/brands', requirePermission('manageBrands'), brandUpload.single('logo'), handleUploadError, createBrand);
router.put('/brands/:id', requirePermission('manageBrands'), brandUpload.single('logo'), handleUploadError, updateBrand);
router.delete('/brands/:id', requirePermission('manageBrands'), deleteBrand);

// ==================== COMPANY MANAGEMENT ====================
router.get('/companies', requirePermission('viewCompanies'), getDashboardCompanies);
router.get('/companies/:id', requirePermission('viewCompanies'), getDashboardCompany);
router.get('/companies/:id/products', getCompanyProducts);
router.get('/companies/:id/brands', getCompanyBrands);
router.post('/companies', requirePermission('manageCompanies'), companyUpload.single('logo'), handleUploadError, createDashboardCompany);
router.put('/companies/:id', requirePermission('manageCompanies'), companyUpload.single('logo'), handleUploadError, updateDashboardCompany);
router.delete('/companies/:id', requirePermission('manageCompanies'), deleteDashboardCompany);

// ==================== COUPON MANAGEMENT ====================
router.get('/coupons', requirePermission('viewCoupons'), getCoupons);
router.get('/coupons/:id', requirePermission('viewCoupons'), getCoupon);
router.get('/coupons/:id/usages', requirePermission('viewCoupons'), getCouponUsages);
router.post('/coupons', requirePermission('manageCoupons'), createCoupon);
router.put('/coupons/:id', requirePermission('manageCoupons'), updateCoupon);
router.patch('/coupons/:id/toggle-status', requirePermission('manageCoupons'), toggleCouponStatus);
router.delete('/coupons/:id', requirePermission('manageCoupons'), deleteCoupon);

// ==================== NOTIFICATION MANAGEMENT ====================
router.get('/notifications', getDashboardNotifications);
router.get('/notifications/unread-count', getDashboardUnreadCount);
router.patch('/notifications/read-all', markAllDashboardNotificationsAsRead);
router.patch('/notifications/:id/read', markDashboardNotificationAsRead);
router.delete('/notifications/:id', deleteDashboardNotification);
router.get('/notifications/telegram-config', getTelegramConfig);
router.put('/notifications/telegram-config', updateTelegramConfig);
router.post('/notifications/test-telegram', testTelegramConfig);
router.post('/notifications/broadcast', requirePermission('sendNotifications'), sendBroadcastNotification);

// ==================== ADS MANAGEMENT (slider banners + popup) ====================
router.get('/ads', requirePermission('viewAds'), getAds);
router.get('/ads/:id', requirePermission('viewAds'), getAd);
router.post('/ads', requirePermission('manageAds'), adUpload.single('image'), handleUploadError, createAd);
router.put('/ads/:id', requirePermission('manageAds'), adUpload.single('image'), handleUploadError, updateAd);
router.patch('/ads/:id/toggle-status', requirePermission('manageAds'), toggleAdStatus);
router.delete('/ads/:id', requirePermission('manageAds'), deleteAd);

// ==================== SETTINGS MANAGEMENT ====================
router.get('/settings', requirePermission('viewSettings'), getSettings);
router.put('/settings', requirePermission('manageSettings'), updateSettings);

export default router;
