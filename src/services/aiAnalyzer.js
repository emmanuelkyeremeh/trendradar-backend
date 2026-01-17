import dotenv from 'dotenv';

dotenv.config();

const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;
const MODEL = 'openai/gpt-oss-120b';

/**
 * Build prompt for batch article analysis
 * Analyzes multiple articles at once to extract trends, topics, sentiment, and keywords
 * @param {Array} articles - Array of article objects to analyze
 * @returns {string} Formatted prompt string
 */
function buildAnalysisPrompt(articles) {
  const articlesText = articles
    .map(
      (article, index) => `
Article ${index + 1}:
Title: ${article.title}
Source: ${article.source}
URL: ${article.url}
Content: ${article.content.substring(0, 500)}...
`
    )
    .join('\n---\n');

  return `Analyze the following tech articles and extract trending topics, sentiment, and keywords.

${articlesText}

For each article, provide:
1. Primary topic (single, specific tech trend/topic)
2. Summary (2-3 sentences)
3. Keywords (5-10 relevant keywords as array)
4. Sentiment (one of: positive, negative, neutral)

Return ONLY valid JSON in this exact format:
{
  "articles": [
    {
      "articleUrl": "url of the article",
      "topic": "specific tech topic",
      "summary": "brief summary",
      "keywords": ["keyword1", "keyword2", ...],
      "sentiment": "positive|negative|neutral"
    }
  ]
}

Do not include any markdown formatting or text outside the JSON object.`;
}

/**
 * Analyze articles in batch using OpenRouter API
 * Sends all articles in a single API call for efficiency
 * @param {Array} articles - Array of article objects to analyze
 * @returns {Promise<Array>} Array of insight objects
 */
export async function analyzeArticlesBatch(articles) {
  if (!OPENROUTER_API_KEY) {
    throw new Error('OPENROUTER_API_KEY is not set in environment variables');
  }

  if (!articles || articles.length === 0) {
    console.warn('[AI] No articles to analyze');
    return [];
  }

  console.log(`[AI] Analyzing ${articles.length} articles in batch...`);

  try {
    const prompt = buildAnalysisPrompt(articles);

    const response = await fetch(OPENROUTER_API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          {
            role: 'user',
            content: prompt,
          },
        ],
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(
        `OpenRouter API error (${response.status}): ${errorText}`
      );
    }

    const result = await response.json();
    const content = result.choices[0]?.message?.content;

    if (!content) {
      throw new Error('No content in API response');
    }

    // Extract JSON from response (handle markdown code blocks if present)
    let jsonText = content.trim();
    if (jsonText.startsWith('```')) {
      jsonText = jsonText.replace(/^```json\n?/, '').replace(/```$/, '');
    }

    const parsed = JSON.parse(jsonText);

    // Validate and format insights
    const insights = (parsed.articles || []).map((insight) => ({
      articleUrl: insight.articleUrl || '',
      topic: insight.topic || 'Unknown',
      summary: insight.summary || '',
      keywords: Array.isArray(insight.keywords) ? insight.keywords : [],
      sentiment: ['positive', 'negative', 'neutral'].includes(insight.sentiment)
        ? insight.sentiment
        : 'neutral',
      createdAt: new Date().toISOString(),
    }));

    console.log(`[AI] Successfully analyzed ${insights.length} articles`);
    return insights;
  } catch (error) {
    console.error('[AI] Error analyzing articles:', error.message);
    
    // Log the raw response if available for debugging
    if (error.response) {
      console.error('[AI] API Response:', error.response);
    }
    
    throw error;
  }
}
