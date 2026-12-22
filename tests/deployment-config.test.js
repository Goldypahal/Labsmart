import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('backend Dockerfile builds with the PostgreSQL Prisma schema and fails loudly on build errors', () => {
  const dockerfile = fs.readFileSync('backend/Dockerfile', 'utf8');

  assert.ok(!dockerfile.includes('|| true'), 'Dockerfile must not swallow build failures with `|| true`');
  assert.match(dockerfile, /PRISMA_SCHEMA=prisma\/schema\.postgres\.prisma/);
  assert.match(dockerfile, /prisma generate --schema=prisma\/schema\.postgres\.prisma/);
  assert.match(dockerfile, /prisma migrate deploy/);
});

test('prisma.config.ts honors PRISMA_SCHEMA override and defaults to prisma/schema.prisma', () => {
  const config = fs.readFileSync('backend/prisma.config.ts', 'utf8');
  assert.match(config, /process\.env\["PRISMA_SCHEMA"\]\s*\|\|\s*"prisma\/schema\.prisma"/);
});

test('docker-compose.yml sets PRISMA_SCHEMA to the PostgreSQL schema on the api service', () => {
  const compose = fs.readFileSync('docker-compose.yml', 'utf8');
  assert.match(compose, /PRISMA_SCHEMA:\s*prisma\/schema\.postgres\.prisma/);
});

test('initial PostgreSQL Prisma migration exists and targets postgresql', () => {
  const lock = fs.readFileSync('backend/prisma/migrations/migration_lock.toml', 'utf8');
  assert.match(lock, /provider\s*=\s*"postgresql"/);

  const migrationsDir = 'backend/prisma/migrations';
  const migrationDirs = fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

  assert.ok(migrationDirs.length > 0, 'Expected at least one migration directory');
  const firstSqlPath = path.join(migrationsDir, migrationDirs[0], 'migration.sql');
  const sql = fs.readFileSync(firstSqlPath, 'utf8');
  assert.match(sql, /CREATE TABLE/i);
  assert.match(sql, /CREATE TYPE/i);
});
