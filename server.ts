import compression from 'compression';
import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getStorage } from 'firebase-admin/storage';
import fs from 'fs';
import path from 'path';
import { constants as zlibConstants } from 'zlib';
import { fileURLToPath } from 'url';
import {
  decryptVaultField,
  encryptVaultField,
  SlidingWindowRateLimiter,
} from './serverCrypto.ts';
import {
  buildMediaObjectPath,
  buildMediaPublicUrl,
  parseImageDataUrl,
  uploadMediaObject,
  type ParsedImage,
} from './serverMedia.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8')) as {
  projectId: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
};

// Verify Firebase ID tokens using projectId only (requires no IAM role)
const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

const FIRESTORE_DATABASE_ID = firebaseConfig.firestoreDatabaseId || '(default)';
const FIRESTORE_REST_BASE = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
  firebaseConfig.projectId
)}/databases/${encodeURIComponent(FIRESTORE_DATABASE_ID)}/documents`;

const ADMIN_EMAIL = 'suntisuk.changemaker@gmail.com';
const REAUTH_MAX_AGE_SECONDS = 300; // 5 minutes per FR-VAULT-06
const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

// Rate limiters per SRS: Vault reveal = 10/min, Board message = 20/min, Media upload = 20/min
const vaultRevealLimiter = new SlidingWindowRateLimiter(10, 60_000);
const boardMessageLimiter = new SlidingWindowRateLimiter(20, 60_000);
const mediaUploadLimiter = new SlidingWindowRateLimiter(20, 60_000);

interface VerifiedUser {
  uid: string;
  token: string;
  email?: string;
  emailVerified?: boolean;
  authTime?: number;
}

function isValidId(val: unknown): val is string {
  return typeof val === 'string' && VALID_ID_RE.test(val);
}

async function verifyBearerUser(req: express.Request): Promise<VerifiedUser | null> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  if (!token) return null;

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    return {
      uid: decoded.uid,
      token,
      email: decoded.email,
      emailVerified: Boolean(decoded.email_verified),
      authTime: typeof decoded.auth_time === 'number' ? decoded.auth_time : undefined,
    };
  } catch {
    return null;
  }
}

type FirestoreJsonValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { nullValue: null }
  | { arrayValue: { values?: FirestoreJsonValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreJsonValue> } };

function decodeFirestoreValue(val: FirestoreJsonValue | undefined): unknown {
  if (!val) return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return val.doubleValue;
  if ('booleanValue' in val) return val.booleanValue;
  if ('nullValue' in val) return null;
  if ('arrayValue' in val) {
    return (val.arrayValue.values || []).map((v) => decodeFirestoreValue(v));
  }
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue.fields || {})) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  return undefined;
}

function decodeFirestoreFields(
  fields?: Record<string, FirestoreJsonValue>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeFirestoreValue(v);
  }
  return out;
}

function encodeFirestoreValue(val: unknown): FirestoreJsonValue {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'string') return { stringValue: val };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val)
      ? { integerValue: String(val) }
      : { doubleValue: val };
  }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => encodeFirestoreValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FirestoreJsonValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = encodeFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function encodeFirestoreFields(
  data: Record<string, unknown>
): Record<string, FirestoreJsonValue> {
  const fields: Record<string, FirestoreJsonValue> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v !== undefined) {
      fields[k] = encodeFirestoreValue(v);
    }
  }
  return fields;
}

async function firestoreRestGetDoc(
  docPath: string,
  idToken: string
): Promise<{ exists: boolean; data?: Record<string, unknown>; status: number }> {
  const res = await fetch(`${FIRESTORE_REST_BASE}/${docPath}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });
  if (res.status === 404) {
    return { exists: false, status: 404 };
  }
  if (!res.ok) {
    return { exists: false, status: res.status };
  }
  const json = (await res.json()) as { fields?: Record<string, FirestoreJsonValue> };
  return {
    exists: true,
    data: decodeFirestoreFields(json.fields),
    status: res.status,
  };
}

