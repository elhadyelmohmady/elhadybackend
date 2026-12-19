import express from 'express';
import Ad from '../models/Ad.js';
import { getActiveGiftOffers } from '../services/giftOfferService.js';

const router = express.Router();

// Helper: only active ads whose paid schedule window includes "now"
const activeAdsQuery = (type) => {
    const now = new Date();
    return {
        type,
        isActive: true,
        $or: [{ startDate: null }, { startDate: { $lte: now } }],
        $and: [{ $or: [{ endDate: null }, { endDate: { $gte: now } }] }]
    };
};

// Gift-offer ads carry their offer so the app can draw them; an ad whose offer
// isn't running now (ended, paused, gifts used up) is left out.
// App versions that draw gift offers ask with ?giftOffers=1. Older versions only
// get gift-offer ads that have a fallback image, shown as a plain image ad.
const withGiftOffers = async (ads, appDrawsGiftOffers) => {
    if (!ads.some(ad => ad.template === 'gift_offer')) return ads;
    if (!appDrawsGiftOffers) {
        ads = ads.filter(ad => ad.template !== 'gift_offer' || ad.image);
    }
    const offers = new Map((await getActiveGiftOffers()).map(o => [o._id.toString(), o]));
    return ads
        .map(ad => ad.template === 'gift_offer'
            ? { ...ad, giftOffer: offers.get(ad.giftOffer?.toString()) || null }
            : ad)
        .filter(ad => ad.template !== 'gift_offer' || ad.giftOffer);
};

// @desc    Active slider banners for the mobile home screen
// @route   GET /api/ads
// @access  Public
router.get('/', async (req, res) => {
    try {
        const ads = await withGiftOffers(await Ad.find(activeAdsQuery('slider'))
            .sort({ order: 1, createdAt: -1 })
            .select('title subtitle image ctaText screen params externalUrl order template giftOffer')
            .lean(), req.query.giftOffers === '1');

        res.json({
            success: true,
            count: ads.length,
            data: ads
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// @desc    The popup ad to show on app launch (lowest order wins)
// @route   GET /api/ads/popup
// @access  Public
router.get('/popup', async (req, res) => {
    try {
        // The first popup that can be shown wins (a gift-offer popup whose offer ended is skipped)
        const popups = await withGiftOffers(await Ad.find(activeAdsQuery('popup'))
            .sort({ order: 1, createdAt: -1 })
            .select('title subtitle image ctaText screen params externalUrl popupFrequency template giftOffer')
            .lean(), req.query.giftOffers === '1');

        res.json({
            success: true,
            data: popups[0] || null
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

export default router;
