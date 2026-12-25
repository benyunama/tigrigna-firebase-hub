/**
 * Edge SEO Renderer & Dynamic Sitemaps for `fiskasport.com` (`cloudflare-worker/src/edge-seo.js`)
 * -----------------------------------------------------------------------------------------------
 * Serves:
 *   - `GET /n/{id}`           -> Edge-injected `<html lang="ti">`, `<title>`, meta description,
 *                                canonical URL, Open Graph tags, and valid `NewsArticle` JSON-LD
 *                                (always preserving exact ISO `datePublished` & `dateModified`).
 *   - `GET /hub/{slug}`       -> Entity Hub page SEO metadata + `CollectionPage` JSON-LD.
 *   - `GET /sitemap.xml`      -> Dynamic XML sitemap (homepage + all `/hub/{slug}` + recent `/n/{id}`).
 *   - `GET /news-sitemap.xml` -> Google News sitemap for articles published within the last 48 hours
 *                                (`<news:language>ti</news:language>`).
 *   - `GET /robots.txt`       -> Crawler rules pointing to both `/sitemap.xml` and `/news-sitemap.xml`.
 *
 * Sport-First isolation:
 *   - `/` and sports sitemaps stay 100% sports-only; future non-sport sections (`/economy`,
 *     `/tech`, `/science`) can be mounted independently without touching sports routes or sitemaps.
 */

import { HUBS_CATALOG, getHubBySlug } from './hubs-data.js';

export const CANONICAL_SITE_ORIGIN = 'https://fiskasport.com';
export const DEFAULT_ORIGIN_SHELL_URL = 'https://fiskasport.web.app';
export const DEFAULT_FIRESTORE_PROJECT = 'tigrigna-heritage-hub';
export const DEFAULT_OG_IMAGE = 'https://fiskasport.com/icon-512.png?v=20261222';
export const NEWS_SITEMAP_WINDOW_MS = 48 * 60 * 60 * 1000;

