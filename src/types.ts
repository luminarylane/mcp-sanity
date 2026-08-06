import { z } from "zod";

export const listInputSchema = z.object({
  status: z.enum(["all", "draft", "published"]).default("all"),
  limit: z.number().int().positive().max(100).default(20),
});

export const getInputSchema = z
  .object({
    id: z.string().optional(),
    slug: z.string().optional(),
  })
  .refine((data) => Boolean(data.id) || Boolean(data.slug), {
    message: "Either id or slug must be provided",
  });

export const upsertInputSchema = z.object({
  id: z.string().optional(),
  title: z.string().min(1),
  slug: z
    .string()
    .min(1)
    .regex(
      /^[a-z0-9-]+$/,
      "slug must contain only lowercase letters, numbers, and hyphens",
    )
    .optional(),
  publishedAt: z.string().optional(),
  draft: z.boolean().optional(),
  excerpt: z.string().optional(),
  seoDescription: z.string().optional(),
  categories: z.array(z.string()).optional(),
  tags: z.array(z.string()).optional(),
  content: z.any().optional(),
  coverImage: z
    .object({
      assetRef: z.string().min(1),
      alt: z.string().optional(),
      caption: z.string().optional(),
    })
    .optional(),
});

export const uploadImageInputSchema = z.object({
  imageUrl: z.url().max(2_048),
  filename: z.string().min(1).max(255).optional(),
  title: z.string().max(200).optional(),
  description: z.string().max(500).optional(),
});

export const publishInputSchema = z
  .object({
    id: z.string().optional(),
    slug: z.string().optional(),
    force: z.boolean().optional(),
  })
  .refine((data) => Boolean(data.id) || Boolean(data.slug), {
    message: "Either id or slug must be provided",
  });

export const deleteInputSchema = z
  .object({
    id: z.string().optional(),
    slug: z.string().optional(),
  })
  .refine((data) => Boolean(data.id) || Boolean(data.slug), {
    message: "Either id or slug must be provided",
  });

export type ListInput = z.infer<typeof listInputSchema>;
export type GetInput = z.infer<typeof getInputSchema>;
export type UpsertInput = z.infer<typeof upsertInputSchema>;
export type UploadImageInput = z.infer<typeof uploadImageInputSchema>;
export type PublishInput = z.infer<typeof publishInputSchema>;
export type DeleteInput = z.infer<typeof deleteInputSchema>;
