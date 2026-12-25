import dotenv from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const __configDir = dirname(fileURLToPath(import.meta.url));
// Load local .env first (if any), then fall back to repo root .env
// so `npm run dev:server` (cwd=server/) always sees REDIS_URL, GEMINI_API_KEY, etc.
dotenv.config();
dotenv.config({ path: resolve(__configDir, '../../.env') });

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  INSTANCE_ID: z.string().min(1).default('instance-1'),

  DATABASE_URL: z
    .string()
    .min(1)
    .default('postgres://krikbuzz:krikbuzz@localhost:5432/krikbuzz'),
  DB_POOL_MAX: z.coerce.number().int().positive().default(20),

  REDIS_URL: z.string().default(''),

  JWT_SECRET: z.string().min(16).default('dev-only-insecure-secret-change-me'),
  JWT_EXPIRES_IN: z.string().default('7d'),

  ADMIN_EMAIL: z.string().email().default('admin@krikbuzz.live'),
  ADMIN_PASSWORD: z.string().min(8).default('admin12345'),
  ADMIN_NAME: z.string().min(1).default('Match Admin'),

  DEMO_MATCH_ID: z.string().min(1).default('demo'),
  DEMO_BALL_INTERVAL_MS: z.coerce.number().int().min(500).max(3000).default(2500),
  DEMO_AMBIENT_FANS: z
    .string()
    .default('true')
    .transform((v) => v.toLowerCase() === 'true' || v === '1'),
  SIMULATOR_ENABLED: z
    .string()
    .default('true')
    .transform((v) => v.toLowerCase() === 'true' || v === '1'),

  GEMINI_API_KEY: z.string().default(''),
  GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),
  GROQ_API_KEY: z.string().default(''),
  GROQ_MODEL: z.string().default('llama-3.1-8b-instant'),
  OPENROUTER_API_KEY: z.string().default(''),
  OPENROUTER_MODEL: z.string().default('meta-llama/llama-3.2-3b-instruct:free'),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(8000),
  LLM_COOLDOWN_MS: z.coerce.number().int().positive().default(60000),

  VAPID_PUBLIC_KEY: z.string().default(''),
  VAPID_PRIVATE_KEY: z.string().default(''),
  VAPID_SUBJECT: z.string().default('mailto:admin@krikbuzz.live'),

  CORS_ORIGIN: z.string().default('http://localhost:5173'),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const config = parsed.data;
export type Config = typeof config;
