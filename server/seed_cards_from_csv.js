// seed_cards_from_csv.js
import fs from "fs";
import csv from "csv-parser";
import { Pool } from "pg";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

// Path to your CSV
const CSV_PATH = "../cards/pre_to_finished_cards.csv";

async function seedCards() {
  console.log("[info] Starting card import from:", CSV_PATH);

  const cards = [];
  fs.createReadStream(CSV_PATH)
    .pipe(csv())
    .on("data", (row) => {
      const name = row.name?.trim() || "";
      const team = row.team?.trim() || null;
      const isRookie = row.is_rookie?.toLowerCase() === "true";
      const imageUrl = row.card_file?.trim() || null;

      if (name && imageUrl) {
        cards.push({ name, team, imageUrl, isRookie });
      }
    })
    .on("end", async () => {
      console.log(`[info] Loaded ${cards.length} rows from CSV`);
      const client = await pool.connect();

      try {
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
        console.log("✅ Successfully seeded cards into database.");
      } catch (err) {
        console.error("❌ Database insert error:", err);
      } finally {
        client.release();
        await pool.end();
      }
    });
}

seedCards();