async function firestoreRestCreateDoc(
  collectionPath: string,
  docId: string,
  data: Record<string, unknown>,
  idToken: string
): Promise<boolean> {
  const res = await fetch(
    `${FIRESTORE_REST_BASE}/${collectionPath}?documentId=${encodeURIComponent(docId)}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ fields: encodeFirestoreFields(data) }),
    }
  );
  return res.ok;
}

/**
 * Vault-eligible org roles (security_spec.md §6, SRS OD-02 revised Dec 2026):
 * same-org members with role member/editor/lead/admin. Editor has exactly
 * member-level Vault rights. Rejects guest, web_member and non-members.
 */
export function isVaultEligibleOrgRole(role: unknown): boolean {
  return role === 'member' || role === 'editor' || role === 'lead' || role === 'admin';
}

async function checkOrgStaffEligibility(
  user: VerifiedUser,
  orgId: string
): Promise<{ eligible: boolean; isPlatformAdmin: boolean }> {
  if (user.email?.toLowerCase() === ADMIN_EMAIL && user.emailVerified === true) {
    return { eligible: true, isPlatformAdmin: true };
  }

  const emptyDoc: { exists: boolean; data?: Record<string, unknown>; status: number } = {
    exists: false,
    status: 500,
  };

  const [adminDoc, globalRoleDoc, memberDoc] = await Promise.all([
    firestoreRestGetDoc(`admins/${encodeURIComponent(user.uid)}`, user.token).catch(() => emptyDoc),
    firestoreRestGetDoc(`org_roles/${encodeURIComponent(user.uid)}`, user.token).catch(() => emptyDoc),
    firestoreRestGetDoc(
      `organizations/${encodeURIComponent(orgId)}/members/${encodeURIComponent(user.uid)}`,
      user.token
    ).catch(() => emptyDoc),
  ]);

  if (adminDoc.exists || globalRoleDoc.data?.role === 'admin') {
    return { eligible: true, isPlatformAdmin: true };
  }

  const memberRole = memberDoc.data?.role;
  const eligible = memberDoc.exists && isVaultEligibleOrgRole(memberRole);

  return { eligible, isPlatformAdmin: false };
}

async function resolveActorName(user: VerifiedUser): Promise<string> {
  const pub = await firestoreRestGetDoc(
    `users_public/${encodeURIComponent(user.uid)}`,
    user.token
  ).catch(() => ({ exists: false, data: undefined }));
  const raw =
    (typeof pub.data?.displayName === 'string' && pub.data.displayName.trim()) ||
    user.email ||
    user.uid;
  return raw.slice(0, 100);
}

async function writeServerVaultAuditLog(params: {
  user: VerifiedUser;
  orgId: string;
  action: 'reveal' | 'copy' | 'access_denied';
  result: 'success' | 'denied';
  itemId?: string;
  folderId?: string;
  itemTitle?: string;
  detail?: string;
}): Promise<string | null> {
  const logId = `vlog_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const actorName = await resolveActorName(params.user);
  const payload: Record<string, unknown> = {
    id: logId,
    orgId: params.orgId,
    actorUid: params.user.uid,
    actorName,
    action: params.action,
    result: params.result,
    createdAt: new Date().toISOString(),
  };
  if (params.itemId) payload.itemId = params.itemId;
  if (params.folderId) payload.folderId = params.folderId;
  if (params.itemTitle) payload.itemTitle = params.itemTitle.slice(0, 120);
  if (params.detail) payload.detail = params.detail.slice(0, 300);

  const ok = await firestoreRestCreateDoc(
    'vault_audit_logs',
    logId,
    payload,
    params.user.token
  ).catch(() => false);

  return ok ? logId : null;
}

function setNoStoreHeaders(res: express.Response): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
}

