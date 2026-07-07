#!/usr/bin/env node

import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';
import { createClient } from '@sanity/client';
import groq from 'groq';
import {
  listInputSchema,
  getInputSchema,
  upsertInputSchema,
  publishInputSchema,
  deleteInputSchema,
  type ListInput,
  type GetInput,
  type UpsertInput,
  type PublishInput,
  type DeleteInput,
} from './types.js';

const requiredEnv = [
  'SANITY_PROJECT_ID',
  'SANITY_DATASET',
  'SANITY_API_VERSION',
  'SANITY_API_TOKEN',
] as const;

const missing = requiredEnv.filter((key) => !process.env[key]);

if (missing.length > 0) {
  console.error(`Missing required Sanity env vars: ${missing.join(', ')}`);
  process.exit(1);
}

const projectId = process.env.SANITY_PROJECT_ID!;
const dataset = process.env.SANITY_DATASET!;
const apiVersion = process.env.SANITY_API_VERSION!;
const token = process.env.SANITY_API_TOKEN!;

const sanity = createClient({
  projectId,
  dataset,
  apiVersion,
  token,
  useCdn: false,
});

const server = new McpServer({
  name: 'sanity-blog',
  version: '0.1.0',
});

const baseFields = groq`{
  _id,
  title,
  "slug": slug.current,
  draft,
  publishedAt,
  excerpt,
  seoDescription,
  categories,
  tags,
  coverImage {
    "assetRef": asset->_id,
    alt,
    caption,
    "url": asset->url
  },
  content
}`;

type SanityDoc = {
  _id: string;
  title: string;
  slug?: string;
  draft?: boolean;
  publishedAt?: string;
  excerpt?: string;
  seoDescription?: string;
  categories?: string[];
  tags?: string[];
  coverImage?: {
    assetRef?: string;
    alt?: string;
    caption?: string;
    url?: string;
  } | null;
  content?: unknown;
};

type SanityMutationInput = {
  _id: string;
  _type: 'blogPost';
  title: string;
  slug: { current: string };
  draft: boolean;
  publishedAt: string;
  excerpt?: string | null;
  seoDescription?: string | null;
  categories: string[];
  tags: string[];
  content?: unknown;
  coverImage?: Record<string, unknown>;
};

function buildCoverImage(coverImage?: SanityDoc['coverImage']) {
  if (!coverImage?.assetRef) {
    return undefined;
  }

  return {
    _type: 'image',
    asset: { _type: 'reference', _ref: coverImage.assetRef },
    alt: coverImage.alt,
    caption: coverImage.caption,
  } satisfies Record<string, unknown>;
}

function buildPublishedMutation(doc: SanityDoc, slugFallback?: string) {
  const resolvedSlug = doc.slug ?? slugFallback;

  if (!resolvedSlug) {
    throw new Error('Document is missing a slug. Provide slug in request.');
  }

  const baseId = doc._id.startsWith('drafts.') ? doc._id.replace(/^drafts\./, '') : doc._id;

  const mutation: SanityMutationInput = {
    _id: baseId,
    _type: 'blogPost',
    title: doc.title,
    slug: { current: resolvedSlug },
    draft: false,
    publishedAt: doc.publishedAt ?? new Date().toISOString(),
    excerpt: doc.excerpt ?? null,
    seoDescription: doc.seoDescription ?? null,
    categories: doc.categories ?? [],
    tags: doc.tags ?? [],
    content: doc.content,
    coverImage: buildCoverImage(doc.coverImage),
  };

  const draftId = doc._id.startsWith('drafts.') ? doc._id : `drafts.${baseId}`;

  return { mutation, baseId, slug: resolvedSlug, draftId };
}

function buildUpsertDraftId(docId: string) {
  return docId.startsWith('drafts.') ? docId : `drafts.${docId}`;
}

async function fetchBySlug(slug: string) {
  return sanity.fetch<SanityDoc>(
    groq`*[_type == "blogPost" && slug.current == $slug][0]${baseFields}`,
    { slug },
  );
}

async function fetchById(id: string) {
  return sanity.fetch<SanityDoc>(
    groq`*[_type == "blogPost" && _id == $id][0]${baseFields}`,
    { id },
  );
}

function validateInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new Error(result.error.issues.map((issue) => issue.message).join('; '));
  }
  return result.data;
}

