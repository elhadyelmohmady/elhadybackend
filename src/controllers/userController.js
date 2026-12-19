import User from '../models/User.js';
import Product from '../models/Product.js';
import { attachGiftOffers } from '../services/giftOfferService.js';
import bcrypt from 'bcryptjs';

// Returns { lat, lng } when both are valid numbers, else null
const parseShopLocation = (loc) => {
    if (!loc || typeof loc !== 'object') return null;
    const lat = Number(loc.lat);
    const lng = Number(loc.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    return { lat, lng };
};

const shopFields = (user) => ({
    shopName: user.shopName || '',
    shopAddress: user.shopAddress || '',
    shopLocation: user.shopLocation && user.shopLocation.lat != null ? user.shopLocation : null,
    needsShopInfo: !user.shopName || !user.shopAddress
});

// @desc    Get user profile
// @route   GET /api/users/profile
// @access  Private (authenticated user)
export const getUserProfile = async (req, res) => {
    try {
        const user = await User.findById(req.user._id).select('-password');

        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        res.json({
            _id: user._id,
            username: user.username,
            firstName: user.firstName,
            lastName: user.lastName,
            fullName: user.fullName,
            phoneNumber: user.phoneNumber,
            profilePhoto: user.profilePhoto,
            ...shopFields(user),
            isActive: user.isActive,
            createdAt: user.createdAt
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error while fetching profile' });
    }
};

// @desc    Update user profile (first name, last name, profile photo)
// @route   PUT /api/users/profile
// @access  Private (authenticated user)
export const updateUserProfile = async (req, res) => {
    try {
        const user = await User.findById(req.user._id);

        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        const { firstName, lastName, fullName } = req.body;

        // Update fields if provided
        if (firstName !== undefined) user.firstName = firstName;
        if (lastName !== undefined) user.lastName = lastName;
        if (fullName !== undefined) user.fullName = fullName;

        // Shop info: may be updated, but never cleared to empty
        const { shopName, shopAddress, shopLocation } = req.body;
        if (shopName !== undefined) {
            if (typeof shopName !== 'string' || !shopName.trim()) {
                return res.status(400).json({ message: 'اسم المحل مطلوب' });
            }
            user.shopName = shopName.trim();
        }
        if (shopAddress !== undefined) {
            if (typeof shopAddress !== 'string' || !shopAddress.trim()) {
                return res.status(400).json({ message: 'عنوان المحل مطلوب' });
            }
            user.shopAddress = shopAddress.trim();
        }
        if (shopLocation !== undefined) {
            user.shopLocation = parseShopLocation(shopLocation) || { lat: null, lng: null };
        }

        // Update profile photo if provided
        if (req.body.profilePhoto !== undefined) {
            user.profilePhoto = req.body.profilePhoto;
        }

        const updatedUser = await user.save();

        res.json({
            _id: updatedUser._id,
            username: updatedUser.username,
            firstName: updatedUser.firstName,
            lastName: updatedUser.lastName,
            fullName: updatedUser.fullName,
            phoneNumber: updatedUser.phoneNumber,
            profilePhoto: updatedUser.profilePhoto,
            ...shopFields(updatedUser),
            isActive: updatedUser.isActive
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error while updating profile' });
    }
};

// @desc    Change user password
// @route   PUT /api/users/change-password
// @access  Private (authenticated user)
export const changePassword = async (req, res) => {
    try {
        const { currentPassword, newPassword } = req.body;

        if (!currentPassword || !newPassword) {
            return res.status(400).json({ message: 'Current password and new password are required' });
        }

        const user = await User.findById(req.user._id);

        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        // Verify current password
        const isMatch = await user.comparePassword(currentPassword);

        if (!isMatch) {
            return res.status(401).json({ message: 'Current password is incorrect' });
        }

        // Update password
        user.password = newPassword;
        await user.save();

        res.json({ message: 'Password changed successfully' });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error while changing password' });
    }
};

// @desc    Create a new user
// @route   POST /api/users/create
// @access  Public (registration)
export const createUser = async (req, res) => {
    const { username, password, fullName, phoneNumber, shopName, shopAddress, shopLocation } = req.body;

    // App versions before shop info existed don't send these fields at all.
    // Let them sign up (the newer app asks for shop info after login);
    // when the fields are sent, they must be filled in.
    const sentShopInfo = shopName !== undefined || shopAddress !== undefined;
    if (sentShopInfo) {
        if (typeof shopName !== 'string' || !shopName.trim()) {
            return res.status(400).json({ message: 'اسم المحل مطلوب' });
        }
        if (typeof shopAddress !== 'string' || !shopAddress.trim()) {
            return res.status(400).json({ message: 'عنوان المحل مطلوب' });
        }
    }

    try {
        const phoneExists = await User.findOne({ phoneNumber });
        if (phoneExists) {
            return res.status(400).json({ message: 'رقم الهاتف مستخدم بالفعل' });
        }

        const usernameExists = await User.findOne({ username });
        if (usernameExists) {
            return res.status(400).json({ message: 'اسم المستخدم مستخدم بالفعل' });
        }

        const user = await User.create({
            username,
            password,
            fullName,
            phoneNumber,
            shopName: sentShopInfo ? shopName.trim() : '',
            shopAddress: sentShopInfo ? shopAddress.trim() : '',
            shopLocation: parseShopLocation(shopLocation) || { lat: null, lng: null }
        });

        if (user) {
            res.status(201).json({
                _id: user._id,
                username: user.username,
                fullName: user.fullName,
                phoneNumber: user.phoneNumber,
                ...shopFields(user),
                isActive: user.isActive,
                createdAt: user.createdAt
            });
        } else {
            res.status(400).json({ message: 'Invalid user data' });
        }
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error while creating user' });
    }
};

// @desc    Get all users
// @route   GET /api/users
// @access  Admin (via dashboard)
export const getAllUsers = async (req, res) => {
    try {
        const users = await User.find().select('-password').sort({ createdAt: -1 });
        res.json(users);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error while fetching users' });
    }
};

// @desc    Get current user's favorite products
// @route   GET /api/users/favorites
// @access  Private (authenticated user)
export const getFavorites = async (req, res) => {
    try {
        const user = await User.findById(req.user._id).populate({
            path: 'favorites',
            match: { stock: { $gt: 0 }, isGiftOnly: { $ne: true } },
            select: 'name image price stock minOrderQty maxOrderQty brand categories',
            populate: [{ path: 'brand', select: 'name' }, { path: 'categories', select: 'name' }]
        });

        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        const favorites = (user.favorites || []).filter(Boolean);
        res.json({ data: await attachGiftOffers(favorites) });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error while fetching favorites' });
    }
};

// @desc    Add a product to favorites
// @route   POST /api/users/favorites/:productId
// @access  Private (authenticated user)
export const addFavorite = async (req, res) => {
    try {
        const { productId } = req.params;

        const product = await Product.findById(productId).select('_id isGiftOnly');
        if (!product || product.isGiftOnly) {
            return res.status(404).json({ message: 'المنتج غير موجود' });
        }

        await User.updateOne(
            { _id: req.user._id },
            { $addToSet: { favorites: productId } }
        );

        res.json({ message: 'تمت الإضافة إلى المفضلة' });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error while adding favorite' });
    }
};

// @desc    Remove a product from favorites
// @route   DELETE /api/users/favorites/:productId
// @access  Private (authenticated user)
export const removeFavorite = async (req, res) => {
    try {
        const { productId } = req.params;

        await User.updateOne(
            { _id: req.user._id },
            { $pull: { favorites: productId } }
        );

        res.json({ message: 'تمت الإزالة من المفضلة' });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error while removing favorite' });
    }
};

// @desc    Update FCM Token
// @route   PUT /api/users/fcm-token
// @access  Private (authenticated user)
export const updateFcmToken = async (req, res) => {
    try {
        const { fcmToken } = req.body;
        
        if (!fcmToken) {
            return res.status(400).json({ message: 'FCM Token is required' });
        }

        const user = await User.findById(req.user._id);

        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        user.fcmToken = fcmToken;
        await user.save();

        res.json({ message: 'FCM Token updated successfully' });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error while updating FCM Token' });
    }
};
