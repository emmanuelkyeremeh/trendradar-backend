import Parser from 'rss-parser';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const parser = new Parser({
  timeout: 10000,
  maxRedirects: 5,
  customFields: {
    item: [
      ['media:content', 'mediaContent'],
      ['media:thumbnail', 'mediaThumbnail'],
      ['enclosure', 'enclosure'],
    ],
  },
});

/**
 * Get RSS feed sources configuration
 * Uses environment variables with fallback to default URLs
 * @returns {Array} Array of RSS source configurations
 */
function getRssSources() {
  const maxArticles = parseInt(process.env.MAX_ARTICLES_PER_SOURCE || '25', 10);
  
  return [
    {
      name: 'TechCrunch',
      url: process.env.RSS_TECHCRUNCH || 'https://techcrunch.com/feed/',
      maxArticles,
    },
    {
      name: 'Hacker News',
      url: process.env.RSS_HACKERNEWS || 'https://hnrss.org/frontpage',
      maxArticles,
    },
    {
      name: 'Dev.to',
      url: process.env.RSS_DEVTO || 'https://dev.to/feed',
      maxArticles,
    },
    {
      name: 'The Verge',
      url: process.env.RSS_THEVERGE || 'https://www.theverge.com/rss/index.xml',
      maxArticles,
    },
    {
      name: 'Ars Technica',
      url: process.env.RSS_ARSTECHNICA || 'https://feeds.arstechnica.com/arstechnica/index',
      maxArticles,
    },
  ].filter((source) => source.url); // Filter out sources without URLs
}

/**
 * Extract image URL from RSS item
 * Checks multiple possible locations for images
 * @param {Object} item - RSS feed item
 * @returns {string|null} Image URL or null
 */
