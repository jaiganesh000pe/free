import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const ROOT_DIR = process.cwd();
const PINS_FILE = path.join(ROOT_DIR, 'scripts', 'pins.txt');
const CARDS_DIR = path.join(ROOT_DIR, 'public', 'assets', 'cards');
const MANIFEST_FILE = path.join(CARDS_DIR, 'manifest.json');
const REPORT_FILE = path.join(ROOT_DIR, 'scripts', 'pins-report.txt');

const CONCURRENCY = 2;
const TIMEOUT_MS = 20000;
const RETRY_DELAYS_MS = [1000, 2000, 4000];
const MAX_WIDTH = 1400;
const MAX_BYTES = 180 * 1024;
const START_QUALITY = 82;
const QUALITY_STEP = 6;
const MIN_QUALITY = 50;

const MANUAL_HINT =
  'Open the link, right-click the image, Save image, convert at squoosh.app to WebP, and save it as public/assets/cards/<filename>.webp, then run npm run pins again.';

const CHROME_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept:
    'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

const MAIN_CATEGORY_IDS = [
  'web-development',
  'saas',
  'ai-software',
  'ecommerce',
  'ui-ux',
  'business-websites',
  'custom-software',
  'mobile-apps',
  'fintech',
  'healthtech',
  'real-estate',
  'edtech',
  'creative-portfolios',
];

const CATEGORY_ALIASES = [
  {
    id: 'web-development',
    exact: ['web development', 'web-development', 'web dev', 'website development'],
    keywords: ['web development', 'web dev'],
  },
  {
    id: 'saas',
    exact: ['saas', 'saas applications', 'saas apps', 'saas app', 'cloud platforms'],
    keywords: ['saas'],
  },
  {
    id: 'ai-software',
    exact: ['ai software', 'ai-software', 'ai', 'artificial intelligence', 'applied intelligence'],
    keywords: ['ai software', 'artificial intelligence'],
  },
  {
    id: 'ecommerce',
    exact: ['ecommerce', 'e-commerce', 'e commerce', 'online store', 'digital flagships'],
    keywords: ['ecommerce', 'e-commerce'],
  },
  {
    id: 'ui-ux',
    exact: ['ui-ux', 'ui/ux', 'ui ux', 'ui/ux design', 'ui ux design', 'design systems'],
    keywords: ['ui/ux', 'ui ux', 'ui-ux'],
  },
  {
    id: 'business-websites',
    exact: ['business websites', 'business-websites', 'business website', 'corporate websites'],
    keywords: ['business web', 'corporate web'],
  },
  {
    id: 'custom-software',
    exact: ['custom software', 'custom-software', 'bespoke software', 'bespoke systems'],
    keywords: ['custom software', 'bespoke'],
  },
  {
    id: 'mobile-apps',
    exact: [
      'mobile-apps',
      'mobile apps',
      'mobile applications',
      'mobile web apps',
      'mobile app',
      'progressive web apps',
    ],
    keywords: ['mobile'],
  },
  {
    id: 'fintech',
    exact: ['fintech', 'fintech platforms', 'finance', 'wealth & banking'],
    keywords: ['fintech'],
  },
  {
    id: 'healthtech',
    exact: ['healthtech', 'health tech', 'healthcare', 'healthcare portals', 'healthcare portal'],
    keywords: ['health'],
  },
  {
    id: 'real-estate',
    exact: ['real-estate', 'real estate', 'real estate tech', 'architectural property'],
    keywords: ['real estate', 'property'],
  },
  {
    id: 'edtech',
    exact: ['edtech', 'edtech systems', 'education', 'digital learning'],
    keywords: ['edtech', 'education', 'learning'],
  },
  {
    id: 'creative-portfolios',
    exact: ['creative-portfolios', 'creative portfolios', 'creative portfolio', 'portfolios'],
    keywords: ['creative portfolio', 'portfolio'],
  },
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stripTrailingSpacesAndPercent20(raw) {
  let s = raw.trim();
  while (s.endsWith('%20')) {
    s = s.slice(0, -3).trim();
  }
  return s;
}

function matchCategoryId(rawName) {
  const normalized = rawName
    .toLowerCase()
    .replace(/[_/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) return null;

  for (const entry of CATEGORY_ALIASES) {
    if (entry.exact.includes(normalized) || entry.id === rawName.toLowerCase().trim()) {
      return entry.id;
    }
  }

  for (const entry of CATEGORY_ALIASES) {
    if (entry.keywords.some((kw) => normalized.includes(kw))) {
      return entry.id;
    }
  }

  return null;
}

function parsePinLines(rawPins) {
  const lines = rawPins
    .split(/\r?\n/)
    .map(stripTrailingSpacesAndPercent20)
    .filter((line) => line.length > 0 && !line.startsWith('#'));

  const entries = [];
  let unnamedSeq = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const pipeIdx = line.indexOf('|');

    if (pipeIdx !== -1) {
      const rawName = line.slice(0, pipeIdx).trim();
      const pinUrl = stripTrailingSpacesAndPercent20(line.slice(pipeIdx + 1));
      const matchedId = matchCategoryId(rawName);

      if (matchedId) {
        const fileName = `main-${matchedId}.webp`;
        entries.push({
          lineNumber: i + 1,
          rawName,
          categoryId: matchedId,
          pinUrl,
          fileName,
          publicPath: `/assets/cards/${fileName}`,
        });
        continue;
      }

      console.warn(
        `Warning: Unknown category name "${rawName}" on line ${i + 1}; treating as unnamed pool pin.`,
      );
      unnamedSeq += 1;
      const fileName = `pin-${String(unnamedSeq).padStart(2, '0')}.webp`;
      entries.push({
        lineNumber: i + 1,
        rawName,
        categoryId: null,
        pinUrl,
        fileName,
        publicPath: `/assets/cards/${fileName}`,
      });
    } else {
      unnamedSeq += 1;
      const fileName = `pin-${String(unnamedSeq).padStart(2, '0')}.webp`;
      entries.push({
        lineNumber: i + 1,
        rawName: null,
        categoryId: null,
        pinUrl: line,
        fileName,
        publicPath: `/assets/cards/${fileName}`,
      });
    }
  }

  return entries;
}

function unescapeHtmlEntities(str) {
  return str
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\\u002F/gi, '/');
}

