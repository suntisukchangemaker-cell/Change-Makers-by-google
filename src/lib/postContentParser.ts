import type { PostBlock } from '../types';
import { isSafeHttpUrl, isSafeImageUrl, sanitizePlainText } from './sanitize';

export interface InlineImageAttachment {
  slot: number;
  id: string;
  imageUrl: string;
  altText: string;
  isDecorative: boolean;
}

export type InlineRichToken =
  | { type: 'text'; value: string }
  | { type: 'bold'; value: string }
  | { type: 'link'; label: string; url: string };

const IMAGE_MARKER_SPLIT_RE = /(\[\[รูปที่\s+\d+\]\])/g;
const IMAGE_MARKER_EXACT_RE = /^\[\[รูปที่\s+(\d+)\]\]$/;
const HEADING2_RE = /^##\s+(.+)$/;
const HEADING3_RE = /^###\s+(.+)$/;
const BULLET_LINE_RE = /^(?:[•●▪‣]|[-*])\s+(.+)$/;
const NUMBERED_LINE_RE = /^\d+[.)]\s+(.+)$/;
const MARKDOWN_LINK_LINE_RE = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/;
const MARKDOWN_IMAGE_LINE_RE = /^!\[([^\]]*)\]\(([^)\s]+)\)$/;
const BARE_URL_LINE_RE = /^(https?:\/\/\S+)$/;
const BARE_IMAGE_URL_RE = /^(https?:\/\/[^\s]+\.(?:jpe?g|png|webp|gif|avif)(?:\?[^\s]*)?)$/i;

/**
 * Safely tokenizes inline bold (**text**), markdown links ([label](https://...)),
 * and bare URLs (https://...) without any HTML parsing or XSS risk.
 */
export function tokenizeInlineRichText(raw?: string | null): InlineRichToken[] {
  if (!raw || typeof raw !== 'string') return [];
  const cleaned = sanitizePlainText(raw);
  if (!cleaned) return [];

  const pattern =
    /(\*\*[^*\n]+?\*\*|\[[^\]\n]+?\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>()]+)/g;
  const tokens: InlineRichToken[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(cleaned)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: 'text', value: cleaned.slice(lastIndex, match.index) });
    }
    const segment = match[0];
    if (segment.startsWith('**') && segment.endsWith('**') && segment.length > 4) {
      tokens.push({ type: 'bold', value: segment.slice(2, -2) });
    } else if (segment.startsWith('[')) {
      const m = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(segment);
      if (m && isSafeHttpUrl(m[2])) {
        tokens.push({ type: 'link', label: m[1].trim() || m[2], url: m[2].trim() });
      } else {
        tokens.push({ type: 'text', value: segment });
      }
    } else {
      // Strip trailing punctuation often attached when pasting URLs in prose
      const trimmedUrl = segment.replace(/[.,;!?)]+$/, '');
      const trailing = segment.slice(trimmedUrl.length);
      if (isSafeHttpUrl(trimmedUrl)) {
        tokens.push({ type: 'link', label: trimmedUrl, url: trimmedUrl });
        if (trailing) {
          tokens.push({ type: 'text', value: trailing });
        }
      } else {
        tokens.push({ type: 'text', value: segment });
      }
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < cleaned.length) {
    tokens.push({ type: 'text', value: cleaned.slice(lastIndex) });
  }

  return tokens;
}

/**
 * Converts a single Facebook-style editor text + inline image attachments
 * into structured PostBlock[] compatible with Firestore and NewsWeb.
 */