export function escapeHtmlAttr(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function safeJsonLdStringify(obj) {
  return JSON.stringify(obj, null, 2).replace(/<\/script/gi, '<\\/script');
}

function extractFirestoreField(fields, key) {
  const f = fields && fields[key];
  if (!f) return '';
  if (typeof f.stringValue === 'string') return f.stringValue;
  if (typeof f.timestampValue === 'string') return f.timestampValue;
  if (typeof f.booleanValue === 'boolean') return f.booleanValue;
  if (typeof f.integerValue === 'string') return Number(f.integerValue);
  return '';
}

export function decodeFirestoreArticleDoc(doc, fallbackId = '') {
  if (!doc || !doc.fields) return null;
  const f = doc.fields;
  const hidden = Boolean(extractFirestoreField(f, 'hidden'));
  if (hidden) return null;
  const name = String(doc.name || '');
  const id = fallbackId || name.split('/').pop() || '';
  const tiTitle = String(extractFirestoreField(f, 'tiTitle') || '').trim();
  const tiBody = String(extractFirestoreField(f, 'tiBody') || extractFirestoreField(f, 'tiSummary') || '').trim();
  const enTitle = String(extractFirestoreField(f, 'enTitle') || '').trim();
  const enBody = String(extractFirestoreField(f, 'enBody') || extractFirestoreField(f, 'enSummary') || '').trim();
  const publishedAt = String(
    extractFirestoreField(f, 'publishedAt') ||
      extractFirestoreField(f, 'createdAt') ||
      extractFirestoreField(f, 'updatedAt') ||
      doc.updateTime ||
      ''
  ).trim();
  const updatedAt = String(extractFirestoreField(f, 'updatedAt') || doc.updateTime || publishedAt).trim();
  const src = String(extractFirestoreField(f, 'src') || extractFirestoreField(f, 'tag') || 'ፊስካ ስፖርት').trim();
  const tag = String(extractFirestoreField(f, 'tag') || '').trim();
  const storyTag = String(extractFirestoreField(f, 'storyTag') || '').trim();
  const url = String(extractFirestoreField(f, 'url') || '').trim();
  const imageUrl = String(extractFirestoreField(f, 'imageUrl') || '').trim();

  return {
    id,
    tiTitle,
    tiBody,
    enTitle,
    enBody,
    publishedAt,
    updatedAt,
    src,
    tag,
    storyTag,
    url,
    imageUrl,
  };
}

export function deriveArticleHeadline(art) {
  const raw = String(art?.tiTitle || art?.tiBody || art?.enTitle || art?.enBody || '').replace(/\s+/g, ' ').trim();
  if (!raw) return 'ፊስካ ስፖርት — ዜና ስፖርት ብትግርኛ';
  const firstSent = raw.split(/[።!?]/)[0].trim();
  const cand = firstSent.length >= 12 ? firstSent : raw;
  return cand.length > 110 ? `${cand.slice(0, 107).trim()}...` : cand;
}

export function deriveArticleDescription(art) {
  const raw = String(art?.tiBody || art?.enBody || art?.tiTitle || art?.enTitle || '').replace(/\s+/g, ' ').trim();
  if (!raw) return 'ፊስካ ስፖርት — እዋናዊ ዜናን ውጽኢትን ኩዕሶ እግሪ ብትግርኛ።';
  return raw.length > 160 ? `${raw.slice(0, 157).trim()}...` : raw;
}

export function buildNewsArticleJsonLd(art, canonicalUrl) {
  const headline = deriveArticleHeadline(art);
  const description = deriveArticleDescription(art);
  const datePublished = art?.publishedAt || new Date().toISOString();
  const dateModified = art?.updatedAt || datePublished;
  const image = art?.imageUrl && /^https:\/\//i.test(art.imageUrl) ? art.imageUrl : DEFAULT_OG_IMAGE;

  return {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': canonicalUrl,
    },
    headline,
    description,
    image: [image],
    inLanguage: art?.tiBody || art?.tiTitle ? 'ti' : 'en',
    articleSection: 'Sports',
    datePublished,
    dateModified,
    author: {
      '@type': 'Organization',
      name: 'Fiska Sport',
      alternateName: 'ፊስካ ስፖርት',
      url: `${CANONICAL_SITE_ORIGIN}/`,
    },
    publisher: {
      '@type': 'Organization',
      name: 'Fiska Sport',
      alternateName: 'ፊስካ ስፖርት',
      url: `${CANONICAL_SITE_ORIGIN}/`,
      logo: {
        '@type': 'ImageObject',
        url: 'https://fiskasport.com/icon-512.png',
      },
    },
  };
}

export function buildHubJsonLd(hub, canonicalUrl) {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': canonicalUrl,
        url: canonicalUrl,
        name: `${hub.tiName} (${hub.enName}) — ፊስካ ስፖርት`,
        description: hub.introTi,
        inLanguage: 'ti',
        isPartOf: {
          '@type': 'WebSite',
          name: 'Fiska Sport',
          alternateName: 'ፊስካ ስፖርት',
          url: `${CANONICAL_SITE_ORIGIN}/`,
        },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'ፊስካ ስፖርት', item: `${CANONICAL_SITE_ORIGIN}/` },
          { '@type': 'ListItem', position: 2, name: hub.tiName, item: canonicalUrl },
        ],
      },
    ],
  };
}

