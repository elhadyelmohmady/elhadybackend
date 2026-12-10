import SavedLocation from '../models/SavedLocation.js';

// @desc    Get all saved locations for user
// @route   GET /api/locations
// @access  Private
export const getLocations = async (req, res) => {
    try {
        const locations = await SavedLocation.find({ user: req.user._id }).sort({ isDefault: -1, createdAt: -1 });
        res.json({ data: locations });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'خطأ في جلب العناوين المحفوظة' });
    }
};

// @desc    Get default location
// @route   GET /api/locations/default
// @access  Private
export const getDefaultLocation = async (req, res) => {
    try {
        const location = await SavedLocation.findOne({ user: req.user._id, isDefault: true });

        if (!location) {
            return res.status(404).json({ message: 'لا يوجد عنوان افتراضي' });
        }

        res.json({ data: location });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'خطأ في جلب العنوان الافتراضي' });
    }
};

// @desc    Save a new location
// @route   POST /api/locations
// Map pin is optional: returns { lat, lng } numbers, or nulls when missing/invalid
const parsePin = (lat, lng) => {
    const la = Number(lat);
    const ln = Number(lng);
    const valid = lat !== null && lat !== undefined && lat !== '' &&
        lng !== null && lng !== undefined && lng !== '' &&
        Number.isFinite(la) && Number.isFinite(ln) &&
        la >= -90 && la <= 90 && ln >= -180 && ln <= 180;
    return valid ? { lat: la, lng: ln } : { lat: null, lng: null };
};

// @access  Private
export const addLocation = async (req, res) => {
    try {
        const { label, lat, lng, city, locationDetails, isDefault } = req.body;

        if (!label || !city || !locationDetails) {
            return res.status(400).json({ message: 'جميع الحقول مطلوبة' });
        }

        const pin = parsePin(lat, lng);
        const location = await SavedLocation.create({
            user: req.user._id,
            label,
            lat: pin.lat,
            lng: pin.lng,
            city,
            locationDetails,
            isDefault: isDefault || false
        });

        res.status(201).json({ message: 'تم حفظ العنوان بنجاح', data: location });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'خطأ في حفظ العنوان' });
    }
};

// @desc    Update a location
// @route   PUT /api/locations/:id
// @access  Private
export const updateLocation = async (req, res) => {
    try {
        const { label, lat, lng, city, locationDetails, isDefault } = req.body;

        const location = await SavedLocation.findOne({ _id: req.params.id, user: req.user._id });

        if (!location) {
            return res.status(404).json({ message: 'العنوان غير موجود' });
        }

        if (label) location.label = label;
        // Sending lat/lng (even null) replaces the pin; leaving them out keeps it
        if (lat !== undefined || lng !== undefined) {
            const pin = parsePin(lat, lng);
            location.lat = pin.lat;
            location.lng = pin.lng;
        }
        if (city) location.city = city;
        if (locationDetails) location.locationDetails = locationDetails;
        if (isDefault !== undefined) location.isDefault = isDefault;

        await location.save();

        res.json({ message: 'تم تحديث العنوان بنجاح', data: location });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'خطأ في تحديث العنوان' });
    }
};

// @desc    Delete a location
// @route   DELETE /api/locations/:id
// @access  Private
export const deleteLocation = async (req, res) => {
    try {
        const location = await SavedLocation.findOne({ _id: req.params.id, user: req.user._id });

        if (!location) {
            return res.status(404).json({ message: 'العنوان غير موجود' });
        }

        location.deleteFlag = 1;
        await location.save();

        res.json({ message: 'تم حذف العنوان بنجاح' });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'خطأ في حذف العنوان' });
    }
};

// @desc    Set a location as default
// @route   PUT /api/locations/:id/set-default
// @access  Private
export const setDefaultLocation = async (req, res) => {
    try {
        const location = await SavedLocation.findOne({ _id: req.params.id, user: req.user._id });

        if (!location) {
            return res.status(404).json({ message: 'العنوان غير موجود' });
        }

        location.isDefault = true;
        await location.save();

        res.json({ message: 'تم تعيين العنوان كافتراضي بنجاح', data: location });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'خطأ في تعيين العنوان الافتراضي' });
    }
};
