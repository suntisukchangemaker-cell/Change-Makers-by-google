import React from 'react';
import { ExternalLink } from 'lucide-react';
import type { PostBlock } from '../types';
import { tokenizeInlineRichText } from '../lib/postContentParser';
import { isSafeHttpUrl, isSafeImageUrl, sanitizePlainText } from '../lib/sanitize';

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
    if (!isSafeImageUrl(block.imageUrl)) return null;
    return (
      <figure
        key={block.id}
        className="my-5 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800"
      >
        <img
          src={block.imageUrl}
          alt={block.isDecorative ? '' : sanitizePlainText(block.altText)}
          className="h-auto w-full object-cover"
          loading="lazy"
        />
        {!block.isDecorative && block.altText && (
          <figcaption className="bg-slate-50 px-4 py-2 text-xs text-slate-500 dark:bg-slate-900 dark:text-slate-400">
            {sanitizePlainText(block.altText)}
          </figcaption>
        )}
      </figure>
    );
  }
  return (
    <p
      key={block.id}
      className="my-4 whitespace-pre-line text-base leading-[1.8] text-slate-700 dark:text-slate-300"
    >
      <InlineRichText text={block.text} />
    </p>
  );
}

export const PostBodyRenderer: React.FC<{ blocks: PostBlock[] }> = ({ blocks }) => {
  return <div className="space-y-1">{blocks.map((b) => renderSafePostBlock(b))}</div>;
};
