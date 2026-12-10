import mongoose from 'mongoose';

const savedLocationSchema = new mongoose.Schema({
    user: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    label: {
        type: String,
        required: true,
        trim: true
    },
    // Map pin is optional (null when the customer didn't pick one)
    lat: {
        type: Number,
        default: null
    },
    lng: {
        type: Number,
        default: null
    },
    city: {
        type: String,
        required: true,
        trim: true
    },
    locationDetails: {
        type: String,
        required: true,
        trim: true
    },
    isDefault: {
        type: Boolean,
        default: false
    }
}, {
    timestamps: true
});

// Ensure only one default location per user
savedLocationSchema.pre('save', async function (next) {
    if (this.isDefault) {
        await this.constructor.updateMany(
            { user: this.user, _id: { $ne: this._id } },
            { $set: { isDefault: false } }
        );
    }
    next();
});

const SavedLocation = mongoose.model('SavedLocation', savedLocationSchema);

export default SavedLocation;
