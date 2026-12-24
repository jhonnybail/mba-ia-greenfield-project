import { DataSource, EntitySchema, MigrationInterface } from 'typeorm';

type EntityClass = new (...args: any[]) => object;

interface TestDataSourceOptions {
  synchronize?: boolean;
  migrations?: (new () => MigrationInterface)[];
}

export function createTestDataSource(
  entities: (EntityClass | string | EntitySchema<any>)[],
  options: TestDataSourceOptions = {},
): DataSource {
  // Never true: the shared DB schema is owned by migrations (see
  // typeorm-migrations.md), and every caller here queries tables migrations
  // already created. `synchronize` racing against another suite's migration
  // test (or against a schema already in sync) is what corrupted the shared
  // dev DB during this investigation. Only `migrations.integration-spec.ts`
  // needs schema control, and it manages that itself via `runMigrations` /
  // `undoLastMigration`, never via `synchronize`.
  const { synchronize = false, migrations } = options;
  return new DataSource({
    type: 'postgres',
    host: process.env.DB_HOST ?? 'db',
    port: Number(process.env.DB_PORT ?? 5432),
    username: process.env.DB_USERNAME ?? 'streamtube',
    password: process.env.DB_PASSWORD ?? 'streamtube',
    database: process.env.DB_DATABASE ?? 'streamtube',
    entities,
    synchronize,
    ...(migrations !== undefined && { migrations, migrationsRun: false }),
  });
}

export async function cleanAllTables(dataSource: DataSource): Promise<void> {
  await dataSource.query('DELETE FROM "refresh_tokens"');
  await dataSource.query('DELETE FROM "verification_tokens"');
  await dataSource.query('DELETE FROM "videos"');
  await dataSource.query('DELETE FROM "channels"');
  await dataSource.query('DELETE FROM "users"');
}
