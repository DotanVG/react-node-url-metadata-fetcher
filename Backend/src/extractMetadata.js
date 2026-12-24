import { parse } from 'parse5';

import { SOURCES } from './metadataModel.js';

const MAX_TEXT_LENGTH = 1000;

/**
 * Pulls the useful bits out of a page's HTML.
 *
 * Order of preference throughout: Open Graph → Twitter Card → JSON-LD →
 * plain HTML. That is the order publishers actually curate, so it gives the
 * closest thing to "what this link looks like when shared".
 *
 * Returns the flat metadata fields plus a `sources` map naming the winning
 * source for each one, and `signals`: raw facts the audit needs that are not
 * metadata themselves.
 */
export function extractMetadata(html, baseUrl) {
    const elements = indexElements(parse(html));
    const first = (tag, attribute, value) => elements.get(tag)?.find((element) =>
        !attribute || matchesAttribute(element, attribute, value));
    const { merged: jsonLd, types: jsonLdTypes, errors: jsonLdErrors } = readJsonLd(elements.get('script') ?? []);

    const meta = (tag, key, value, attribute = 'content') =>
        clean(getAttribute(first(tag, key, value), attribute));

    const title = pick(
        [meta('meta', 'property', 'og:title'), SOURCES.OG],
        [meta('meta', 'name', 'og:title'), SOURCES.OG],
        [meta('meta', 'name', 'twitter:title'), SOURCES.TWITTER],
        [clean(jsonLd.headline || jsonLd.name), SOURCES.JSON_LD],
        [clean(textContent(first('title'))), SOURCES.HTML],
        [clean(textContent(first('h1'))), SOURCES.HTML]
    );

    const description = pick(
        [meta('meta', 'property', 'og:description'), SOURCES.OG],
        [meta('meta', 'name', 'og:description'), SOURCES.OG],
        [meta('meta', 'name', 'twitter:description'), SOURCES.TWITTER],
        [meta('meta', 'name', 'description'), SOURCES.HTML],
        [clean(jsonLd.description), SOURCES.JSON_LD]
    );

    const image = pick(
        [meta('meta', 'property', 'og:image:secure_url'), SOURCES.OG],
        [meta('meta', 'property', 'og:image:url'), SOURCES.OG],
        [meta('meta', 'property', 'og:image'), SOURCES.OG],
        [meta('meta', 'name', 'og:image'), SOURCES.OG],
        [meta('meta', 'name', 'twitter:image'), SOURCES.TWITTER],
        [meta('meta', 'name', 'twitter:image:src'), SOURCES.TWITTER],
        [meta('link', 'rel', 'image_src', 'href'), SOURCES.HTML],
        [clean(firstJsonLdImage(jsonLd)), SOURCES.JSON_LD]
    );

    const imageAlt = pick(
        [meta('meta', 'property', 'og:image:alt'), SOURCES.OG],
        [meta('meta', 'name', 'twitter:image:alt'), SOURCES.TWITTER]
    );

    // The hostname is a fallback, not something the page published. Hence
    // `derived`, so an audit never credits the page for it.
    const siteName = pick(
        [meta('meta', 'property', 'og:site_name'), SOURCES.OG],
        [meta('meta', 'name', 'application-name'), SOURCES.HTML],
        [hostnameOf(baseUrl), SOURCES.DERIVED]
    );

    const author = pick(
        [meta('meta', 'name', 'author'), SOURCES.HTML],
        [meta('meta', 'property', 'article:author'), SOURCES.OG],
        [clean(authorFromJsonLd(jsonLd)), SOURCES.JSON_LD]
    );

    const publishedAt = pick(
        [meta('meta', 'property', 'article:published_time'), SOURCES.OG],
        [clean(jsonLd.datePublished), SOURCES.JSON_LD]
    );

    // <html lang> is the document language, not og:locale; crawlers do not
    // read one as the other.
    const locale = pick([meta('meta', 'property', 'og:locale'), SOURCES.OG]);

    const type = pick([meta('meta', 'property', 'og:type'), SOURCES.OG]);
    const themeColor = pick([meta('meta', 'name', 'theme-color'), SOURCES.HTML]);
    const canonical = pick([meta('link', 'rel', 'canonical', 'href'), SOURCES.HTML]);
    const favicon = findFavicon(first, baseUrl);
    const keywords = pick([meta('meta', 'name', 'keywords'), SOURCES.HTML]);

    const fields = {
        title: withValue(title, truncate(title.value)),
        description: withValue(description, truncate(description.value)),
        image: withValue(image, absolute(image.value, baseUrl)),
        imageAlt: withValue(imageAlt, truncate(imageAlt.value, 200)),
        siteName: withValue(siteName, truncate(siteName.value, 200)),
        favicon: withValue(favicon, absolute(favicon.value, baseUrl)),
        type: type,
        author: withValue(author, truncate(author.value, 200)),
        publishedAt: publishedAt,
        canonicalUrl: withValue(canonical, absolute(canonical.value, baseUrl)),
        locale: locale,
        themeColor: themeColor,
        keywords: withValue(keywords, splitKeywords(keywords.value)),
    };

    const metadata = {};
    const sources = {};
    for (const [key, field] of Object.entries(fields)) {
        metadata[key] = field.value;
        sources[key] = isEmpty(field.value) ? null : field.source;
    }

    const robots = (elements.get('meta') ?? [])
        .filter((element) => /^(robots|googlebot)$/i.test(getAttribute(element, 'name') ?? ''))
        .map((element) => clean(getAttribute(element, 'content')))
        .filter(Boolean)
        .join(', ');

    const signals = {
        robots,
        imageDeclared: image.value,
        jsonLd: { types: jsonLdTypes, errors: jsonLdErrors },
    };

    return { ...metadata, sources, signals };
}

