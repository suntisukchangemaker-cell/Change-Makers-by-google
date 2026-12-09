import type { FlowStage, OrgRoleType, Post, PostBlock, PostCategory } from '../types';
import { isSafeHttpUrl, sanitizePlainText, sanitizePostBlocks } from './sanitize';

export const POST_CATEGORIES: PostCategory[] = [
  'ข่าวสาร',
  'กิจกรรม',
  'สรุปผลโครงการ',
  'ประกาศ',
];

export const AUDIENCE_LABELS = [
  'ประชาชนทั่วไป',
  'อาสาสมัคร',
  'สมาชิกองค์กร',
];

export const MAX_POST_TAGS = 5;
export const MAX_INLINE_IMAGES = 10;
export const MAX_POST_BODY_CHARS = 20_000;

// Allowed characters per FR-POST-05: Thai (\u0E00-\u0E7F), English letters, digits, space, hyphen
const VALID_TAG_REGEX = /^[\u0E00-\u0E7Fa-zA-Z0-9 \-]+$/;

export function normalizeTagInput(raw: string): {
  valid: boolean;
  value: string;
  normalized: string;
  error?: string;
} {
  let clean = raw.trim().replace(/^#+/, '').trim().replace(/\s+/g, ' ');
  if (!clean) {
    return { valid: false, value: '', normalized: '', error: 'กรุณากรอกชื่อแท็ก' };
  }
  if (!VALID_TAG_REGEX.test(clean)) {
    return {
      valid: false,
      value: clean,
      normalized: clean.toLowerCase(),
      error: 'แท็กใช้ได้เฉพาะตัวอักษรไทย อังกฤษ ตัวเลข ช่องว่าง และ - เท่านั้น',
    };
  }
  if (clean.length < 2) {
    return {
      valid: false,
      value: clean,
      normalized: clean.toLowerCase(),
      error: 'แท็กต้องมีความยาวอย่างน้อย 2 ตัวอักษร',
    };
  }
  if (clean.length > 30) {
    return {
      valid: false,
      value: clean,
      normalized: clean.toLowerCase(),
      error: 'แท็กต้องไม่เกิน 30 ตัวอักษร',
    };
  }
  return {
    valid: true,
    value: clean,
    normalized: clean.toLowerCase(),
  };
}

export function addTagToList(
  currentTags: string[],
  rawInput: string
): { ok: boolean; tags: string[]; error?: string } {
  const norm = normalizeTagInput(rawInput);
  if (!norm.valid) {
    return { ok: false, tags: currentTags, error: norm.error };
  }
  const existingNorms = new Set(currentTags.map((t) => normalizeTagInput(t).normalized));
  if (existingNorms.has(norm.normalized)) {
    return { ok: false, tags: currentTags, error: `แท็ก "${norm.value}" ซ้ำกับที่มีอยู่แล้ว` };
  }
  if (currentTags.length >= MAX_POST_TAGS) {
    return {
      ok: false,
      tags: currentTags,
      error: `ใส่แท็กได้สูงสุด ${MAX_POST_TAGS} แท็กต่อโพสต์`,
    };
  }
  return { ok: true, tags: [...currentTags, norm.value] };
}

export interface PostValidationResult {
  valid: boolean;
  errors: Partial<
    Record<'title' | 'subtitle' | 'publisherName' | 'coverCaption' | 'body' | 'tags' | 'general', string>
  >;
}

export function countBodyTextLength(blocks: PostBlock[]): number {
  return blocks.reduce((sum, b) => {
    if (b.type === 'bullet_list' || b.type === 'numbered_list') {
      return sum + (b.items || []).join('').length;
    }
    if (b.type === 'link') {
      return sum + (b.linkLabel || '').length + (b.url || '').length;
    }
    if (b.type === 'image') {
      return sum + (b.altText || '').length;
    }
    return sum + (b.text || '').length;
  }, 0);
}

export function validatePostInput(params: {
  title: string;
  subtitle?: string;
  publisherName: string;
  category: PostCategory;
  coverCaption?: string;
  body: PostBlock[];
  tags: string[];
  requireBodyForPublish?: boolean;
}): PostValidationResult {
  const errors: PostValidationResult['errors'] = {};
  const cleanTitle = sanitizePlainText(params.title);
  const cleanSubtitle = sanitizePlainText(params.subtitle || '');
  const cleanPublisher = sanitizePlainText(params.publisherName);
  const cleanCaption = sanitizePlainText(params.coverCaption || '');

  // B1: Title 5..140
  if (cleanTitle.length < 5 || cleanTitle.length > 140) {
    errors.title = 'หัวข้อหลักต้องมีความยาว 5–140 ตัวอักษร';
  }
  // B2: Subtitle 0..220
  if (cleanSubtitle.length > 220) {
    errors.subtitle = 'หัวข้อรองต้องไม่เกิน 220 ตัวอักษร';
  }
  // B3: Publisher name 2..100
  if (cleanPublisher.length < 2 || cleanPublisher.length > 100) {
    errors.publisherName = 'ชื่อสำนักสื่อต้องมีความยาว 2–100 ตัวอักษร';
  }
  // B4: Cover caption 0..150
  if (cleanCaption.length > 150) {
    errors.coverCaption = 'คำบรรยายภาพหน้าปกต้องไม่เกิน 150 ตัวอักษร';
  }

  // Body checks (B6: <= 10 inline images, <= 20,000 chars, valid links, altText)
  const sanitizedBlocks = sanitizePostBlocks(params.body);
  const inlineImages = sanitizedBlocks.filter((b) => b.type === 'image');
  if (inlineImages.length > MAX_INLINE_IMAGES) {
    errors.body = `แทรกรูปในเนื้อหาได้สูงสุด ${MAX_INLINE_IMAGES} รูป`;
  }
  for (const imgBlock of inlineImages) {
    if (!imgBlock.isDecorative && (!imgBlock.altText || !imgBlock.altText.trim())) {
      errors.body = 'รูปแทรกในเนื้อหาต้องมีคำอธิบายภาพ (alt text) หรือเลือกเป็นรูปตกแต่ง';
      break;
    }
    if (imgBlock.altText && imgBlock.altText.length > 125) {
      errors.body = 'คำอธิบายภาพ (alt text) ต้องไม่เกิน 125 ตัวอักษร';
      break;
    }
  }
  for (const b of params.body) {
    if (b.type === 'link' && b.url && !isSafeHttpUrl(b.url)) {
      errors.body = 'ลิงก์ในเนื้อหาต้องขึ้นต้นด้วย http:// หรือ https:// เท่านั้น';
      break;
    }
  }
  const totalChars = countBodyTextLength(sanitizedBlocks);
  if (totalChars > MAX_POST_BODY_CHARS) {
    errors.body = `เนื้อหาต้องมีความยาวรวมไม่เกิน ${MAX_POST_BODY_CHARS.toLocaleString()} ตัวอักษร`;
  }

  if (params.requireBodyForPublish) {
    const hasContent = sanitizedBlocks.some(
      (b) =>
        (b.text && b.text.trim().length > 0) ||
        (b.items && b.items.length > 0) ||
        (b.type === 'image' && b.imageUrl) ||
        (b.type === 'link' && b.url)
    );
    if (!hasContent) {
      errors.body = 'กรุณาเพิ่มเนื้อหาบทความก่อนเผยแพร่';
    }
  }

  if (params.tags.length > MAX_POST_TAGS) {
    errors.tags = `ใส่แท็กได้สูงสุด ${MAX_POST_TAGS} แท็ก`;
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

export function generatePostSlug(title: string, idSuffix?: string): string {
  const base = sanitizePlainText(title)
    .toLowerCase()
    .replace(/[^\u0E00-\u0E7Fa-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 90);
  const suffix = (idSuffix || Math.random().toString(36).slice(2, 8)).slice(0, 12);
  const safeBase = base.length >= 2 ? base : 'post';
  return `${safeBase}-${suffix}`;
}

export function canViewPostOnNewsWeb(post: Post, isSignedIn: boolean): boolean {
  if (post.deletedAt) return false;
  if (post.flowStage === 'public') return true;
  if (post.flowStage === 'members_portal') return isSignedIn;
  return false; // org_members & draft NEVER appear on News Web (FR-NEWS-02)
}

/**
 * Full-text haystack for a post: title, subtitle, metadata, tags and every
 * text-bearing block of the body (paragraph, headings, list items, links,
 * image alt text).
 */
export function buildPostSearchText(post: Post): string {
  const parts: string[] = [
    post.title,
    post.subtitle || '',
    post.category,
    post.authorName || '',
    post.publisherName || '',
    post.audienceLabel || '',
    ...(post.tags || []),
  ];
  for (const block of post.body || []) {
    if (block.text) parts.push(block.text);
    if (block.items?.length) parts.push(...block.items);
    if (block.linkLabel) parts.push(block.linkLabel);
    if (block.url) parts.push(block.url);
    if (block.altText) parts.push(block.altText);
  }
  return parts.join(' ').toLowerCase();
}

export function canViewPostByUrl(
  post: Post | undefined,
  uid: string | null,
  orgRoleInPostOrg?: OrgRoleType | null
): 'allowed' | 'requires_login' | 'not_found' {
  if (!post || post.deletedAt) return 'not_found';
  if (post.flowStage === 'public') return 'allowed';
  if (post.flowStage === 'members_portal') {
    return uid ? 'allowed' : 'requires_login';
  }
  if (post.flowStage === 'org_members') {
    if (orgRoleInPostOrg && orgRoleInPostOrg !== 'web_member') return 'allowed';
    return 'not_found';
  }
  // draft
  if (
    uid &&
    (post.authorUid === uid ||
      orgRoleInPostOrg === 'editor' ||
      orgRoleInPostOrg === 'lead' ||
      orgRoleInPostOrg === 'admin')
  ) {
    return 'allowed';
  }
  return 'not_found';
}

export function canViewPostInCms(
  post: Post,
  uid: string | null,
  orgRoleInActiveOrg: OrgRoleType | null,
  includeDeleted = false
): boolean {
  if (!uid || !orgRoleInActiveOrg || orgRoleInActiveOrg === 'web_member') return false;
  if (post.deletedAt) {
    if (!includeDeleted) return false;
    return (
      orgRoleInActiveOrg === 'editor' ||
      orgRoleInActiveOrg === 'lead' ||
      orgRoleInActiveOrg === 'admin'
    );
  }
  if (post.flowStage === 'draft') {
    return (
      post.authorUid === uid ||
      orgRoleInActiveOrg === 'editor' ||
      orgRoleInActiveOrg === 'lead' ||
      orgRoleInActiveOrg === 'admin'
    );
  }
  return true;
}

export function canEditPost(
  post: Post,
  uid: string | null,
  orgRoleInPostOrg: OrgRoleType | null
): boolean {
  if (!uid || !orgRoleInPostOrg || orgRoleInPostOrg === 'web_member') return false;
  if (post.deletedAt) return false;
  if (
    orgRoleInPostOrg === 'editor' ||
    orgRoleInPostOrg === 'lead' ||
    orgRoleInPostOrg === 'admin'
  ) {
    return true;
  }
  // member can edit ONLY their own draft AND only while reviewRequested !== true (FR-POST-10, OD-04)
  return (
    orgRoleInPostOrg === 'member' &&
    post.authorUid === uid &&
    post.flowStage === 'draft' &&
    !post.reviewRequested
  );
}

export function canSoftDeletePost(
  post: Post,
  uid: string | null,
  orgRoleInPostOrg: OrgRoleType | null
): boolean {
  if (!uid || !orgRoleInPostOrg || orgRoleInPostOrg === 'web_member') return false;
  if (post.deletedAt) return false;
  if (
    orgRoleInPostOrg === 'editor' ||
    orgRoleInPostOrg === 'lead' ||
    orgRoleInPostOrg === 'admin'
  ) {
    return true;
  }
  return (
    orgRoleInPostOrg === 'member' &&
    post.authorUid === uid &&
    post.flowStage === 'draft'
  );
}

export function getAllowedFlowStagesForRole(orgRole: OrgRoleType | null): FlowStage[] {
  if (orgRole === 'editor' || orgRole === 'lead' || orgRole === 'admin') {
    return ['draft', 'org_members', 'members_portal', 'public'];
  }
  return ['draft'];
}