function extractImage(item) {
  // Check media:content
  if (item.mediaContent) {
    const media = Array.isArray(item.mediaContent) ? item.mediaContent[0] : item.mediaContent;
    if (media?.$ && media.$.url) return media.$.url;
  }

  // Check media:thumbnail
  if (item.mediaThumbnail) {
    const thumb = Array.isArray(item.mediaThumbnail) ? item.mediaThumbnail[0] : item.mediaThumbnail;
    if (thumb?.$ && thumb.$.url) return thumb.$.url;
  }

  // Check enclosure (common for podcasts/images)
  if (item.enclosure && item.enclosure.url) {
    if (item.enclosure.type?.startsWith('image')) {
      return item.enclosure.url;
    }
  }

  // Try to extract from content HTML - look for first large image
  const content = item.content || item['content:encoded'] || '';
  
  // Try to find images in content, prefer larger ones
  const imgMatches = [...content.matchAll(/<img[^>]+src=["']([^"']+)["'][^>]*>/gi)];
  if (imgMatches.length > 0) {
    // Look for images with width/height attributes (likely featured images)
    for (const match of imgMatches) {
      const imgTag = match[0];
      const src = match[1];
      
      // Skip small images (likely icons)
      const widthMatch = imgTag.match(/width=["']?(\d+)["']?/i);
      const heightMatch = imgTag.match(/height=["']?(\d+)["']?/i);
      
      if (widthMatch && parseInt(widthMatch[1]) > 200) {
        return src;
      }
      if (heightMatch && parseInt(heightMatch[1]) > 200) {
        return src;
      }
      
      // If no size info, check for class names that suggest featured images
      if (imgTag.match(/class=["'][^"']*(featured|hero|main|cover|thumbnail)[^"']*["']/i)) {
        return src;
      }
    }
    
    // Fallback to first image
    return imgMatches[0][1];
  }

  return null;
}

/**
 * Get random user agent to avoid blocking
 * @returns {string} Random user agent string
 */
function getRandomUserAgent() {
  const userAgents = [
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0',
  ];
  return userAgents[Math.floor(Math.random() * userAgents.length)];
}

/**
 * Random delay to avoid rate limiting
 * @param {number} min - Minimum delay in ms
 * @param {number} max - Maximum delay in ms
 * @returns {Promise<void>}
 */
function randomDelay(min = 300, max = 800) {
  const delay = Math.floor(Math.random() * (max - min + 1)) + min;
  return new Promise((resolve) => setTimeout(resolve, delay));
}

/**
 * Scrape article page for images
 * Looks for Open Graph images, Twitter cards, or first large image
 * @param {string} url - Article URL
 * @returns {Promise<string|null>} Image URL or null
 */
async function scrapeArticleImage(url) {
  if (!url) return null;

  try {
    // Random delay before scraping
    await randomDelay(200, 600);
    
    const response = await fetch(url, {
      headers: {
        'User-Agent': getRandomUserAgent(),
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,image/apng,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'Accept-Encoding': 'gzip, deflate, br',
        'DNT': '1',
        'Connection': 'keep-alive',
        'Upgrade-Insecure-Requests': '1',
        'Sec-Fetch-Dest': 'document',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Site': 'none',
        'Cache-Control': 'max-age=0',
      },
      signal: AbortSignal.timeout(8000), // 8 second timeout
    });

    if (!response.ok) {
      return null;
    }

    const html = await response.text();
    
    // Try Open Graph image first (most reliable)
    const ogImageMatch = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
    if (ogImageMatch && ogImageMatch[1]) {
      const imageUrl = ogImageMatch[1].trim();
      if (isValidImageUrl(imageUrl)) {
        console.log(`[RSS] Found OG image: ${imageUrl}`);
        return imageUrl;
      }
    }

    // Try Twitter card image
    const twitterImageMatch = html.match(/<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i);
    if (twitterImageMatch && twitterImageMatch[1]) {
      const imageUrl = twitterImageMatch[1].trim();
      if (isValidImageUrl(imageUrl)) {
        console.log(`[RSS] Found Twitter image: ${imageUrl}`);
        return imageUrl;
      }
    }

    // Try to find first large image in article content
    const imgMatches = [...html.matchAll(/<img[^>]+src=["']([^"']+)["'][^>]*>/gi)];
    for (const match of imgMatches) {
      const imgTag = match[0];
      const src = match[1];
      
      // Skip small images, icons, avatars
      if (src.match(/(icon|logo|avatar|button|badge|spinner)/i)) continue;
      
      const widthMatch = imgTag.match(/width=["']?(\d+)["']?/i);
      const heightMatch = imgTag.match(/height=["']?(\d+)["']?/i);
      
      // Prefer images larger than 300px
      if (widthMatch && parseInt(widthMatch[1]) > 300) {
        const fullUrl = makeAbsoluteUrl(src, url);
        if (isValidImageUrl(fullUrl)) {
          console.log(`[RSS] Found large image: ${fullUrl}`);
          return fullUrl;
        }
      }
      if (heightMatch && parseInt(heightMatch[1]) > 300) {
        const fullUrl = makeAbsoluteUrl(src, url);
        if (isValidImageUrl(fullUrl)) {
          console.log(`[RSS] Found large image: ${fullUrl}`);
          return fullUrl;
        }
      }
      
      // Check for article image classes
      if (imgTag.match(/class=["'][^"']*(article|featured|hero|main|content|post)[^"']*["']/i)) {
        const fullUrl = makeAbsoluteUrl(src, url);
        if (isValidImageUrl(fullUrl)) {
          console.log(`[RSS] Found article image: ${fullUrl}`);
          return fullUrl;
        }
      }
    }

    return null;
  } catch (error) {
    // Silently fail - don't block article processing if image scraping fails
    console.warn(`[RSS] Failed to scrape image from ${url}:`, error.message);
    return null;
  }
}

/**
 * Check if URL is a valid image URL
 * @param {string} url - URL to check
 * @returns {boolean} True if valid image URL
 */
function isValidImageUrl(url) {
  if (!url || url.length < 10) return false;
  
  // Must be http/https
  if (!url.startsWith('http://') && !url.startsWith('https://')) return false;
  
  // Check for common image extensions or data URLs
  const imagePattern = /\.(jpg|jpeg|png|gif|webp|svg|bmp)(\?|$)/i;
  if (imagePattern.test(url)) return true;
  
  // Check for image CDNs
  if (url.match(/(imgur|cloudinary|unsplash|pexels|getty|shutterstock|i\.imgur)/i)) return true;
  
  return false;
}

/**
 * Convert relative URL to absolute URL
 * @param {string} url - Relative or absolute URL
 * @param {string} baseUrl - Base URL for resolution
 * @returns {string} Absolute URL
 */
function makeAbsoluteUrl(url, baseUrl) {
  if (url.startsWith('http://') || url.startsWith('https://')) {
    return url;
  }
  
  try {
    return new URL(url, baseUrl).href;
  } catch {
    return url;
  }
}

/**
 * Extract or infer category from RSS item
 * @param {Object} item - RSS feed item
 * @param {string} sourceName - Name of the source
 * @returns {string} Category name
 */
function extractCategory(item, sourceName) {
  // Check for categories in the item
  if (item.categories && item.categories.length > 0) {
    return item.categories[0];
  }

  // Infer from title keywords
  const title = (item.title || '').toLowerCase();
  if (title.includes('ai') || title.includes('artificial intelligence') || title.includes('machine learning')) {
    return 'AI';
  }
  if (title.includes('security') || title.includes('hack') || title.includes('breach')) {
    return 'Security';
  }
  if (title.includes('apple') || title.includes('google') || title.includes('microsoft') || title.includes('meta')) {
    return 'Big Tech';
  }
  if (title.includes('startup') || title.includes('funding') || title.includes('raises')) {
    return 'Startups';
  }
  if (title.includes('crypto') || title.includes('bitcoin') || title.includes('blockchain')) {
    return 'Crypto';
  }

  // Default to source name
  return sourceName;
}

/**
 * Fetch articles from a single RSS feed
 * @param {Object} source - RSS source configuration
 * @returns {Promise<Array>} Array of article objects
 */
async function fetchFeedArticles(source) {
  if (!source.url) {
    console.warn(`[RSS] Skipping ${source.name} - no URL configured`);
    return [];
  }

  try {
    console.log(`[RSS] Fetching from ${source.name} (${source.url})...`);
    const feed = await parser.parseURL(source.url);
    
    if (!feed.items || feed.items.length === 0) {
      console.warn(`[RSS] No articles found in ${source.name}`);
      return [];
    }

    // Extract and normalize articles (with rate limiting for image scraping)
    const articles = [];
    for (let i = 0; i < Math.min(feed.items.length, source.maxArticles); i++) {
      const item = feed.items[i];
      const articleUrl = item.link || item.guid || '';
      
      if (!articleUrl) continue;

      // First try to extract from RSS feed
      let image = extractImage(item);
      
      // If no image in RSS, scrape the article page (with random delay to avoid blocking)
      if (!image) {
        // Random delay between requests (300-800ms) to avoid rate limiting
        await randomDelay(300, 800);
        image = await scrapeArticleImage(articleUrl);
      }

      articles.push({
        title: item.title || 'Untitled',
        url: articleUrl,
        source: source.name,
        published: item.pubDate ? new Date(item.pubDate).toISOString() : new Date().toISOString(),
        content: item.contentSnippet || item.content || item.description || '',
        image,
        category: extractCategory(item, source.name),
        createdAt: new Date().toISOString(),
      });
    }

    // Filter out null articles and count images found
    const validArticles = articles.filter((article) => article !== null);
    const imagesFound = validArticles.filter((a) => a.image).length;
    
    console.log(`[RSS] Fetched ${validArticles.length} articles from ${source.name} (${imagesFound} with images)`);
    return validArticles;
  } catch (error) {
    console.error(`[RSS] Error fetching from ${source.name}:`, error.message);
    // Return empty array instead of throwing - fail gracefully for individual sources
    return [];
  }
}

/**
 * Fetch articles from all configured RSS feeds
 * Processes sources sequentially with delays to avoid overwhelming servers
 * @returns {Promise<Array>} Array of all fetched articles
 */
export async function fetchAllFeeds() {
  console.log('[RSS] Starting feed fetch from all sources...');
  
  const rssSources = getRssSources();
  console.log(`[RSS] Configured ${rssSources.length} RSS sources`);
  
  // Process sources sequentially with delays to avoid rate limiting
  const allArticles = [];
  for (let i = 0; i < rssSources.length; i++) {
    const source = rssSources[i];
    
    // Add delay between sources (except first one)
    if (i > 0) {
      const delay = 1000 + Math.random() * 2000; // 1-3 seconds between sources
      console.log(`[RSS] Waiting ${Math.round(delay)}ms before fetching ${source.name}...`);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
    
    try {
      const articles = await fetchFeedArticles(source);
      allArticles.push(...articles);
    } catch (error) {
      console.error(`[RSS] Failed to fetch from ${source.name}:`, error.message);
      // Continue with other sources
    }
  }
  
  console.log(`[RSS] Total articles fetched: ${allArticles.length}`);
  return allArticles;
}

/**
 * Save articles to local JSON file (before migrating to Firebase)
 * @param {Array} articles - Array of article objects
 */
export async function saveArticlesToJSON(articles) {
  const dataDir = process.env.DATA_DIR || './data';
  const filePath = path.join(__dirname, '..', '..', dataDir, 'articles.json');

  try {
    // Ensure data directory exists
    await fs.mkdir(path.dirname(filePath), { recursive: true });

    // Read existing articles if file exists
    let existingArticles = [];
    try {
      const existingData = await fs.readFile(filePath, 'utf-8');
      existingArticles = JSON.parse(existingData);
    } catch (error) {
      // File doesn't exist yet, that's okay
      if (error.code !== 'ENOENT') {
        throw error;
      }
    }

    // Merge and deduplicate by URL
    const articleMap = new Map();
    [...existingArticles, ...articles].forEach((article) => {
      if (!articleMap.has(article.url)) {
        articleMap.set(article.url, article);
      }
    });

    const mergedArticles = Array.from(articleMap.values());

    // Save to file
    await fs.writeFile(filePath, JSON.stringify(mergedArticles, null, 2), 'utf-8');
    console.log(`[RSS] Saved ${mergedArticles.length} articles to ${filePath}`);
  } catch (error) {
    console.error('[RSS] Error saving articles to JSON:', error.message);
    throw error;
  }
}