export function parseArticleTextToBlocks(
  bodyText: string,
  inlineImages: InlineImageAttachment[] = []
): PostBlock[] {
  const normalized = (bodyText || '').replace(/\r\n/g, '\n');
  const imageBySlot = new Map<number, InlineImageAttachment>();
  for (const img of inlineImages) {
    imageBySlot.set(img.slot, img);
  }

  // Ensure inline image tokens sit on their own lines even if a mobile user deletes surrounding newlines
  const expanded = normalized.replace(IMAGE_MARKER_SPLIT_RE, '\n$1\n');
  const lines = expanded.split('\n');

  const blocks: PostBlock[] = [];
  let seq = 1;
  const nextId = (prefix: string) => `${prefix}_${seq++}`;

  let paragraphLines: string[] = [];
  let bulletItems: string[] = [];
  let numberedItems: string[] = [];

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    const text = paragraphLines.join('\n').trim();
    paragraphLines = [];
    if (text) {
      blocks.push({ id: nextId('p'), type: 'paragraph', text });
    }
  };

  const flushBullet = () => {
    if (bulletItems.length === 0) return;
    blocks.push({ id: nextId('ul'), type: 'bullet_list', items: [...bulletItems] });
    bulletItems = [];
  };

  const flushNumbered = () => {
    if (numberedItems.length === 0) return;
    blocks.push({ id: nextId('ol'), type: 'numbered_list', items: [...numberedItems] });
    numberedItems = [];
  };

  const flushAll = () => {
    flushParagraph();
    flushBullet();
    flushNumbered();
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (!trimmed) {
      flushAll();
      continue;
    }

    const imgMatch = IMAGE_MARKER_EXACT_RE.exec(trimmed);
    if (imgMatch) {
      flushAll();
      const slot = Number(imgMatch[1]);
      const attachment = imageBySlot.get(slot);
      if (attachment) {
        const imageUrl = (attachment.imageUrl || '').trim();
        if (isSafeImageUrl(imageUrl)) {
          blocks.push({
            id: attachment.id || nextId('img'),
            type: 'image',
            imageUrl,
            altText: attachment.altText || '',
            isDecorative: Boolean(attachment.isDecorative),
          });
        }
        // If URL is missing/unsafe, drop the marker+block rather than persisting a broken image.
      }
      continue;
    }

    const h3Match = HEADING3_RE.exec(trimmed);
    if (h3Match) {
      flushAll();
      blocks.push({ id: nextId('h3'), type: 'heading3', text: h3Match[1].trim() });
      continue;
    }

    const h2Match = HEADING2_RE.exec(trimmed);
    if (h2Match) {
      flushAll();
      blocks.push({ id: nextId('h2'), type: 'heading2', text: h2Match[1].trim() });
      continue;
    }

    const bulletMatch = BULLET_LINE_RE.exec(trimmed);
    if (bulletMatch) {
      flushParagraph();
      flushNumbered();
      const item = bulletMatch[1].trim();
      if (item) bulletItems.push(item);
      continue;
    }

    const numberedMatch = NUMBERED_LINE_RE.exec(trimmed);
    if (numberedMatch) {
      flushParagraph();
      flushBullet();
      const item = numberedMatch[1].trim();
      if (item) numberedItems.push(item);
      continue;
    }

    const mdImgMatch = MARKDOWN_IMAGE_LINE_RE.exec(trimmed);
    if (mdImgMatch) {
      flushAll();
      const altText = mdImgMatch[1].trim();
      const imageUrl = mdImgMatch[2].trim();
      if (isSafeImageUrl(imageUrl)) {
        blocks.push({
          id: nextId('img'),
          type: 'image',
          imageUrl,
          altText,
          isDecorative: altText.length === 0,
        });
      } else {
        // Keep visible as text when URL is not a safe image target.
        paragraphLines.push(rawLine.trimEnd());
        flushParagraph();
      }
      continue;
    }

    const mdLinkMatch = MARKDOWN_LINK_LINE_RE.exec(trimmed);
    if (mdLinkMatch && isSafeHttpUrl(mdLinkMatch[2])) {
      flushAll();
      blocks.push({
        id: nextId('lnk'),
        type: 'link',
        linkLabel: mdLinkMatch[1].trim(),
        url: mdLinkMatch[2].trim(),
      });
      continue;
    }

    const bareImgMatch = BARE_IMAGE_URL_RE.exec(trimmed);
    if (bareImgMatch && isSafeImageUrl(bareImgMatch[1])) {
      flushAll();
      blocks.push({
        id: nextId('img'),
        type: 'image',
        imageUrl: bareImgMatch[1].trim(),
        altText: '',
        isDecorative: true,
      });
      continue;
    }

    const bareUrlMatch = BARE_URL_LINE_RE.exec(trimmed);
    if (bareUrlMatch && isSafeHttpUrl(bareUrlMatch[1])) {
      flushAll();
      blocks.push({
        id: nextId('lnk'),
        type: 'link',
        url: bareUrlMatch[1].trim(),
        linkLabel: bareUrlMatch[1].trim(),
      });
      continue;
    }

    flushBullet();
    flushNumbered();
    paragraphLines.push(rawLine.trimEnd());
  }

  flushAll();

  return blocks;
}

/**
 * Hydrates structured PostBlock[] (including legacy multi-block posts)
 * back into the single Facebook-style editor text + inline image attachments.
 */
export function postBlocksToEditorState(blocks: PostBlock[]): {
  bodyText: string;
  inlineImages: InlineImageAttachment[];
} {
  if (!blocks || blocks.length === 0) {
    return { bodyText: '', inlineImages: [] };
  }

  const inlineImages: InlineImageAttachment[] = [];
  const chunks: string[] = [];
  const usedImageIds = new Set<string>();

  for (const b of blocks) {
    if (b.type === 'heading2') {
      if (b.text?.trim()) chunks.push(`## ${b.text.trim()}`);
    } else if (b.type === 'heading3') {
      if (b.text?.trim()) chunks.push(`### ${b.text.trim()}`);
    } else if (b.type === 'bullet_list') {
      const items = (b.items || []).filter((it) => it.trim().length > 0);
      if (items.length > 0) {
        chunks.push(items.map((it) => `• ${it.trim()}`).join('\n'));
      }
    } else if (b.type === 'numbered_list') {
      const items = (b.items || []).filter((it) => it.trim().length > 0);
      if (items.length > 0) {
        chunks.push(items.map((it, i) => `${i + 1}. ${it.trim()}`).join('\n'));
      }
    } else if (b.type === 'link') {
      if (b.url?.trim()) {
        const label = b.linkLabel?.trim();
        if (label && label !== b.url.trim()) {
          chunks.push(`[${label}](${b.url.trim()})`);
        } else {
          chunks.push(b.url.trim());
        }
      }
    } else if (b.type === 'image') {
      const slot = inlineImages.length + 1;
      // Ids are React keys and migration lookup keys; legacy documents may
      // contain duplicates, so make them unique while hydrating.
      const baseId = b.id || `img_${slot}`;
      const id = usedImageIds.has(baseId) ? `${baseId}_${slot}` : baseId;
      usedImageIds.add(id);
      inlineImages.push({
        slot,
        id,
        imageUrl: b.imageUrl || '',
        altText: b.altText || '',
        isDecorative: Boolean(b.isDecorative),
      });
      chunks.push(`[[รูปที่ ${slot}]]`);
    } else if (b.text?.trim()) {
      chunks.push(b.text.trim());
    }
  }

  return {
    bodyText: chunks.join('\n\n'),
    inlineImages,
  };
}
