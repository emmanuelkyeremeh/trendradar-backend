import { getCollection } from '../config/firebase.js';

/**
 * Check if an article already exists in Firestore by URL
 * @param {string} url - Article URL to check
 * @returns {Promise<boolean>} True if article exists
 */
export async function articleExists(url) {
  try {
    const articlesRef = getCollection('articles');
    const snapshot = await articlesRef.where('url', '==', url).limit(1).get();
    return !snapshot.empty;
  } catch (error) {
    console.error(`[Data] Error checking if article exists: ${error.message}`);
    // On error, assume article doesn't exist to allow processing
    return false;
  }
}

/**
 * Filter out articles that already exist in Firestore
 * @param {Array} articles - Array of article objects
 * @returns {Promise<Array>} Array of new articles only
 */
export async function deduplicateArticles(articles) {
  console.log(`[Data] Checking ${articles.length} articles for duplicates...`);
  
  const duplicateChecks = await Promise.allSettled(
    articles.map((article) => articleExists(article.url))
  );

  const newArticles = articles.filter((article, index) => {
    const checkResult = duplicateChecks[index];
    if (checkResult.status === 'rejected') {
      // On error, include article to be safe
      console.warn(`[Data] Error checking article ${article.url}, including it`);
      return true;
    }
    return !checkResult.value;
  });

  console.log(`[Data] Found ${newArticles.length} new articles after deduplication`);
  return newArticles;
}

/**
 * Save articles to Firestore
 * @param {Array} articles - Array of article objects
 * @returns {Promise<number>} Number of articles saved
 */
export async function saveArticles(articles) {
  if (articles.length === 0) {
    return 0;
  }

  const articlesRef = getCollection('articles');
  const batch = articlesRef.firestore.batch();

  articles.forEach((article) => {
    const docRef = articlesRef.doc();
    batch.set(docRef, article);
  });

  try {
    await batch.commit();
    console.log(`[Data] Saved ${articles.length} articles to Firestore`);
    return articles.length;
  } catch (error) {
    console.error(`[Data] Error saving articles: ${error.message}`);
    throw error;
  }
}

/**
 * Save insights to Firestore
 * @param {Array} insights - Array of insight objects
 * @returns {Promise<number>} Number of insights saved
 */
export async function saveInsights(insights) {
  if (insights.length === 0) {
    return 0;
  }

  const insightsRef = getCollection('insights');
  const batch = insightsRef.firestore.batch();

  insights.forEach((insight) => {
    const docRef = insightsRef.doc();
    batch.set(docRef, insight);
  });

  try {
    await batch.commit();
    console.log(`[Data] Saved ${insights.length} insights to Firestore`);
    return insights.length;
  } catch (error) {
    console.error(`[Data] Error saving insights: ${error.message}`);
    throw error;
  }
}

/**
 * Get today's usage statistics
 * @returns {Promise<Object>} Usage object with ai_calls and articles_processed
 */
export async function getTodayUsage() {
  const today = new Date().toISOString().split('T')[0]; // YYYY-MM-DD
  const usageRef = getCollection('usage').doc(today);

  try {
    const doc = await usageRef.get();
    if (doc.exists) {
      return doc.data();
    }
    return { ai_calls: 0, articles_processed: 0 };
  } catch (error) {
    console.error(`[Data] Error getting today's usage: ${error.message}`);
    return { ai_calls: 0, articles_processed: 0 };
  }
}

/**
 * Update today's usage statistics
 * @param {number} aiCallsIncrement - Number of AI calls to add
 * @param {number} articlesIncrement - Number of articles to add
 * @returns {Promise<void>}
 */
export async function updateTodayUsage(aiCallsIncrement, articlesIncrement) {
  const today = new Date().toISOString().split('T')[0]; // YYYY-MM-DD
  const usageRef = getCollection('usage').doc(today);

  try {
    const current = await getTodayUsage();
    await usageRef.set({
      ai_calls: (current.ai_calls || 0) + aiCallsIncrement,
      articles_processed: (current.articles_processed || 0) + articlesIncrement,
      updatedAt: new Date().toISOString(),
    }, { merge: true });
    
    console.log(`[Data] Updated usage: ${aiCallsIncrement} AI calls, ${articlesIncrement} articles`);
  } catch (error) {
    console.error(`[Data] Error updating usage: ${error.message}`);
    throw error;
  }
}

