import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { signAuthToken } from '../auth/jwt.js';
import { requireAuth } from '../auth/middleware.js';
import { verifyPassword } from '../auth/password.js';
import { ConflictError, createUser, findUserByEmail, findUserById } from '../db/repositories.js';
import { rateLimit } from './rateLimit.js';

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
});

const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required').max(128),
});

function asyncRoute(handler: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    void handler(req, res).catch(next);
  };
}

export function createAuthRouter() {
  const router = Router();

  const handleSignup = asyncRoute(async (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
      return;
    }

    try {
      const user = await createUser({
        name: parsed.data.name,
        email: parsed.data.email,
        password: parsed.data.password,
        role: 'fan',
      });
      const token = signAuthToken(user);
      res.status(201).json({ token, user });
    } catch (err) {
      if (err instanceof ConflictError) {
        res.status(409).json({ error: err.message });
        return;
      }
      throw err;
    }
  });

  // Required contract: POST /api/auth/signup { email, password, name } -> { token, user }
  router.post(
    '/signup',
    rateLimit({ bucket: 'auth-signup', maxRequests: 20, windowSeconds: 60 }),
    handleSignup,
  );

  // Backwards-compatible alias for existing clients.
  router.post(
    '/register',
    rateLimit({ bucket: 'auth-signup', maxRequests: 20, windowSeconds: 60 }),
    handleSignup,
  );

  router.post(
    '/login',
    rateLimit({ bucket: 'auth-login', maxRequests: 30, windowSeconds: 60 }),
    asyncRoute(async (req, res) => {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
        return;
      }

      const found = await findUserByEmail(parsed.data.email);
      if (!found) {
        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }

      const valid = await verifyPassword(parsed.data.password, found.passwordHash);
      if (!valid) {
        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }

      const token = signAuthToken(found.user);
      res.status(200).json({ token, user: found.user });
    }),
  );

  router.get(
    '/me',
    requireAuth,
    asyncRoute(async (req, res) => {
      const user = await findUserById(req.user!.sub);
      if (!user) {
        res.status(404).json({ error: 'User not found' });
        return;
      }
      res.status(200).json({ user });
    }),
  );

  return router;
}
