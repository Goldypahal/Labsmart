import test from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.REDIS_URL = '';

const { assertNotProduction } = await import('../prisma/seed.js');
const { parseBootstrapEnv } = await import('../prisma/bootstrap-admin.js');

test('development seed refuses to run in production', () => {
  assert.throws(() => assertNotProduction('production'), /Refusing to run development seed/);
  assert.doesNotThrow(() => assertNotProduction('development'));
  assert.doesNotThrow(() => assertNotProduction('test'));
  assert.doesNotThrow(() => assertNotProduction(undefined));
});

test('bootstrap-admin rejects missing, invalid, short, or default credentials', () => {
  assert.throws(() => parseBootstrapEnv({} as NodeJS.ProcessEnv));
  assert.throws(() => parseBootstrapEnv({ ADMIN_EMAIL: 'not-an-email', ADMIN_PASSWORD: 'StrongPassword123!' } as NodeJS.ProcessEnv));
  assert.throws(() => parseBootstrapEnv({ ADMIN_EMAIL: 'admin@example.com', ADMIN_PASSWORD: 'short' } as NodeJS.ProcessEnv));
  assert.throws(() => parseBootstrapEnv({ ADMIN_EMAIL: 'admin@example.com', ADMIN_PASSWORD: 'password123' } as NodeJS.ProcessEnv));
});

test('bootstrap-admin accepts valid runtime admin credentials', () => {
  const parsed = parseBootstrapEnv({
    ADMIN_EMAIL: '  admin@lab.example.com ',
    ADMIN_PASSWORD: 'UniqueStrongPassword_2026!',
    ADMIN_PHONE: '+91 98765 00000',
  } as NodeJS.ProcessEnv);

  assert.equal(parsed.ADMIN_EMAIL, 'admin@lab.example.com');
  assert.equal(parsed.ADMIN_PASSWORD, 'UniqueStrongPassword_2026!');
  assert.equal(parsed.ADMIN_PHONE, '+91 98765 00000');
});
