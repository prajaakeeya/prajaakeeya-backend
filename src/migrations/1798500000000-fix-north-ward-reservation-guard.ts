import { MigrationInterface, QueryRunner } from "typeorm";

// Follow-up for the recorded migration: use the database ASCII hyphen.
// Karnataka Gazette No. 195, 7 March 2026, UDD 19 BBS 2026,
// Annexure 4: North wards 40 and 41 are BC-A (Women).
// The guards avoid overwriting a different identity or later correction.
export class FixNorthWardReservationGuard1798500000000
  implements MigrationInterface
{
  name = "FixNorthWardReservationGuard1798500000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE "wards"
       SET "category" = $1, "updated_at" = now()
       WHERE "municipality" = $2 AND "zone" = $3
         AND (("number" = $4 AND "name" = $5)
           OR ("number" = $6 AND "name" = $7))
         AND "category" = $8`,
      [
        'Backward Class "A" (Women)',
        "Greater Bengaluru Authority(GBA) - Bengaluru",
        "North",
        "N-40",
        "Shakthi Nagar",
        "N-41",
        "Periyar Nagar",
        'Backward Class "A"',
      ],
    );
  }

  public async down(): Promise<void> {
    // Forward-only: a blind revert could undo a later correction.
  }
}