// --- SEO: canonical base, head injection, robots/sitemap -----------------
export const CANONICAL_BASE = 'https://change-makers.ai.studio';

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function absoluteUrl(url: string | undefined | null): string {
  const value = (url || '').trim();
  if (!value) return '';
  if (/^https?:\/\//i.test(value)) return value;
  return value.startsWith('/') ? `${CANONICAL_BASE}${value}` : `${CANONICAL_BASE}/${value}`;
}

function truncateSeoText(value: string, max = 160): string {
  const clean = value.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trim()}…` : clean;
}

function stripMarkdownLite(value: string): string {
  return value
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~-]{1,3}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function toIsoDateTime(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? undefined : new Date(ms).toISOString();
}

function setMetaTag(html: string, attr: 'name' | 'property', key: string, content: string): string {
  const tag = `<meta ${attr}="${key}" content="${escapeHtml(content)}" />`;
  const re = new RegExp(`<meta[^>]*${attr}="${key}"[^>]*>`, 'i');
  if (re.test(html)) return html.replace(re, tag);
  return html.replace('</head>', `    ${tag}\n  </head>`);
}

function setCanonicalTag(html: string, href: string): string {
  const tag = `<link rel="canonical" href="${escapeHtml(href)}" />`;
  const re = /<link[^>]*rel="canonical"[^>]*>/i;
  if (re.test(html)) return html.replace(re, tag);
  return html.replace('</head>', `    ${tag}\n  </head>`);
}

function setTitleTag(html: string, title: string): string {
  const tag = `<title>${escapeHtml(title)}</title>`;
  if (/<title>.*?<\/title>/i.test(html)) return html.replace(/<title>.*?<\/title>/is, tag);
  return html.replace('</head>', `    ${tag}\n  </head>`);
}

function injectJsonLd(html: string, data: Record<string, unknown>): string {
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  return html.replace('</head>', `    <script type="application/ld+json">${json}</script>\n  </head>`);
}

function applyCommonSeo(
  html: string,
  opts: { title: string; description: string; url: string; image?: string; type?: string },
): string {
  let out = setTitleTag(html, opts.title);
  out = setMetaTag(out, 'name', 'description', opts.description);
  out = setMetaTag(out, 'property', 'og:title', opts.title);
  out = setMetaTag(out, 'property', 'og:description', opts.description);
  out = setMetaTag(out, 'property', 'og:url', opts.url);
  out = setMetaTag(out, 'property', 'og:type', opts.type || 'website');
  out = setMetaTag(out, 'name', 'twitter:title', opts.title);
  out = setMetaTag(out, 'name', 'twitter:description', opts.description);
  if (opts.image) {
    out = setMetaTag(out, 'property', 'og:image', opts.image);
    out = setMetaTag(out, 'name', 'twitter:image', opts.image);
  }
  out = setCanonicalTag(out, opts.url);
  return out;
}

export interface SeoPostLike {
  title: string;
  subtitle?: string;
  slug?: string;
  coverImage?: string;
  publishedAt?: string;
  updatedAt?: string;
  createdAt?: string;
  authorName?: string;
  publisherName?: string;
}

export function buildArticleHead(html: string, post: SeoPostLike): string {
  const url = `${CANONICAL_BASE}/news/${encodeURIComponent(post.slug || '')}`;
  const description = truncateSeoText(post.subtitle || post.title);
  const image = absoluteUrl(post.coverImage);
  let out = applyCommonSeo(html, {
    title: `${post.title} · Change makers`,
    description,
    url,
    image: image || undefined,
    type: 'article',
  });
  const published = toIsoDateTime(post.publishedAt || post.createdAt);
  const modified = toIsoDateTime(post.updatedAt);
  if (published) out = setMetaTag(out, 'property', 'article:published_time', published);
  if (modified) out = setMetaTag(out, 'property', 'article:modified_time', modified);
  out = injectJsonLd(out, {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: post.title,
    description,
    ...(image ? { image: [image] } : {}),
    ...(published ? { datePublished: published } : {}),
    ...(modified ? { dateModified: modified } : {}),
    ...(post.authorName ? { author: { '@type': 'Person', name: post.authorName } } : {}),
    publisher: {
      '@type': 'Organization',
      name: post.publisherName || 'Change makers',
      url: `${CANONICAL_BASE}/`,
    },
    mainEntityOfPage: url,
    inLanguage: 'th',
  });
  return out;
}

export interface SeoEventLike {
  id: string;
  title: string;
  description?: string;
  coverImage?: string;
  startAt?: string;
  endAt?: string;
  venueName?: string;
  venueAddress?: string;
  feeTHB?: number;
  capacity?: number;
  activeCount?: number;
  status?: string;
  updatedAt?: string;
  createdAt?: string;
}

export function buildEventHead(html: string, event: SeoEventLike): string {
  const url = `${CANONICAL_BASE}/events/${encodeURIComponent(event.id)}`;
  const description = truncateSeoText(stripMarkdownLite(event.description || event.title));
  const image = absoluteUrl(event.coverImage);
  let out = applyCommonSeo(html, {
    title: `${event.title} · Change makers`,
    description,
    url,
    image: image || undefined,
    type: 'website',
  });
  const startDate = toIsoDateTime(event.startAt);
  const endDate = toIsoDateTime(event.endAt);
  out = injectJsonLd(out, {
    '@context': 'https://schema.org',
    '@type': 'Event',
    name: event.title,
    description,
    url,
    ...(image ? { image: [image] } : {}),
    ...(startDate ? { startDate } : {}),
    ...(endDate ? { endDate } : {}),
    eventStatus:
      event.status === 'cancelled'
        ? 'https://schema.org/EventCancelled'
        : 'https://schema.org/EventScheduled',
    ...(event.venueName || event.venueAddress
      ? {
          location: {
            '@type': 'Place',
            ...(event.venueName ? { name: event.venueName } : {}),
            ...(event.venueAddress
              ? { address: event.venueAddress }
              : {}),
          },
        }
      : {}),
    organizer: { '@type': 'Organization', name: 'Change makers', url: `${CANONICAL_BASE}/` },
    offers: {
      '@type': 'Offer',
      url,
      priceCurrency: 'THB',
      price: String(typeof event.feeTHB === 'number' ? event.feeTHB : 0),
      availability:
        event.capacity && event.activeCount !== undefined && event.activeCount >= event.capacity
          ? 'https://schema.org/SoldOut'
          : 'https://schema.org/InStock',
    },
    inLanguage: 'th',
  });
  return out;
}

export function buildNoindexHead(html: string): string {
  if (/name="robots"/i.test(html)) return html;
  return html.replace(
    '</head>',
    '    <meta name="robots" content="noindex, nofollow" />\n  </head>',
  );
}

export type SeoRoute =
  | { type: 'post'; slug: string }
  | { type: 'event'; id: string }
  | { type: 'pass' }
  | { type: 'private' }
  | { type: 'default' };

export function parseSeoRoute(pathname: string): SeoRoute {
  const lower = pathname.toLowerCase();
  if (
    lower === '/hub' ||
    lower.startsWith('/hub/') ||
    lower === '/vault' ||
    lower.startsWith('/vault/') ||
    lower === '/my-events' ||
    lower.startsWith('/my-events/') ||
    lower === '/events/mine' ||
    lower.startsWith('/join/')
  ) {
    return { type: 'private' };
  }
  const passMatch = pathname.match(/^\/events\/([^/]+)\/pass\/?$/i);
  if (passMatch) return { type: 'pass' };
  const eventMatch = pathname.match(/^\/events\/([^/]+)\/?$/i);
  if (eventMatch) {
    try {
      return { type: 'event', id: decodeURIComponent(eventMatch[1]) };
    } catch {
      return { type: 'event', id: eventMatch[1] };
    }
  }
  const postMatch = pathname.match(/^\/news\/([^/]+)\/?$/i);
  if (postMatch) {
    try {
      return { type: 'post', slug: decodeURIComponent(postMatch[1]) };
    } catch {
      return { type: 'post', slug: postMatch[1] };
    }
  }
  return { type: 'default' };
}

export interface SitemapEntry {
  loc: string;
  lastmod?: string;
}

export function buildSitemapXml(entries: SitemapEntry[]): string {
  const urls = entries
    .map((e) => {
      const lastmod = toIsoDateTime(e.lastmod);
      return `  <url>\n    <loc>${escapeHtml(e.loc)}</loc>${lastmod ? `\n    <lastmod>${lastmod}</lastmod>` : ''}\n  </url>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export function buildRobotsTxt(): string {
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/',
    'Disallow: /hub',
    'Disallow: /vault',
    'Disallow: /my-events',
    'Disallow: /join/',
    '',
    `Sitemap: ${CANONICAL_BASE}/sitemap.xml`,
    '',
  ].join('\n');
}