server.registerTool(
  'sanity_blog_list',
  {
    description: 'List blog posts stored in Sanity',
    inputSchema: listInputSchema,
  },
  async (input) => {
    const params = validateInput<ListInput>(listInputSchema, input);
    const filter =
      params.status === 'all'
        ? '*[_type == "blogPost"]'
        : params.status === 'draft'
          ? '*[_type == "blogPost" && draft == true]'
          : '*[_type == "blogPost" && (draft != true && !(_id in path("drafts.**")))]';

    const documents = await sanity.fetch<SanityDoc[]>(
      groq`${filter} | order(publishedAt desc)[0...$limit]${baseFields}`,
      { limit: params.limit },
    );

    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify({
            documents: documents.map((doc) => ({
              id: doc?._id ?? '',
              slug: doc?.slug ?? '',
              title: doc?.title ?? '',
              draft: Boolean(doc?.draft),
              publishedAt: doc?.publishedAt ?? null,
              categories: doc?.categories ?? [],
              tags: doc?.tags ?? [],
              coverImageUrl: doc?.coverImage?.url ?? null,
            })),
          }),
        },
      ],
    };
  },
);

server.registerTool(
  'sanity_blog_get',
  {
    description: 'Retrieve a blog post by ID or slug',
    inputSchema: getInputSchema,
  },
  async (input) => {
    const params = validateInput<GetInput>(getInputSchema, input);
    const doc = params.id ? await fetchById(params.id) : await fetchBySlug(params.slug!);

    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify({ document: doc ?? null }),
        },
      ],
    };
  },
);

server.registerTool(
  'sanity_blog_upsert',
  {
    description: 'Create or update a blog post',
    inputSchema: upsertInputSchema,
  },
  async (input) => {
    const params = validateInput<UpsertInput>(upsertInputSchema, input);
    const slug = params.slug
      ?? params.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    const docId = params.id ?? `blogPost.${slug}`;

    const mutation: Record<string, unknown> = {
      _type: 'blogPost',
      _id: docId,
      title: params.title,
      slug: { current: slug },
      publishedAt: params.publishedAt ?? new Date().toISOString(),
      draft: params.draft ?? false,
      excerpt: params.excerpt,
      seoDescription: params.seoDescription,
      categories: params.categories ?? [],
      tags: params.tags ?? [],
      content: params.content,
    };

    if (params.coverImage) {
      mutation.coverImage = {
        _type: 'image',
        asset: { _type: 'reference', _ref: params.coverImage.assetRef },
        alt: params.coverImage.alt,
        caption: params.coverImage.caption,
      };
    }

    await sanity.createOrReplace(mutation as any);

    // Remove draft counterpart to keep ID/slug canonical.
    await sanity.delete(buildUpsertDraftId(docId)).catch(() => undefined);

    const persisted = await fetchBySlug(slug);

    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify({
            id: persisted?._id ?? docId,
            slug,
          }),
        },
      ],
    };
  },
);

server.registerTool(
  'sanity_blog_publish',
  {
    description: 'Publish a blog post from draft state',
    inputSchema: publishInputSchema,
  },
  async (input) => {
    const params = validateInput<PublishInput>(publishInputSchema, input);
    const doc = params.id ? await fetchById(params.id) : await fetchBySlug(params.slug!);

    if (!doc) {
      throw new Error('Document not found');
    }

    if (!params.force) {
      throw new Error('Set force=true to publish programmatically (prevents accidental releases).');
    }

    const { mutation, baseId, slug, draftId } = buildPublishedMutation(doc, params.slug);

    await sanity.createOrReplace(mutation as any);

    await sanity.delete(draftId).catch(() => undefined);

    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify({ success: true, id: baseId, slug }),
        },
      ],
    };
  },
);

server.registerTool(
  'sanity_blog_delete',
  {
    description: 'Delete a blog post by ID or slug',
    inputSchema: deleteInputSchema,
  },
  async (input) => {
    const params = validateInput<DeleteInput>(deleteInputSchema, input);
    const doc = params.id ? await fetchById(params.id) : await fetchBySlug(params.slug!);

    if (!doc) {
      throw new Error('Document not found');
    }

    const baseId = doc._id.startsWith('drafts.') ? doc._id.replace(/^drafts\./, '') : doc._id;

    await sanity.delete(baseId).catch(() => undefined);
    await sanity.delete(`drafts.${baseId}`).catch(() => undefined);

    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify({ success: true, id: baseId }),
        },
      ],
    };
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