function extractImageUrlFromHtml(html) {
  const metaMatches = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of metaMatches) {
    const hasOgImage =
      /property\s*=\s*(?:"og:image"|'og:image')/i.test(tag) ||
      /name\s*=\s*(?:"og:image"|'og:image'|"twitter:image"|'twitter:image')/i.test(tag);
    if (!hasOgImage) continue;

    const contentMatch = tag.match(/content\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
    const rawContent = contentMatch?.[1] ?? contentMatch?.[2];
    if (rawContent) {
      const cleaned = unescapeHtmlEntities(rawContent.trim());
      if (/^https?:\/\//i.test(cleaned)) {
        return cleaned;
      }
    }
  }

  const ldJsonMatches =
    html.match(
      /<script\b[^>]*type\s*=\s*(?:"application\/ld\+json"|'application\/ld\+json')[^>]*>([\s\S]*?)<\/script>/gi,
    ) ?? [];
  for (const block of ldJsonMatches) {
    const inner = block.replace(/^<script[^>]*>|<\/script>$/gi, '');
    const pinimgInLd = inner.match(/https:\/\/i\.pinimg\.com\/[^\s"'<>\\]+/i);
    if (pinimgInLd?.[0]) {
      return unescapeHtmlEntities(pinimgInLd[0]);
    }
  }

  const pinimgMatch = html.match(/https:\/\/i\.pinimg\.com\/[^\s"'<>\\]+/i);
  if (pinimgMatch?.[0]) {
    return unescapeHtmlEntities(pinimgMatch[0]);
  }

  return null;
}

function buildImageCandidates(foundUrl) {
  const candidates = [];
  const sizePattern = /\/(?:236x|474x|564x|736x)\//i;

  if (sizePattern.test(foundUrl)) {
    candidates.push(foundUrl.replace(sizePattern, '/originals/'));
    candidates.push(foundUrl.replace(sizePattern, '/736x/'));
  }
  candidates.push(foundUrl);

  return [...new Set(candidates)];
}

async function fetchWithRetries(url, acceptHeader) {
  let lastErr = null;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          ...CHROME_HEADERS,
          Accept: acceptHeader,
        },
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt < RETRY_DELAYS_MS.length) {
        await sleep(RETRY_DELAYS_MS[attempt]);
      }
    }
  }
  throw lastErr ?? new Error('Unknown fetch error');
}

async function convertToWebpUnderLimit(inputBuffer) {
  const resized = sharp(inputBuffer)
    .rotate()
    .resize({ width: MAX_WIDTH, fit: 'inside', withoutEnlargement: true });

  let bestBuffer = null;
  let usedQuality = START_QUALITY;

  for (let q = START_QUALITY; q >= MIN_QUALITY; q -= QUALITY_STEP) {
    const out = await resized.clone().webp({ quality: q }).toBuffer();
    bestBuffer = out;
    usedQuality = q;
    if (out.byteLength <= MAX_BYTES) {
      return { buffer: out, quality: q };
    }
  }

  return { buffer: bestBuffer, quality: usedQuality };
}

