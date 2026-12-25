import type { NextFunction, Request, Response } from 'express';
import { realtimeBus } from '../realtime/bus.js';

export function rateLimit(params: {
  bucket: string;
  maxRequests: number;
  windowSeconds: number;
}) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const identity = req.user?.sub ?? req.ip ?? 'anonymous';
    const key = `${params.bucket}:${identity}`;
    const result = await realtimeBus.checkRateLimit(
      key,
      params.maxRequests,
      params.windowSeconds,
    );

    res.setHeader('X-RateLimit-Limit', String(params.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));

    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
      res.status(429).json({
        error: 'Too many requests, please slow down',
        retryAfterSec: result.retryAfterSec,
      });
      return;
    }

    next();
  };
}