/**
 * Get all insights from today
 * @returns {Promise<Array>} Array of insight objects
 */
export async function getTodayInsights() {
  const today = new Date().toISOString().split('T')[0];
  const todayStart = new Date(today + 'T00:00:00Z').toISOString();
  const insightsRef = getCollection('insights');

  try {
    const snapshot = await insightsRef
      .where('createdAt', '>=', todayStart)
      .get();

    return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  } catch (error) {
    console.error(`[Data] Error getting today's insights: ${error.message}`);
    return [];
  }
}

/**
 * Calculate daily trend aggregations from insights
 * Groups insights by topic and calculates aggregations
 * @param {Array} insights - Array of insight objects
 * @returns {Array} Array of trend objects
 */
export function calculateTrends(insights) {
  // Group insights by topic
  const topicMap = new Map();

  insights.forEach((insight) => {
    const topic = insight.topic || 'Unknown';
    
    if (!topicMap.has(topic)) {
      topicMap.set(topic, {
        topic,
        mentions: 0,
        sentiment: { positive: 0, negative: 0, neutral: 0 },
        keywords: new Set(),
        articles: [],
      });
    }

    const trend = topicMap.get(topic);
    trend.mentions += 1;
    trend.sentiment[insight.sentiment] = (trend.sentiment[insight.sentiment] || 0) + 1;
    
    // Add keywords
    if (Array.isArray(insight.keywords)) {
      insight.keywords.forEach((keyword) => trend.keywords.add(keyword));
    }
    
    // Add article URL
    if (insight.articleUrl) {
      trend.articles.push(insight.articleUrl);
    }
  });

  // Convert to array and format
  const trends = Array.from(topicMap.values())
    .map((trend) => ({
      topic: trend.topic,
      mentions: trend.mentions,
      sentiment: 
        trend.sentiment.positive > trend.sentiment.negative
          ? 'positive'
          : trend.sentiment.negative > trend.sentiment.positive
          ? 'negative'
          : 'neutral',
      keywords: Array.from(trend.keywords).slice(0, 10), // Limit to 10 keywords
      articles: trend.articles,
    }))
    .sort((a, b) => b.mentions - a.mentions) // Sort by mentions descending
    .slice(0, 10); // Top 10 trends

  return trends;
}

/**
 * Save daily trends to Firestore
 * @param {Array} trends - Array of trend objects
 * @returns {Promise<void>}
 */
export async function saveDailyTrends(trends) {
  const today = new Date().toISOString().split('T')[0];
  const trendsRef = getCollection('daily_trends').doc(today);

  try {
    await trendsRef.set({
      trends,
      updatedAt: new Date().toISOString(),
    });
    console.log(`[Data] Saved ${trends.length} daily trends for ${today}`);
  } catch (error) {
    console.error(`[Data] Error saving daily trends: ${error.message}`);
    throw error;
  }
}

/**
 * Delete documents older than 3 days from a collection
 * @param {string} collectionName - Name of the collection
 * @param {string} dateField - Field name that contains the date (e.g., 'createdAt', 'published')
 * @returns {Promise<number>} Number of documents deleted
 */
