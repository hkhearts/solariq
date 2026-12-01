import { createApp } from './app.js';
import { config } from './config.js';
import { getDb } from './db/index.js';

async function main() {
  const db = await getDb();
  const app = createApp();
  app.listen(config.port, () => {
    console.log(
      `[Solariq API] Listening on http://localhost:${config.port} (DB: ${db.driver}, AI: ${config.ai.provider})`,
    );
  });
}

main().catch((err) => {
  console.error('Failed to start Solariq backend:', err);
  process.exit(1);
});
