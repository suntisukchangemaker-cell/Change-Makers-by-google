export const CANONICAL_APP_ORIGIN = 'https://change-makers.ai.studio';

export function buildPostShareUrl(slugOrId: string): string {
  return `${CANONICAL_APP_ORIGIN}/news/${encodeURIComponent(slugOrId)}`;
}

export function buildEventShareUrl(eventId: string): string {
  return `${CANONICAL_APP_ORIGIN}/events/${encodeURIComponent(eventId)}`;
}

export async function shareOrCopyLink(params: {
  url: string;
  title?: string;
  text?: string;
}): Promise<'shared' | 'copied'> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title: params.title,
        text: params.text,
        url: params.url,
      });
      return 'shared';
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      // Fall through to clipboard copy (e.g. inside iframe or unsupported desktop contexts)
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(params.url);
    return 'copied';
  }

  if (typeof document !== 'undefined') {
    const textarea = document.createElement('textarea');
    textarea.value = params.url;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand('copy');
    document.body.removeChild(textarea);
    return 'copied';
  }

  return 'copied';
}
