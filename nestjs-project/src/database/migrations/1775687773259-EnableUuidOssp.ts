import { MigrationInterface, QueryRunner } from 'typeorm';

// Timestamped one tick before CreateUsersAndChannels1775687773260, which is
// the first migration to call uuid_generate_v4() as a column default: on a
// genuinely fresh Postgres (the `db` service has no volume, so every
// `docker compose down`/`down -v` + `up` starts from an empty database) that
// function does not exist until this extension is enabled. Hand-written SQL:
// the CLI's `migration:generate` cannot express "enable an extension", it
// only diffs entity schemas against the DB.
export class EnableUuidOssp1775687773259 implements MigrationInterface {
  name = 'EnableUuidOssp1775687773259';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP EXTENSION IF EXISTS "uuid-ossp"`);
  }
}
