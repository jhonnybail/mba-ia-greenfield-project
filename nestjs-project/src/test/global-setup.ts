import 'dotenv/config';
import { DataSource } from 'typeorm';
import { EnableUuidOssp1775687773259 } from '../database/migrations/1775687773259-EnableUuidOssp';
import { CreateUsersAndChannels1775687773260 } from '../database/migrations/1775687773260-CreateUsersAndChannels';
import { CreateAuthTokens1777579850478 } from '../database/migrations/1777579850478-CreateAuthTokens';
import { CreateVideos1798058376553 } from '../database/migrations/1798058376553-CreateVideos';

// Runs once before the whole Jest run (unit+integration and e2e each invoke
// this separately), never per test file. On a freshly created database
// (`docker compose down -v && up -d --build`) no suite otherwise applies the
// schema before the first integration/e2e test queries it — only
// `migrations.integration-spec.ts` manages migrations, and only for itself.
// `runMigrations()` only applies what is pending, so on an already-migrated
// DB (the common case, every run after the first) this is a fast no-op.
export default async function globalSetup(): Promise<void> {
  const dataSource = new DataSource({
    type: 'postgres',
    host: process.env.DB_HOST ?? 'db',
    port: Number(process.env.DB_PORT ?? 5432),
    username: process.env.DB_USERNAME ?? 'streamtube',
    password: process.env.DB_PASSWORD ?? 'streamtube',
    database: process.env.DB_DATABASE ?? 'streamtube',
    migrations: [
      EnableUuidOssp1775687773259,
      CreateUsersAndChannels1775687773260,
      CreateAuthTokens1777579850478,
      CreateVideos1798058376553,
    ],
  });

  await dataSource.initialize();
  try {
    await dataSource.runMigrations();
  } finally {
    await dataSource.destroy();
  }
}
