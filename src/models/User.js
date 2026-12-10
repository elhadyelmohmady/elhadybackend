import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const userSchema = new mongoose.Schema({
    username: {
        type: String,
        required: true,
        unique: true,
        trim: true
    },
    password: {
        type: String,
        required: true
    },
    fullName: {
        type: String,
        required: true
    },
    firstName: {
        type: String,
        trim: true
    },
    lastName: {
        type: String,
        trim: true
    },
    profilePhoto: {
        type: String,
        default: null
    },
    phoneNumber: {
        type: String,
        required: true,
        unique: true,
        trim: true
    },
    // Shop info: required at sign-up (enforced in createUser). Older accounts
    // may still be empty — the app asks them to fill it in on launch.
    shopName: {
        type: String,
        trim: true,
        default: ''
    },
    shopAddress: {
        type: String,
        trim: true,
        default: ''
    },
    // Optional pin on the map for the shop
    shopLocation: {
        lat: { type: Number, default: null },
        lng: { type: Number, default: null }
    },
    isActive: {
        type: Boolean,
        default: true
    },
    creditLimit: {
        type: Number,
        default: 0,
        min: 0
    },
    isCreditAllowed: {
        type: Boolean,
        default: true
    },
    fcmToken: {
        type: String,
        default: null
    },
    favorites: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Product'
    }]
}, {
    timestamps: true
});

// Hash password before saving
userSchema.pre('save', async function (next) {
    if (!this.isModified('password')) return next();
    
    try {
        const salt = await bcrypt.genSalt(10);
        this.password = await bcrypt.hash(this.password, salt);
        next();
    } catch (error) {
        next(error);
    }
});

// Method to compare password
userSchema.methods.comparePassword = async function (candidatePassword) {
    return await bcrypt.compare(candidatePassword, this.password);
};

const User = mongoose.model('User', userSchema);

export default User;