function buildFallbackShellHtml({ title, description, canonicalUrl, ogType, ogImage, jsonLd, bodyHtml }) {
  return [
    '<!DOCTYPE html>',
    '<html lang="ti">',
    '<head>',
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${escapeHtmlAttr(title)}</title>`,
    `<meta name="description" content="${escapeHtmlAttr(description)}">`,
    `<link rel="canonical" href="${escapeHtmlAttr(canonicalUrl)}">`,
    '<meta property="og:site_name" content="ፊስካ ስፖርት — Fiska Sport">',
    `<meta property="og:title" content="${escapeHtmlAttr(title)}">`,
    `<meta property="og:description" content="${escapeHtmlAttr(description)}">`,
    `<meta property="og:type" content="${escapeHtmlAttr(ogType)}">`,
    `<meta property="og:url" content="${escapeHtmlAttr(canonicalUrl)}">`,
    `<meta property="og:image" content="${escapeHtmlAttr(ogImage)}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:title" content="${escapeHtmlAttr(title)}">`,
    `<meta name="twitter:description" content="${escapeHtmlAttr(description)}">`,
    `<meta name="twitter:image" content="${escapeHtmlAttr(ogImage)}">`,
    `<script type="application/ld+json">\n${safeJsonLdStringify(jsonLd)}\n</script>`,
    '<link rel="stylesheet" href="/styles.css?v=7.8">',
    '</head>',
    '<body>',
    bodyHtml || '',
    '<script src="/app.js?v=7.8" defer></script>',
    '</body>',
    '</html>',
  ].join('\n');
}

export function injectEdgeSeoIntoHtml(shellHtml, { title, description, canonicalUrl, ogType = 'article', ogImage = DEFAULT_OG_IMAGE, jsonLd, semanticPreviewHtml = '' }) {
  let html = String(shellHtml || '');
  if (!html || !/<head[\s>]/i.test(html)) {
    return buildFallbackShellHtml({ title, description, canonicalUrl, ogType, ogImage, jsonLd, bodyHtml: semanticPreviewHtml });
  }

  // Ensure <html lang="ti">
  if (/<html\b[^>]*>/i.test(html)) {
    html = html.replace(/<html\b[^>]*>/i, '<html lang="ti">');
  }

  // Strip existing SEO meta/title/canonical/JSON-LD tags to avoid duplicates
  html = html
    .replace(/<title>[\s\S]*?<\/title>/gi, '')
    .replace(/<meta\s+[^>]*name=["']description["'][^>]*>/gi, '')
    .replace(/<meta\s+[^>]*property=["']og:[^"']+["'][^>]*>/gi, '')
    .replace(/<meta\s+[^>]*name=["']twitter:[^"']+["'][^>]*>/gi, '')
    .replace(/<link\s+[^>]*rel=["']canonical["'][^>]*>/gi, '')
    .replace(/<script\s+type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi, '');

  const seoHeadBlock = [
    `<title>${escapeHtmlAttr(title)}</title>`,
    `<meta name="description" content="${escapeHtmlAttr(description)}">`,
    `<link rel="canonical" href="${escapeHtmlAttr(canonicalUrl)}">`,
    '<meta property="og:site_name" content="ፊስካ ስፖርት — Fiska Sport">',
    `<meta property="og:title" content="${escapeHtmlAttr(title)}">`,
    `<meta property="og:description" content="${escapeHtmlAttr(description)}">`,
    `<meta property="og:type" content="${escapeHtmlAttr(ogType)}">`,
    `<meta property="og:url" content="${escapeHtmlAttr(canonicalUrl)}">`,
    `<meta property="og:image" content="${escapeHtmlAttr(ogImage)}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:title" content="${escapeHtmlAttr(title)}">`,
    `<meta name="twitter:description" content="${escapeHtmlAttr(description)}">`,
    `<meta name="twitter:image" content="${escapeHtmlAttr(ogImage)}">`,
    `<script type="application/ld+json">\n${safeJsonLdStringify(jsonLd)}\n</script>`,
  ].join('\n');

  html = html.replace(/<\/head>/i, `${seoHeadBlock}\n</head>`);

  if (semanticPreviewHtml && /<section\s+id=["']articleView["'][^>]*><\/section>/i.test(html)) {
    html = html.replace(
      /<section\s+id=["']articleView["'][^>]*><\/section>/i,
      `<section id="articleView" class="art-view hide" aria-label="Article reader">${semanticPreviewHtml}</section>`
    );
  }
  return html;
}

async function fetchOriginShellHtml(env, fetchImpl) {
  const originBase = String(env?.ORIGIN_BASE_URL || DEFAULT_ORIGIN_SHELL_URL).replace(/\/+$/, '');
  try {
    const resp = await fetchImpl(`${originBase}/index.html`, { method: 'GET' });
    if (resp && resp.ok) {
      const txt = await resp.text();
      if (txt && /<head[\s>]/i.test(txt)) return txt;
    }
  } catch {
    // Fallback to built-in semantic shell
  }
  return '';
}

async function fetchFirestoreArticleById(articleId, env, fetchImpl) {
  const project = String(env?.FIREBASE_PROJECT_ID || DEFAULT_FIRESTORE_PROJECT).trim();
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(project)}/databases/(default)/documents/apps/sports/articles/${encodeURIComponent(articleId)}`;
  try {
    const resp = await fetchImpl(url, { method: 'GET' });
    if (!resp || !resp.ok) return null;
    const doc = await resp.json();
    return decodeFirestoreArticleDoc(doc, articleId);
  } catch {
    return null;
  }
}

async function fetchRecentFirestoreArticles(env, fetchImpl, pageSize = 120) {
  const project = String(env?.FIREBASE_PROJECT_ID || DEFAULT_FIRESTORE_PROJECT).trim();
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(project)}/databases/(default)/documents/apps/sports/articles?pageSize=${pageSize}&orderBy=publishedAt%20desc`;
  try {
    const resp = await fetchImpl(url, { method: 'GET' });
    if (!resp || !resp.ok) return [];
    const data = await resp.json();
    const docs = Array.isArray(data?.documents) ? data.documents : [];
    return docs.map((d) => decodeFirestoreArticleDoc(d)).filter((a) => a && a.id && (a.tiBody || a.tiTitle || a.enBody));
  } catch {
    return [];
  }
}

export async function handleArticleSeoRequest(articleId, env = {}, fetchImpl = fetch) {
  const cleanId = decodeURIComponent(String(articleId || '').trim());
  const canonicalUrl = `${CANONICAL_SITE_ORIGIN}/n/${encodeURIComponent(cleanId)}`;
  const [art, shellHtml] = await Promise.all([
    fetchFirestoreArticleById(cleanId, env, fetchImpl),
    fetchOriginShellHtml(env, fetchImpl),
  ]);

  if (!art) {
    const fallbackTitle = 'ፊስካ ስፖርት | Fiska Sport — ዜና ስፖርት ብትግርኛ';
    const fallbackDesc = 'እዋናዊ ዜናታትን ውጽኢትን ኩዕሶ እግሪ ብትግርኛ ኣብ ፊስካ ስፖርት።';
    const html = injectEdgeSeoIntoHtml(shellHtml, {
      title: fallbackTitle,
      description: fallbackDesc,
      canonicalUrl,
      ogType: 'article',
      jsonLd: buildNewsArticleJsonLd({ id: cleanId, publishedAt: new Date().toISOString() }, canonicalUrl),
    });
    return new Response(html, {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=120' },
    });
  }

  const headline = deriveArticleHeadline(art);
  const description = deriveArticleDescription(art);
  const title = `${headline} | ፊስካ ስፖርት`;
  const ogImage = art.imageUrl && /^https:\/\//i.test(art.imageUrl) ? art.imageUrl : DEFAULT_OG_IMAGE;
  const jsonLd = buildNewsArticleJsonLd(art, canonicalUrl);
  const semanticPreviewHtml = `<article class="art-card" data-published-at="${escapeHtmlAttr(art.publishedAt)}"><h1 class="art-title">${escapeHtmlAttr(headline)}</h1><p class="art-body">${escapeHtmlAttr(art.tiBody || art.enBody)}</p></article>`;

  const html = injectEdgeSeoIntoHtml(shellHtml, {
    title,
    description,
    canonicalUrl,
    ogType: 'article',
    ogImage,
    jsonLd,
    semanticPreviewHtml,
  });

  return new Response(html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300' },
  });
}

export async function handleHubSeoRequest(slug, env = {}, fetchImpl = fetch) {
  const hub = getHubBySlug(slug);
  if (!hub) {
    return new Response(
      '<!DOCTYPE html><html lang="ti"><head><meta charset="UTF-8"><title>Not Found | ፊስካ ስፖርት</title></head><body><h1>404 — Hub Not Found</h1><p><a href="/">ፊስካ ስፖርት</a></p></body></html>',
      { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }

  const canonicalUrl = `${CANONICAL_SITE_ORIGIN}/hub/${encodeURIComponent(hub.slug)}`;
  const shellHtml = await fetchOriginShellHtml(env, fetchImpl);
  const title = `${hub.tiName} (${hub.enName}) — ዜናን ውጽኢትን | ፊስካ ስፖርት`;
  const description = hub.introTi;
  const jsonLd = buildHubJsonLd(hub, canonicalUrl);
  const semanticPreviewHtml = `<section class="hub-card"><h1 class="art-title">${escapeHtmlAttr(hub.tiName)} (${escapeHtmlAttr(hub.enName)})</h1><p class="hub-intro">${escapeHtmlAttr(hub.introTi)}</p></section>`;

  const html = injectEdgeSeoIntoHtml(shellHtml, {
    title,
    description,
    canonicalUrl,
    ogType: 'website',
    ogImage: DEFAULT_OG_IMAGE,
    jsonLd,
    semanticPreviewHtml,
  });

  return new Response(html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=600' },
  });
}

export async function handleSitemapXmlRequest(env = {}, fetchImpl = fetch) {
  const articles = await fetchRecentFirestoreArticles(env, fetchImpl, 120);
  const urls = [
    { loc: `${CANONICAL_SITE_ORIGIN}/`, changefreq: 'hourly', priority: '1.0' },
    ...HUBS_CATALOG.map((h) => ({
      loc: `${CANONICAL_SITE_ORIGIN}/hub/${encodeURIComponent(h.slug)}`,
      changefreq: 'daily',
      priority: '0.8',
    })),
    ...articles.map((a) => ({
      loc: `${CANONICAL_SITE_ORIGIN}/n/${encodeURIComponent(a.id)}`,
      lastmod: a.updatedAt || a.publishedAt || '',
      changefreq: 'daily',
      priority: '0.7',
    })),
  ];

  const xml =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls
      .map(
        (u) =>
          `  <url>\n    <loc>${escapeXml(u.loc)}</loc>\n` +
          (u.lastmod ? `    <lastmod>${escapeXml(u.lastmod)}</lastmod>\n` : '') +
          `    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`
      )
      .join('\n') +
    '\n</urlset>\n';

  return new Response(xml, {
    status: 200,
    headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=600' },
  });
}

export async function handleNewsSitemapXmlRequest(env = {}, fetchImpl = fetch, nowMs = Date.now()) {
  const articles = await fetchRecentFirestoreArticles(env, fetchImpl, 120);
  const recent48h = articles.filter((a) => {
    const ms = a.publishedAt ? Date.parse(a.publishedAt) : NaN;
    return Number.isFinite(ms) && nowMs - ms <= NEWS_SITEMAP_WINDOW_MS && nowMs - ms >= -5 * 60 * 1000;
  });

  const xml =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">\n' +
    recent48h
      .map((a) => {
        const loc = `${CANONICAL_SITE_ORIGIN}/n/${encodeURIComponent(a.id)}`;
        const title = deriveArticleHeadline(a);
        return (
          '  <url>\n' +
          `    <loc>${escapeXml(loc)}</loc>\n` +
          '    <news:news>\n' +
          '      <news:publication>\n' +
          '        <news:name>ፊስካ ስፖርት</news:name>\n' +
          '        <news:language>ti</news:language>\n' +
          '      </news:publication>\n' +
          `      <news:publication_date>${escapeXml(a.publishedAt)}</news:publication_date>\n` +
          `      <news:title>${escapeXml(title)}</news:title>\n` +
          '    </news:news>\n' +
          '  </url>'
        );
      })
      .join('\n') +
    '\n</urlset>\n';

  return new Response(xml, {
    status: 200,
    headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=300' },
  });
}

export function handleRobotsTxtRequest() {
  const body = [
    'User-agent: *',
    'Allow: /',
    'Disallow: /chat.html',
    '',
    `Sitemap: ${CANONICAL_SITE_ORIGIN}/sitemap.xml`,
    `Sitemap: ${CANONICAL_SITE_ORIGIN}/news-sitemap.xml`,
    '',
  ].join('\n');
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
  });
}