export async function deleteOldDocuments(collectionName, dateField = 'createdAt') {
  try {
    const collectionRef = getCollection(collectionName);
    const threeDaysAgo = new Date();
    threeDaysAgo.setDate(threeDaysAgo.getDate() - 3);
    const threeDaysAgoISO = threeDaysAgo.toISOString();

    console.log(`[Data] Deleting ${collectionName} documents older than ${threeDaysAgoISO}...`);

    // Query for documents older than 3 days
    const snapshot = await collectionRef
      .where(dateField, '<', threeDaysAgoISO)
      .get();

    if (snapshot.empty) {
      console.log(`[Data] No old ${collectionName} documents to delete`);
      return 0;
    }

    // Delete in batches (Firestore batch limit is 500)
    const batchSize = 500;
    const docs = snapshot.docs;
    let deletedCount = 0;

    for (let i = 0; i < docs.length; i += batchSize) {
      const batch = collectionRef.firestore.batch();
      const batchDocs = docs.slice(i, i + batchSize);

      batchDocs.forEach((doc) => {
        batch.delete(doc.ref);
      });

      await batch.commit();
      deletedCount += batchDocs.length;
      console.log(`[Data] Deleted ${batchDocs.length} ${collectionName} documents (batch ${Math.floor(i / batchSize) + 1})`);
    }

    console.log(`[Data] Deleted ${deletedCount} old ${collectionName} documents`);
    return deletedCount;
  } catch (error) {
    console.error(`[Data] Error deleting old ${collectionName} documents: ${error.message}`);
    // Don't throw - continue processing even if cleanup fails
    return 0;
  }
}

/**
 * Delete old daily trends and usage documents (older than 3 days)
 * @returns {Promise<Object>} Object with counts of deleted documents
 */
export async function deleteOldDailyDocuments() {
  try {
    const threeDaysAgo = new Date();
    threeDaysAgo.setDate(threeDaysAgo.getDate() - 3);
    const threeDaysAgoStr = threeDaysAgo.toISOString().split('T')[0]; // YYYY-MM-DD format

    console.log(`[Data] Deleting daily documents older than ${threeDaysAgoStr}...`);

    const trendsRef = getCollection('daily_trends');
    const usageRef = getCollection('usage');

    // Get all daily_trends documents
    const trendsSnapshot = await trendsRef.get();
    const usageSnapshot = await usageRef.get();

    let deletedTrends = 0;
    let deletedUsage = 0;

    // Delete old trends
    const trendsBatch = trendsRef.firestore.batch();
    trendsSnapshot.docs.forEach((doc) => {
      const dateStr = doc.id; // Document ID is the date (YYYY-MM-DD)
      if (dateStr < threeDaysAgoStr) {
        trendsBatch.delete(doc.ref);
        deletedTrends++;
      }
    });
    if (deletedTrends > 0) {
      await trendsBatch.commit();
      console.log(`[Data] Deleted ${deletedTrends} old daily_trends documents`);
    }

    // Delete old usage
    const usageBatch = usageRef.firestore.batch();
    usageSnapshot.docs.forEach((doc) => {
      const dateStr = doc.id; // Document ID is the date (YYYY-MM-DD)
      if (dateStr < threeDaysAgoStr) {
        usageBatch.delete(doc.ref);
        deletedUsage++;
      }
    });
    if (deletedUsage > 0) {
      await usageBatch.commit();
      console.log(`[Data] Deleted ${deletedUsage} old usage documents`);
    }

    return { trends: deletedTrends, usage: deletedUsage };
  } catch (error) {
    console.error(`[Data] Error deleting old daily documents: ${error.message}`);
    return { trends: 0, usage: 0 };
  }
}

/**
 * Clean up all old documents (older than 3 days)
 * Called after successful RSS fetching and processing
 * @returns {Promise<Object>} Summary of deleted documents
 */
export async function cleanupOldData() {
  console.log('[Data] Starting cleanup of old documents (older than 3 days)...');
  
  const results = {
    articles: 0,
    insights: 0,
    dailyTrends: 0,
    usage: 0,
  };

  try {
    // Delete old articles (using 'createdAt' field)
    results.articles = await deleteOldDocuments('articles', 'createdAt');

    // Delete old insights (using 'createdAt' field)
    results.insights = await deleteOldDocuments('insights', 'createdAt');

    // Delete old daily trends and usage (using document ID as date)
    const dailyResults = await deleteOldDailyDocuments();
    results.dailyTrends = dailyResults.trends;
    results.usage = dailyResults.usage;

    const totalDeleted = results.articles + results.insights + results.dailyTrends + results.usage;
    console.log(`[Data] Cleanup complete. Deleted ${totalDeleted} old documents:`, results);

    return results;
  } catch (error) {
    console.error('[Data] Error during cleanup:', error.message);
    return results;
  }
}
