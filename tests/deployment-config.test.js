import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('backend Dockerfile builds with Prisma generate and fails loudly on build errors', () => {
  const dockerfile = fs.readFileSync('backend/Dockerfile', 'utf8');

  assert.ok(!dockerfile.includes('|| true'), 'Dockerfile must not swallow build failures with `|| true`');
  assert.match(dockerfile, /npx prisma generate/);
  assert.match(dockerfile, /RUN npm run build/);
  assert.match(dockerfile, /prisma migrate deploy/);
});

test('single PostgreSQL Prisma schema is used with no SQLite adapter or duplicate schema', () => {
  assert.ok(!fs.existsSync('backend/prisma/schema.postgres.prisma'), 'Duplicate schema.postgres.prisma should be removed');

  const schema = fs.readFileSync('backend/prisma/schema.prisma', 'utf8');
  assert.match(schema, /provider\s*=\s*"postgresql"/);

  const backendPkg = fs.readFileSync('backend/package.json', 'utf8');
  assert.ok(!backendPkg.includes('better-sqlite3'), 'SQLite adapter should be removed from backend/package.json');

  const prismaConfig = fs.readFileSync('backend/prisma.config.ts', 'utf8');
  assert.match(prismaConfig, /schema:\s*"prisma\/schema\.prisma"/);

  const prismaClient = fs.readFileSync('backend/src/config/prisma.ts', 'utf8');
  assert.ok(!prismaClient.includes('PrismaBetterSqlite3'), 'SQLite adapter should be removed from prisma.ts');
  assert.match(prismaClient, /PrismaPg/);
});

test('PostgreSQL Prisma migrations exist and contain no UTF-8 BOM', () => {
  const lock = fs.readFileSync('backend/prisma/migrations/migration_lock.toml', 'utf8');
  assert.match(lock, /provider\s*=\s*"postgresql"/);

  const migrationsDir = 'backend/prisma/migrations';
  const migrationDirs = fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

  assert.ok(migrationDirs.length > 0, 'Expected at least one migration directory');

  for (const dir of migrationDirs) {
    const sqlPath = path.join(migrationsDir, dir, 'migration.sql');
    const raw = fs.readFileSync(sqlPath);
    const hasBom = raw.length >= 3 && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf;
    assert.equal(hasBom, false, `${sqlPath} must not start with a UTF-8 BOM`);
  }

  const firstSql = fs.readFileSync(path.join(migrationsDir, migrationDirs[0], 'migration.sql'), 'utf8');
  assert.match(firstSql, /CREATE TABLE/i);
  assert.match(firstSql, /CREATE TYPE/i);
});

test('GitHub Actions CI workflow exists and checks Postgres migrations, seed, and Docker build', () => {
  const ci = fs.readFileSync('.github/workflows/ci.yml', 'utf8');
  assert.match(ci, /postgres:16-alpine/);
  assert.match(ci, /prisma:generate/);
  assert.match(ci, /typecheck/);
  assert.match(ci, /prisma:deploy/);
  assert.match(ci, /prisma:seed/);
  assert.match(ci, /prisma:bootstrap/);
  assert.match(ci, /docker build/);
});