async function fileExists(filePath) {
  try {
    const stat = await fs.stat(filePath);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

async function processPin(entry) {
  const outPath = path.join(CARDS_DIR, entry.fileName);

  if (await fileExists(outPath)) {
    const stat = await fs.stat(outPath);
    return {
      ...entry,
      status: 'OK',
      note: `skipped existing (${Math.round(stat.size / 1024)} KB)`,
    };
  }

  try {
    const pageRes = await fetchWithRetries(entry.pinUrl, CHROME_HEADERS.Accept);
    const html = await pageRes.text();
    const imageUrl = extractImageUrlFromHtml(html);

    if (!imageUrl) {
      return {
        ...entry,
        status: 'FAILED',
        reason: `Could not find og:image or i.pinimg.com URL in resolved page (${pageRes.url})`,
      };
    }

    const candidates = buildImageCandidates(imageUrl);
    let imageBuffer = null;
    let chosenUrl = null;
    let lastCandidateErr = null;

    for (const candidateUrl of candidates) {
      try {
        const imgRes = await fetchWithRetries(
          candidateUrl,
          'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        );
        const contentType = imgRes.headers.get('content-type') || '';
        if (contentType && !contentType.startsWith('image/')) {
          throw new Error(`Unexpected content-type: ${contentType}`);
        }
        const ab = await imgRes.arrayBuffer();
        imageBuffer = Buffer.from(ab);
        chosenUrl = candidateUrl;
        break;
      } catch (err) {
        lastCandidateErr = err;
      }
    }

    if (!imageBuffer) {
      return {
        ...entry,
        status: 'FAILED',
        reason: `Image download failed (${lastCandidateErr?.message || 'unknown error'})`,
      };
    }

    const { buffer: webpBuffer, quality } = await convertToWebpUnderLimit(imageBuffer);
    await fs.writeFile(outPath, webpBuffer);

    return {
      ...entry,
      status: 'OK',
      note: `${Math.round(webpBuffer.byteLength / 1024)} KB, q=${quality}, src=${chosenUrl}`,
    };
  } catch (err) {
    return {
      ...entry,
      status: 'FAILED',
      reason: err?.message || String(err),
    };
  }
}

async function runPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;

  async function next() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => next());
  await Promise.all(workers);
  return results;
}

async function main() {
  await fs.mkdir(CARDS_DIR, { recursive: true });

  let rawPins = '';
  try {
    rawPins = await fs.readFile(PINS_FILE, 'utf8');
  } catch (err) {
    console.error(`Failed to read ${PINS_FILE}:`, err?.message || err);
    process.exitCode = 0;
    return;
  }

  const entries = parsePinLines(rawPins);
  const results = entries.length > 0 ? await runPool(entries, CONCURRENCY, processPin) : [];

  const named = {};
  const pool = [];
  for (const r of results) {
    const outPath = path.join(CARDS_DIR, r.fileName);
    if (!(await fileExists(outPath))) continue;
    if (r.categoryId) {
      named[r.categoryId] = r.publicPath;
    } else {
      pool.push(r.publicPath);
    }
  }

  await fs.writeFile(MANIFEST_FILE, JSON.stringify({ named, pool }, null, 2) + '\n', 'utf8');

  const okList = results.filter((r) => r.status === 'OK');
  const failedList = results.filter((r) => r.status === 'FAILED');

  let poolCursor = 0;
  const mainCardTable = MAIN_CATEGORY_IDS.map((categoryId, idx) => {
    const cardNo = String(idx + 1).padStart(2, '0');
    if (named[categoryId]) {
      return `  ${cardNo} | ${categoryId.padEnd(20)} | ${named[categoryId]} (named)`;
    }
    const poolFile = pool.length > 0 ? pool[poolCursor % pool.length] : '(none - flat fallback)';
    poolCursor += 1;
    return `  ${cardNo} | ${categoryId.padEnd(20)} | ${poolFile} (pool)`;
  });

  const reportLines = [
    `Pins report (${new Date().toISOString()})`,
    `Total pins: ${results.length}`,
    `OK (${okList.length}):`,
    ...okList.map(
      (r) =>
        `  [OK] ${r.fileName} (${r.categoryId ? `named:${r.categoryId}` : 'pool'}) <- ${r.pinUrl} (${r.note})`,
    ),
    `FAILED (${failedList.length}):`,
    ...failedList.map(
      (r) =>
        `  [FAILED] ${r.fileName} (${r.categoryId ? `named:${r.categoryId}` : 'pool'}) <- ${r.pinUrl} (${r.reason})`,
    ),
    '',
    'Final Mapping Table (13 Main Cards):',
    ...mainCardTable,
    '',
    `Pool Images (${pool.length}):`,
    ...pool.map((p, i) => `  pool[${i}] -> ${p}`),
    '',
  ];

  await fs.writeFile(REPORT_FILE, reportLines.join('\n'), 'utf8');

  console.log(`Processed ${results.length} pin(s): ${okList.length} OK, ${failedList.length} FAILED.`);
  console.log(
    `Manifest written to public/assets/cards/manifest.json (${Object.keys(named).length} named, ${pool.length} pool).`,
  );
  if (failedList.length > 0) {
    console.log(MANUAL_HINT);
  }

  process.exitCode = 0;
}

main().catch((err) => {
  console.error('download-pins error:', err);
  process.exitCode = 0;
});
