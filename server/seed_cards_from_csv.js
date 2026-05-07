const fs = require("fs");
const path = require("path");
const csv = require("csv-parser");
const { Pool } = require("pg");

const envPath = path.join(__dirname, ".env");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, "");
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}

const DATABASE_URL = process.env.DATABASE_URL || "";
const DB_REQUIRES_SSL = DATABASE_URL && !/localhost|127\.0\.0\.1/i.test(DATABASE_URL);
const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: DB_REQUIRES_SSL ? { rejectUnauthorized: false } : false,
});

const CSV_PATH = path.join(__dirname, "..", "cards", "pre_to_finished_cards.csv");

async function seedCards() {
  console.log("[info] Starting card import from:", CSV_PATH);

  const cards = [];

  fs.createReadStream(CSV_PATH)
    .pipe(csv())
    .on("data", (row) => {
      const name = row.name?.trim() || "";
      const team = row.team?.trim() || null;
      const isRookie = String(row.is_rookie || "").toLowerCase() === "true";
      const imageUrl = row.card_file?.trim() || null;

      if (name && imageUrl) {
        cards.push({ name, team, imageUrl, isRookie });
      }
    })
    .on("end", async () => {
      console.log(`[info] Loaded ${cards.length} rows from CSV`);
      const client = await pool.connect();

      try {
        await client.query("BEGIN");

        for (const c of cards) {
          await client.query(
            `
            INSERT INTO cards (name, team, rarity, image_url, is_rookie)
            VALUES ($1, $2, 'common', $3, $4)
            ON CONFLICT (name) DO NOTHING;
            `,
            [c.name, c.team, c.imageUrl, c.isRookie]
          );
        }

        await client.query(`
          INSERT INTO pack_allowed_cards (pack_type_id, card_id)
          SELECT pt.id, c.id
          FROM pack_types pt
          CROSS JOIN cards c
          WHERE pt.code IN ('base', 'premium')
          ON CONFLICT DO NOTHING;
        `);

        await client.query("COMMIT");
        console.log("Successfully seeded cards and allowed-card pack mappings.");
      } catch (err) {
        await client.query("ROLLBACK");
        console.error("Database insert error:", err);
        process.exitCode = 1;
      } finally {
        client.release();
        await pool.end();
      }
    })
    .on("error", async (err) => {
      console.error("CSV read error:", err);
      await pool.end();
      process.exitCode = 1;
    });
}

seedCards();
