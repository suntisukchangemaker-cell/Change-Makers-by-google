import React, { useEffect, useState } from 'react';
import { ExternalLink, ImageOff } from 'lucide-react';
import type { PostBlock } from '../types';
import { tokenizeInlineRichText } from '../lib/postContentParser';
import { isSafeHttpUrl, isSafeImageUrl, sanitizePlainText } from '../lib/sanitize';
import { responsiveImageProps } from '../lib/responsiveImage';

const InlineRichText: React.FC<{ text?: string }> = ({ text }) => {
  const tokens = tokenizeInlineRichText(text);
  if (tokens.length === 0) return null;

  return (
    <>
      {tokens.map((tok, idx) => {
        if (tok.type === 'bold') {
          return (
            <strong key={idx} className="font-semibold text-slate-900 dark:text-slate-100">
              {tok.value}
            </strong>
          );
        }
        if (tok.type === 'link') {
          return (
            <a
              key={idx}
              href={tok.url}
              target="_blank"
              rel="noopener noreferrer"
              className="break-words font-medium text-blue-600 underline decoration-blue-300 underline-offset-4 hover:text-blue-700 dark:text-blue-400"
            >
              {tok.label}
            </a>
          );
        }
        return <React.Fragment key={idx}>{tok.value}</React.Fragment>;
      })}
    </>
  );
};

function resolveImageSrc(raw?: string | null): string {
  const value = (raw || '').trim();
  if (!value) return '';
  if (value.startsWith('/') || value.startsWith('data:') || /^https?:\/\//i.test(value)) {
    return value;
  }
  // Only bare filenames / relative paths become public news-images; anything with
  // a scheme, protocol-relative prefix, or traversal is left for the safety check.
  if (value.includes(':') || value.startsWith('//') || value.includes('..') || value.includes('\\')) {
    return value;
  }
  return `/news-images/${value.replace(/^\.?\//, '')}`;
}

const ImageBlock: React.FC<{ block: PostBlock }> = ({ block }) => {
  const [failed, setFailed] = useState(false);
  const imageUrl = resolveImageSrc(block.imageUrl);
  // A replaced image keeps the same block id: retry when its URL changes.
  useEffect(() => setFailed(false), [imageUrl]);
  const safe = isSafeImageUrl(imageUrl);
  const alt = block.isDecorative ? '' : sanitizePlainText(block.altText);
  const showImage = safe && !failed;

  return (
    <figure className="my-5 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800">
      {showImage ? (
        <img
          {...responsiveImageProps(imageUrl, '(max-width: 820px) 100vw, 800px')}
          alt={alt}
          className="h-auto w-full object-cover"
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
        />
      ) : (
        <div
          className="flex items-center justify-center gap-2 bg-slate-100 px-4 py-10 text-sm text-slate-500 dark:bg-slate-900 dark:text-slate-400"
          role={block.isDecorative ? undefined : 'img'}
          aria-label={block.isDecorative ? undefined : alt || 'รูปภาพไม่สามารถแสดงผลได้'}
        >
          <ImageOff className="h-5 w-5 shrink-0" />
          <span>ไม่สามารถแสดงรูปภาพได้</span>
        </div>
      )}
      {!block.isDecorative && block.altText && (
        <figcaption className="bg-slate-50 px-4 py-2 text-xs text-slate-500 dark:bg-slate-900 dark:text-slate-400">
          {sanitizePlainText(block.altText)}
        </figcaption>
      )}
    </figure>
  );
};

const MD_IMAGE_RE = /!\[([^\]]*)\]\(([^)\s]+)\)/g;

