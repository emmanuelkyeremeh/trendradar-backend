import cron from 'node-cron';
import dotenv from 'dotenv';
import { processTrends } from './jobs/trendProcessor.js';
import { startServer } from './server.js';
import './config/firebase.js'; // Initialize Firebase

dotenv.config();

const CRON_SCHEDULE = process.env.CRON_SCHEDULE || '0 */6 * * *'; // Every 6 hours by default

/**
 * Run the trend processing job once
 * Useful for manual runs or testing
 */
async function runJobOnce() {
  console.log('[App] Running trend processing job (manual trigger)...');
  const result = await processTrends();
  console.log('[App] Job result:', result);
  return result;
}

/**
 * Schedule the trend processing job using cron
 */
function scheduleJob() {
  console.log(`[App] Scheduling trend processing job with schedule: ${CRON_SCHEDULE}`);
  
  // Validate cron schedule
  if (!cron.validate(CRON_SCHEDULE)) {
    throw new Error(`Invalid cron schedule: ${CRON_SCHEDULE}`);
  }

  cron.schedule(CRON_SCHEDULE, async () => {
    console.log('[App] Cron job triggered');
    await processTrends();
  });

  console.log('[App] Cron job scheduled successfully');
}

// Start the application
async function main() {
  console.log('[App] TrendRadar Backend starting...');

  // Start API server for local development
  startServer();

  // Run once immediately on startup
  console.log('[App] Running initial job on startup...');
  await runJobOnce();

  // Schedule recurring job
  scheduleJob();

  console.log('[App] Backend is running. Waiting for scheduled jobs...');
  console.log(`[App] Next job will run according to schedule: ${CRON_SCHEDULE}`);
}

// Handle uncaught errors
process.on('unhandledRejection', (error) => {
  console.error('[App] Unhandled promise rejection:', error);
});

process.on('uncaughtException', (error) => {
  console.error('[App] Uncaught exception:', error);
  process.exit(1);
});

// Start the app
main().catch((error) => {
  console.error('[App] Failed to start:', error);
  process.exit(1);
});
