import { CorrectNorthWardReservations1798400000000 } from "./1798400000000-correct-north-ward-reservations";
import { DataSource, QueryRunner } from "typeorm";
import { FixNorthWardReservationGuard1798500000000 } from "./1798500000000-fix-north-ward-reservation-guard";

const socket = process.env.GBA_TEST_PG_SOCKET;
const describePg = socket ? describe : describe.skip;
const scope = "Greater Bengaluru Authority(GBA) - Bengaluru";
type WardRow = { id: number; number: string; name: string; category: string; updated_at: Date };
const oldCategory = 'Backward Class "A"';
const newCategory = 'Backward Class "A" (Women)';

// Only temporary tables are used; the real wards table is never touched.
describePg("North ward reservation migration (PostgreSQL)", () => {
  let db: DataSource;
  let runner: QueryRunner;
  const migration = new FixNorthWardReservationGuard1798500000000();

  beforeAll(async () => {
    db = new DataSource({
      type: "postgres",
      host: socket,
      port: 55432,
      username: process.env.USER,
      database: "gba_migration_test",
    });
    await db.initialize();
    runner = db.createQueryRunner();
    await runner.connect();
    await runner.query(`CREATE TEMP TABLE wards (
      id integer PRIMARY KEY, number text UNIQUE, name text, zone text,
      municipality text, category text, updated_at timestamptz
    )`);
    await runner.query(`CREATE TEMP TABLE linked (
      id integer PRIMARY KEY, ward_id integer REFERENCES wards(id)
    )`);
  });

  afterAll(async () => {
    if (runner) await runner.release();
    if (db?.isInitialized) await db.destroy();
  });

  beforeEach(async () => {
    await runner.query("TRUNCATE linked, wards");
  });

  async function insert(id: number, number: string, name: string,
    category: string, municipality = scope, zone = "North") {
    await runner.query(
      `INSERT INTO wards VALUES ($1, $2, $3, $4, $5, $6, '2020-01-01')`,
      [id, number, name, zone, municipality, category],
    );
  }

  it("updates only both expected categories and preserves linked IDs", async () => {
    await insert(153, "N-40", "Shakthi Nagar", oldCategory);
    await insert(154, "N-41", "Periyar Nagar", oldCategory);
    await insert(155, "N-42", "Aruna Asif Ali", "General");
    await runner.query("INSERT INTO linked VALUES (1, 153), (2, 154)");
    await new CorrectNorthWardReservations1798400000000().up(runner);
    const before: WardRow[] = await runner.query("SELECT * FROM wards ORDER BY id");
    expect(before.map((r) => r.category)).toEqual([oldCategory, oldCategory, "General"]);
    await migration.up(runner);
    const rows: WardRow[] = await runner.query("SELECT * FROM wards ORDER BY id");
    expect(rows.map((r) => [r.id, r.number, r.name, r.category])).toEqual([
      [153, "N-40", "Shakthi Nagar", newCategory],
      [154, "N-41", "Periyar Nagar", newCategory],
      [155, "N-42", "Aruna Asif Ali", "General"],
    ]);
    expect(await runner.query("SELECT * FROM linked ORDER BY id")).toEqual([
      { id: 1, ward_id: 153 }, { id: 2, ward_id: 154 },
    ]);
    expect(rows[0].updated_at.getTime()).toBeGreaterThan(Date.parse("2020-01-01"));
    const times = rows.map((r) => r.updated_at.getTime());
    await migration.up(runner);
    const again: WardRow[] = await runner.query("SELECT * FROM wards ORDER BY id");
    expect(again.map((r) => r.updated_at.getTime())).toEqual(times);
  });

  it("does not overwrite a changed identity or category", async () => {
    await insert(153, "N-40", "Different", oldCategory);
    await insert(154, "N-41", "Periyar Nagar", "General");
    await migration.up(runner);
    const rows = await runner.query("SELECT name, category FROM wards ORDER BY id");
    expect(rows).toEqual([
      { name: "Different", category: oldCategory },
      { name: "Periyar Nagar", category: "General" },
    ]);
  });

  it("does not update a different municipality or zone", async () => {
    await insert(153, "N-40", "Shakthi Nagar", oldCategory, "Greater Bengaluru Authority(GBA) – Bengaluru");
    await insert(154, "N-41", "Periyar Nagar", oldCategory, scope, "West");
    await migration.up(runner);
    const rows = await runner.query("SELECT category FROM wards ORDER BY id");
    expect(rows).toEqual([{ category: oldCategory }, { category: oldCategory }]);
  });
});
