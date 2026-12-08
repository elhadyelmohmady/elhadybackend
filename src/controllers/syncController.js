import Product from '../models/Product.js';

const UPSERT_BATCH = 500;

/**
 * Bridge upsert from ERP (POST /api/sync/products)
 * Payload: { upserts: [{local_id, name, price, stock, visible}], hide: [local_id] }
 * Writes ONLY the ERP-owned fields (name/price/stock/visible) and NEVER touches
 * image/keywords/brand/company/categories/metadata/description (Mongo-owned).
 * Updates in place by local_id so order history (which references _id) stays intact.
 * The zod schema (validationSchemas.js) is strict and strips/rejects any other field.
 */
export const syncProducts = async (req, res) => {
    const { upserts = [], hide = [] } = req.body;

    const operations = upserts.map(product => ({
        updateOne: {
            filter: { local_id: product.local_id },
            update: {
                $set: {
                    name: product.name,
                    price: product.price,
                    stock: product.stock,
                    visible: product.visible !== false,
                    deleteFlag: 0   // الرفع = إعلان: بيفك الحذف الناعم بتاع الداشبورد — ERP هو مالك الظهور
                },
                $setOnInsert: { local_id: product.local_id }
            },
            upsert: true
        }
    }));

    let created = 0;
    let updated = 0;
    for (let i = 0; i < operations.length; i += UPSERT_BATCH) {
        const result = await Product.bulkWrite(operations.slice(i, i + UPSERT_BATCH), { ordered: false });
        created += result.upsertedCount || 0;
        updated += result.modifiedCount || 0;
    }

    let hidden = 0;
    if (hide.length > 0) {
        const hideResult = await Product.updateMany(
            { local_id: { $in: hide } },
            { $set: { visible: false } }
        );
        hidden = hideResult.modifiedCount || 0;
    }

    res.status(200).json({
        success: true,
        data: { pushed: upserts.length, created, updated, hidden }
    });
};
