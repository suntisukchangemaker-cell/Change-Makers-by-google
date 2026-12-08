// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PostBodyRenderer } from './PostBodyRenderer';
import type { PostBlock } from '../types';

afterEach(cleanup);

const imageBlock = (imageUrl: string, altText = 'ภาพประกอบ'): PostBlock => ({
  id: 'img_1',
  type: 'image',
  imageUrl,
  altText,
  isDecorative: false,
});

describe('PostBodyRenderer image display', () => {
  it('renders an <img> whose src is exactly the stored Storage URL', () => {
    const url =
      'https://firebasestorage.googleapis.com/v0/b/bucket.firebasestorage.app/o/media%2Forg%2F2026%2Fabc.jpg?alt=media';
    render(<PostBodyRenderer blocks={[imageBlock(url)]} />);

    const img = screen.getByAltText('ภาพประกอบ') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe(url);
    expect(img.getAttribute('loading')).toBe('lazy');
  });

  it('still renders legacy data:image URLs', () => {
    const dataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';
    render(<PostBodyRenderer blocks={[imageBlock(dataUrl)]} />);

    const img = screen.getByAltText('ภาพประกอบ') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe(dataUrl);
  });

  it('shows a visible fallback instead of silently dropping an empty/unsafe image URL', () => {
    render(<PostBodyRenderer blocks={[imageBlock(''), { ...imageBlock('javascript:alert(1)'), id: 'img_2' }]} />);

    expect(document.querySelectorAll('img')).toHaveLength(0);
    expect(screen.getAllByText('ไม่สามารถแสดงรูปภาพได้')).toHaveLength(2);
  });

  it('swaps to the fallback when the image fails to load', () => {
    render(<PostBodyRenderer blocks={[imageBlock('https://example.test/missing.jpg')]} />);

    const img = screen.getByAltText('ภาพประกอบ');
    expect(screen.queryByText('ไม่สามารถแสดงรูปภาพได้')).toBeNull();

    fireEvent.error(img);

    expect(screen.getByText('ไม่สามารถแสดงรูปภาพได้')).toBeTruthy();
  });

  it('does not render an alt caption for decorative images', () => {
    render(
      <PostBodyRenderer
        blocks={[{ ...imageBlock('https://example.test/deco.jpg', 'ตกแต่ง'), isDecorative: true }]}
      />
    );

    const img = screen.getByRole('presentation') as HTMLImageElement;
    expect(img.getAttribute('alt')).toBe('');
    expect(screen.queryByText('ตกแต่ง')).toBeNull();
  });
});
