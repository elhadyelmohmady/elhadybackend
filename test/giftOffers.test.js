import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateGifts } from '../src/services/giftOfferService.js';

const offer = (over = {}) => ({
    _id: 'o1',
    products: ['size4', 'size5'],
    buyQuantity: 5,
    giftProduct: 'sample',
    giftQuantity: 1,
    maxGiftsPerOrder: null,
    totalGiftLimit: null,
    giftsGiven: 0,
    createdAt: '2026-12-01',
    ...over
});

test('no gift below the needed quantity', () => {
    assert.deepEqual(calculateGifts([{ product: 'size4', quantity: 4 }], [offer()]), []);
});

test('one gift for every full 5', () => {
    assert.deepEqual(calculateGifts([{ product: 'size4', quantity: 5 }], [offer()]),
        [{ offer: 'o1', giftProduct: 'sample', quantity: 1 }]);
    assert.equal(calculateGifts([{ product: 'size4', quantity: 9 }], [offer()])[0].quantity, 1);
    assert.equal(calculateGifts([{ product: 'size4', quantity: 10 }], [offer()])[0].quantity, 2);
});

test('different sizes in the same offer count together', () => {
    const items = [{ product: 'size4', quantity: 3 }, { product: 'size5', quantity: 2 }];
    assert.equal(calculateGifts(items, [offer()])[0].quantity, 1);
});

test('products outside the offer do not count', () => {
    const items = [{ product: 'size4', quantity: 3 }, { product: 'wipes', quantity: 10 }];
    assert.deepEqual(calculateGifts(items, [offer()]), []);
});

test('gift quantity multiplies', () => {
    assert.equal(calculateGifts([{ product: 'size4', quantity: 10 }], [offer({ giftQuantity: 2 })])[0].quantity, 4);
});

test('per-order cap', () => {
    assert.equal(calculateGifts([{ product: 'size4', quantity: 100 }], [offer({ maxGiftsPerOrder: 3 })])[0].quantity, 3);
});

test('total limit: only what is left, none when used up', () => {
    const items = [{ product: 'size4', quantity: 20 }];
    assert.equal(calculateGifts(items, [offer({ totalGiftLimit: 10, giftsGiven: 8 })])[0].quantity, 2);
    assert.deepEqual(calculateGifts(items, [offer({ totalGiftLimit: 10, giftsGiven: 10 })]), []);
});

test('a product counts toward the oldest offer only', () => {
    const older = offer({ _id: 'old', products: ['size4'], createdAt: '2026-11-01' });
    const newer = offer({ _id: 'new', products: ['size4', 'size5'], giftProduct: 'other', createdAt: '2026-12-10' });
    const items = [{ product: 'size4', quantity: 5 }, { product: 'size5', quantity: 4 }];
    assert.deepEqual(calculateGifts(items, [newer, older]),
        [{ offer: 'old', giftProduct: 'sample', quantity: 1 }]);
});

test('same product listed twice in the order is summed', () => {
    const items = [{ product: 'size4', quantity: 2 }, { product: 'size4', quantity: 3 }];
    assert.equal(calculateGifts(items, [offer()])[0].quantity, 1);
});

test('object ids and populated products work', () => {
    const items = [{ product: { _id: 'size4' }, quantity: 5 }];
    const o = offer({ products: [{ _id: 'size4' }], giftProduct: { _id: 'sample' }, _id: { toString: () => 'o1' } });
    assert.deepEqual(calculateGifts(items, [o]), [{ offer: 'o1', giftProduct: 'sample', quantity: 1 }]);
});
