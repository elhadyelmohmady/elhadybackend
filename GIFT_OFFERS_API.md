# Gift offers API (buy N, get a gift)

Example: every 5 bags of diapers earn 1 free sample bag.

## How it works

- A **gift item** is a normal product with `isGiftOnly: true` (set from the dashboard products page).
  It never appears in any customer listing, and an order that tries to buy it is refused.
  This flag is owned by the dashboard: the ERP sync never changes it (unlike `visible`).
- A **gift offer** lists the products that count (`products`), how many pieces earn a gift
  (`buyQuantity`), the gift item (`giftProduct`) and how many of it (`giftQuantity`).
- Quantities of all products in one offer are **added together** (e.g. 3 of size 4 + 2 of size 5 = 5).
  Every full `buyQuantity` earns `giftQuantity` (10 bags → 2 gifts).
- The **server** adds the gift to the order as its own line: `price: 0`, `isGift: true`, `giftOffer: <id>`.
  The app only displays it. Totals and coupons are not affected.
- Gifts never block an order: with too little gift stock or offer limit left, fewer (or no) gifts are given.
- Cancelling an order gives the gift stock back and frees its place in the offer's limit.
  Editing an order from the dashboard recalculates its gifts.
- A product can be in only one running offer at a time (with overlapping dates).

## Mobile (public)

### `GET /api/gift-offers/active`

Offers running now whose gift is still in stock and whose limit isn't used up.

```json
{
  "success": true,
  "count": 1,
  "data": [{
    "_id": "…",
    "title": "اشترِ 5 شنط واحصل على كيس هدية",
    "subtitle": "من أي مقاس",
    "badgeText": "هدية مجانية",
    "buyQuantity": 5,
    "giftQuantity": 1,
    "maxGiftsPerOrder": null,
    "showOnProductCard": true,
    "endDate": null,
    "products": ["<productId>", "<productId>"],
    "gift": { "_id": "…", "name": "كيس حفاضات عينة", "image": "product_images/…" }
  }]
}
```

### `giftOffer` on products

`GET /api/products`, `GET /api/products/:id`, category / brand / company product lists,
`GET /api/users/favorites` and `GET /api/orders/frequent-items` add `giftOffer` to each product:
the same object as above, or `null`.

### `GET /api/products?giftOffer=<offerId>` / `?hasGiftOffer=true`

Only the products of that offer (gift-offer banner), or of every running offer (home "عروض الهدايا" icon).

### `GET /api/products/offer-counts`

Badge numbers for the home offer icons: products customers can see in each group.

```json
{ "success": true, "data": { "quantityOffers": 12, "bestPrice": 30, "onSale": 8, "giftOffers": 4, "giftOfferCount": 1 } }
```

### "New offer" notification

When an offer starts (on save if it runs now, or when its start date comes; the server checks every
5 minutes) every customer gets one in-app notification (`recipientType: "all"`,
`metadata.kind: "gift_offer_started"`, `metadata.giftOfferId`) and a push. Each offer is announced
once (`startNotifiedAt`). Switch it off per offer with `notifyOnStart: false`. Offers that started
more than 2 days ago are not announced.

### Orders

`POST /api/orders` is unchanged for the app. Its response (and order details) may contain gift lines:

```json
{ "product": { "_id": "…", "name": "كيس حفاضات عينة" }, "quantity": 2, "price": 0, "isGift": true, "giftOffer": "…" }
```

Buying a gift-only item directly returns `400`.

### Ads: `GET /api/ads?giftOffers=1` and `GET /api/ads/popup?giftOffers=1`

Ads now have `template`: `"image"` (a picture, as before) or `"gift_offer"` (the app draws it).
A `gift_offer` ad comes with `giftOffer` filled with the offer object above; `image` is only a fallback.

App versions that draw gift offers must send `?giftOffers=1`. Without it (older apps), a gift-offer
ad is only returned when it has a fallback image, so it shows as a normal picture ad.
Ads whose offer isn't running are left out.

## Dashboard

All under `/api/dashboard`. Viewing needs `viewProducts`, changing needs `manageProducts`.

| Method | Path | What |
|---|---|---|
| GET | `/gift-offers?search=&status=` | List with `status`: running / scheduled / paused / ended / exhausted |
| GET | `/gift-offers/:id` | One offer |
| GET | `/gift-offers/:id/stats` | Orders with gift, customers, gifts given/left, pieces sold, sales |
| POST | `/gift-offers` | Create |
| PUT | `/gift-offers/:id` | Update |
| PATCH | `/gift-offers/:id/toggle-status` | Pause / run |
| DELETE | `/gift-offers/:id` | Soft delete (orders keep their gifts) |

Body (create / update):

```json
{
  "name": "هدية حفاضات ديسمبر",
  "sponsor": "الشركة الراعية",
  "title": "", "subtitle": "", "badgeText": "هدية مجانية",
  "products": ["<productId>", "<productId>"],
  "buyQuantity": 5,
  "giftProduct": "<gift-only productId>",
  "giftQuantity": 1,
  "maxGiftsPerOrder": null,
  "totalGiftLimit": 500,
  "startDate": "2026-12-20T00:00:00.000Z",
  "endDate": null,
  "isActive": true,
  "showOnProductCard": true,
  "notifyOnStart": true
}
```

Errors come back as `400` with an Arabic `message` (e.g. a product already in another running offer).

Products: `POST/PUT /products` accept `isGiftOnly`; `GET /products?isGiftOnly=true|false` filters.

Ads: `POST/PUT /ads` accept `template` (`image` | `gift_offer`) and `giftOffer` (offer id).
For `gift_offer` the image is optional.
