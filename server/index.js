import { existsSync } from 'node:fs';
import { createApp } from './app.js';
import { readConfig } from './config.js';

if (existsSync('.env')) process.loadEnvFile('.env');

const config = readConfig(process.env);
createApp(config).listen(config.port, () => {
  console.log(`Business Sahayak is running at http://localhost:${config.port}`);
  console.log(config.modelsApiKey ? 'Voice notes on the page are on.' : 'Voice notes are off until .env has: SARVAM_API_KEY');
  if (config.missing.length) {
    console.log(`Calls are off until .env has: ${config.missing.join(', ')}`);
  }
  if (config.whatsapp.missing.length) {
    console.log(`WhatsApp is off until .env has: ${config.whatsapp.missing.join(', ')}`);
  }
});