function renderParagraphWithImages(block: PostBlock) {
  const text = block.text || '';
  MD_IMAGE_RE.lastIndex = 0;
  const parts: React.ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  let imgIndex = 0;
  while ((match = MD_IMAGE_RE.exec(text)) !== null) {
    const before = text.slice(last, match.index);
    if (before.trim()) {
      parts.push(
        <p
          key={`${block.id}_t${imgIndex}`}
          className="my-4 whitespace-pre-line text-base leading-[1.8] text-slate-700 dark:text-slate-300"
        >
          <InlineRichText text={before} />
        </p>
      );
    }
    const altText = match[1].trim();
    const imageUrl = match[2].trim();
    if (isSafeImageUrl(resolveImageSrc(imageUrl)) || isSafeImageUrl(imageUrl)) {
      parts.push(
        <ImageBlock
          key={`${block.id}_img${imgIndex}`}
          block={{
            id: `${block.id}_img${imgIndex}`,
            type: 'image',
            imageUrl,
            altText,
            isDecorative: altText.length === 0,
          }}
        />
      );
    } else {
      parts.push(
        <p
          key={`${block.id}_raw${imgIndex}`}
          className="my-4 whitespace-pre-line text-base leading-[1.8] text-slate-700 dark:text-slate-300"
        >
          <InlineRichText text={match[0]} />
        </p>
      );
    }
    last = match.index + match[0].length;
    imgIndex += 1;
  }

  if (imgIndex === 0) {
    return (
      <p
        key={block.id}
        className="my-4 whitespace-pre-line text-base leading-[1.8] text-slate-700 dark:text-slate-300"
      >
        <InlineRichText text={block.text} />
      </p>
    );
  }

  const tail = text.slice(last);
  if (tail.trim()) {
    parts.push(
      <p
        key={`${block.id}_tail`}
        className="my-4 whitespace-pre-line text-base leading-[1.8] text-slate-700 dark:text-slate-300"
      >
        <InlineRichText text={tail} />
      </p>
    );
  }

  return <React.Fragment key={block.id}>{parts}</React.Fragment>;
}

export function renderSafePostBlock(block: PostBlock) {
  if (block.type === 'heading2') {
    return (
      <h2
        key={block.id}
        className="mt-7 text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100"
      >
        {sanitizePlainText(block.text)}
      </h2>
    );
  }
  if (block.type === 'heading3') {
    return (
      <h3
        key={block.id}
        className="mt-5 text-lg font-semibold text-slate-900 dark:text-slate-100"
      >
        {sanitizePlainText(block.text)}
      </h3>
    );
  }
  if (block.type === 'bullet_list') {
    return (
      <ul
        key={block.id}
        className="my-4 list-disc space-y-2 pl-6 text-base leading-7 text-slate-700 dark:text-slate-300"
      >
        {(block.items || []).map((item, idx) => (
          <li key={idx}>
            <InlineRichText text={item} />
          </li>
        ))}
      </ul>
    );
  }
  if (block.type === 'numbered_list') {
    return (
      <ol
        key={block.id}
        className="my-4 list-decimal space-y-2 pl-6 text-base leading-7 text-slate-700 dark:text-slate-300"
      >
        {(block.items || []).map((item, idx) => (
          <li key={idx}>
            <InlineRichText text={item} />
          </li>
        ))}
      </ol>
    );
  }
  if (block.type === 'link') {
    if (!isSafeHttpUrl(block.url)) return null;
    return (
      <p key={block.id} className="my-3.5">
        <a
          href={block.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-[44px] items-center gap-1.5 break-all rounded-lg border border-blue-200 bg-blue-50/60 px-3.5 py-2 text-sm font-medium text-blue-700 hover:bg-blue-50 dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-blue-300"
        >
          <ExternalLink className="h-4 w-4 shrink-0" />
          <span>{sanitizePlainText(block.linkLabel) || block.url}</span>
        </a>
      </p>
    );
  }
  if (block.type === 'image') {
    return <ImageBlock key={block.id} block={block} />;
  }
  return renderParagraphWithImages(block);
}

export const PostBodyRenderer: React.FC<{ blocks: PostBlock[] }> = ({ blocks }) => {
  return <div className="space-y-1">{blocks.map((b) => renderSafePostBlock(b))}</div>;
};
