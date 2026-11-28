import { migrate, openDatabase } from "../src/infrastructure/db/connection.mts";
import { resetDemo, seed } from "../src/infrastructure/db/seed.mts";

const [command, store, confirmation] = process.argv.slice(2);
if (!["seed", "migrate", "reset-demo"].includes(command))
  throw Error("Expected migrate, seed or reset-demo.");
if (
  command === "reset-demo" &&
  (!process.env.DATABASE_PATH ||
    process.env.DEMO_MODE !== "true" ||
    confirmation !== "RESET:" + store)
) {
  throw Error(
    "Reset requires an explicit database path, demo mode and profile confirmation.",
  );
}
const db = openDatabase();
try {
  if (command === "reset-demo") resetDemo(db, store, confirmation);
  else {
    migrate(db);
    if (command === "seed") seed(db);
  }
} finally {
  db.close();
}
