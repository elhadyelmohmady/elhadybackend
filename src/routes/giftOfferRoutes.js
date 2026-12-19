import express from 'express';
import { getActiveGiftOffers } from '../services/giftOfferService.js';

const router = express.Router();

// @desc    Gift offers running now (for the app's banners, popup, cards and cart)
// @route   GET /api/gift-offers/active
// @access  Public
router.get('/active', async (req, res) => {
    try {
        const offers = await getActiveGiftOffers();
        res.json({ success: true, count: offers.length, data: offers });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

export default router;
