import { describe, expect, it } from 'vitest';
import { responsiveImageProps } from './responsiveImage';

describe('responsiveImageProps', () => {
  it('maps local news images to webp srcSet variants', () => {
    const props = responsiveImageProps('/news-images/03-1.jpg', '(max-width: 820px) 100vw, 800px');
    expect(props.src).toBe('/news-images/03-1.webp');
    expect(props.srcSet).toContain('/news-images/03-1-480.webp 480w');
    expect(props.srcSet).toContain('/news-images/03-1-800.webp 800w');
    expect(props.srcSet).toContain('/news-images/03-1.webp 1600w');
    expect(props.sizes).toBe('(max-width: 820px) 100vw, 800px');
  });

  it('maps seed asset images too', () => {
    const props = responsiveImageProps('/src/assets/images/hero_civic_forum_1796070059994.jpg');
    expect(props.src).toBe('/src/assets/images/hero_civic_forum_1796070059994.webp');
    expect(props.srcSet).toContain('-480.webp 480w');
  });

  it('leaves remote storage URLs untouched', () => {
    const url = 'https://firebasestorage.googleapis.com/v0/b/x/o/media%2Fa.jpg?alt=media';
    expect(responsiveImageProps(url)).toEqual({ src: url });
    expect(responsiveImageProps('data:image/png;base64,abc')).toEqual({
      src: 'data:image/png;base64,abc',
    });
  });

  it('handles missing urls', () => {
    expect(responsiveImageProps(undefined)).toEqual({ src: '' });
    expect(responsiveImageProps(null)).toEqual({ src: '' });
    expect(responsiveImageProps('')).toEqual({ src: '' });
  });
});
