import { z } from 'zod';

// ERP bridge sync — strict: only ERP-owned fields accepted, anything else rejected.
// NOTE (zod v4): z.record with one argument throws at build time — do not reintroduce.
export const productSyncSchema = z.object({
    body: z.object({
        upserts: z.array(z.strictObject({
            local_id: z.string().min(1),
            name: z.string().min(1),
            price: z.number().min(0),
            stock: z.number().int().min(0),
            visible: z.boolean().optional()
        })).max(5000).default([]),
        hide: z.array(z.string().min(1)).max(5000).default([])
    }).strict()
});

export const createOrderSchema = z.object({
    body: z.object({
        items: z.array(z.object({
            product: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid product ID'),
            quantity: z.number().int().min(1)
        })).min(1, 'Order must have at least one item'),
        paymentMethod: z.enum(['cash_on_delivery', 'deferred', 'credit', 'online', 'bank_transfer']).optional().default('cash_on_delivery')
    }).passthrough()
});

export const orderQuerySchema = z.object({
    query: z.object({
        page: z.string().regex(/^\d+$/).transform(Number).optional().default('1'),
        limit: z.string().regex(/^\d+$/).transform(Number).optional().default('10')
    })
});

export const productQuerySchema = z.object({
    query: z.object({
        q: z.string().optional(),
        category: z.string().optional(),
        brand: z.string().optional(),
        company: z.string().optional(),
        sort: z.enum(['price_asc', 'price_desc', 'most_ordered', 'name_asc', 'name_desc']).optional(),
        onSale: z.enum(['true', 'false']).optional(),
        page: z.string().regex(/^\d+$/).transform(Number).optional().default('1'),
        limit: z.string().regex(/^\d+$/).transform(Number).optional().default('10')
    })
});
