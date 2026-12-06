/** Rebuilds the demo account from scratch: `pnpm demo:seed`. Reads the database URLs from apps/web/.env.local. */
import { createDb } from "@aide/db";
import { seedDemo, DEMO_EMAIL } from "../src/demo";

if (!process.env.DATABASE_URL || !process.env.DATABASE_APP_URL) {
  console.error("Set DATABASE_URL and DATABASE_APP_URL (apps/web/.env.local) first.");
  process.exit(1);
}
const sys = createDb(process.env.DATABASE_URL), app = createDb(process.env.DATABASE_APP_URL);
try {
  await seedDemo(sys.db, app.db);
  console.log(`Demo data loaded for ${DEMO_EMAIL}. Start the app with DEMO_MODE=1 and press "See the demo".`);
} finally {
  await sys.close();
  await app.close();
}