async function firestorePublicQuery(
  collectionId: string,
  filters: Array<[string, string]>,
  limit = 500,
): Promise<Record<string, unknown>[]> {
  try {
    const fieldFilters = filters.map(([field, value]) => ({
      fieldFilter: {
        field: { fieldPath: field },
        op: 'EQUAL',
        value: { stringValue: value },
      },
    }));
    const where =
      fieldFilters.length === 1
        ? fieldFilters[0]
        : { compositeFilter: { op: 'AND', filters: fieldFilters } };
    const res = await fetch(`${FIRESTORE_REST_BASE}:runQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(5000),
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId }],
          where,
          limit: String(limit),
        },
      }),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as Array<{
      document?: { fields?: Record<string, FirestoreJsonValue> };
    }>;
    return (Array.isArray(json) ? json : [])
      .map((item) => decodeFirestoreFields(item.document?.fields))
      .filter((doc) => Object.keys(doc).length > 0);
  } catch {
    return [];
  }
}

async function firestorePublicGetDoc(
  docPath: string,
): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(`${FIRESTORE_REST_BASE}/${docPath}`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { fields?: Record<string, FirestoreJsonValue> };
    const data = decodeFirestoreFields(json.fields);
    return Object.keys(data).length > 0 ? data : null;
  } catch {
    return null;
  }
}

function isPublicLiveDoc(doc: Record<string, unknown>): boolean {
  return doc.flowStage === 'public' && !doc.deletedAt;
}

async function fetchPublicPost(slugOrId: string): Promise<SeoPostLike | null> {
  const bySlug = await firestorePublicQuery('posts', [['flowStage', 'public'], ['slug', slugOrId]], 1);
  let doc = bySlug.find(isPublicLiveDoc);
  if (!doc && isValidId(slugOrId)) {
    const byId = await firestorePublicGetDoc(`posts/${encodeURIComponent(slugOrId)}`);
    if (byId && isPublicLiveDoc(byId)) doc = byId;
  }
  if (!doc) return null;
  return {
    title: typeof doc.title === 'string' ? doc.title : '',
    subtitle: typeof doc.subtitle === 'string' ? doc.subtitle : undefined,
    slug: typeof doc.slug === 'string' && doc.slug ? doc.slug : slugOrId,
    coverImage: typeof doc.coverImage === 'string' ? doc.coverImage : undefined,
    publishedAt: typeof doc.publishedAt === 'string' ? doc.publishedAt : undefined,
    updatedAt: typeof doc.updatedAt === 'string' ? doc.updatedAt : undefined,
    createdAt: typeof doc.createdAt === 'string' ? doc.createdAt : undefined,
    authorName: typeof doc.authorName === 'string' ? doc.authorName : undefined,
    publisherName: typeof doc.publisherName === 'string' ? doc.publisherName : undefined,
  };
}

async function fetchPublicEvent(id: string): Promise<SeoEventLike | null> {
  if (!isValidId(id)) return null;
  const doc = await firestorePublicGetDoc(`events/${encodeURIComponent(id)}`);
  if (!doc || doc.flowStage !== 'public') return null;
  return {
    id,
    title: typeof doc.title === 'string' ? doc.title : '',
    description: typeof doc.description === 'string' ? doc.description : undefined,
    coverImage: typeof doc.coverImage === 'string' ? doc.coverImage : undefined,
    startAt: typeof doc.startAt === 'string' ? doc.startAt : undefined,
    endAt: typeof doc.endAt === 'string' ? doc.endAt : undefined,
    venueName: typeof doc.venueName === 'string' ? doc.venueName : undefined,
    venueAddress: typeof doc.venueAddress === 'string' ? doc.venueAddress : undefined,
    feeTHB: typeof doc.feeTHB === 'number' ? doc.feeTHB : undefined,
    capacity: typeof doc.capacity === 'number' ? doc.capacity : undefined,
    activeCount: typeof doc.activeCount === 'number' ? doc.activeCount : undefined,
    status: typeof doc.status === 'string' ? doc.status : undefined,
    updatedAt: typeof doc.updatedAt === 'string' ? doc.updatedAt : undefined,
    createdAt: typeof doc.createdAt === 'string' ? doc.createdAt : undefined,
  };
}

let sitemapCache: { at: number; entries: SitemapEntry[] } | null = null;

async function fetchSitemapEntries(): Promise<SitemapEntry[]> {
  if (sitemapCache && Date.now() - sitemapCache.at < 5 * 60_000) {
    return sitemapCache.entries;
  }
  const entries: SitemapEntry[] = [
    { loc: `${CANONICAL_BASE}/` },
    { loc: `${CANONICAL_BASE}/news` },
    { loc: `${CANONICAL_BASE}/events` },
  ];
  const [posts, events] = await Promise.all([
    firestorePublicQuery('posts', [['flowStage', 'public']], 500),
    firestorePublicQuery('events', [['flowStage', 'public']], 500),
  ]);
  for (const post of posts) {
    if (post.deletedAt || typeof post.slug !== 'string' || !post.slug) continue;
    entries.push({
      loc: `${CANONICAL_BASE}/news/${encodeURIComponent(post.slug)}`,
      lastmod:
        (typeof post.updatedAt === 'string' ? post.updatedAt : undefined) ||
        (typeof post.publishedAt === 'string' ? post.publishedAt : undefined) ||
        (typeof post.createdAt === 'string' ? post.createdAt : undefined),
    });
  }
  for (const event of events) {
    if (typeof event.id !== 'string' || !event.id || event.status === 'cancelled') continue;
    entries.push({
      loc: `${CANONICAL_BASE}/events/${encodeURIComponent(event.id)}`,
      lastmod:
        (typeof event.updatedAt === 'string' ? event.updatedAt : undefined) ||
        (typeof event.createdAt === 'string' ? event.createdAt : undefined),
    });
  }
  sitemapCache = { at: Date.now(), entries };
  return entries;
}

export interface MediaUploadResult {
  path: string;
  url: string;
}

export interface CreateAppOptions {
  skipFrontend?: boolean;
  verifyUserOverride?: (req: express.Request) => Promise<VerifiedUser | null>;
  isOrgStaffOverride?: (uid: string, orgId: string) => Promise<boolean>;
  mediaUploadOverride?: (params: {
    orgId: string;
    parsed: ParsedImage;
  }) => Promise<MediaUploadResult>;
}

async function uploadMediaToBucket(
  orgId: string,
  parsed: ParsedImage
): Promise<MediaUploadResult> {
  const bucketName = firebaseConfig.storageBucket;
  if (!bucketName) {
    throw new Error('Firebase Storage bucket is not configured');
  }
  const objectPath = buildMediaObjectPath(orgId, parsed.ext);
  const bucket = getStorage(adminApp).bucket(bucketName);
  await uploadMediaObject(bucket, objectPath, parsed);
  return { path: objectPath, url: buildMediaPublicUrl(bucketName, objectPath) };
}

export async function createExpressApp(options: CreateAppOptions = {}): Promise<express.Express> {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(compression({ level: 6, brotli: { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 6 } } }));
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    if (process.env.NODE_ENV === 'production' || req.secure) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' https://apis.google.com https://www.gstatic.com https://accounts.google.com",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' data: https://fonts.gstatic.com",
        "img-src 'self' data: blob: https:",
        "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com wss://*.firebaseio.com",
        "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com",
        "frame-ancestors 'self' https://aistudio.google.com https://makersuite.google.com",
        "object-src 'none'",
        "base-uri 'self'",
      ].join('; ')
    );
    next();
  });
  app.use(express.json({ limit: '2mb' }));

  const authenticate = options.verifyUserOverride || verifyBearerUser;

  // Media: server-mediated image upload. The browser never writes to Storage;
  // Storage Rules stay read-only for clients (see storage.rules).
  app.post('/api/media/upload', async (req, res) => {
    const user = await authenticate(req);
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const { orgId, dataUrl } = (req.body || {}) as { orgId?: string; dataUrl?: string };
    if (!isValidId(orgId)) {
      res.status(400).json({ error: 'Valid orgId is required' });
      return;
    }

    let parsed: ParsedImage;
    try {
      parsed = parseImageDataUrl(dataUrl);
    } catch (err) {
      res.status(400).json({
        error: 'INVALID_IMAGE',
        message: err instanceof Error ? err.message : 'รูปภาพไม่ถูกต้อง',
      });
      return;
    }

    const limitResult = mediaUploadLimiter.consume(user.uid);
    res.setHeader('X-RateLimit-Remaining', String(limitResult.remaining));
    if (!limitResult.allowed) {
      res.setHeader('Retry-After', String(limitResult.retryAfterSec));
      res.status(429).json({
        error: 'RATE_LIMITED',
        retryAfterSec: limitResult.retryAfterSec,
        message: `อัปโหลดรูปเกิน 20 ครั้งต่อนาที กรุณารอ ${limitResult.retryAfterSec} วินาที`,
      });
      return;
    }

    const isStaff = options.isOrgStaffOverride
      ? await options.isOrgStaffOverride(user.uid, orgId)
      : (await checkOrgStaffEligibility(user, orgId)).eligible;
    if (!isStaff) {
      res.status(403).json({
        error: 'FORBIDDEN',
        message: 'ไม่มีสิทธิ์อัปโหลดสื่อของกลุ่มนี้',
      });
      return;
    }

    try {
      const uploaded = options.mediaUploadOverride
        ? await options.mediaUploadOverride({ orgId, parsed })
        : await uploadMediaToBucket(orgId, parsed);
      res.json({ ok: true, path: uploaded.path, url: uploaded.url });
    } catch {
      res.status(503).json({
        error: 'UPLOAD_FAILED',
        message: 'ไม่สามารถอัปโหลดรูปได้ กรุณาลองใหม่หรือติดต่อผู้ดูแลระบบ',
      });
    }
  });

  // Personal avatar upload: any signed-in user (no org membership needed).
  // Stored under media/avatars_{uid}/... so profile photos never need org staff rights.
  app.post('/api/media/avatar', async (req, res) => {
    const user = await authenticate(req);
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const { dataUrl } = (req.body || {}) as { dataUrl?: string };
    let parsed: ParsedImage;
    try {
      parsed = parseImageDataUrl(dataUrl);
    } catch (err) {
      res.status(400).json({
        error: 'INVALID_IMAGE',
        message: err instanceof Error ? err.message : 'รูปภาพไม่ถูกต้อง',
      });
      return;
    }

    const limitResult = mediaUploadLimiter.consume(user.uid);
    res.setHeader('X-RateLimit-Remaining', String(limitResult.remaining));
    if (!limitResult.allowed) {
      res.setHeader('Retry-After', String(limitResult.retryAfterSec));
      res.status(429).json({
        error: 'RATE_LIMITED',
        retryAfterSec: limitResult.retryAfterSec,
        message: `อัปโหลดรูปเกิน 20 ครั้งต่อนาที กรุณารอ ${limitResult.retryAfterSec} วินาที`,
      });
      return;
    }

    try {
      if (options.mediaUploadOverride) {
        const uploaded = await options.mediaUploadOverride({
          orgId: `avatars_${user.uid}`,
          parsed,
        });
        res.json({ ok: true, path: uploaded.path, url: uploaded.url });
        return;
      }
      const bucketName = firebaseConfig.storageBucket;
      if (!bucketName) throw new Error('Firebase Storage bucket is not configured');
      const objectPath = buildMediaObjectPath(`avatars_${user.uid}`, parsed.ext);
      const bucket = getStorage(adminApp).bucket(bucketName);
      await uploadMediaObject(bucket, objectPath, parsed);
      res.json({ ok: true, path: objectPath, url: buildMediaPublicUrl(bucketName, objectPath) });
    } catch {
      res.status(503).json({
        error: 'UPLOAD_FAILED',
        message: 'ไม่สามารถอัปโหลดรูปโปรไฟล์ได้ กรุณาลองใหม่หรือติดต่อผู้ดูแลระบบ',
      });
    }
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      backend: 'firebase',
      configured: Boolean(firebaseConfig.projectId),
    });
  });

  // Vault: Per-org AES-256-GCM encryption (requires Vault-eligible org membership)
  app.post('/api/vault/encrypt', async (req, res) => {
    setNoStoreHeaders(res);
    const user = await authenticate(req);
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const { orgId, password, note, keyVersion } = req.body as {
      orgId?: string;
      password?: string;
      note?: string;
      keyVersion?: number;
    };

    if (!isValidId(orgId)) {
      res.status(400).json({ error: 'Valid orgId is required' });
      return;
    }
    if (typeof password !== 'string' || password.length > 1000) {
      res.status(400).json({ error: 'Password must be 1-1000 characters' });
      return;
    }
    if (note !== undefined && (typeof note !== 'string' || note.length > 1000)) {
      res.status(400).json({ error: 'Note must not exceed 1000 characters' });
      return;
    }
    const hasNote = typeof note === 'string' && note.length > 0;
    if (password.length < 1 && !hasNote) {
      res.status(400).json({ error: 'Password must be 1-1000 characters' });
      return;
    }

    const eligibility = await checkOrgStaffEligibility(user, orgId);
    if (!eligibility.eligible) {
      res.status(403).json({
        error: 'FORBIDDEN',
        message: 'ไม่มีสิทธิ์ใช้งานคลังรหัสผ่านของกลุ่มนี้',
      });
      return;
    }

    const version =
      typeof keyVersion === 'number' && Number.isInteger(keyVersion) && keyVersion >= 1
        ? keyVersion
        : 1;

    try {
      // Password may be omitted when only the note changes: the existing
      // encrypted password stays untouched on the client side.
      const pwEnc =
        password.length > 0 ? encryptVaultField(password, orgId, version) : undefined;
      const noteEnc = hasNote ? encryptVaultField(note as string, orgId, version) : undefined;

      res.json({
        keyVersion: version,
        ...(pwEnc ? { encryptedPassword: pwEnc.ciphertext, iv: pwEnc.iv } : {}),
        ...(noteEnc ? { encryptedNote: noteEnc.ciphertext, noteIv: noteEnc.iv } : {}),
      });
    } catch {
      res.status(500).json({ error: 'Encryption failed' });
    }
  });

  // Vault: Reveal/Copy secret (Server-verified membership/folder ACL, Re-auth <= 5 min, 10/min rate limit, server-side fail-closed audit)
  app.post('/api/vault/reveal', async (req, res) => {
    setNoStoreHeaders(res);
    const user = await authenticate(req);
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const { orgId, itemId, action } = req.body as {
      orgId?: string;
      itemId?: string;
      action?: string;
    };

    if (!isValidId(orgId) || !isValidId(itemId)) {
      res.status(400).json({ error: 'Valid orgId and itemId are required' });
      return;
    }

    const auditAction: 'reveal' | 'copy' = action === 'copy' ? 'copy' : 'reveal';

    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof user.authTime !== 'number' || nowSec - user.authTime > REAUTH_MAX_AGE_SECONDS) {
      res.status(403).json({
        error: 'REAUTH_REQUIRED',
        message: 'กรุณายืนยันตัวตนซ้ำก่อนเปิดดูรหัสผ่าน (เซสชันเกิน 5 นาที)',
      });
      return;
    }

    const limitResult = vaultRevealLimiter.consume(user.uid);
    res.setHeader('X-RateLimit-Remaining', String(limitResult.remaining));
    if (!limitResult.allowed) {
      res.setHeader('Retry-After', String(limitResult.retryAfterSec));
      await writeServerVaultAuditLog({
        user,
        orgId,
        itemId,
        action: 'access_denied',
        result: 'denied',
        detail: 'Rate limit exceeded (10 reveals/min)',
      }).catch(() => undefined);

      res.status(429).json({
        error: 'RATE_LIMITED',
        retryAfterSec: limitResult.retryAfterSec,
        message: `เปิดดูรหัสผ่านเกิน 10 ครั้งต่อนาที กรุณารอ ${limitResult.retryAfterSec} วินาที`,
      });
      return;
    }

    // 1) Server-side Org Vault Eligibility check (rejects web_member and non-members)
    const eligibility = await checkOrgStaffEligibility(user, orgId);
    if (!eligibility.eligible) {
      await writeServerVaultAuditLog({
        user,
        orgId,
        itemId,
        action: 'access_denied',
        result: 'denied',
        detail: 'Caller is not a Vault-eligible member of this organization',
      }).catch(() => undefined);

      res.status(403).json({
        error: 'FORBIDDEN',
        message: 'ไม่มีสิทธิ์เข้าถึงคลังรหัสผ่านของกลุ่มนี้',
      });
      return;
    }

    // 2) Load vault_items/{itemId} from Firestore as verified caller
    const itemRes = await firestoreRestGetDoc(
      `vault_items/${encodeURIComponent(itemId)}`,
      user.token
    );
    if (!itemRes.exists || !itemRes.data) {
      if (itemRes.status === 403) {
        await writeServerVaultAuditLog({
          user,
          orgId,
          itemId,
          action: 'access_denied',
          result: 'denied',
          detail: 'Folder/item read denied by security policy',
        }).catch(() => undefined);
        res.status(403).json({ error: 'FORBIDDEN', message: 'ไม่มีสิทธิ์เข้าถึงรายการนี้' });
        return;
      }
      res.status(404).json({ error: 'NOT_FOUND', message: 'ไม่พบรายการใน Vault' });
      return;
    }

    const itemData = itemRes.data;
    if (itemData.orgId !== orgId || !isValidId(itemData.folderId) || itemData.deletedAt) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'รายการนี้ไม่สามารถเข้าถึงได้' });
      return;
    }

    const folderId = itemData.folderId;
    const itemTitle = typeof itemData.title === 'string' ? itemData.title : '';

    // 3) Load vault_folders/{folderId} and enforce folder ACL on server
    const folderRes = await firestoreRestGetDoc(
      `vault_folders/${encodeURIComponent(folderId)}`,
      user.token
    );
    if (!folderRes.exists || !folderRes.data || folderRes.data.orgId !== orgId) {
      await writeServerVaultAuditLog({
        user,
        orgId,
        itemId,
        folderId,
        itemTitle,
        action: 'access_denied',
        result: 'denied',
        detail: 'Vault folder missing or denied',
      }).catch(() => undefined);
      res.status(403).json({ error: 'FORBIDDEN', message: 'ไม่มีสิทธิ์เข้าถึงโฟลเดอร์นี้' });
      return;
    }

    const folderData = folderRes.data;
    const isFolderOwner = folderData.ownerUid === user.uid;
    const sharedWithUids = Array.isArray(folderData.sharedWithUids)
      ? folderData.sharedWithUids
      : [];
    const isSharedTeamMember =
      folderData.type === 'team' && sharedWithUids.includes(user.uid);

    if (!isFolderOwner && !isSharedTeamMember) {
      await writeServerVaultAuditLog({
        user,
        orgId,
        itemId,
        folderId,
        itemTitle,
        action: 'access_denied',
        result: 'denied',
        detail: 'Caller is not owner or shared member of Vault folder',
      }).catch(() => undefined);
      res.status(403).json({ error: 'FORBIDDEN', message: 'คุณไม่มีสิทธิ์เข้าถึงโฟลเดอร์นี้' });
      return;
    }

    // 4) Load ciphertext directly from vault_secrets/{itemId} on server (never trust client ciphertext)
    const secretRes = await firestoreRestGetDoc(
      `vault_secrets/${encodeURIComponent(itemId)}`,
      user.token
    );
    if (!secretRes.exists || !secretRes.data) {
      res.status(secretRes.status === 403 ? 403 : 404).json({
        error: secretRes.status === 403 ? 'FORBIDDEN' : 'SECRET_NOT_FOUND',
        message: 'ไม่พบข้อมูลรหัสผ่านที่เข้ารหัสของรายการนี้',
      });
      return;
    }

    const secretData = secretRes.data;
    if (
      secretData.orgId !== orgId ||
      secretData.folderId !== folderId ||
      typeof secretData.encryptedPassword !== 'string' ||
      typeof secretData.iv !== 'string'
    ) {
      res.status(400).json({ error: 'INVALID_SECRET_PAYLOAD' });
      return;
    }

    // 5) Server-side Fail-Closed Audit Log BEFORE decrypting
    const auditLogId = await writeServerVaultAuditLog({
      user,
      orgId,
      itemId,
      folderId,
      itemTitle,
      action: auditAction,
      result: 'success',
    });

    if (!auditLogId) {
      res.status(500).json({
        error: 'AUDIT_LOG_FAILED',
        message: 'ไม่สามารถบันทึก Audit Log ได้ จึงระงับการเปิดดูรหัสผ่าน (Fail-Closed)',
      });
      return;
    }

    const version =
      typeof secretData.keyVersion === 'number' &&
      Number.isInteger(secretData.keyVersion) &&
      secretData.keyVersion >= 1
        ? secretData.keyVersion
        : 1;

    try {
      const password = decryptVaultField(
        secretData.encryptedPassword,
        secretData.iv,
        orgId,
        version
      );
      const note =
        typeof secretData.encryptedNote === 'string' &&
        typeof secretData.noteIv === 'string'
          ? decryptVaultField(
              secretData.encryptedNote,
              secretData.noteIv,
              orgId,
              version
            )
          : undefined;

      res.json({
        itemId,
        auditLogId,
        password,
        ...(note !== undefined ? { note } : {}),
        remainingInWindow: limitResult.remaining,
      });
    } catch {
      res.status(400).json({ error: 'DECRYPT_FAILED' });
    }
  });

  // CMS Board: Message rate limiter (20 messages / min / user per FR-BOARD-15)
  app.post('/api/rate-limit/board-message', async (req, res) => {
    const user = await authenticate(req);
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const result = boardMessageLimiter.consume(user.uid);
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
      res.status(429).json({
        error: 'RATE_LIMITED',
        retryAfterSec: result.retryAfterSec,
        message: `ส่งข้อความเกิน 20 ข้อความต่อนาที กรุณารอ ${result.retryAfterSec} วินาที`,
      });
      return;
    }
    res.json({ ok: true, remaining: result.remaining });
  });

  // SEO crawl files: real text/xml responses, never the SPA HTML fallback.
  app.get('/robots.txt', (_req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(buildRobotsTxt());
  });

  app.get('/sitemap.xml', async (_req, res) => {
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    try {
      res.send(buildSitemapXml(await fetchSitemapEntries()));
    } catch {
      res.send(
        buildSitemapXml([
          { loc: `${CANONICAL_BASE}/` },
          { loc: `${CANONICAL_BASE}/news` },
          { loc: `${CANONICAL_BASE}/events` },
        ]),
      );
    }
  });

  // Unknown /api routes must return 404 JSON rather than falling through to SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  if (!options.skipFrontend) {
    if (process.env.NODE_ENV !== 'production') {
      app.get('/@vite/client', (_req, res) => {
        res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`);
      });

      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: false,
          ws: false,
        },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distPath = path.resolve(__dirname, 'dist');
      const indexHtmlPath = path.join(distPath, 'index.html');
      const indexHtml = fs.readFileSync(indexHtmlPath, 'utf8');
      app.use(
        '/assets',
        express.static(path.join(distPath, 'assets'), {
          maxAge: '1y',
          immutable: true,
        })
      );
      app.use(
        express.static(distPath, {
          setHeaders: (res, filePath) => {
            if (filePath.endsWith('index.html')) {
              res.setHeader('Cache-Control', 'no-cache');
            } else if (
              filePath.includes(`${path.sep}fonts${path.sep}`) ||
              filePath.includes('/fonts/')
            ) {
              // Font files carry content hashes in their names.
              res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            } else if (
              filePath.includes(`${path.sep}news-images${path.sep}`) ||
              filePath.includes('/news-images/') ||
              filePath.includes(`${path.sep}src${path.sep}assets${path.sep}`) ||
              filePath.endsWith('favicon.ico') ||
              filePath.endsWith('og-image.jpg') ||
              filePath.endsWith('apple-touch-icon.png')
            ) {
              res.setHeader('Cache-Control', 'public, max-age=604800');
            }
          },
        })
      );
      app.get('*', async (req, res) => {
        const pathname = req.path || '/';
        // Asset-like URLs that miss static files must 404, not return HTML.
        if (path.extname(pathname)) {
          res.status(404).type('text/plain').send('Not found');
          return;
        }
        res.setHeader('Cache-Control', 'no-cache');
        res.type('html');
        try {
          const route = parseSeoRoute(pathname);
          if (route.type === 'private' || route.type === 'pass') {
            res.send(buildNoindexHead(indexHtml));
            return;
          }
          if (route.type === 'post') {
            const post = await fetchPublicPost(route.slug);
            res.send(post ? buildArticleHead(indexHtml, post) : indexHtml);
            return;
          }
          if (route.type === 'event') {
            const event = await fetchPublicEvent(route.id);
            res.send(event ? buildEventHead(indexHtml, event) : indexHtml);
            return;
          }
        } catch {
          // Fall through to the default SPA shell on any SEO lookup failure.
        }
        res.send(indexHtml);
      });
    }
  }

  return app;
}

async function createServer() {
  const app = await createExpressApp();
  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Change makers server running on http://localhost:${PORT}`);
  });
}

if (!process.env.VITEST) {
  createServer().catch((err) => {
    console.error('Server failed to start:', err);
    process.exit(1);
  });
}
