import express from 'express';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3001;

// Enable CORS for local development
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type');
  next();
});

app.use(express.json());

/**
 * Serve articles from local JSON file
 * Useful for local development and testing
 */
app.get('/api/articles', async (req, res) => {
  try {
    const dataDir = process.env.DATA_DIR || './data';
    const filePath = path.join(__dirname, '..', dataDir, 'articles.json');

    const fileContent = await fs.readFile(filePath, 'utf-8');
    const articles = JSON.parse(fileContent);

    // Sort by published date (newest first)
    articles.sort((a, b) => new Date(b.published) - new Date(a.published));

    res.json({
      success: true,
      count: articles.length,
      articles,
    });
  } catch (error) {
    if (error.code === 'ENOENT') {
      res.status(404).json({
        success: false,
        error: 'Articles file not found. Run the backend job first to generate articles.',
      });
    } else {
      console.error('[Server] Error reading articles:', error);
      res.status(500).json({
        success: false,
        error: error.message,
      });
    }
  }
});

/**
 * Serve insights from local JSON file
 */
app.get('/api/insights', async (req, res) => {
  try {
    const dataDir = process.env.DATA_DIR || './data';
    const filePath = path.join(__dirname, '..', dataDir, 'insights.json');

    const fileContent = await fs.readFile(filePath, 'utf-8');
    const insights = JSON.parse(fileContent);

    res.json({
      success: true,
      count: insights.length,
      insights,
    });
  } catch (error) {
    if (error.code === 'ENOENT') {
      // Return empty array if no insights yet
      res.json({
        success: true,
        count: 0,
        insights: [],
      });
    } else {
      console.error('[Server] Error reading insights:', error);
      res.status(500).json({
        success: false,
        error: error.message,
      });
    }
  }
});

/**
 * Generate trends from articles
 * @param {Array} articles - Array of article objects
 * @returns {Array} Array of trend objects
 */
function generateTrendsFromArticles(articles) {
  if (!articles || articles.length === 0) return [];

  const topicMap = new Map();

  // Extract topics from categories and titles
  articles.forEach((article) => {
    const topics = [];

    // Use category if available
    if (article.category && article.category !== article.source) {
      topics.push(article.category);
    }

    // Extract key topics from title
    const title = (article.title || '').toLowerCase();
    if (title.includes('ai') || title.includes('artificial intelligence')) topics.push('AI');
    if (title.includes('chatgpt')) topics.push('ChatGPT');
    if (title.includes('openai')) topics.push('OpenAI');
    if (title.includes('google')) topics.push('Google');
    if (title.includes('apple')) topics.push('Apple');
    if (title.includes('microsoft')) topics.push('Microsoft');
    if (title.includes('meta')) topics.push('Meta');
    if (title.includes('tesla') || title.includes('musk')) topics.push('Tesla/Musk');
    if (title.includes('crypto') || title.includes('bitcoin')) topics.push('Crypto');
    if (title.includes('security') || title.includes('hack') || title.includes('breach')) topics.push('Security');
    if (title.includes('cloud') || title.includes('aws')) topics.push('Cloud');
    if (title.includes('startup') || title.includes('funding')) topics.push('Startups');

    topics.forEach((topic) => {
      if (!topicMap.has(topic)) {
        topicMap.set(topic, {
          topic,
          mentions: 0,
          sentiment: 'neutral',
          keywords: [topic],
          articles: [],
        });
      }
      const trend = topicMap.get(topic);
      trend.mentions += 1;
      if (article.url) trend.articles.push(article.url);
    });
  });

  return Array.from(topicMap.values())
    .sort((a, b) => b.mentions - a.mentions)
    .slice(0, 10)
    .map((trend) => ({
      ...trend,
      sentiment: trend.mentions > 3 ? 'positive' : 'neutral',
    }));
}

/**
 * Serve daily trends from local JSON file or generate from articles
 */
app.get('/api/trends', async (req, res) => {
  try {
    const dataDir = process.env.DATA_DIR || './data';
    const trendsFilePath = path.join(__dirname, '..', dataDir, 'trends.json');
    const articlesFilePath = path.join(__dirname, '..', dataDir, 'articles.json');

    // Try to read trends.json first
    try {
      const fileContent = await fs.readFile(trendsFilePath, 'utf-8');
      const trends = JSON.parse(fileContent);

      if (trends && trends.length > 0) {
        return res.json({
          success: true,
          count: trends.length,
          trends,
        });
      }
    } catch (error) {
      // trends.json doesn't exist or is empty, fall through to generate from articles
      if (error.code !== 'ENOENT') {
        console.warn('[Server] Error reading trends.json:', error.message);
      }
    }

    // Fallback: Generate trends from articles
    try {
      const articlesContent = await fs.readFile(articlesFilePath, 'utf-8');
      const articlesData = JSON.parse(articlesContent);
      // articles.json is an array directly, not wrapped in an object
      const articles = Array.isArray(articlesData) ? articlesData : (articlesData.articles || []);

      const trends = generateTrendsFromArticles(articles);

      console.log(`[Server] Generated ${trends.length} trends from ${articles.length} articles`);

      // Optionally save trends for next time
      try {
        await fs.writeFile(trendsFilePath, JSON.stringify(trends, null, 2), 'utf-8');
        console.log(`[Server] Saved trends to ${trendsFilePath}`);
      } catch (saveError) {
        // Non-fatal - we can still return the trends
        console.warn('[Server] Could not save trends:', saveError.message);
      }

      res.json({
        success: true,
        count: trends.length,
        trends,
      });
    } catch (articlesError) {
      if (articlesError.code === 'ENOENT') {
        res.json({
          success: true,
          count: 0,
          trends: [],
        });
      } else {
        throw articlesError;
      }
    }
  } catch (error) {
    console.error('[Server] Error in /api/trends:', error);
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

/**
 * Health check endpoint
 */
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

/**
 * Start the server
 */
export function startServer() {
  app.listen(PORT, () => {
    console.log(`[Server] API server running on http://localhost:${PORT}`);
    console.log(`[Server] Articles endpoint: http://localhost:${PORT}/api/articles`);
  });
}
