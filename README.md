# TrendRadar Backend

Backend service for TrendRadar that fetches RSS feeds, analyzes content with AI, and stores data in Firebase.

## Setup

1. Install dependencies:
```bash
npm install
```

2. Copy `example.env` to `.env` and fill in your credentials:
```bash
cp example.env .env
```

3. Configure environment variables in `.env`:
   - Firebase Admin SDK credentials
   - OpenRouter API key
   - RSS feed URLs (defaults provided)

## Running

### Development
```bash
npm run dev
```

### Production
```bash
npm start
```

## Architecture

- **RSS Fetcher**: Fetches articles from 5 tech news sources
- **AI Analyzer**: Batch processes articles through OpenRouter API
- **Data Service**: Handles Firestore operations and deduplication
- **Trend Processor**: Main job that orchestrates the workflow
- **Cron Scheduler**: Runs job every 6 hours (configurable)

## Data Flow

1. Fetch RSS feeds → Get articles
2. Deduplicate against Firestore
3. Save new articles to Firestore
4. Batch analyze with AI (with daily limit)
5. Save insights to Firestore
6. Calculate daily trends aggregations
7. Save daily trends

## Safety Features

- **AI Call Limits**: Max 10 calls per day (configurable)
- **Deduplication**: Prevents processing same article twice
- **Error Handling**: Individual source failures don't stop the job
- **Local JSON Backup**: Articles saved to JSON before Firebase migration