const METADATA_TAGS = new Set(['meta', 'link', 'title', 'h1', 'script']);

function* walk(root) {
    if (!root) return;
    const pending = [root];
    while (pending.length) {
        const node = pending.pop();
        yield node;
        // Cheerio walked HTML template contents through its tree adapter too.
        const children = (node.content ?? node).childNodes ?? [];
        for (let index = children.length - 1; index >= 0; index--) {
            pending.push(children[index]);
        }
    }
}

function indexElements(document) {
    const elements = new Map();
    for (const node of walk(document)) {
        if (!METADATA_TAGS.has(node.tagName)) continue;
        if (!elements.has(node.tagName)) elements.set(node.tagName, []);
        elements.get(node.tagName).push(node);
    }
    return elements;
}

const getAttribute = (element, name) => element?.attrs?.find((attribute) => attribute.name === name && !attribute.prefix)?.value;

function matchesAttribute(element, name, value) {
    const actual = getAttribute(element, name);
    // HTML's rel and type attribute matching is ASCII case-insensitive.
    return name === 'rel' || name === 'type' ? actual?.toLowerCase() === value : actual === value;
}

function textContent(element) {
    const segments = [];
    for (const node of walk(element)) {
        if (node.nodeName === '#text') segments.push(node.value);
    }
    return segments.join('');
}

function pick(...candidates) {
    for (const [value, source] of candidates) {
        if (value) return { value, source };
    }
    return { value: '', source: null };
}

const withValue = (field, value) => ({ value, source: field.source });

const isEmpty = (value) => (Array.isArray(value) ? value.length === 0 : !value);

function clean(value) {
    if (typeof value !== 'string') return '';
    return value.replace(/\s+/g, ' ').trim();
}

function truncate(value, max = MAX_TEXT_LENGTH) {
    if (!value) return '';
    return value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;
}

function absolute(value, baseUrl) {
    if (!value) return '';
    try {
        const resolved = new URL(value, baseUrl);
        // Never hand the client a javascript: or data: URL to render.
        if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
            return '';
        }
        return resolved.href;
    } catch {
        return '';
    }
}

function hostnameOf(baseUrl) {
    try {
        return new URL(baseUrl).hostname.replace(/^www\./, '');
    } catch {
        return '';
    }
}

function findFavicon(first, baseUrl) {
    const candidates = [
        // What the page declares as its icon wins; apple-touch-icon is a
        // home-screen asset and only a fallback.
        'icon',
        'shortcut icon',
        'alternate icon',
        'apple-touch-icon',
        'mask-icon',
    ];

    for (const rel of candidates) {
        const href = clean(getAttribute(first('link', 'rel', rel), 'href'));
        if (href && absolute(href, baseUrl)) {
            return { value: href, source: SOURCES.HTML };
        }
    }

    // Nearly every site serves /favicon.ico even without declaring it, but
    // guessing is not the same as the page declaring an icon.
    return { value: '/favicon.ico', source: SOURCES.DERIVED };
}

function splitKeywords(value) {
    if (!value) return [];
    return value
        .split(',')
        .map((keyword) => clean(keyword))
        .filter(Boolean)
        .slice(0, 15);
}

function readJsonLd(scripts) {
    const merged = {};
    const types = new Set();
    const errors = [];

    for (const element of scripts) {
        if (!matchesAttribute(element, 'type', 'application/ld+json')) continue;
        const raw = textContent(element);
        if (!raw.trim()) continue;

        let parsed;
        try {
            parsed = JSON.parse(raw);
        } catch (error) {
            // Common, and invisible to the author, so report it rather than
            // silently skipping the block.
            errors.push(error.message);
            continue;
        }

        const entries = []
            .concat(parsed)
            .flatMap((entry) => (entry?.['@graph'] ? entry['@graph'] : entry));

        for (const entry of entries) {
            if (!entry || typeof entry !== 'object') continue;
            for (const type of [].concat(entry['@type'] ?? [])) {
                if (typeof type === 'string') types.add(type);
            }
            for (const [key, value] of Object.entries(entry)) {
                if (merged[key] === undefined && value !== null) {
                    merged[key] = value;
                }
            }
        }
    }

    return { merged, types: [...types], errors };
}

function firstJsonLdImage(jsonLd) {
    const image = jsonLd.image ?? jsonLd.thumbnailUrl;
    const candidate = Array.isArray(image) ? image[0] : image;
    if (typeof candidate === 'string') return candidate;
    if (candidate && typeof candidate === 'object') return candidate.url || '';
    return '';
}

function authorFromJsonLd(jsonLd) {
    const author = Array.isArray(jsonLd.author) ? jsonLd.author[0] : jsonLd.author;
    if (typeof author === 'string') return author;
    if (author && typeof author === 'object') return author.name || '';
    return '';
}
