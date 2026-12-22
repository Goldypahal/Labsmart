import { redisService } from '../config/redis.js';

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_SECONDS = 15 * 60;

interface AttemptRecord {
  count: number;
  resetAt: number;
}

const memoryAttempts = new Map<string, AttemptRecord>();

function keyFor(prefix: string, id: string): string {
  return `auth:${prefix}:${id.toLowerCase().trim()}`;
}

async function getAttempts(key: string): Promise<number> {
  if (redisService.isAvailable()) {
    const fromRedis = await redisService.get(key);
    if (fromRedis !== null) {
      const parsed = Number(fromRedis);
      if (Number.isFinite(parsed)) return parsed;
    }
    return 0;
  }
  const rec = memoryAttempts.get(key);
  if (!rec) return 0;
  if (Date.now() > rec.resetAt) {
    memoryAttempts.delete(key);
    return 0;
  }
  return rec.count;
}

async function setAttempts(key: string, count: number): Promise<void> {
  if (redisService.isAvailable()) {
    await redisService.set(key, String(count), LOCKOUT_SECONDS);
    return;
  }
  memoryAttempts.set(key, { count, resetAt: Date.now() + LOCKOUT_SECONDS * 1000 });
}

export async function isLoginLocked(email: string, ip: string): Promise<boolean> {
  const emailCount = await getAttempts(keyFor('fail:email', email));
  const ipCount = await getAttempts(keyFor('fail:ip', ip));
  return emailCount >= MAX_FAILED_ATTEMPTS || ipCount >= MAX_FAILED_ATTEMPTS * 4;
}

export async function recordFailedLogin(email: string, ip: string): Promise<void> {
  const emailKey = keyFor('fail:email', email);
  const ipKey = keyFor('fail:ip', ip);
  await setAttempts(emailKey, (await getAttempts(emailKey)) + 1);
  await setAttempts(ipKey, (await getAttempts(ipKey)) + 1);
}

export async function clearFailedLogins(email: string, ip: string): Promise<void> {
  const emailKey = keyFor('fail:email', email);
  const ipKey = keyFor('fail:ip', ip);
  memoryAttempts.delete(emailKey);
  memoryAttempts.delete(ipKey);
  await redisService.del(emailKey);
  await redisService.del(ipKey);
}

export function resetLoginLimiterForTests(): void {
  memoryAttempts.clear();
}
