// @vitest-environment node
import http from 'node:http';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  buildArticleHead,
  buildEventHead,
  buildNoindexHead,
  buildRobotsTxt,
  buildSitemapXml,
  createExpressApp,
  escapeHtml,
  parseSeoRoute,
} from './server';

const SAMPLE_HTML = `<!doctype html>
<html lang="th">
  <head>
    <meta charset="UTF-8" />
    <title>Change makers</title>
    <meta name="description" content="default description" />
    <link rel="canonical" href="https://change-makers.ai.studio/" />
    <meta property="og:title" content="default og title" />
    <meta property="og:description" content="default og desc" />
    <meta property="og:type" content="website" />
    <meta property="og:url" content="https://change-makers.ai.studio/" />
    <meta property="og:image" content="https://change-makers.ai.studio/og-image.jpg" />
    <meta name="twitter:card" content="summary_large_image" />
  </head>
  <body><div id="root"></div></body>
</html>`;

describe('SEO head builders', () => {
  it('builds an article head with meta, canonical, og and NewsArticle JSON-LD', () => {
    const html = buildArticleHead(SAMPLE_HTML, {
      title: 'ข่าวทดสอบ <b>สำคัญ</b>',
      subtitle: 'คำบรรยายสั้น ๆ',
      slug: 'test-news',
      coverImage: '/news-images/01-0.jpg',
      publishedAt: '2026-12-01T02:00:00.000Z',
      updatedAt: '2026-12-02T02:00:00.000Z',
      authorName: 'ผู้เขียน',
      publisherName: 'สำนักข่าวทดสอบ',
    });
    expect(html).toContain('<title>ข่าวทดสอบ &lt;b&gt;สำคัญ&lt;/b&gt; · Change makers</title>');
    expect(html).toContain('content="คำบรรยายสั้น ๆ"');
    expect(html).toContain('href="https://change-makers.ai.studio/news/test-news"');
    expect(html).toContain('property="og:type" content="article"');
    expect(html).toContain('https://change-makers.ai.studio/news-images/01-0.jpg');
    expect(html).toContain('article:published_time');
    expect(html).toContain('"@type":"NewsArticle"');
    expect(html).toContain('"headline":"ข่าวทดสอบ \\u003cb>สำคัญ\\u003c/b>"');
    expect(html).not.toContain('<b>สำคัญ</b> · Change makers</title>');
  });

  it('builds an event head with Event JSON-LD and sold-out availability', () => {
    const html = buildEventHead(SAMPLE_HTML, {
      id: 'ev1',
      title: 'กิจกรรมทดสอบ',
      description: '**รายละเอียด** [ลิงก์](https://example.org) งานดี',
      startAt: '2026-12-20T09:00:00.000Z',
      endAt: '2026-12-20T12:00:00.000Z',
      venueName: 'ห้องประชุมใหญ่',
      venueAddress: 'กรุงเทพฯ',
      feeTHB: 100,
      capacity: 10,
      activeCount: 10,
      status: 'scheduled',
    });
    expect(html).toContain('<title>กิจกรรมทดสอบ · Change makers</title>');
    expect(html).toContain('https://change-makers.ai.studio/events/ev1');
    expect(html).toContain('"@type":"Event"');
    expect(html).toContain('SoldOut');
    expect(html).toContain('"price":"100"');
    expect(html).toContain('รายละเอียด ลิงก์ งานดี');
  });

  it('adds noindex for private sections and parses routes', () => {
    expect(buildNoindexHead(SAMPLE_HTML)).toContain('content="noindex, nofollow"');
    expect(parseSeoRoute('/hub/posts')).toEqual({ type: 'private' });
    expect(parseSeoRoute('/vault')).toEqual({ type: 'private' });
    expect(parseSeoRoute('/my-events')).toEqual({ type: 'private' });
    expect(parseSeoRoute('/events/mine')).toEqual({ type: 'private' });
    expect(parseSeoRoute('/join/ABC123')).toEqual({ type: 'private' });
    expect(parseSeoRoute('/events/ev1/pass')).toEqual({ type: 'pass' });
    expect(parseSeoRoute('/events/ev1')).toEqual({ type: 'event', id: 'ev1' });
    expect(parseSeoRoute('/news/hello-world')).toEqual({ type: 'post', slug: 'hello-world' });
    expect(parseSeoRoute('/events')).toEqual({ type: 'default' });
    expect(parseSeoRoute('/')).toEqual({ type: 'default' });
  });

  it('builds sitemap xml and robots txt', () => {
    const xml = buildSitemapXml([
      { loc: 'https://change-makers.ai.studio/', lastmod: '2026-12-01T00:00:00.000Z' },
      { loc: 'https://change-makers.ai.studio/news/a?x=1&y=2' },
    ]);
    expect(xml).toContain('<loc>https://change-makers.ai.studio/</loc>');
    expect(xml).toContain('<lastmod>2026-12-01T00:00:00.000Z</lastmod>');
    expect(xml).toContain('a?x=1&amp;y=2');
    const robots = buildRobotsTxt();
    expect(robots).toContain('Sitemap: https://change-makers.ai.studio/sitemap.xml');
    expect(robots).toContain('Disallow: /api/');
    expect(escapeHtml('<a href="x">&')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;');
  });
});

describe('SEO routes over HTTP', () => {
  let server: http.Server;
  let baseUrl = '';
  const originalFetch = globalThis.fetch;

  beforeAll(async () => {
    const app = await createExpressApp({ skipFrontend: true });
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('serves real robots.txt and sitemap.xml (not SPA HTML)', async () => {
    const robotsRes = await originalFetch(`${baseUrl}/robots.txt`);
    expect(robotsRes.status).toBe(200);
    expect(robotsRes.headers.get('content-type')).toContain('text/plain');
    expect(await robotsRes.text()).toContain('Sitemap: https://change-makers.ai.studio/sitemap.xml');

    vi.stubGlobal(
      'fetch',
      async (input: unknown, init?: RequestInit) => {
        const url = String(input);
        if (!url.includes('firestore.googleapis.com')) return originalFetch(input as never, init);
        const body = JSON.parse(String(init?.body || '{}')) as {
          structuredQuery?: { from?: Array<{ collectionId?: string }> };
        };
        const collection = body.structuredQuery?.from?.[0]?.collectionId;
        const docs =
          collection === 'posts'
            ? [
                {
                  document: {
                    fields: {
                      slug: { stringValue: 'hello-world' },
                      flowStage: { stringValue: 'public' },
                      updatedAt: { stringValue: '2026-12-01T00:00:00.000Z' },
                    },
                  },
                },
              ]
            : [
                {
                  document: {
                    fields: {
                      id: { stringValue: 'ev1' },
                      flowStage: { stringValue: 'public' },
                      status: { stringValue: 'scheduled' },
                    },
                  },
                },
              ];
        return new Response(JSON.stringify(docs), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    );

    const sitemapRes = await originalFetch(`${baseUrl}/sitemap.xml`);
    expect(sitemapRes.status).toBe(200);
    expect(sitemapRes.headers.get('content-type')).toContain('application/xml');
    const xml = await sitemapRes.text();
    expect(xml).toContain('<loc>https://change-makers.ai.studio/news/hello-world</loc>');
    expect(xml).toContain('<loc>https://change-makers.ai.studio/events/ev1</loc>');
  });
});
