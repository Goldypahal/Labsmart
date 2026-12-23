import crypto from 'node:crypto';
import { Request, Response, NextFunction } from 'express';

/**
 * Structured JSON request logger that excludes request bodies, headers, cookies, query strings, and PHI.
 */
export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const start = Date.now();
  const requestId = (req.headers['x-request-id'] as string) || crypto.randomUUID();
  res.setHeader('X-Request-Id', requestId);

  res.on('finish', () => {
    const cleanPath = (req.originalUrl || req.url).split('?')[0];
    console.log(
      JSON.stringify({
        level: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
        requestId,
        method: req.method,
        path: cleanPath,
        status: res.statusCode,
        durationMs: Date.now() - start,
        timestamp: new Date().toISOString(),
      })
    );
  });

  next();
}
