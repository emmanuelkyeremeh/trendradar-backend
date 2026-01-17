import { fetchAllFeeds, saveArticlesToJSON } from '../services/rssFetcher.js';
import { deduplicateArticles, saveArticles, saveInsights, getTodayUsage, updateTodayUsage, getTodayInsights, calculateTrends, saveDailyTrends, cleanupOldData } from '../services/dataService.js';
import { analyzeArticlesBatch } from '../services/aiAnalyzer.js';
import dotenv from 'dotenv';

dotenv.config();

const MAX_AI_CALLS_PER_DAY = parseInt(process.env.MAX_AI_CALLS_PER_DAY || '10', 10);
const SKIP_AI_ANALYSIS = process.env.SKIP_AI_ANALYSIS === 'true'; // Set to 'true' to skip AI analysis

/**
 * Main trend processing job
 * Fetches RSS feeds, deduplicates, analyzes with AI, and saves results
 * Implements safety limits for AI usage
 */
export async function processTrends() {
  console.log('[Job] Starting trend processing job...');
  const startTime = Date.now();

  let cleanupResults = { articles: 0, insights: 0, dailyTrends: 0, usage: 0 };

  try {
    // Step 1: Fetch RSS feeds
    console.log('[Job] Step 1: Fetching RSS feeds...');
    const allArticles = await fetchAllFeeds();

    if (allArticles.length === 0) {
      console.warn('[Job] No articles fetched from RSS feeds');
      return { success: false, reason: 'No articles fetched' };
    }

    // Step 2: Save to local JSON (before Firebase)
    console.log('[Job] Step 2: Saving to local JSON...');
    await saveArticlesToJSON(allArticles);

    // Step 2.5: Clean up old data (older than 3 days)
    console.log('[Job] Step 2.5: Cleaning up old data...');
    cleanupResults = await cleanupOldData();
    console.log('[Job] Cleanup results:', cleanupResults);

    // Skip AI analysis if disabled
    if (SKIP_AI_ANALYSIS) {
      console.log('[Job] AI analysis is paused - skipping AI steps');
      console.log(`[Job] Successfully fetched and saved ${allArticles.length} articles`);
      
      const duration = ((Date.now() - startTime) / 1000).toFixed(2);
      return {
        success: true,
        articlesFetched: allArticles.length,
        newArticles: allArticles.length,
        insightsCreated: 0,
        trendsCalculated: 0,
        aiCallsUsed: 0,
        duration,
        aiPaused: true,
        cleanup: cleanupResults,
      };
    }

    // Step 3: Check AI call limit
    console.log('[Job] Step 3: Checking AI call limits...');
    const todayUsage = await getTodayUsage();
    const currentAICalls = todayUsage.ai_calls || 0;

    if (currentAICalls >= MAX_AI_CALLS_PER_DAY) {
      console.warn(
        `[Job] AI call limit reached (${currentAICalls}/${MAX_AI_CALLS_PER_DAY}). Skipping AI analysis.`
      );
      return {
        success: false,
        reason: 'AI call limit reached',
        articlesFetched: allArticles.length,
      };
    }

    // Step 4: Deduplicate against Firestore
    console.log('[Job] Step 4: Deduplicating articles...');
    const newArticles = await deduplicateArticles(allArticles);

    if (newArticles.length === 0) {
      console.log('[Job] No new articles to process');
      return {
        success: true,
        articlesFetched: allArticles.length,
        newArticles: 0,
      };
    }

    // Step 5: Save new articles to Firestore
    console.log('[Job] Step 5: Saving new articles to Firestore...');
    const articlesSaved = await saveArticles(newArticles);

    // Step 6: Analyze articles with AI (batch processing)
    console.log('[Job] Step 6: Analyzing articles with AI...');
    let insights = [];
    try {
      insights = await analyzeArticlesBatch(newArticles);
      
      // Update usage counter
      await updateTodayUsage(1, newArticles.length);
      
      if (insights.length > 0) {
        // Step 7: Save insights to Firestore
        console.log('[Job] Step 7: Saving insights to Firestore...');
        await saveInsights(insights);
      }
    } catch (aiError) {
      console.error('[Job] AI analysis failed:', aiError.message);
      // Continue even if AI fails - we still have the articles
      // Still update usage counter since we attempted the call
      await updateTodayUsage(1, newArticles.length);
    }

    // Step 8: Calculate and save daily trends
    console.log('[Job] Step 8: Calculating daily trends...');
    const todayInsights = await getTodayInsights();
    const trends = calculateTrends(todayInsights);

    if (trends.length > 0) {
      await saveDailyTrends(trends);
    }

    const duration = ((Date.now() - startTime) / 1000).toFixed(2);
    console.log(`[Job] Trend processing completed in ${duration}s`);

    return {
      success: true,
      articlesFetched: allArticles.length,
      newArticles: articlesSaved,
      insightsCreated: insights.length,
      trendsCalculated: trends.length,
      aiCallsUsed: currentAICalls + 1,
      duration,
      cleanup: cleanupResults,
    };
  } catch (error) {
    console.error('[Job] Trend processing failed:', error);
    return {
      success: false,
      error: error.message,
    };
  }
}
