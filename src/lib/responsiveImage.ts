// Responsive variants exist only for the static seed/content images that ship
// with the app (WebP at 480/800/1200px named `<base>-480.webp` etc.).
// Uploaded images live in Firebase Storage and keep their original URL.
const LOCAL_JPG_RE = /^(\/(?:news-images|src\/assets\/images)\/.+)\.jpe?g$/i;

export interface ResponsiveImageProps {
  src: string;
  srcSet?: string;
  sizes?: string;
}

export function responsiveImageProps(
  url: string | undefined | null,
  sizes = '(max-width: 768px) 100vw, 400px',
): ResponsiveImageProps {
  const value = (url || '').trim();
  if (!value) return { src: '' };
  const match = LOCAL_JPG_RE.exec(value);
  if (!match) return { src: value };
  const base = match[1];
  return {
    src: `${base}.webp`,
    srcSet: `${base}-480.webp 480w, ${base}-800.webp 800w, ${base}.webp 1600w`,
    sizes,
  };
}
