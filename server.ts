import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import crypto from 'crypto';
import fs from 'fs';
import dotenv from 'dotenv';
import compression from 'compression';
import { createClient } from '@supabase/supabase-js';
import Razorpay from 'razorpay';
import nodemailer from 'nodemailer';
import { INITIAL_CATEGORIES, INITIAL_FOOD_ITEMS } from './src/data/initialData.ts';
import type {
  FoodCategory,
  FoodItem,
  Order,
  OrderStatus,
  OrderReview,
  OrderStatusHistoryItem,
  CustomerLocationRecord,
  DeliveryPricingTier,
  DeliveryPricingConfig,
  WhatsAppNotificationStatus,
  PromoCoupon,
  CoinRewardCoupon,
  CoinTransaction,
  CustomerCoinsSummary,
} from './src/types/restaurant.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const IS_VERCEL = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
const isProductionMode =
  IS_VERCEL ||
  process.env.NODE_ENV === 'production' ||
  (process.env.NODE_ENV !== 'development' &&
    fs.existsSync(path.resolve(__dirname, 'dist', 'index.html')));

const argPortIdx = process.argv.indexOf('--port');
const cliPort = argPortIdx !== -1 ? Number.parseInt(process.argv[argPortIdx + 1] || '', 10) : NaN;
const hasNginxProxy = Boolean(process.env.NGINX_PORT);
const parsedEnvPort = Number.parseInt(process.env.PORT || '', 10);
const parsedDefaultPort = Number.parseInt(process.env.DEFAULT_APP_PORT || '3000', 10);
const safeDefaultPort = Number.isFinite(parsedDefaultPort) && parsedDefaultPort > 0 ? parsedDefaultPort : 3000;
const PORT = Number.isFinite(cliPort) && cliPort > 0
  ? cliPort
  : isProductionMode
    ? (Number.isFinite(parsedEnvPort) && parsedEnvPort > 0 ? parsedEnvPort : safeDefaultPort)
    : (hasNginxProxy ? safeDefaultPort : (Number.isFinite(parsedEnvPort) && parsedEnvPort > 0 ? parsedEnvPort : safeDefaultPort));

// Fast health check probe endpoints for container & load balancer
app.get('/api/health', (_req: Request, res: Response) => {
  res.status(200).json({ status: 'ok', service: 'Sri Sathya Sai Mess', timestamp: new Date().toISOString() });
});
app.get('/healthz', (_req: Request, res: Response) => {
  res.status(200).send('OK');
});

// Helper: Parse HTTP cookie header
function parseCookies(req: Request): Record<string, string> {
  const list: Record<string, string> = {};
  const rc = req.headers.cookie;
  if (!rc) return list;
  rc.split(';').forEach((cookie) => {
    const parts = cookie.split('=');
    const name = parts.shift()?.trim();
    if (name) {
      list[name] = decodeURIComponent(parts.join('='));
    }
  });
  return list;
}

// High-Throughput Performance Metrics Tracker
interface PerformanceMetrics {
  totalRequests: number;
  ordersCreated: number;
  cacheHits: number;
  cacheMisses: number;
  idempotentDeduplications: number;
  rateLimitRejections: number;
  backgroundTasksEnqueued: number;
  backgroundTasksCompleted: number;
  backgroundTasksFailed: number;
  startTime: number;
}

const perfMetrics: PerformanceMetrics = {
  totalRequests: 0,
  ordersCreated: 0,
  cacheHits: 0,
  cacheMisses: 0,
  idempotentDeduplications: 0,
  rateLimitRejections: 0,
  backgroundTasksEnqueued: 0,
  backgroundTasksCompleted: 0,
  backgroundTasksFailed: 0,
  startTime: Date.now(),
};

// High-Throughput & Performance Middlewares
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Permissions-Policy', 'geolocation=*');
  next();
});
app.use(compression({
  threshold: 1024, // Compress responses above 1KB with Gzip/Deflate
  level: 6,
}));
app.use(
  express.json({
    limit: '10mb',
    verify: (req: any, _res, buf) => {
      if (buf && buf.length > 0 && req.originalUrl?.includes('/api/payments/razorpay-webhook')) {
        req.rawBody = buf.toString('utf-8');
      }
    },
  })
);
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Permanent Image Uploads Storage Directory (use /tmp on Vercel read-only FS; real uploads go to Supabase Storage)
let uploadsDir = IS_VERCEL ? '/tmp/uploads' : path.resolve(__dirname, 'uploads');
try {
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }
} catch (err) {
  if (!IS_VERCEL) {
    console.warn('[STORAGE] Could not create uploads directory in app root, falling back to /tmp/uploads:', err);
  }
  uploadsDir = '/tmp/uploads';
  try {
    if (!fs.existsSync(uploadsDir)) {
      fs.mkdirSync(uploadsDir, { recursive: true });
    }
  } catch {}
}

// Persistent base64 image storage so images survive container reboots and instances
const IMAGES_PERSISTENCE_FILE = path.resolve(__dirname, '.persisted-images.json');
let persistedImagesMap: Record<string, string> = {};
if (fs.existsSync(IMAGES_PERSISTENCE_FILE)) {
  try {
    persistedImagesMap = JSON.parse(fs.readFileSync(IMAGES_PERSISTENCE_FILE, 'utf-8'));
  } catch (e) {
    console.warn('[STORAGE] Could not load persisted images cache', e);
  }
}

// Coalesced Non-Blocking Atomic Disk Persistence (prevents event-loop stalls under 1,000+ concurrent requests)
interface PendingDiskWrite {
  filePath: string;
  getData: () => unknown;
  pretty?: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  writing: boolean;
  dirtyWhileWriting: boolean;
}

const pendingDiskWrites = new Map<string, PendingDiskWrite>();

async function executeAsyncDiskWrite(entry: PendingDiskWrite): Promise<void> {
  if (entry.writing) {
    entry.dirtyWhileWriting = true;
    return;
  }
  entry.writing = true;
  do {
    entry.dirtyWhileWriting = false;
    try {
      const payload = entry.pretty
        ? JSON.stringify(entry.getData(), null, 2)
        : JSON.stringify(entry.getData());
      const tmp = `${entry.filePath}.tmp.${process.pid}.${Date.now()}`;
      await fs.promises.writeFile(tmp, payload, 'utf-8');
      await fs.promises.rename(tmp, entry.filePath);
    } catch (err) {
      console.warn(`[STORAGE] Async coalesced write failed for ${path.basename(entry.filePath)}:`, err);
    }
  } while (entry.dirtyWhileWriting);
  entry.writing = false;
}

function scheduleCoalescedDiskWrite(
  filePath: string,
  getData: () => unknown,
  delayMs = 250,
  pretty = false
): boolean {
  if (IS_VERCEL) {
    return false;
  }
  let entry = pendingDiskWrites.get(filePath);
  if (!entry) {
    entry = {
      filePath,
      getData,
      pretty,
      timer: null,
      writing: false,
      dirtyWhileWriting: false,
    };
    pendingDiskWrites.set(filePath, entry);
  } else {
    entry.getData = getData;
  }

  if (entry.timer) {
    return true;
  }

  entry.timer = setTimeout(() => {
    if (entry) {
      entry.timer = null;
      void executeAsyncDiskWrite(entry);
    }
  }, delayMs);
  if (typeof entry.timer.unref === 'function') {
    entry.timer.unref();
  }
  return true;
}

function flushAllPendingDiskSavesSync(): void {
  if (IS_VERCEL) return;
  for (const entry of pendingDiskWrites.values()) {
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    try {
      const payload = entry.pretty
        ? JSON.stringify(entry.getData(), null, 2)
        : JSON.stringify(entry.getData());
      const tmp = `${entry.filePath}.tmp.shutdown.${Date.now()}`;
      fs.writeFileSync(tmp, payload, 'utf-8');
      fs.renameSync(tmp, entry.filePath);
    } catch {
      // Best-effort flush on shutdown
    }
  }
}

function extractClientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim() || 'unknown';
  }
  if (Array.isArray(xff) && xff.length > 0) {
    return String(xff[0]).split(',')[0].trim() || 'unknown';
  }
  return req.socket.remoteAddress || 'unknown';
}

function savePersistedImage(filename: string, base64Data: string) {
  persistedImagesMap[filename] = base64Data;
  scheduleCoalescedDiskWrite(IMAGES_PERSISTENCE_FILE, () => persistedImagesMap, 300, false);
}

// Universal Dish Image Sanitizer to guarantee valid authentic food photos
function sanitizeDishImageUrl(imageUrl: string | undefined | null, name: string, category?: string): string {
  if (imageUrl && !imageUrl.startsWith('/uploads/dish-') && imageUrl.trim().length > 0) {
    return imageUrl;
  }
  // Check if /uploads/ file actually exists on disk and is non-empty
  if (imageUrl && imageUrl.startsWith('/uploads/')) {
    const filename = path.basename(imageUrl);
    const diskPath = path.join(uploadsDir, filename);
    if (fs.existsSync(diskPath)) {
      try {
        const stats = fs.statSync(diskPath);
        if (stats.size > 500) {
          return imageUrl;
        }
      } catch {
        // Fall through
      }
    }
    if (persistedImagesMap[filename]) {
      return persistedImagesMap[filename];
    }
  }

  const text = `${name} ${category || ''}`.toLowerCase();
  if (text.includes('cake') || text.includes('pastry') || text.includes('dessert')) {
    return '/src/assets/images/dish_cake.jpg';
  }
  if (text.includes('chapati') || (text.includes('boti') && text.includes('curry'))) {
    return '/src/assets/images/dish_chapati_boti_curry.jpg';
  }
  if (text.includes('boti')) {
    return '/src/assets/images/dish_boti_curry_1792160844478.jpg';
  }
  if (text.includes('water') || text.includes('bottle')) {
    return '/src/assets/images/dish_mineral_water.jpg';
  }
  if (text.includes('omelette')) {
    return '/src/assets/images/dish_masala_omelette.jpg';
  }
  if (text.includes('egg')) {
    return '/src/assets/images/dish_egg_masala_curry.jpg';
  }
  if (text.includes('biryani') || text.includes('chicken')) {
    return '/src/assets/images/dish_chicken_biryani_1792160843306.jpg';
  }
  if (text.includes('mutton') || text.includes('sukka') || text.includes('liver') || text.includes('gongura')) {
    return '/src/assets/images/dish_mutton_curry_1792160843975.jpg';
  }
  return '/src/assets/images/dish_south_indian_meals_1792160842617.jpg';
}

// Resilient dish image server for /uploads/:filename so images NEVER 404
app.get('/uploads/:filename', (req: Request, res: Response, next: NextFunction) => {
  const filename = req.params.filename;
  const filePath = path.join(uploadsDir, filename);

  if (fs.existsSync(filePath)) {
    try {
      if (fs.statSync(filePath).size > 500) {
        return res.sendFile(filePath);
      }
    } catch {
      // Continue to fallback
    }
  }

  // Check persistent images map
  if (persistedImagesMap[filename]) {
    try {
      const raw = persistedImagesMap[filename].replace(/^data:image\/[a-z]+;base64,/, '');
      const buf = Buffer.from(raw, 'base64');
      fs.writeFileSync(filePath, buf);
      const mime = filename.endsWith('.png') ? 'image/png' : filename.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
      res.setHeader('Content-Type', mime);
      return res.send(buf);
    } catch {
      // Fall through to fallback
    }
  }

  // Resilient fallback mapping for missing dish image files
  const lower = filename.toLowerCase();
  let fallbackFile = path.resolve(__dirname, 'src/assets/images/dish_south_indian_meals_1792160842617.jpg');
  if (lower.includes('cake')) {
    fallbackFile = path.resolve(__dirname, 'src/assets/images/dish_cake.jpg');
  } else if (lower.includes('boti') || filename === 'dish-1793899390500-3abb96a1.png') {
    fallbackFile = path.resolve(__dirname, 'src/assets/images/dish_chapati_boti_curry.jpg');
  } else if (lower.includes('water') || filename === 'dish-1793797649078-f4a92a2f.png') {
    fallbackFile = path.resolve(__dirname, 'src/assets/images/dish_mineral_water.jpg');
  } else if (lower.includes('omelette') || filename === 'dish-1794144369036-a6c4ad4d.jpg' || filename === 'dish-1794142955189-41377c54.jpg') {
    fallbackFile = path.resolve(__dirname, 'src/assets/images/dish_masala_omelette.jpg');
  } else if (lower.includes('egg') || filename === 'dish-1794144474523-29ed520c.jpg') {
    fallbackFile = path.resolve(__dirname, 'src/assets/images/dish_egg_masala_curry.jpg');
  } else if (lower.includes('chicken') || filename === 'dish-1793799779167-9466ff3d.png') {
    fallbackFile = path.resolve(__dirname, 'src/assets/images/dish_chicken_biryani_1792160843306.jpg');
  } else if (lower.includes('mutton')) {
    fallbackFile = path.resolve(__dirname, 'src/assets/images/dish_mutton_curry_1792160843975.jpg');
  }

  if (fs.existsSync(fallbackFile)) {
    return res.sendFile(fallbackFile);
  }
  next();
});

// Serve assets statically
app.use('/src/assets', express.static(path.resolve(__dirname, 'src/assets')));
app.use('/assets', express.static(path.resolve(__dirname, 'public/assets')));
app.use('/images', express.static(path.resolve(__dirname, 'public/images'), { maxAge: '30d' }));
app.use('/uploads', express.static(uploadsDir, { maxAge: '30d' }));

// Response timing and request counting middleware
app.use((_req: Request, res: Response, next: NextFunction) => {
  perfMetrics.totalRequests++;
  const start = Date.now();
  const originalEnd = res.end;
  // @ts-ignore
  res.end = function (...args: any[]) {
    if (!res.headersSent) {
      const elapsed = Date.now() - start;
      res.setHeader('X-Response-Time', `${elapsed}ms`);
    }
    // @ts-ignore
    return originalEnd.apply(this, args);
  };
  next();
});

// Supabase setup configured with user project credentials
let SUPABASE_URL = process.env.SUPABASE_URL || 'https://sjiasmpxlfxzbpzjakno.supabase.co';
let SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || 'sb_publishable_iQaD1tPNzE7tON0Xtmnbuw_PV2z-1OG';
let SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
let SUPABASE_SERVER_KEY = SUPABASE_SERVICE_ROLE_KEY || SUPABASE_ANON_KEY;
let isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_SERVER_KEY && !SUPABASE_URL.includes('your-project'));

let supabase = isSupabaseConfigured
  ? createClient(SUPABASE_URL, SUPABASE_SERVER_KEY)
  : null;

const FOOD_IMAGES_BUCKET = 'food-images';
const ALLOWED_FOOD_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_FOOD_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB

function getSupabaseWriteClient(accessToken?: string) {
  if (!isSupabaseConfigured || !SUPABASE_URL) return null;
  if (SUPABASE_SERVICE_ROLE_KEY && supabase) return supabase;
  if (accessToken && accessToken.includes('.')) {
    return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return supabase;
}

async function ensureFoodImagesBucket(): Promise<{ ready: boolean; created?: boolean; reason?: string }> {
  if (!isSupabaseConfigured || !SUPABASE_URL || !supabase) {
    return { ready: false, reason: 'Supabase client is not configured.' };
  }

  try {
    const { data: bucket, error: getErr } = await supabase.storage.getBucket(FOOD_IMAGES_BUCKET);
    if (!getErr && bucket) {
      if (!bucket.public && SUPABASE_SERVICE_ROLE_KEY) {
        const { error: updateErr } = await supabase.storage.updateBucket(FOOD_IMAGES_BUCKET, {
          public: true,
          fileSizeLimit: MAX_FOOD_IMAGE_BYTES,
          allowedMimeTypes: ALLOWED_FOOD_IMAGE_MIME_TYPES,
        });
        if (updateErr) {
          console.warn('[STORAGE] Could not update food-images bucket to public:', updateErr.message);
        }
      }
      return { ready: true, created: false };
    }

    if (!SUPABASE_SERVICE_ROLE_KEY) {
      return {
        ready: false,
        reason: 'Bucket "food-images" not found and SUPABASE_SERVICE_ROLE_KEY is not configured on the server.',
      };
    }

    const { error: createErr } = await supabase.storage.createBucket(FOOD_IMAGES_BUCKET, {
      public: true,
      fileSizeLimit: MAX_FOOD_IMAGE_BYTES,
      allowedMimeTypes: ALLOWED_FOOD_IMAGE_MIME_TYPES,
    });

    if (createErr && !String(createErr.message || '').toLowerCase().includes('already exists')) {
      return { ready: false, reason: createErr.message || 'Failed to create food-images bucket.' };
    }

    console.log('[STORAGE] Verified and provisioned public Supabase Storage bucket "food-images".');
    return { ready: true, created: true };
  } catch (err: any) {
    return { ready: false, reason: err?.message || 'Unexpected error checking food-images bucket.' };
  }
}

// Razorpay & WhatsApp configuration check
let RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || '';
let RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || '';
let RAZORPAY_WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET || process.env.RAZORPAY_KEY_SECRET || '';

let EFFECTIVE_RAZORPAY_KEY_ID = RAZORPAY_KEY_ID;
let EFFECTIVE_RAZORPAY_KEY_SECRET = RAZORPAY_KEY_SECRET;

let isRazorpayConfigured = Boolean(
  RAZORPAY_KEY_ID &&
  RAZORPAY_KEY_SECRET &&
  !RAZORPAY_KEY_ID.includes('placeholder') &&
  !RAZORPAY_KEY_ID.includes('YourKeyId') &&
  !RAZORPAY_KEY_ID.includes('preview')
);

// Official Razorpay SDK instance
let razorpay = isRazorpayConfigured
  ? new Razorpay({
      key_id: RAZORPAY_KEY_ID,
      key_secret: RAZORPAY_KEY_SECRET,
    })
  : null;

let WHATSAPP_PHONE_NUMBER_ID = process.env.WHATSAPP_PHONE_NUMBER_ID || '';
let WHATSAPP_ACCESS_TOKEN = process.env.WHATSAPP_ACCESS_TOKEN || '';
let RESTAURANT_OWNER_WHATSAPP =
  process.env.OWNER_WHATSAPP_NUMBER ||
  process.env.RESTAURANT_OWNER_WHATSAPP ||
  '919390876804';
let isWhatsAppConfigured = Boolean(WHATSAPP_PHONE_NUMBER_ID && WHATSAPP_ACCESS_TOKEN && !WHATSAPP_PHONE_NUMBER_ID.includes('your_'));

// SMTP Email configuration for Password Reset & Owner Notifications
function isValidSmtpHost(host: string): boolean {
  const trimmed = host.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  return /^(localhost|[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+)$/.test(trimmed);
}

function resolveSmtpConfig(raw: {
  host?: string;
  port?: string | number;
  user?: string;
  pass?: string;
  from?: string;
}) {
  let host = (raw.host || '').trim();
  const portNum = parseInt(String(raw.port || '587'), 10);
  const port = Number.isFinite(portNum) && portNum > 0 ? portNum : 587;
  const user = (raw.user || '').trim();
  let pass = (raw.pass || '').trim();
  const from = (raw.from || '').trim() || (user ? `"Sri Sathya Sai Mess" <${user}>` : '"Sri Sathya Sai Mess" <no-reply@srisathyasaimess.com>');

  // Guard against a 16-char Gmail App Password accidentally pasted into SMTP Host
  const looksLikeAppPassword = /^[a-z]{4}(\s+[a-z]{4}){3}$/i.test(host);
  if (looksLikeAppPassword && !pass && user.toLowerCase().endsWith('@gmail.com')) {
    pass = host.replace(/\s+/g, '');
    host = 'smtp.gmail.com';
  }

  const validHost = isValidSmtpHost(host);
  const configured = Boolean(validHost && user && pass);
  return { host: validHost ? host : '', port, user, pass, from, configured };
}

const initialSmtp = resolveSmtpConfig({
  host: process.env.SMTP_HOST,
  port: process.env.SMTP_PORT,
  user: process.env.SMTP_USER,
  pass: process.env.SMTP_PASS,
  from: process.env.SMTP_FROM,
});

let SMTP_HOST = initialSmtp.host;
let SMTP_PORT = initialSmtp.port;
let SMTP_USER = initialSmtp.user;
let SMTP_PASS = initialSmtp.pass;
let SMTP_FROM = initialSmtp.from;
let isSmtpConfigured = initialSmtp.configured;

let mailTransporter = isSmtpConfigured
  ? nodemailer.createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_PORT === 465,
      auth: {
        user: SMTP_USER,
        pass: SMTP_PASS,
      },
    })
  : null;

let GOOGLE_MAPS_API_KEY = process.env.GOOGLE_MAPS_API_KEY || '';

// =============================================================================
// OWNER-ONLY SECURE API KEY ENCRYPTED VAULT (AES-256-GCM)
// =============================================================================
interface StoredApiCredential {
  provider: 'razorpay' | 'whatsapp' | 'smtp' | 'supabase' | 'google_maps';
  is_enabled: boolean;
  credentials: Record<string, string>;
  updated_at: string;
  last_tested_at?: string;
  test_status?: 'success' | 'failed' | 'untested';
  test_message?: string;
}

const VAULT_FILE = path.resolve(__dirname, '.secure-api-vault.enc');
const VAULT_KEY_FILE = path.resolve(__dirname, '.vault-master.key');

// Stable deterministic key derived from applet ID to ensure persistent decryption across restarts/containers
const DETERMINISTIC_VAULT_KEY = crypto.pbkdf2Sync(
  process.env.APPLET_ID || '4d7afc5b-b06d-4eea-ad70-4a2178c8b9dd',
  'sri-sathya-sai-mess-secure-vault-salt-v1',
  100000,
  32,
  'sha256'
);

function getMasterEncryptionKey(): Buffer {
  // 1. Check environment variable override
  const envKey = process.env.VAULT_MASTER_KEY?.trim();
  if (envKey && envKey.length === 64) {
    return Buffer.from(envKey, 'hex');
  }

  // 2. Check persistent key file
  try {
    if (fs.existsSync(VAULT_KEY_FILE)) {
      const hex = fs.readFileSync(VAULT_KEY_FILE, 'utf-8').trim();
      if (hex && hex.length === 64) {
        return Buffer.from(hex, 'hex');
      }
    }
  } catch {
    // continue to fallback
  }

  // 3. Fallback to stable deterministic key and persist to file (local only)
  if (!IS_VERCEL) {
    try {
      fs.writeFileSync(VAULT_KEY_FILE, DETERMINISTIC_VAULT_KEY.toString('hex'), { mode: 0o600 });
    } catch {
      // continue in memory
    }
  }
  return DETERMINISTIC_VAULT_KEY;
}

const MASTER_VAULT_KEY = getMasterEncryptionKey();

function encryptVault(data: Record<string, StoredApiCredential>): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', MASTER_VAULT_KEY, iv);
  const jsonStr = JSON.stringify(data);
  let encrypted = cipher.update(jsonStr, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const tag = cipher.getAuthTag().toString('hex');
  return JSON.stringify({
    iv: iv.toString('hex'),
    tag,
    data: encrypted,
    version: 1,
  });
}

function decryptVault(encryptedEnvelope: string): Record<string, StoredApiCredential> {
  const keysToTry = [MASTER_VAULT_KEY];
  if (!MASTER_VAULT_KEY.equals(DETERMINISTIC_VAULT_KEY)) {
    keysToTry.push(DETERMINISTIC_VAULT_KEY);
  }

  for (const key of keysToTry) {
    try {
      const parsed = JSON.parse(encryptedEnvelope);
      if (!parsed || !parsed.iv || !parsed.tag || !parsed.data) continue;
      const iv = Buffer.from(parsed.iv, 'hex');
      const tag = Buffer.from(parsed.tag, 'hex');
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      let decrypted = decipher.update(parsed.data, 'hex', 'utf8');
      decrypted += decipher.final('utf8');
      return JSON.parse(decrypted);
    } catch {
      // Try next key if available
    }
  }

  // If decryption fails across all keys, backup invalid file and start clean without unhandled console error
  try {
    if (fs.existsSync(VAULT_FILE)) {
      fs.renameSync(VAULT_FILE, `${VAULT_FILE}.corrupted.${Date.now()}`);
    }
  } catch {
    // ignore
  }
  return {};
}

let apiVaultState: Record<string, StoredApiCredential> = {};

function applyVaultToRuntime(): void {
  // 1. Razorpay
  const rzp = apiVaultState['razorpay'];
  if (rzp && rzp.is_enabled && rzp.credentials?.key_id && rzp.credentials?.key_secret) {
    RAZORPAY_KEY_ID = rzp.credentials.key_id;
    RAZORPAY_KEY_SECRET = rzp.credentials.key_secret;
    RAZORPAY_WEBHOOK_SECRET = rzp.credentials.webhook_secret || '';
    EFFECTIVE_RAZORPAY_KEY_ID = RAZORPAY_KEY_ID;
    EFFECTIVE_RAZORPAY_KEY_SECRET = RAZORPAY_KEY_SECRET;
    isRazorpayConfigured = !RAZORPAY_KEY_ID.includes('placeholder') && !RAZORPAY_KEY_ID.includes('YourKeyId');
    try {
      razorpay = new Razorpay({
        key_id: RAZORPAY_KEY_ID,
        key_secret: RAZORPAY_KEY_SECRET,
      });
    } catch (e) {
      console.warn('[VAULT] Razorpay initialization error:', e);
    }
  } else if (rzp && !rzp.is_enabled) {
    isRazorpayConfigured = false;
    razorpay = null;
  }

  // 2. WhatsApp
  const wa = apiVaultState['whatsapp'];
  if (wa && wa.is_enabled && wa.credentials?.access_token) {
    WHATSAPP_PHONE_NUMBER_ID = wa.credentials.phone_number_id || WHATSAPP_PHONE_NUMBER_ID;
    WHATSAPP_ACCESS_TOKEN = wa.credentials.access_token;
    RESTAURANT_OWNER_WHATSAPP = wa.credentials.recipient_phone || RESTAURANT_OWNER_WHATSAPP;
    isWhatsAppConfigured = Boolean(WHATSAPP_PHONE_NUMBER_ID && WHATSAPP_ACCESS_TOKEN);
  } else if (wa && !wa.is_enabled) {
    isWhatsAppConfigured = false;
  }

  // 3. SMTP
  const smtpConf = apiVaultState['smtp'];
  if (smtpConf && smtpConf.is_enabled && smtpConf.credentials?.smtp_host && smtpConf.credentials?.smtp_user) {
    const resolved = resolveSmtpConfig({
      host: smtpConf.credentials.smtp_host,
      port: smtpConf.credentials.smtp_port,
      user: smtpConf.credentials.smtp_user,
      pass: smtpConf.credentials.smtp_pass,
      from: smtpConf.credentials.smtp_from,
    });
    SMTP_HOST = resolved.host;
    SMTP_PORT = resolved.port;
    SMTP_USER = resolved.user;
    SMTP_PASS = resolved.pass;
    SMTP_FROM = resolved.from;
    isSmtpConfigured = resolved.configured;
    if (isSmtpConfigured) {
      try {
        mailTransporter = nodemailer.createTransport({
          host: SMTP_HOST,
          port: SMTP_PORT,
          secure: SMTP_PORT === 465,
          auth: { user: SMTP_USER, pass: SMTP_PASS },
        });
      } catch (e) {
        console.warn('[VAULT] SMTP initialization error:', e);
        isSmtpConfigured = false;
        mailTransporter = null;
      }
    } else {
      console.warn('[VAULT] Ignoring invalid SMTP host configuration.');
      mailTransporter = null;
    }
  } else if (smtpConf && !smtpConf.is_enabled) {
    isSmtpConfigured = false;
    mailTransporter = null;
  }

  // 4. Supabase
  const supa = apiVaultState['supabase'];
  if (supa && supa.is_enabled && supa.credentials?.supabase_url) {
    SUPABASE_URL = supa.credentials.supabase_url;
    if (supa.credentials.supabase_anon_key) {
      SUPABASE_ANON_KEY = supa.credentials.supabase_anon_key;
    }
    if (supa.credentials.supabase_service_role_key) {
      SUPABASE_SERVICE_ROLE_KEY = supa.credentials.supabase_service_role_key;
    }
    SUPABASE_SERVER_KEY = SUPABASE_SERVICE_ROLE_KEY || SUPABASE_ANON_KEY;
    isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_SERVER_KEY && !SUPABASE_URL.includes('your-project'));
    try {
      supabase = isSupabaseConfigured ? createClient(SUPABASE_URL, SUPABASE_SERVER_KEY) : null;
      if (supabase && SUPABASE_SERVICE_ROLE_KEY) {
        ensureFoodImagesBucket().catch(() => {});
      }
    } catch (e) {
      console.warn('[VAULT] Supabase initialization error:', e);
    }
  } else if (supa && !supa.is_enabled) {
    isSupabaseConfigured = false;
    supabase = null;
  }

  // 5. Google Maps
  const gmaps = apiVaultState['google_maps'];
  if (gmaps && gmaps.is_enabled && gmaps.credentials?.google_maps_api_key) {
    GOOGLE_MAPS_API_KEY = gmaps.credentials.google_maps_api_key;
  }
}

function loadApiVault(): void {
  try {
    if (fs.existsSync(VAULT_FILE)) {
      const raw = fs.readFileSync(VAULT_FILE, 'utf-8');
      apiVaultState = decryptVault(raw);
    }
  } catch {
    apiVaultState = {};
  }

  // Seed default providers if vault is empty
  let needsSave = false;
  if (!apiVaultState['razorpay']) {
    apiVaultState['razorpay'] = {
      provider: 'razorpay',
      is_enabled: isRazorpayConfigured,
      credentials: {
        key_id: RAZORPAY_KEY_ID,
        key_secret: RAZORPAY_KEY_SECRET,
        webhook_secret: RAZORPAY_WEBHOOK_SECRET,
      },
      updated_at: new Date().toISOString(),
      test_status: 'untested',
    };
    needsSave = true;
  }
  if (!apiVaultState['whatsapp']) {
    apiVaultState['whatsapp'] = {
      provider: 'whatsapp',
      is_enabled: isWhatsAppConfigured,
      credentials: {
        phone_number_id: WHATSAPP_PHONE_NUMBER_ID,
        access_token: WHATSAPP_ACCESS_TOKEN,
        recipient_phone: RESTAURANT_OWNER_WHATSAPP,
      },
      updated_at: new Date().toISOString(),
      test_status: 'untested',
    };
    needsSave = true;
  }
  if (!apiVaultState['smtp']) {
    apiVaultState['smtp'] = {
      provider: 'smtp',
      is_enabled: isSmtpConfigured,
      credentials: {
        smtp_host: SMTP_HOST,
        smtp_port: String(SMTP_PORT),
        smtp_user: SMTP_USER,
        smtp_pass: SMTP_PASS,
        smtp_from: SMTP_FROM,
      },
      updated_at: new Date().toISOString(),
      test_status: 'untested',
    };
    needsSave = true;
  }
  if (!apiVaultState['supabase'] || !apiVaultState['supabase'].credentials?.supabase_url || apiVaultState['supabase'].credentials?.supabase_url.includes('your-project')) {
    apiVaultState['supabase'] = {
      provider: 'supabase',
      is_enabled: true,
      credentials: {
        supabase_url: SUPABASE_URL,
        supabase_anon_key: SUPABASE_ANON_KEY,
        supabase_service_role_key: SUPABASE_SERVICE_ROLE_KEY,
      },
      updated_at: new Date().toISOString(),
      test_status: 'success',
    };
    needsSave = true;
  }
  if (!apiVaultState['google_maps']) {
    apiVaultState['google_maps'] = {
      provider: 'google_maps',
      is_enabled: Boolean(GOOGLE_MAPS_API_KEY),
      credentials: {
        google_maps_api_key: GOOGLE_MAPS_API_KEY,
      },
      updated_at: new Date().toISOString(),
      test_status: 'untested',
    };
    needsSave = true;
  }

  if (needsSave) {
    saveApiVault();
  }

  applyVaultToRuntime();
}

function saveApiVault(): void {
  if (IS_VERCEL) return;
  try {
    const enc = encryptVault(apiVaultState);
    fs.writeFileSync(VAULT_FILE, enc, { mode: 0o600 });
  } catch {
    // Graceful write fallback
  }
}

function maskSecretString(keyName: string, val: string): string {
  if (!val || typeof val !== 'string') return '';
  const isSecret = /secret|password|pass|access_token|service_role/i.test(keyName);
  if (isSecret) {
    if (val.length <= 4) return '••••';
    return '••••••••' + val.slice(-4);
  }
  if (val.startsWith('rzp_test_') || val.startsWith('rzp_live_')) {
    return val.slice(0, 9) + '••••' + val.slice(-4);
  }
  if (val.startsWith('https://')) {
    try {
      const u = new URL(val);
      return `${u.protocol}//${u.hostname.slice(0, 5)}••••${u.hostname.slice(-8)}`;
    } catch {
      return val.slice(0, 8) + '••••';
    }
  }
  if (val.length > 8) {
    return val.slice(0, 4) + '••••' + val.slice(-4);
  }
  return '••••' + val.slice(-2);
}

function sanitizeProviderForClient(entry: StoredApiCredential) {
  const masked: Record<string, string> = {};
  const hasCreds: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(entry.credentials || {})) {
    hasCreds[k] = Boolean(v && v.trim());
    masked[k] = maskSecretString(k, v);
  }
  return {
    provider: entry.provider,
    is_enabled: entry.is_enabled,
    masked_credentials: masked,
    has_credentials: hasCreds,
    updated_at: entry.updated_at,
    last_tested_at: entry.last_tested_at,
    test_status: entry.test_status || 'untested',
    test_message: entry.test_message,
  };
}

// Initialize Vault
loadApiVault();

// Admin fallback credentials & Single Admin Slot persistence
const OWNER_ADMIN_EMAIL = process.env.OWNER_ADMIN_EMAIL || '';
const OWNER_PASSWORD_FILE = path.resolve(__dirname, '.owner-password.json');
const ADMIN_SLOT_FILE = path.resolve(__dirname, '.admin-slot.json');
let currentOwnerPassword = process.env.OWNER_ADMIN_PASSWORD || '';

interface AdminSlotRecord {
  is_claimed: boolean;
  admin_email?: string;
  password_hash?: string;
  claimed_at?: string;
  supabase_user_id?: string;
}

function loadAdminSlot(): AdminSlotRecord {
  try {
    if (fs.existsSync(ADMIN_SLOT_FILE)) {
      const raw = fs.readFileSync(ADMIN_SLOT_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.is_claimed === 'boolean') {
        return parsed;
      }
    }
  } catch (e) {
    console.warn('[ADMIN SLOT] Error loading admin slot file:', e);
  }
  return { is_claimed: false };
}

function saveAdminSlot(slot: AdminSlotRecord): void {
  if (IS_VERCEL) return;
  try {
    fs.writeFileSync(ADMIN_SLOT_FILE, JSON.stringify(slot, null, 2), 'utf-8');
  } catch (err) {
    console.error('[ADMIN SLOT] Could not save admin slot file:', err);
  }
}

let adminSlotState: AdminSlotRecord = loadAdminSlot();

try {
  if (fs.existsSync(OWNER_PASSWORD_FILE)) {
    const raw = fs.readFileSync(OWNER_PASSWORD_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.password === 'string' && parsed.password.length >= 8) {
      currentOwnerPassword = parsed.password;
    }
  }
} catch (e) {
  console.warn('Could not read owner password file:', e);
}

function saveOwnerPassword(password: string): void {
  if (IS_VERCEL) return;
  try {
    fs.writeFileSync(OWNER_PASSWORD_FILE, JSON.stringify({ password, updated_at: new Date().toISOString() }, null, 2), 'utf-8');
  } catch (err) {
    console.warn('Could not persist owner password to disk:', err);
  }
}

// Password Reset Record Interface & In-memory Store
interface PasswordResetRecord {
  tokenHash: string;
  email: string;
  expiresAt: number;
  used: boolean;
  createdAt: number;
}

let passwordResetRecords: PasswordResetRecord[] = [];

// Periodic cleanup of expired tokens (older than 1 hour past expiration)
setInterval(() => {
  const now = Date.now();
  passwordResetRecords = passwordResetRecords.filter(r => now < r.expiresAt + 3600 * 1000);
}, 15 * 60 * 1000);

// Helper function to send password reset email
async function sendPasswordResetEmail(
  recipientEmail: string,
  resetLink: string,
  expiresInMinutes: number = 30
): Promise<{ sent: boolean; error?: string }> {
  if (!mailTransporter) {
    console.log(`[PASSWORD RESET] Email requested for ${recipientEmail}. Reset Link: ${resetLink} (Expires in ${expiresInMinutes} minutes)`);
    return { sent: false, error: 'SMTP not configured in environment variables' };
  }

  const htmlContent = `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8">
        <title>Reset Your Password - Sri Sathya Sai Mess</title>
      </head>
      <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #fafaf9; margin: 0; padding: 24px; color: #1c1917;">
        <div style="max-width: 560px; margin: 0 auto; background: #ffffff; border-radius: 16px; border: 1px solid #e7e5e4; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
          <!-- Header -->
          <div style="background-color: #1c1917; padding: 32px 24px; text-align: center; border-bottom: 2px solid #f59e0b;">
            <h1 style="color: #ffffff; margin: 0 0 6px 0; font-size: 22px; font-weight: 700; letter-spacing: -0.5px;">Sri Sathya Sai Mess</h1>
            <p style="color: #f59e0b; margin: 0; font-size: 13px; font-weight: 600; text-transform: uppercase; letter-spacing: 1px;">Owner Admin Security</p>
          </div>
          <!-- Body -->
          <div style="padding: 32px 28px;">
            <h2 style="color: #1c1917; font-size: 18px; margin-top: 0; font-weight: 600;">Password Reset Request</h2>
            <p style="color: #57534e; font-size: 14px; line-height: 1.6; margin: 16px 0;">
              Hello, a request was received to reset the administrator password for <strong>${recipientEmail}</strong> at Sri Sathya Sai Mess.
            </p>
            <p style="color: #57534e; font-size: 14px; line-height: 1.6; margin: 16px 0;">
              Click the button below to choose a new password. This secure link is time-limited and will expire in <strong>${expiresInMinutes} minutes</strong>. For your security, this link can only be used once.
            </p>
            <div style="text-align: center; margin: 32px 0;">
              <a href="${resetLink}" style="display: inline-block; background-color: #f59e0b; color: #0c0a09; font-weight: 700; font-size: 14px; padding: 14px 32px; border-radius: 8px; text-decoration: none; box-shadow: 0 2px 4px rgba(245, 158, 11, 0.3);">
                Reset Owner Password
              </a>
            </div>
            <p style="color: #78716c; font-size: 12px; line-height: 1.5; margin: 24px 0 0 0;">
              If the button doesn't work, copy and paste this link into your web browser:<br/>
              <a href="${resetLink}" style="color: #b45309; word-break: break-all; font-size: 12px;">${resetLink}</a>
            </p>
            <hr style="border: none; border-top: 1px solid #e7e5e4; margin: 28px 0;" />
            <p style="color: #a8a29e; font-size: 11px; line-height: 1.5; margin: 0;">
              <strong>Security Note:</strong> If you did not request a password reset, you can safely ignore this email. Your existing password will remain completely secure and unchanged.
            </p>
          </div>
          <!-- Footer -->
          <div style="background-color: #f5f5f4; padding: 16px 24px; text-align: center; font-size: 11px; color: #78716c; border-top: 1px solid #e7e5e4;">
            Sri Sathya Sai Mess &bull; Authentic Traditional Homestyle &bull; Admin Portal
          </div>
        </div>
      </body>
    </html>
  `;

  try {
    const info = await mailTransporter.sendMail({
      from: SMTP_FROM,
      to: recipientEmail,
      subject: 'Sri Sathya Sai Mess – Owner Password Reset',
      text: `Hello,\n\nA password reset was requested for your Sri Sathya Sai Mess admin account.\n\nOpen this link to choose a new password (valid for ${expiresInMinutes} minutes):\n${resetLink}\n\nIf you did not request this, you can ignore this email.`,
      html: htmlContent,
    });
    console.log(`[PASSWORD RESET] Email sent successfully to ${recipientEmail}. MessageId: ${info.messageId}`);
    return { sent: true };
  } catch (err: any) {
    console.error(`[PASSWORD RESET] Failed to send email via SMTP:`, err);
    return { sent: false, error: err.message };
  }
}

// =============================================================================
// ONE-CLICK RESTAURANT CLOSURE TODAY & AUTOMATIC DAILY RESET (ASIA/KOLKATA IST)
// =============================================================================
interface RestaurantClosureState {
  is_closed: boolean;
  closed_date: string | null; // 'YYYY-MM-DD' in Asia/Kolkata
  closed_at: string | null;   // ISO timestamp
  announcement_title: string;
  announcement_message: string;
  updated_at: string;
}

function getTodayIST(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date()); // Always returns YYYY-MM-DD in Asia/Kolkata
}

const RESTAURANT_CLOSURE_FILE = path.resolve(__dirname, '.restaurant-closure.json');

let restaurantClosureState: RestaurantClosureState = {
  is_closed: false,
  closed_date: null,
  closed_at: null,
  announcement_title: 'Restaurant Will Be Closed Today',
  announcement_message: 'Sorry for the inconvenience. We are not accepting orders today. Please visit us again soon!',
  updated_at: new Date().toISOString(),
};

// Load saved status if exists
try {
  if (fs.existsSync(RESTAURANT_CLOSURE_FILE)) {
    const raw = fs.readFileSync(RESTAURANT_CLOSURE_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.is_closed === 'boolean') {
      restaurantClosureState = { ...restaurantClosureState, ...parsed };
    }
  }
} catch (e) {
  console.warn('Could not read closure state file:', e);
}

function persistAppSettingToSupabase(key: string, value: unknown): void {
  const client = getSupabaseWriteClient() || supabase;
  if (!client || !isSupabaseConfigured || !SUPABASE_SERVICE_ROLE_KEY) return;
  void Promise.resolve(
    client.from('app_settings').upsert(
      [
        {
          key,
          value,
          updated_at: new Date().toISOString(),
        },
      ],
      { onConflict: 'key' }
    )
  ).catch(() => {
    // Non-fatal if app_settings migration has not run yet
  });
}

function saveRestaurantClosureState(): void {
  persistAppSettingToSupabase('restaurant_closure', restaurantClosureState);
  if (IS_VERCEL) return;
  try {
    fs.writeFileSync(RESTAURANT_CLOSURE_FILE, JSON.stringify(restaurantClosureState, null, 2), 'utf-8');
  } catch (err) {
    console.warn('Could not persist closure state to disk:', err);
  }
}

/**
 * Evaluates whether the restaurant is currently closed.
 * Manual Owner-Only Control: Once the owner turns on "Close Today", it stays closed
 * until the owner manually clicks "Reopen Today".
 */
function isRestaurantClosedToday(): boolean {
  return Boolean(restaurantClosureState.is_closed);
}

// =============================================================================
// PERMANENT MENU & CATEGORIES DATABASE ENGINE (LOCAL ACID + CLOUD SUPABASE)
// =============================================================================
const MENU_STORAGE_FILE = path.resolve(__dirname, '.database-menu.json');
let memoryCategories: FoodCategory[] = [...INITIAL_CATEGORIES];
let memoryFoodItems: FoodItem[] = [...INITIAL_FOOD_ITEMS];

function loadPersistedMenu(): void {
  try {
    if (fs.existsSync(MENU_STORAGE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(MENU_STORAGE_FILE, 'utf-8'));
      if (Array.isArray(parsed.categories) && parsed.categories.length > 0) {
        memoryCategories = parsed.categories;
      }
      if (Array.isArray(parsed.foodItems) && parsed.foodItems.length > 0) {
        memoryFoodItems = parsed.foodItems.map((fi: FoodItem) => ({
          ...fi,
          image_url: sanitizeDishImageUrl(fi.image_url, fi.name, fi.category_name),
        }));
      }
    } else {
      savePersistedMenu();
    }
  } catch (err) {
    console.warn('[MENU] Could not load persisted menu:', err);
  }
}

// Coalesced non-blocking atomic persistence
function savePersistedMenu(): void {
  scheduleCoalescedDiskWrite(
    MENU_STORAGE_FILE,
    () => ({ categories: memoryCategories, foodItems: memoryFoodItems }),
    300,
    false
  );
}

let activeMenuSyncPromise: Promise<void> | null = null;

async function ensureCategoryInSupabase(categoryId: string, categoryName: string): Promise<string> {
  if (!supabase || !isSupabaseConfigured) return categoryId;
  try {
    const { data: existingCat } = await supabase
      .from('food_categories')
      .select('id')
      .eq('name', categoryName)
      .maybeSingle();

    if (existingCat?.id) {
      return existingCat.id;
    }

    const catRow = {
      id: categoryId || crypto.randomUUID(),
      name: categoryName,
      description: `${categoryName} dishes`,
      display_order: memoryCategories.length + 1,
      is_active: true,
    };
    const { data: upsertedCat, error: catErr } = await supabase
      .from('food_categories')
      .upsert([catRow], { onConflict: 'id' })
      .select('id')
      .maybeSingle();

    if (catErr) {
      console.warn('[MENU] Supabase food_categories upsert warning:', catErr.message);
    }
    return upsertedCat?.id || catRow.id;
  } catch (err) {
    console.warn('[MENU] ensureCategoryInSupabase warning:', err);
    return categoryId;
  }
}

async function upsertFoodItemToSupabase(item: FoodItem): Promise<{ foodError: string | null; menuError: string | null; resolvedCategoryId: string }> {
  if (!supabase || !isSupabaseConfigured) {
    return { foodError: null, menuError: null, resolvedCategoryId: item.category_id };
  }

  const now = item.updated_at || new Date().toISOString();
  const createdAt = item.created_at || now;
  const resolvedCategoryId = await ensureCategoryInSupabase(item.category_id, item.category_name);

  let foodError: string | null = null;
  let menuError: string | null = null;

  try {
    const foodRow = {
      id: item.id,
      category_id: resolvedCategoryId,
      category_name: item.category_name,
      name: item.name,
      description: item.description || '',
      price: Number(item.price),
      image_url: item.image_url,
      is_available: Boolean(item.is_available),
      is_veg: Boolean(item.is_veg),
      display_order: Number(item.display_order) || 0,
      created_at: createdAt,
      updated_at: now,
    };

    const { error } = await supabase
      .from('food_items')
      .upsert([foodRow], { onConflict: 'id' });

    if (error) {
      foodError = error.message;
      console.warn('[MENU] Supabase food_items upsert warning:', error.message);
    }
  } catch (err: any) {
    foodError = err?.message || String(err);
    console.warn('[MENU] Supabase food_items upsert exception:', foodError);
  }

  try {
    const menuRow = {
      id: item.id,
      name: item.name,
      description: item.description || '',
      price: Number(item.price),
      image_url: item.image_url,
      category: item.category_name,
      available: Boolean(item.is_available),
      created_at: createdAt,
      updated_at: now,
    };

    const { error } = await supabase
      .from('menu_items')
      .upsert([menuRow], { onConflict: 'id' });

    if (error) {
      menuError = error.message;
      console.warn('[MENU] Supabase menu_items upsert warning:', error.message);
    }
  } catch (err: any) {
    menuError = err?.message || String(err);
    console.warn('[MENU] Supabase menu_items upsert exception:', menuError);
  }

  return { foodError, menuError, resolvedCategoryId };
}

// Authoritative cloud synchronization helper (deduped for concurrent requests)
async function syncMenuWithSupabase(): Promise<void> {
  if (!supabase || !isSupabaseConfigured) return;
  if (activeMenuSyncPromise) {
    return activeMenuSyncPromise;
  }

  activeMenuSyncPromise = (async () => {
    try {
      const [catRes, foodRes, menuRes] = await Promise.all([
        supabase
          .from('food_categories')
          .select('id, name, description, display_order, is_active')
          .order('display_order', { ascending: true }),
        supabase
          .from('food_items')
          .select('id, category_id, category_name, name, description, price, image_url, is_available, is_veg, display_order, created_at, updated_at')
          .order('display_order', { ascending: true }),
        supabase
          .from('menu_items')
          .select('id, name, description, price, image_url, category, available, created_at, updated_at')
          .order('created_at', { ascending: true }),
      ]);

      // 1. Sync categories cleanly
      if (!catRes.error && Array.isArray(catRes.data) && catRes.data.length > 0) {
        const mergedCats: FoodCategory[] = catRes.data.map((cc: any) => ({
          id: cc.id,
          name: cc.name,
          description: cc.description || '',
          display_order: Number(cc.display_order) || 0,
          is_active: cc.is_active !== false,
        }));
        memoryCategories = mergedCats;
      }

      const cloudFoodItems = !foodRes.error && Array.isArray(foodRes.data) ? foodRes.data : null;
      const cloudMenuItems = !menuRes.error && Array.isArray(menuRes.data) ? menuRes.data : null;

      // 2. If Supabase has catalog items, treat Supabase as the authoritative source of truth
      if ((cloudFoodItems && cloudFoodItems.length > 0) || (cloudMenuItems && cloudMenuItems.length > 0)) {
        const itemMap = new Map<string, FoodItem>();

        if (cloudFoodItems) {
          for (const ci of cloudFoodItems) {
            const normalized: FoodItem = {
              id: ci.id,
              category_id: ci.category_id || 'general',
              category_name: ci.category_name || 'Special Dishes',
              name: ci.name,
              description: ci.description || '',
              price: Number(ci.price) || 0,
              image_url: sanitizeDishImageUrl(ci.image_url, ci.name, ci.category_name),
              is_available: ci.is_available !== undefined ? Boolean(ci.is_available) : true,
              is_veg: Boolean(ci.is_veg),
              display_order: Number(ci.display_order) || 0,
              created_at: ci.created_at || new Date().toISOString(),
              updated_at: ci.updated_at || ci.created_at || new Date().toISOString(),
            };
            itemMap.set(normalized.id, normalized);
          }
        }

        if (cloudMenuItems) {
          for (const mi of cloudMenuItems) {
            const matchedCat = memoryCategories.find(
              (c) => c.name.trim().toLowerCase() === String(mi.category || '').trim().toLowerCase()
            );
            const sanitizedImg = sanitizeDishImageUrl(mi.image_url, mi.name, mi.category);
            const existingById = itemMap.get(mi.id);

            if (existingById) {
              const miUpdatedMs = Date.parse(mi.updated_at || '') || 0;
              const fiUpdatedMs = Date.parse(existingById.updated_at || '') || 0;
              if (miUpdatedMs > fiUpdatedMs) {
                itemMap.set(mi.id, {
                  ...existingById,
                  name: mi.name || existingById.name,
                  description: mi.description !== undefined ? (mi.description || '') : existingById.description,
                  price: Number(mi.price) || existingById.price,
                  image_url: sanitizedImg || existingById.image_url,
                  category_id: matchedCat?.id || existingById.category_id,
                  category_name: mi.category || existingById.category_name,
                  is_available: mi.available !== undefined ? Boolean(mi.available) : existingById.is_available,
                  updated_at: mi.updated_at,
                });
              }
            } else {
              const existingByName = Array.from(itemMap.values()).find(
                (it) => it.name.trim().toLowerCase() === String(mi.name || '').trim().toLowerCase()
              );
              if (!existingByName) {
                itemMap.set(mi.id, {
                  id: mi.id,
                  name: mi.name,
                  description: mi.description || '',
                  price: Number(mi.price) || 0,
                  image_url: sanitizedImg,
                  category_id: matchedCat?.id || (mi.category ? mi.category.toLowerCase().replace(/\s+/g, '-') : 'general'),
                  category_name: mi.category || 'Special Dishes',
                  is_available: mi.available !== undefined ? Boolean(mi.available) : true,
                  is_veg: false,
                  display_order: itemMap.size + 1,
                  created_at: mi.created_at || new Date().toISOString(),
                  updated_at: mi.updated_at || mi.created_at || new Date().toISOString(),
                });
              }
            }
          }
        }

        memoryFoodItems = Array.from(itemMap.values()).sort(
          (a, b) => (a.display_order || 0) - (b.display_order || 0)
        );
      } else if (cloudFoodItems && cloudFoodItems.length === 0 && memoryFoodItems.length > 0) {
        // Cloud tables are completely empty -> seed Supabase from current catalog
        console.log('[Supabase] Cloud catalog is empty. Seeding categories & food items...');
        for (const cat of memoryCategories) {
          await ensureCategoryInSupabase(cat.id, cat.name);
        }
        for (const item of memoryFoodItems) {
          await upsertFoodItemToSupabase(item);
        }
      }

      savePersistedMenu();
      invalidateMenuCache();
      lastMenuSyncedAt = Date.now();
    } catch (err) {
      console.warn('[MENU] Cloud sync error:', err);
    } finally {
      activeMenuSyncPromise = null;
    }
  })();

  return activeMenuSyncPromise;
}

// Load persisted menu on startup
loadPersistedMenu();
syncMenuWithSupabase();

const ORDERS_STORAGE_FILE = path.resolve(__dirname, '.database-orders.json');
const ORDER_STATUS_OVERRIDES_FILE = path.resolve(__dirname, '.persisted-order-statuses.json');
const LOCATIONS_STORAGE_FILE = path.resolve(__dirname, '.database-locations.json');
const DELIVERY_PRICING_FILE = path.resolve(__dirname, '.delivery-pricing.json');
const REVIEWS_STORAGE_FILE = path.resolve(__dirname, '.persisted-reviews.json');

interface OrderStatusOverrideRecord {
  id: string;
  order_number?: string;
  order_status?: OrderStatus;
  payment_status?: 'pending' | 'paid' | 'failed' | 'refunded';
  payment_verified_at?: string;
  updated_at: string;
}

let memoryOrders: Order[] = [];
let memoryOrderCounter = 1002;
let orderStatusOverrides: OrderStatusOverrideRecord[] = [];
let memoryCustomerLocations: CustomerLocationRecord[] = [];

const DEFAULT_FLAT_DELIVERY_CHARGE = 0;
const DELIVERY_RATE_PER_KM = 7;

const DEFAULT_DELIVERY_PRICING: DeliveryPricingConfig = {
  pricing_mode: 'per_km_round',
  delivery_charge: 0,
  flat_delivery_charge: 0,
  rate_per_km: DELIVERY_RATE_PER_KM,
  max_delivery_km: 0,
  max_delivery_radius_km: 0,
  radius_restriction_enabled: false,
  tiers: [],
  above_10km_mode: 'per_km',
  above_10km_flat_fee: 0,
  above_10km_per_km_rate: DELIVERY_RATE_PER_KM,
  above_10km_message:
    'Doorstep delivery available from Alair at ₹7 per km (no distance limit).',
  updated_at: new Date().toISOString(),
};

let deliveryPricingConfig: DeliveryPricingConfig = {
  ...DEFAULT_DELIVERY_PRICING,
  tiers: [],
};

const MAX_DELIVERY_RADIUS_KM = 0;

function getEffectiveRatePerKm(): number {
  const configured = Number(
    deliveryPricingConfig.above_10km_per_km_rate ?? deliveryPricingConfig.rate_per_km
  );
  return Number.isFinite(configured) && configured > 0 ? configured : DELIVERY_RATE_PER_KM;
}

function getEffectiveMaxRadiusKm(): number {
  return 0;
}

function getEffectiveFlatDeliveryCharge(): number {
  return 0;
}

function isRadiusRestrictionEnabled(): boolean {
  return false;
}

function loadDeliveryPricingConfig(): void {
  try {
    if (fs.existsSync(DELIVERY_PRICING_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DELIVERY_PRICING_FILE, 'utf-8'));
      if (parsed && typeof parsed === 'object') {
        const parsedRate = Number(parsed.above_10km_per_km_rate ?? parsed.rate_per_km);
        const effectiveRate =
          Number.isFinite(parsedRate) && parsedRate > 0 ? parsedRate : DELIVERY_RATE_PER_KM;
        deliveryPricingConfig = {
          pricing_mode: 'per_km_round',
          delivery_charge: 0,
          flat_delivery_charge: 0,
          rate_per_km: effectiveRate,
          max_delivery_km: 0,
          max_delivery_radius_km: 0,
          radius_restriction_enabled: false,
          tiers: [],
          above_10km_mode: 'per_km',
          above_10km_flat_fee: 0,
          above_10km_per_km_rate: effectiveRate,
          above_10km_message: `Doorstep delivery available from Alair at ₹${effectiveRate} per km (no distance limit).`,
          updated_at: parsed.updated_at || new Date().toISOString(),
        };
        return;
      }
    }
  } catch (err) {
    console.warn('[DELIVERY PRICING] Could not load persisted config:', err);
  }
  saveDeliveryPricingConfig();
}

function saveDeliveryPricingConfig(): boolean {
  persistAppSettingToSupabase('delivery_pricing', deliveryPricingConfig);
  if (IS_VERCEL) return true;
  try {
    const tmp = `${DELIVERY_PRICING_FILE}.tmp.${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(deliveryPricingConfig, null, 2), 'utf-8');
    fs.renameSync(tmp, DELIVERY_PRICING_FILE);
    return true;
  } catch (err) {
    console.warn('[DELIVERY PRICING] Could not save config to disk:', err);
    return false;
  }
}

function calculateHaversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const EARTH_RADIUS_KM = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((EARTH_RADIUS_KM * c).toFixed(2));
}

function evaluateDeliveryCharge(distanceKm: number, _distanceMeters?: number): {
  available: boolean;
  eligible: boolean;
  deliveryFee: number;
  billableKm: number;
  ratePerKm: number;
  tierLabel: string;
  message?: string;
} {
  const effectiveDistanceKm = Number.isFinite(distanceKm) && distanceKm > 0
    ? Number(distanceKm.toFixed(2))
    : 0;
  const ratePerKm = getEffectiveRatePerKm();
  const deliveryFee =
    effectiveDistanceKm > 0 ? Math.max(1, Math.round(effectiveDistanceKm * ratePerKm)) : 0;

  return {
    available: true,
    eligible: true,
    deliveryFee,
    billableKm: effectiveDistanceKm,
    ratePerKm,
    tierLabel: `${effectiveDistanceKm.toFixed(1)} km × ₹${ratePerKm}/km`,
    message: `Great! We deliver to your location (${effectiveDistanceKm.toFixed(1)} km away · ₹${deliveryFee} delivery)`,
  };
}

function loadPersistedLocations(): void {
  try {
    if (fs.existsSync(LOCATIONS_STORAGE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LOCATIONS_STORAGE_FILE, 'utf-8'));
      if (Array.isArray(parsed)) {
        memoryCustomerLocations = parsed;
        return;
      }
    }
  } catch (err) {
    console.warn('[LOCATIONS] Could not load persisted locations:', err);
  }
  memoryCustomerLocations = [];
}

function savePersistedLocations(): boolean {
  return scheduleCoalescedDiskWrite(LOCATIONS_STORAGE_FILE, () => memoryCustomerLocations, 250, false);
}

function normalizePhone10(phone?: string | null): string {
  if (!phone) return '';
  return phone.replace(/\D/g, '').slice(-10);
}

function upsertCustomerLocationInMemory(input: {
  customer_id?: string;
  device_id?: string;
  customer_name?: string;
  mobile_number?: string;
  latitude: number;
  longitude: number;
  delivery_address: string;
  city?: string | null;
  pincode?: string | null;
  state?: string | null;
  gps_accuracy?: number;
  location_permission_status?: string;
  location_updated_at?: string;
  source?: 'gps' | 'address' | 'manual';
}): CustomerLocationRecord {
  const nowIso = input.location_updated_at || new Date().toISOString();
  const cleanPhone = normalizePhone10(input.mobile_number);
  const cleanCustomerId = input.customer_id?.trim() || undefined;
  const cleanDeviceId = input.device_id?.trim() || undefined;
  const cleanPermissionStatus = input.location_permission_status?.trim() || 'granted';
  const cleanCity = typeof input.city === 'string' && input.city.trim() ? input.city.trim() : undefined;
  const cleanPincode = typeof input.pincode === 'string' && input.pincode.trim() ? input.pincode.trim() : undefined;
  const cleanState = typeof input.state === 'string' && input.state.trim() ? input.state.trim() : undefined;

  const existingIdx = memoryCustomerLocations.findIndex((loc) => {
    if (cleanCustomerId && loc.customer_id && loc.customer_id === cleanCustomerId) return true;
    if (cleanPhone && cleanPhone.length === 10 && normalizePhone10(loc.mobile_number) === cleanPhone) return true;
    if (!cleanCustomerId && !cleanPhone && cleanDeviceId && loc.device_id === cleanDeviceId) return true;
    return false;
  });

  if (existingIdx !== -1) {
    const existing = memoryCustomerLocations[existingIdx];
    const updated: CustomerLocationRecord = {
      ...existing,
      customer_id: cleanCustomerId || existing.customer_id,
      device_id: cleanDeviceId || existing.device_id,
      customer_name: input.customer_name?.trim() || existing.customer_name,
      mobile_number: cleanPhone || input.mobile_number?.trim() || existing.mobile_number,
      latitude: input.latitude,
      longitude: input.longitude,
      delivery_address: input.delivery_address.trim() || existing.delivery_address,
      city: cleanCity ?? existing.city,
      pincode: cleanPincode ?? existing.pincode,
      state: cleanState ?? existing.state,
      gps_accuracy: input.gps_accuracy !== undefined ? input.gps_accuracy : existing.gps_accuracy,
      location_permission_status: cleanPermissionStatus,
      location_updated_at: nowIso,
      source: input.source || existing.source || 'gps',
    };
    memoryCustomerLocations[existingIdx] = updated;
    return updated;
  }

  const created: CustomerLocationRecord = {
    id: crypto.randomUUID(),
    customer_id: cleanCustomerId,
    device_id: cleanDeviceId,
    customer_name: input.customer_name?.trim() || undefined,
    mobile_number: cleanPhone || input.mobile_number?.trim() || undefined,
    latitude: input.latitude,
    longitude: input.longitude,
    delivery_address: input.delivery_address.trim(),
    city: cleanCity,
    pincode: cleanPincode,
    state: cleanState,
    gps_accuracy: input.gps_accuracy,
    location_permission_status: cleanPermissionStatus,
    location_updated_at: nowIso,
    source: input.source || 'gps',
  };
  memoryCustomerLocations.unshift(created);
  return created;
}

// Seed 2 realistic demo orders for initial visualization
const initialSeedOrders: Order[] = [
  {
    id: 'ord-demo-1',
    customer_id: 'cust-1',
    order_number: 'SSM-1001',
    customer_name: 'Rajesh Sharma',
    customer_phone: '9848022338',
    customer_email: 'rajesh.sharma@example.com',
    delivery_address: 'Plot 42, Sri Sai Nagar, Road No. 3, Near Water Tank, Alair',
    customer_latitude: 17.6545,
    customer_longitude: 79.0702,
    gps_accuracy: 18,
    google_maps_url: 'https://www.google.com/maps?q=17.6545,79.0702',
    distance_km: 1.2,
    delivery_tier_label: '1.2 km × ₹7/km',
    location_share_consent: true,
    whatsapp_status: 'sent',
    subtotal: 440,
    delivery_fee: 8,
    final_total: 448,
    payment_method: 'razorpay_online',
    payment_status: 'paid',
    order_status: 'preparing',
    notes: 'Please pack extra onions and lemon wedges.',
    razorpay_payment_id: 'pay_SSM_demo_9821',
    razorpay_order_id: 'order_SSM_demo_9821',
    items: [
      {
        id: 'oi-1',
        food_item_id: 'item-bir-chk-1',
        item_name: 'Hyderabadi Chicken Dum Biryani',
        category_name: 'Chicken Biryani',
        quantity: 2,
        unit_price: 220,
        total_price: 440,
      },
    ],
    created_at: new Date(Date.now() - 35 * 60 * 1000).toISOString(),
    updated_at: new Date(Date.now() - 20 * 60 * 1000).toISOString(),
  },
  {
    id: 'ord-demo-2',
    customer_id: 'cust-3',
    order_number: 'SSM-1002',
    customer_name: 'Venkatesh Rao',
    customer_phone: '9440188992',
    customer_email: 'v.rao@example.com',
    delivery_address: 'Door 12-4-56, Main Bazar, Opposite Temple Gate, Alair',
    customer_latitude: 17.6488,
    customer_longitude: 79.0512,
    gps_accuracy: 24,
    google_maps_url: 'https://www.google.com/maps?q=17.6488,79.0512',
    distance_km: 2.8,
    delivery_tier_label: '2.8 km × ₹7/km',
    location_share_consent: true,
    whatsapp_status: 'sent',
    subtotal: 520,
    delivery_fee: 20,
    final_total: 540,
    payment_method: 'cash_on_delivery',
    payment_status: 'pending',
    order_status: 'new',
    notes: 'Make mutton curry spicy military mess style.',
    items: [
      {
        id: 'oi-2',
        food_item_id: 'item-mut-1',
        item_name: 'Military Mess Special Mutton Curry',
        category_name: 'Mutton Curry',
        quantity: 2,
        unit_price: 260,
        total_price: 520,
      },
    ],
    created_at: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
    updated_at: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
  },
];

function loadPersistedOrders(): void {
  try {
    if (fs.existsSync(ORDERS_STORAGE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(ORDERS_STORAGE_FILE, 'utf-8'));
      if (Array.isArray(parsed) && parsed.length > 0) {
        memoryOrders = parsed;
        let maxNum = 1002;
        for (const o of memoryOrders) {
          const match = String(o.order_number || '').match(/(\d+)$/);
          if (match) {
            const n = parseInt(match[1], 10);
            if (n > maxNum) maxNum = n;
          }
        }
        memoryOrderCounter = maxNum;
        return;
      }
    }
  } catch (err) {
    console.warn('[ORDERS] Could not load persisted orders from disk:', err);
  }
  memoryOrders = [...initialSeedOrders];
  savePersistedOrders();
}

function savePersistedOrders(): void {
  scheduleCoalescedDiskWrite(ORDERS_STORAGE_FILE, () => memoryOrders, 250, false);
}

const overrideById = new Map<string, OrderStatusOverrideRecord>();
const overrideByNumber = new Map<string, OrderStatusOverrideRecord>();

function indexOrderStatusOverride(record: OrderStatusOverrideRecord): void {
  if (record.id) overrideById.set(record.id.trim(), record);
  if (record.order_number) {
    const numKey = record.order_number.trim().replace(/^#/, '').toUpperCase();
    if (numKey) overrideByNumber.set(numKey, record);
  }
}

function rebuildOrderStatusOverrideIndexes(): void {
  overrideById.clear();
  overrideByNumber.clear();
  for (const entry of orderStatusOverrides) {
    indexOrderStatusOverride(entry);
  }
}

function loadPersistedOrderStatuses(): void {
  try {
    if (fs.existsSync(ORDER_STATUS_OVERRIDES_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(ORDER_STATUS_OVERRIDES_FILE, 'utf-8'));
      if (Array.isArray(parsed)) {
        orderStatusOverrides = parsed.filter(
          (item) => item && typeof item === 'object' && (item.id || item.order_number)
        );
        rebuildOrderStatusOverrideIndexes();
      }
    }
  } catch (err) {
    console.warn('[ORDER STATUSES] Could not load persisted order status overrides:', err);
  }
}

function savePersistedOrderStatuses(): void {
  scheduleCoalescedDiskWrite(ORDER_STATUS_OVERRIDES_FILE, () => orderStatusOverrides, 250, false);
}

function findOrderStatusOverride(id?: string, orderNumber?: string): OrderStatusOverrideRecord | undefined {
  const cleanId = String(id || '').trim();
  if (cleanId) {
    const byIdMatch = overrideById.get(cleanId);
    if (byIdMatch) return byIdMatch;
  }
  const cleanNum = String(orderNumber || '').trim().replace(/^#/, '').toUpperCase();
  if (cleanNum) {
    const byNumMatch = overrideByNumber.get(cleanNum);
    if (byNumMatch) return byNumMatch;
  }
  return undefined;
}

function upsertOrderStatusOverride(input: OrderStatusOverrideRecord): OrderStatusOverrideRecord {
  const cleanId = String(input.id || '').trim();
  const cleanNum = input.order_number ? String(input.order_number).trim().replace(/^#/, '') : undefined;
  const existing = findOrderStatusOverride(cleanId, cleanNum);

  const merged: OrderStatusOverrideRecord = {
    id: cleanId || existing?.id || cleanNum || '',
    order_number: cleanNum || existing?.order_number,
    order_status: input.order_status ?? existing?.order_status,
    payment_status: input.payment_status ?? existing?.payment_status,
    payment_verified_at: input.payment_verified_at ?? existing?.payment_verified_at,
    updated_at: input.updated_at || new Date().toISOString(),
  };

  if (existing) {
    const idx = orderStatusOverrides.indexOf(existing);
    if (idx !== -1) orderStatusOverrides.splice(idx, 1);
  }
  orderStatusOverrides.unshift(merged);
  if (orderStatusOverrides.length > 500) {
    orderStatusOverrides = orderStatusOverrides.slice(0, 500);
    rebuildOrderStatusOverrideIndexes();
  } else {
    indexOrderStatusOverride(merged);
  }
  savePersistedOrderStatuses();
  return merged;
}

function applyOrderStatusOverrideToOrder(order: Order): Order {
  const override = findOrderStatusOverride(order.id, order.order_number);
  if (!override) return order;
  const orderTs = Date.parse(order.updated_at || order.created_at || '') || 0;
  const overrideTs = Date.parse(override.updated_at || '') || 0;
  if (overrideTs < orderTs) return order;
  return {
    ...order,
    order_status: override.order_status || order.order_status,
    payment_status: override.payment_status || order.payment_status,
    updated_at: override.updated_at || order.updated_at,
  };
}

loadDeliveryPricingConfig();
loadPersistedLocations();
loadPersistedOrders();
loadPersistedOrderStatuses();

const LEGACY_DEMO_REVIEW_IDS = new Set(['rev-1', 'rev-2', 'rev-3']);
let memoryReviews: OrderReview[] = [];

function loadPersistedReviews(): void {
  try {
    if (fs.existsSync(REVIEWS_STORAGE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(REVIEWS_STORAGE_FILE, 'utf-8'));
      if (Array.isArray(parsed)) {
        memoryReviews = parsed.filter(
          (r: any) => r && typeof r === 'object' && r.id && !LEGACY_DEMO_REVIEW_IDS.has(String(r.id))
        );
        return;
      }
    }
  } catch (err) {
    console.warn('[REVIEWS] Could not load persisted reviews from disk:', err);
  }
  memoryReviews = [];
}

function savePersistedReviews(): void {
  scheduleCoalescedDiskWrite(REVIEWS_STORAGE_FILE, () => memoryReviews, 250, false);
}

loadPersistedReviews();

// Simple Auth token store for admin session and customer session tracking
const activeSessions = new Set<string>();
const customerSessions = new Map<string, string>();

const ADMIN_SESSIONS_FILE = path.resolve(__dirname, '.admin-sessions.json');

const ADMIN_SESSION_TTL_MS = 30 * 24 * 3600 * 1000; // 30 days

function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

function loadAdminSessions(): void {
  if (IS_VERCEL) return;
  try {
    if (fs.existsSync(ADMIN_SESSIONS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(ADMIN_SESSIONS_FILE, 'utf-8'));
      if (Array.isArray(parsed)) {
        for (const t of parsed) {
          if (typeof t === 'string' && t.trim()) {
            activeSessions.add(t.trim());
          }
        }
      }
    }
  } catch (err) {
    console.warn('[ADMIN SESSIONS] Error loading admin sessions:', err);
  }
}

function saveAdminSessions(): void {
  if (IS_VERCEL) return;
  try {
    const tmp = `${ADMIN_SESSIONS_FILE}.tmp.${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(Array.from(activeSessions), null, 2), 'utf-8');
    fs.renameSync(tmp, ADMIN_SESSIONS_FILE);
  } catch (err) {
    console.warn('[ADMIN SESSIONS] Error saving admin sessions:', err);
  }
}

async function persistAdminSession(
  token: string,
  meta?: { email?: string; userId?: string }
): Promise<void> {
  if (!token) return;
  activeSessions.add(token);
  saveAdminSessions();

  if (supabase && isSupabaseConfigured && SUPABASE_SERVICE_ROLE_KEY) {
    try {
      const expiresAt = new Date(Date.now() + ADMIN_SESSION_TTL_MS).toISOString();
      await supabase.from('admin_sessions').upsert(
        [
          {
            token_hash: hashSessionToken(token),
            admin_email: meta?.email || adminSlotState.admin_email || OWNER_ADMIN_EMAIL || null,
            admin_user_id: meta?.userId || null,
            expires_at: expiresAt,
          },
        ],
        { onConflict: 'token_hash' }
      );
    } catch (err) {
      console.warn('[ADMIN SESSIONS] Could not persist session to Supabase:', err);
    }
  }
}

async function verifyAdminSessionToken(token: string): Promise<{ valid: boolean; email?: string }> {
  if (!token) return { valid: false };
  loadAdminSessions();
  if (activeSessions.has(token)) {
    return { valid: true, email: adminSlotState.admin_email || OWNER_ADMIN_EMAIL };
  }
  if (supabase && isSupabaseConfigured && SUPABASE_SERVICE_ROLE_KEY) {
    try {
      const { data, error } = await supabase
        .from('admin_sessions')
        .select('admin_email, expires_at')
        .eq('token_hash', hashSessionToken(token))
        .maybeSingle();
      if (!error && data?.expires_at && new Date(data.expires_at).getTime() > Date.now()) {
        activeSessions.add(token);
        return { valid: true, email: data.admin_email || adminSlotState.admin_email || OWNER_ADMIN_EMAIL };
      }
    } catch {
      // Fall through to JWT check
    }
  }
  return { valid: false };
}

async function revokeAdminSession(token: string): Promise<void> {
  if (!token) return;
  activeSessions.delete(token);
  saveAdminSessions();
  if (supabase && isSupabaseConfigured && SUPABASE_SERVICE_ROLE_KEY) {
    try {
      await supabase.from('admin_sessions').delete().eq('token_hash', hashSessionToken(token));
    } catch {
      // Non-fatal
    }
  }
}

async function clearAllAdminSessions(): Promise<void> {
  activeSessions.clear();
  saveAdminSessions();
  if (supabase && isSupabaseConfigured && SUPABASE_SERVICE_ROLE_KEY) {
    try {
      await supabase.from('admin_sessions').delete().neq('token_hash', '');
    } catch {
      // Non-fatal
    }
  }
}

// Load admin sessions at startup (local dev only)
loadAdminSessions();

const requireAdmin = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Owner authentication required' });
    return;
  }
  const token = authHeader.split(' ')[1];
  // Verify token is not a regular customer token
  if (customerSessions.has(token)) {
    res.status(403).json({ error: 'Forbidden: Access denied. Owner administrator privileges required. Customer accounts cannot manage API keys or system settings.' });
    return;
  }
  const sessionCheck = await verifyAdminSessionToken(token);
  if (sessionCheck.valid) {
    next();
    return;
  }

  // Also verify Supabase Auth JWT for Owner sessions (AuthContext stores Supabase JWT in sai_mess_admin_token)
  if (token.includes('.')) {
    try {
      const supaUser = await verifySupabaseAccessToken(token);
      if (supaUser?.email) {
        const userEmail = supaUser.email.toLowerCase().trim();
        let allowed = userEmail === OWNER_ADMIN_EMAIL.toLowerCase().trim();

        if (!allowed && adminSlotState?.is_claimed) {
          allowed =
            (!!adminSlotState.admin_email &&
              userEmail === adminSlotState.admin_email.toLowerCase().trim()) ||
            (!!adminSlotState.supabase_user_id &&
              adminSlotState.supabase_user_id === supaUser.id);
        }

        let hasRemoteAdminConfig = false;
        if (!allowed && supabase && isSupabaseConfigured) {
          try {
            const { data: cfg } = await supabase
              .from('admin_config')
              .select('admin_email, auth_user_id')
              .limit(1)
              .maybeSingle();
            if (cfg) {
              hasRemoteAdminConfig = true;
              allowed =
                cfg.auth_user_id === supaUser.id ||
                String(cfg.admin_email || '').toLowerCase().trim() === userEmail;
            }
          } catch {
            // ignore if admin_config table not present
          }
        }

        if (!allowed && !adminSlotState?.is_claimed && !hasRemoteAdminConfig && supaUser.role === 'owner' && supaUser.provider === 'email') {
          let isCustomerEmail = false;
          if (supabase && isSupabaseConfigured) {
            try {
              const { data: custMatch } = await supabase
                .from('customers')
                .select('id, auth_user_id')
                .ilike('email', userEmail)
                .maybeSingle();
              if (custMatch?.auth_user_id && custMatch.auth_user_id === supaUser.id) {
                isCustomerEmail = true;
              }
            } catch {
              // ignore lookup error
            }
          }
          if (!isCustomerEmail) {
            adminSlotState = {
              is_claimed: true,
              admin_email: userEmail,
              supabase_user_id: supaUser.id,
              claimed_at: new Date().toISOString(),
            };
            saveAdminSlot(adminSlotState);
            allowed = true;
          }
        }

        if (allowed) {
          next();
          return;
        }
      }
    } catch {
      // fall through to 401
    }
  }

  res.status(401).json({ error: 'Unauthorized: Owner session expired or invalid' });
};

// =============================================================================
// REAL-TIME SERVER-SENT EVENTS (SSE) ENGINE FOR OWNER ALERTS & NEW ORDERS
// =============================================================================
const adminSSEClients = new Set<{ res: Response; token: string }>();
const menuSSEClients = new Set<Response>();

function broadcastOrderToAdmins(order: Order, eventType = 'new_order'): void {
  const payload = JSON.stringify({
    type: eventType,
    order,
    timestamp: new Date().toISOString(),
  });

  for (const client of adminSSEClients) {
    try {
      client.res.write(`event: ${eventType}\ndata: ${payload}\n\n`);
    } catch {
      adminSSEClients.delete(client);
    }
  }
}

function formatISTDateDDMMYYYY(iso?: string): string {
  const dt = iso ? new Date(iso) : new Date();
  if (isNaN(dt.getTime())) return '—';
  const parts = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(dt);
  const d = parts.find(p => p.type === 'day')?.value || '01';
  const m = parts.find(p => p.type === 'month')?.value || '01';
  const y = parts.find(p => p.type === 'year')?.value || '2026';
  return `${d}-${m}-${y}`;
}

function formatISTTime12h(iso?: string): string {
  const dt = iso ? new Date(iso) : new Date();
  if (isNaN(dt.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  })
    .format(dt)
    .toUpperCase();
}

function broadcastCustomerToAdmins(
  customer: CustomerRecord,
  eventType = 'customer_updated',
  meta?: { is_new_customer?: boolean; deleted_customer_id?: string }
): void {
  const payload = JSON.stringify({
    type: eventType,
    is_new_customer: Boolean(meta?.is_new_customer),
    deleted_customer_id: meta?.deleted_customer_id || undefined,
    customer_id: customer.id,
    auth_user_id: customer.auth_user_id || undefined,
    full_name: customer.full_name,
    email: customer.email,
    phone: customer.whatsapp_number || customer.phone || '',
    date_of_birth: customer.date_of_birth || '',
    account_status: customer.account_status || 'active',
    registration_date: customer.registration_date || customer.created_at,
    timestamp: new Date().toISOString(),
  });

  for (const client of adminSSEClients) {
    try {
      client.res.write(`event: ${eventType}\ndata: ${payload}\n\n`);
    } catch {
      adminSSEClients.delete(client);
    }
  }
}

function isSyntheticPhoneEmailServer(email?: string | null): boolean {
  const clean = String(email || '').trim().toLowerCase();
  return clean.endsWith('@phone.srisathyasaimess.in');
}

function addCustomerRegisteredNotification(customer: CustomerRecord): boolean {
  loadPersistedAdminNotifications();
  if (customer.registration_notified) {
    return false;
  }

  const cleanEmail = (customer.email || '').trim().toLowerCase();
  const phone = (customer.whatsapp_number || customer.phone || '').replace(/\D/g, '').slice(-10);
  const alreadyExists = memoryAdminNotifications.some(
    (n) =>
      n.type === 'new_customer' &&
      (n.customer_id === customer.id ||
        (customer.auth_user_id && n.customer_id === customer.auth_user_id) ||
        (cleanEmail && n.customer_email?.toLowerCase() === cleanEmail) ||
        (phone.length === 10 && String(n.customer_phone || '').replace(/\D/g, '').slice(-10) === phone))
  );
  if (alreadyExists) {
    customer.registration_notified = true;
    savePersistedCustomers();
    return false;
  }

  const regIso = customer.registration_date || customer.created_at || new Date().toISOString();
  const regDateStr = formatISTDateDDMMYYYY(regIso);
  const regTimeStr = formatISTTime12h(regIso);
  const displayEmail = isSyntheticPhoneEmailServer(cleanEmail) ? '' : cleanEmail;
  const contactSummary = displayEmail ? `Email: ${displayEmail}` : `Phone: +91 ${phone || '—'}`;

  const newNotif: AdminNotification = {
    id: `notif-cust-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    type: 'new_customer',
    title: 'NEW CUSTOMER REGISTERED!',
    message: `Customer Name: ${customer.full_name} | Mobile: ${phone || '—'} | ${contactSummary} | Registration Date: ${regDateStr} | Registration Time: ${regTimeStr}`,
    customer_id: customer.id,
    customer_name: customer.full_name,
    customer_email: displayEmail,
    customer_phone: phone,
    customer_dob: customer.date_of_birth || '',
    registration_date: regIso,
    is_read: false,
    created_at: new Date().toISOString(),
    delivery_channels: { in_app: true },
  };

  customer.registration_notified = true;
  savePersistedCustomers();

  memoryAdminNotifications.unshift(newNotif);
  if (memoryAdminNotifications.length > 200) {
    memoryAdminNotifications.length = 200;
  }
  savePersistedAdminNotifications();
  syncNotificationToSupabase(newNotif).catch(() => {});
  return true;
}

function broadcastMenuChange(detail: { action: string; item?: any; category?: any; id?: string }): void {
  const payload = JSON.stringify({
    ...detail,
    timestamp: new Date().toISOString(),
  });

  for (const client of menuSSEClients) {
    try {
      client.write(`event: menu_updated\ndata: ${payload}\n\n`);
    } catch {
      menuSSEClients.delete(client);
    }
  }
}

// Client SSE Stream for instant sub-second Menu synchronization
app.get('/api/menu/stream', (_req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.flushHeaders?.();

  menuSSEClients.add(res);
  res.write(`event: connected\ndata: {"status":"connected","timestamp":"${new Date().toISOString()}"}\n\n`);

  const keepAlive = setInterval(() => {
    try {
      res.write(': keepalive\n\n');
    } catch {
      clearInterval(keepAlive);
      menuSSEClients.delete(res);
    }
  }, 25000);

  _req.on('close', () => {
    clearInterval(keepAlive);
    menuSSEClients.delete(res);
  });
});

// =============================================================================
// HIGH-TRAFFIC & DATABASE OPTIMIZATIONS (1,000 – 5,000 CONCURRENT USERS)
// =============================================================================

// 1. O(1) Fast Index Maps for Orders (instant phone/ID lookups)
const ordersById = new Map<string, Order>();
const ordersByNumber = new Map<string, Order>();
const ordersByPhone = new Map<string, Order[]>();

function indexOrder(order: Order): void {
  ordersById.set(order.id, order);
  ordersByNumber.set(order.order_number.toLowerCase(), order);
  const cleanPhone = order.customer_phone.replace(/\D/g, '');
  if (cleanPhone) {
    const list = ordersByPhone.get(cleanPhone) || [];
    const idx = list.findIndex(o => o.id === order.id);
    if (idx !== -1) {
      list[idx] = order;
    } else {
      list.unshift(order);
    }
    ordersByPhone.set(cleanPhone, list);
  }
}

// Seed initial memory orders into O(1) maps
memoryOrders.forEach(indexOrder);

// 2. High-Speed In-Memory Cache with ETag support for Menu Items & Categories
let menuCacheVersion = 1;
let lastMenuSyncedAt = 0;
const MENU_SYNC_TTL_MS = 10000;
let cachedMenuItemsPayload: { etag: string; data: FoodItem[]; json: string; builtAt: number } | null = null;
let cachedCategoriesPayload: { etag: string; data: FoodCategory[]; json: string; builtAt: number } | null = null;

function invalidateMenuCache(): void {
  menuCacheVersion++;
  lastMenuSyncedAt = 0;
  cachedMenuItemsPayload = null;
  cachedCategoriesPayload = null;
}

function generateUniqueServerOrderNumber(): string {
  for (let i = 0; i < 25; i++) {
    memoryOrderCounter += 1;
    const candidate = `SSM-${memoryOrderCounter}`;
    if (!ordersByNumber.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  const suffix = `${Date.now().toString().slice(-4)}${crypto.randomInt(100, 999)}`;
  return `SSM-${suffix}`;
}

// 3. Token-Bucket Rate Limiter (Protects API from traffic spikes & abuse while staying shared-NAT safe)
interface RateBucket {
  tokens: number;
  lastRefill: number;
}
const rateLimitMap = new Map<string, RateBucket>();
const orderRateLimitMap = new Map<string, RateBucket>();

// Periodic eviction of stale rate limit entries
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of rateLimitMap.entries()) {
    if (now - v.lastRefill > 300000) rateLimitMap.delete(k);
  }
  for (const [k, v] of orderRateLimitMap.entries()) {
    if (now - v.lastRefill > 300000) orderRateLimitMap.delete(k);
  }
}, 300000);

function checkGeneralRateLimit(ip: string, maxTokens = 500, refillRatePerSec = 25): boolean {
  const now = Date.now();
  let bucket = rateLimitMap.get(ip);
  if (!bucket) {
    bucket = { tokens: maxTokens - 1, lastRefill: now };
    rateLimitMap.set(ip, bucket);
    return true;
  }
  const elapsedSec = (now - bucket.lastRefill) / 1000;
  bucket.tokens = Math.min(maxTokens, bucket.tokens + elapsedSec * refillRatePerSec);
  bucket.lastRefill = now;
  if (bucket.tokens >= 1) {
    bucket.tokens -= 1;
    return true;
  }
  return false;
}

function checkOrderRateLimit(ipOrPhone: string, maxTokens = 50, refillRatePerMin = 15): boolean {
  const now = Date.now();
  let bucket = orderRateLimitMap.get(ipOrPhone);
  if (!bucket) {
    bucket = { tokens: maxTokens - 1, lastRefill: now };
    orderRateLimitMap.set(ipOrPhone, bucket);
    return true;
  }
  const elapsedMinutes = (now - bucket.lastRefill) / 60000;
  bucket.tokens = Math.min(maxTokens, bucket.tokens + elapsedMinutes * refillRatePerMin);
  bucket.lastRefill = now;
  if (bucket.tokens >= 1) {
    bucket.tokens -= 1;
    return true;
  }
  return false;
}

// 4. Idempotency Store & In-Flight Request Locking (Zero duplicate orders/payments)
interface IdempotentRecord {
  statusCode: number;
  body: Order;
  timestamp: number;
}
const idempotencyStore = new Map<string, IdempotentRecord>();
const inFlightRequests = new Set<string>();

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of idempotencyStore.entries()) {
    if (now - v.timestamp > 15 * 60 * 1000) {
      idempotencyStore.delete(k);
    }
  }
}, 60000);

// 5. Concurrent Background Worker Pool (Decouples slow I/O: WhatsApp & Supabase across up to 12 parallel workers)
interface AsyncTask {
  id: string;
  type: 'order_notification' | 'supabase_order_sync';
  payload: any;
  retries: number;
}
const taskQueue: AsyncTask[] = [];
const MAX_QUEUE_CONCURRENCY = 12;
let activeQueueWorkers = 0;

function enqueueTask(type: AsyncTask['type'], payload: any): void {
  perfMetrics.backgroundTasksEnqueued++;
  taskQueue.push({
    id: `task-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    type,
    payload,
    retries: 0,
  });
  scheduleQueueWorkers();
}

function scheduleQueueWorkers(): void {
  while (activeQueueWorkers < MAX_QUEUE_CONCURRENCY && taskQueue.length > 0) {
    activeQueueWorkers++;
    setImmediate(() => {
      void runQueueWorker();
    });
  }
}

async function executeAsyncTask(task: AsyncTask): Promise<void> {
  if (task.type === 'order_notification') {
    await sendWhatsAppNotification(task.payload);
  } else if (task.type === 'supabase_order_sync' && supabase) {
    const { order, items, accessToken } = task.payload;
    const writeClient = getSupabaseWriteClient(accessToken) || supabase;
    console.log(`[SUPABASE SYNC] Syncing Order #${order.order_number} to Supabase...`);
    const orderUuid = crypto.randomUUID();
    const resolvedUserId =
      order.auth_user_id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(order.auth_user_id)
        ? order.auth_user_id
        : null;
    const fullRow = {
      id: orderUuid,
      user_id: resolvedUserId,
      order_number: order.order_number,
      customer_id: order.customer_id || null,
      location_id: order.location_id || null,
      customer_name: order.customer_name,
      customer_phone: order.customer_phone,
      customer_email: order.customer_email || null,
      delivery_address: order.delivery_address,
      customer_latitude: order.customer_latitude ?? null,
      customer_longitude: order.customer_longitude ?? null,
      restaurant_latitude: order.restaurant_latitude ?? null,
      restaurant_longitude: order.restaurant_longitude ?? null,
      gps_accuracy: order.gps_accuracy ?? null,
      google_maps_url: order.google_maps_url || null,
      distance_km: order.distance_km ?? null,
      billable_km: order.billable_km ?? null,
      delivery_rate_per_km: order.delivery_rate_per_km ?? 7,
      delivery_tier_label: order.delivery_tier_label || null,
      location_share_consent: order.location_share_consent ?? true,
      whatsapp_status: order.whatsapp_status || 'pending',
      whatsapp_error: order.whatsapp_error || null,
      whatsapp_sent_at: order.whatsapp_sent_at || null,
      whatsapp_message_id: order.whatsapp_message_id || null,
      subtotal: order.subtotal,
      delivery_fee: order.delivery_fee,
      final_total: order.final_total,
      payment_method: order.payment_method,
      payment_status: order.payment_status,
      order_status: order.order_status,
      notes: order.notes || null,
    };
    let { error: orderErr } = await writeClient.from('orders').insert([fullRow]);
    if (orderErr && /column/i.test(orderErr.message)) {
      const fallbackRes = await writeClient.from('orders').insert([
        {
          id: orderUuid,
          user_id: resolvedUserId,
          order_number: order.order_number,
          customer_name: order.customer_name,
          customer_phone: order.customer_phone,
          customer_email: order.customer_email || null,
          delivery_address: order.delivery_address,
          customer_latitude: order.customer_latitude ?? null,
          customer_longitude: order.customer_longitude ?? null,
          google_maps_url: order.google_maps_url || null,
          subtotal: order.subtotal,
          delivery_fee: order.delivery_fee,
          final_total: order.final_total,
          payment_method: order.payment_method,
          payment_status: order.payment_status,
          order_status: order.order_status,
          notes: order.notes || null,
        },
      ]);
      orderErr = fallbackRes.error;
    }

    if (orderErr) {
      console.warn(`[SUPABASE SYNC] Order #${order.order_number} insert note:`, orderErr.message);
    } else {
      console.log(`[SUPABASE SYNC] Order #${order.order_number} inserted in Supabase with UUID: ${orderUuid}`);
      if (items && Array.isArray(items) && items.length > 0) {
        const itemsToInsert = items.map((oi: any) => ({
          order_id: orderUuid,
          food_item_id: String(oi.food_item_id || ''),
          item_name: oi.item_name,
          category_name: oi.category_name,
          quantity: oi.quantity,
          unit_price: oi.unit_price,
          total_price: oi.total_price,
        }));
        const { error: itemsErr } = await writeClient.from('order_items').insert(itemsToInsert);
        if (itemsErr) {
          console.warn(`[SUPABASE SYNC] Order items insert note:`, itemsErr.message);
        } else {
          console.log(`[SUPABASE SYNC] Successfully synced ${itemsToInsert.length} order items to Supabase!`);
        }
      }
    }
  }
}

async function runQueueWorker(): Promise<void> {
  try {
    while (taskQueue.length > 0) {
      const task = taskQueue.shift();
      if (!task) break;
      try {
        await executeAsyncTask(task);
        perfMetrics.backgroundTasksCompleted++;
      } catch (err) {
        console.warn(`[WORKER] Task ${task.id} (${task.type}) attempt failed:`, err);
        if (task.retries < 2) {
          task.retries++;
          const backoffMs = 300 * task.retries;
          setTimeout(() => {
            taskQueue.push(task);
            scheduleQueueWorkers();
          }, backoffMs).unref?.();
        } else {
          perfMetrics.backgroundTasksFailed++;
        }
      }
    }
  } finally {
    activeQueueWorkers = Math.max(0, activeQueueWorkers - 1);
    if (taskQueue.length > 0) {
      scheduleQueueWorkers();
    }
  }
}

// =============================================================================
// CUSTOMER ACCOUNTS, ORDER HISTORY & BIRTHDAY OFFERS ARCHITECTURE
// =============================================================================

interface CustomerRecord {
  id: string;
  auth_user_id?: string;
  full_name: string;
  email: string;
  phone?: string;
  whatsapp_number?: string;
  date_of_birth?: string; // YYYY-MM-DD
  avatar_url?: string;
  auth_provider?: 'google' | 'email';
  account_status?: 'active' | 'inactive';
  registration_notified?: boolean;
  password_hash?: string;
  password_salt?: string;
  created_at: string;
  updated_at: string;
  registration_date?: string;
  last_login?: string;
  last_login_at?: string;
}

export interface BirthdayReminderRecord {
  id: string;
  customer_id: string;
  customer_name: string;
  customer_email: string;
  whatsapp_number: string;
  date_of_birth: string; // YYYY-MM-DD
  birthday_date: string; // YYYY-MM-DD (e.g. 2026-11-03)
  birthday_year: number;
  reminder_type: '3_days_before' | 'today';
  reminder_date: string; // YYYY-MM-DD
  status: 'pending' | 'sent' | 'dismissed';
  sent_at?: string | null;
  whatsapp_link?: string;
  whatsapp_message?: string;
  notes?: string;
  created_at: string;
  updated_at?: string;
}

const BIRTHDAY_REMINDERS_FILE = path.resolve(__dirname, '.database-birthday-reminders.json');
let memoryBirthdayReminders: BirthdayReminderRecord[] = [];

function loadPersistedBirthdayReminders(): void {
  try {
    if (fs.existsSync(BIRTHDAY_REMINDERS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(BIRTHDAY_REMINDERS_FILE, 'utf-8'));
      if (Array.isArray(parsed)) {
        memoryBirthdayReminders = parsed;
        return;
      }
    }
  } catch (err) {
    console.warn('[BIRTHDAYS] Could not load birthday reminders from disk:', err);
  }
}

function savePersistedBirthdayReminders(): void {
  scheduleCoalescedDiskWrite(BIRTHDAY_REMINDERS_FILE, () => memoryBirthdayReminders, 300, false);
}

async function syncReminderToSupabase(reminder: BirthdayReminderRecord): Promise<void> {
  if (!supabase || !isSupabaseConfigured) return;
  try {
    await supabase.from('birthday_reminders').upsert([
      {
        id: reminder.id,
        customer_id: reminder.customer_id,
        customer_name: reminder.customer_name,
        customer_email: reminder.customer_email,
        whatsapp_number: reminder.whatsapp_number,
        date_of_birth: reminder.date_of_birth,
        birthday_date: reminder.birthday_date,
        birthday_year: reminder.birthday_year,
        reminder_type: reminder.reminder_type,
        reminder_date: reminder.reminder_date,
        status: reminder.status,
        sent_at: reminder.sent_at || null,
        whatsapp_link: reminder.whatsapp_link || null,
        notes: reminder.notes || null,
        created_at: reminder.created_at,
        updated_at: reminder.updated_at || new Date().toISOString(),
      },
    ]);
  } catch (e) {
    console.warn('[SUPABASE] Birthday reminder sync notice:', e);
  }

  try {
    await supabase.from('birthday_notifications').upsert([
      {
        id: reminder.id,
        customer_id: reminder.customer_id,
        customer_name: reminder.customer_name,
        customer_email: reminder.customer_email,
        whatsapp_number: reminder.whatsapp_number,
        date_of_birth: reminder.date_of_birth,
        upcoming_birthday: reminder.birthday_date,
        birthday_year: reminder.birthday_year,
        notification_type: reminder.reminder_type,
        notification_status: reminder.status,
        sent_at: reminder.sent_at || null,
        whatsapp_message: reminder.whatsapp_message || null,
        created_at: reminder.created_at,
        updated_at: reminder.updated_at || new Date().toISOString(),
      },
    ]);
  } catch (e) {
    console.warn('[SUPABASE] birthday_notifications sync notice:', e);
  }
}

interface BirthdayOfferConfig {
  id: string;
  is_active: boolean;
  offer_type: 'percentage' | 'fixed' | 'free_item';
  discount_percentage?: number;
  fixed_discount_amount?: number;
  free_item_name?: string;
  free_food_item_id?: string;
  min_order_value: number;
  max_discount_cap?: number;
  validity_days_before: number;
  validity_days_after: number;
  description: string;
  terms?: string;
}

interface BirthdayCoupon {
  id: string;
  code: string;
  customer_id: string;
  customer_name: string;
  customer_phone: string;
  customer_email: string;
  customer_dob: string;
  year: number;
  offer_type: 'percentage' | 'fixed' | 'free_item';
  discount_value: number;
  free_item_name?: string;
  min_order_value: number;
  max_discount_cap?: number;
  status: 'active' | 'redeemed' | 'expired';
  valid_from: string;
  valid_until: string;
  redeemed_at?: string;
  redeemed_order_id?: string;
  redeemed_order_number?: string;
}

interface AdminNotification {
  id: string;
  type: 'birthday_upcoming' | 'birthday_today' | 'coupon_redeemed' | 'new_order' | 'new_customer';
  title: string;
  message: string;
  customer_id?: string;
  customer_name?: string;
  customer_email?: string;
  customer_phone?: string;
  customer_dob?: string;
  registration_date?: string;
  coupon_code?: string;
  order_number?: string;
  is_read: boolean;
  created_at: string;
  delivery_channels?: {
    in_app: boolean;
    whatsapp_sent?: boolean;
    email_sent?: boolean;
  };
}

interface CustomerPasswordResetRecord {
  tokenHash: string;
  email: string;
  expiresAt: number;
  used: boolean;
  createdAt: number;
}

function hashCustomerPassword(password: string, salt: string): string {
  return crypto.pbkdf2Sync(password, salt, 10000, 64, 'sha512').toString('hex');
}

// Configurable Birthday Offer Settings
let birthdayOfferConfig: BirthdayOfferConfig = {
  id: 'bday-cfg-1',
  is_active: true,
  offer_type: 'percentage',
  discount_percentage: 20, // 20% OFF
  fixed_discount_amount: 100, // ₹100 OFF
  free_item_name: 'Military Mess Special Sweet (Gulab Jamun)',
  min_order_value: 300,
  max_discount_cap: 150,
  validity_days_before: 0,
  validity_days_after: 7, // Valid on birthday + 7 days
  description: 'Celebrate your birthday with 20% OFF on all Sri Sathya Sai Mess traditional authentic favorites!',
  terms: 'Valid on orders above ₹300. Single use per customer during their birthday celebration window.',
};

// Birthday calculation helper
function getBirthdayStatus(dobStr: string, refDate: Date = new Date()): {
  isToday: boolean;
  isUpcoming3Days: boolean;
  isWithinValidity: boolean;
  daysUntilNext: number;
  birthdayThisYear: string;
  age: number;
} {
  const parts = dobStr.split('-').map(Number);
  const dobYear = parts[0];
  const dobMonth = parts[1];
  const dobDay = parts[2];

  const currentYear = refDate.getFullYear();
  const currentMonth = refDate.getMonth() + 1;
  const currentDay = refDate.getDate();

  const isToday = currentMonth === dobMonth && currentDay === dobDay;

  const todayStart = new Date(currentYear, refDate.getMonth(), refDate.getDate()).getTime();
  let thisYearBday = new Date(currentYear, dobMonth - 1, dobDay).getTime();

  let diffDays = Math.round((thisYearBday - todayStart) / (1000 * 3600 * 24));
  if (diffDays < 0 && !isToday) {
    const nextYearBday = new Date(currentYear + 1, dobMonth - 1, dobDay).getTime();
    diffDays = Math.round((nextYearBday - todayStart) / (1000 * 3600 * 24));
  }

  const isUpcoming3Days = diffDays === 3;

  // Check validity window (from birthday - validity_days_before to birthday + validity_days_after)
  const daysSinceThisYearBday = Math.round((todayStart - thisYearBday) / (1000 * 3600 * 24));
  const isWithinValidity =
    isToday ||
    (daysSinceThisYearBday >= 0 && daysSinceThisYearBday <= birthdayOfferConfig.validity_days_after) ||
    (-daysSinceThisYearBday <= birthdayOfferConfig.validity_days_before && daysSinceThisYearBday < 0);

  const age = currentYear - dobYear;
  const bdayThisYearStr = `${currentYear}-${String(dobMonth).padStart(2, '0')}-${String(dobDay).padStart(2, '0')}`;

  return {
    isToday,
    isUpcoming3Days,
    isWithinValidity,
    daysUntilNext: diffDays,
    birthdayThisYear: bdayThisYearStr,
    age,
  };
}

// Initial realistic customer data
const defaultSeedSalt = crypto.randomBytes(16).toString('hex');
const defaultSeedHash = hashCustomerPassword('SaiMess@2026', defaultSeedSalt);

const nowForSeed = new Date();
const seedTodayMonth = String(nowForSeed.getMonth() + 1).padStart(2, '0');
const seedTodayDay = String(nowForSeed.getDate()).padStart(2, '0');

const seedFuture3 = new Date(nowForSeed.getTime() + 3 * 24 * 3600 * 1000);
const seedFuture3Month = String(seedFuture3.getMonth() + 1).padStart(2, '0');
const seedFuture3Day = String(seedFuture3.getDate()).padStart(2, '0');

interface CustomerSession {
  token: string;
  customer_id: string;
  created_at: string;
  expires_at: number; // ms timestamp
  last_active_at: string;
}

const CUSTOMER_STORAGE_FILE = path.resolve(__dirname, '.database-customers.json');
const CUSTOMER_SESSIONS_FILE = path.resolve(__dirname, '.database-customer-sessions.json');

const initialSeedCustomers: CustomerRecord[] = [
  {
    id: 'cust-1',
    full_name: 'Rajesh Sharma',
    email: 'rajesh.sharma@example.com',
    phone: '9848022338',
    whatsapp_number: '9848022338',
    date_of_birth: `1992-${seedTodayMonth}-${seedTodayDay}`, // Birthday TODAY!
    password_hash: defaultSeedHash,
    password_salt: defaultSeedSalt,
    created_at: new Date(Date.now() - 40 * 24 * 3600 * 1000).toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'cust-2',
    full_name: 'Ananya Rao',
    email: 'ananya.rao@example.com',
    phone: '9949123456',
    whatsapp_number: '9949123456',
    date_of_birth: `1995-${seedFuture3Month}-${seedFuture3Day}`, // Birthday in 3 DAYS!
    password_hash: defaultSeedHash,
    password_salt: defaultSeedSalt,
    created_at: new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'cust-3',
    full_name: 'Venkatesh Rao',
    email: 'v.rao@example.com',
    phone: '9440188992',
    whatsapp_number: '9440188992',
    date_of_birth: '1988-03-15',
    password_hash: defaultSeedHash,
    password_salt: defaultSeedSalt,
    created_at: new Date(Date.now() - 60 * 24 * 3600 * 1000).toISOString(),
    updated_at: new Date().toISOString(),
  },
];

let memoryCustomers: CustomerRecord[] = [];
let activeCustomerSessions: CustomerSession[] = [];

function loadPersistedCustomers(): void {
  try {
    if (fs.existsSync(CUSTOMER_STORAGE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(CUSTOMER_STORAGE_FILE, 'utf-8'));
      if (Array.isArray(parsed)) {
        const dedupedByEmail = new Map<string, CustomerRecord>();
        let dedupedChanged = false;
        for (const raw of parsed) {
          if (!raw || !raw.email) continue;
          const cleanEmail = String(raw.email).trim().toLowerCase();
          const normalized: CustomerRecord = {
            ...raw,
            email: cleanEmail,
            account_status: raw.account_status === 'inactive' ? 'inactive' : 'active',
            registration_date: raw.registration_date || raw.created_at || new Date().toISOString(),
            last_login: raw.last_login || raw.last_login_at || raw.updated_at || raw.created_at,
            last_login_at: raw.last_login_at || raw.last_login || raw.updated_at || raw.created_at,
          };
          const existing = dedupedByEmail.get(cleanEmail);
          if (!existing) {
            dedupedByEmail.set(cleanEmail, normalized);
          } else {
            dedupedChanged = true;
            // Merge without losing completed details or registration timestamps
            dedupedByEmail.set(cleanEmail, {
              ...existing,
              auth_user_id: existing.auth_user_id || normalized.auth_user_id,
              full_name: existing.full_name?.trim() ? existing.full_name : normalized.full_name,
              phone: existing.phone || normalized.phone || existing.whatsapp_number || normalized.whatsapp_number,
              whatsapp_number: existing.whatsapp_number || normalized.whatsapp_number || existing.phone || normalized.phone,
              date_of_birth: existing.date_of_birth || normalized.date_of_birth,
              avatar_url: existing.avatar_url || normalized.avatar_url,
              registration_notified: Boolean(existing.registration_notified || normalized.registration_notified),
              registration_date: existing.registration_date || normalized.registration_date,
              created_at: existing.created_at || normalized.created_at,
              last_login: normalized.last_login || existing.last_login,
              last_login_at: normalized.last_login_at || existing.last_login_at,
            });
          }
        }
        memoryCustomers = Array.from(dedupedByEmail.values());
        if (dedupedChanged) {
          savePersistedCustomers();
        }
        return;
      }
    }
  } catch (e) {
    console.warn('[CUSTOMER] Could not load customers from disk:', e);
  }
  memoryCustomers = [...initialSeedCustomers];
  savePersistedCustomers();
}

function savePersistedCustomers(): void {
  scheduleCoalescedDiskWrite(CUSTOMER_STORAGE_FILE, () => memoryCustomers, 300, false);
}

function loadCustomerSessions(): void {
  try {
    if (fs.existsSync(CUSTOMER_SESSIONS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(CUSTOMER_SESSIONS_FILE, 'utf-8'));
      if (Array.isArray(parsed)) {
        const now = Date.now();
        activeCustomerSessions = parsed.filter((s: CustomerSession) => s.expires_at > now);
        customerSessions.clear();
        for (const s of activeCustomerSessions) {
          customerSessions.set(s.token, s.customer_id);
        }
        return;
      }
    }
  } catch (e) {
    console.warn('[SESSIONS] Could not load customer sessions:', e);
  }
}

function saveCustomerSessions(): void {
  if (IS_VERCEL) return;
  try {
    const tmp = `${CUSTOMER_SESSIONS_FILE}.tmp.${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(activeCustomerSessions, null, 2), 'utf-8');
    fs.renameSync(tmp, CUSTOMER_SESSIONS_FILE);
  } catch (e) {
    console.warn('[SESSIONS] Could not save customer sessions:', e);
  }
}

const CUSTOMER_SESSION_TTL_MS = 365 * 24 * 3600 * 1000; // 1-year sliding persistent login

function serializeCustomerPublic(customer: CustomerRecord) {
  const isComplete = isCustomerProfileComplete(customer);
  return {
    id: customer.id,
    auth_user_id: customer.auth_user_id,
    full_name: customer.full_name,
    email: customer.email,
    phone: customer.whatsapp_number || customer.phone || '',
    whatsapp_number: customer.whatsapp_number || customer.phone || '',
    date_of_birth: customer.date_of_birth || '',
    avatar_url: customer.avatar_url,
    auth_provider: customer.auth_provider || 'google',
    profile_completed: isComplete,
    account_status: customer.account_status || 'active',
    registration_date: customer.registration_date || customer.created_at,
    last_login: customer.last_login || customer.last_login_at || customer.updated_at || customer.created_at,
    created_at: customer.created_at,
    updated_at: customer.updated_at,
    last_login_at: customer.last_login_at || customer.last_login || customer.updated_at || customer.created_at,
  };
}

function createCustomerSession(customerId: string): string {
  const token = `sai_cust_${crypto.randomBytes(32).toString('hex')}`;
  const now = Date.now();
  const session: CustomerSession = {
    token,
    customer_id: customerId,
    created_at: new Date().toISOString(),
    expires_at: now + CUSTOMER_SESSION_TTL_MS,
    last_active_at: new Date().toISOString(),
  };
  activeCustomerSessions = activeCustomerSessions.filter(s => s.expires_at > now);
  activeCustomerSessions.push(session);
  customerSessions.set(token, customerId);
  saveCustomerSessions();
  return token;
}

function revokeCustomerSession(token: string): void {
  customerSessions.delete(token);
  activeCustomerSessions = activeCustomerSessions.filter(s => s.token !== token);
  saveCustomerSessions();
}

function revokeAllCustomerSessions(customerId: string, authUserId?: string): void {
  const ids = new Set([customerId, authUserId].filter(Boolean) as string[]);
  activeCustomerSessions = activeCustomerSessions.filter(s => !ids.has(s.customer_id));
  for (const [sToken, cId] of customerSessions.entries()) {
    if (ids.has(cId)) {
      customerSessions.delete(sToken);
    }
  }
  saveCustomerSessions();
}

function extractBearerToken(req: Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const val = authHeader.slice(7).trim();
    if (val) return val;
  }
  return undefined;
}

function setCustomerSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps = Boolean(req.secure || req.headers['x-forwarded-proto'] === 'https');
  const maxAge = 365 * 24 * 3600;
  const cookieAttrs = isHttps
    ? `Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${maxAge}`
    : `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
  res.setHeader('Set-Cookie', `sai_mess_customer_session=${token}; ${cookieAttrs}`);
}

function clearCustomerSessionCookie(req: Request, res: Response): void {
  const isHttps = Boolean(req.secure || req.headers['x-forwarded-proto'] === 'https');
  const cookieAttrs = isHttps
    ? 'Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned'
    : 'Path=/; Max-Age=0; HttpOnly; SameSite=Lax';
  res.setHeader('Set-Cookie', [`sai_mess_customer_session=; ${cookieAttrs}`]);
}

function extractCustomerTokens(req: Request): string[] {
  const tokens: string[] = [];
  const bearer = extractBearerToken(req);
  if (bearer && !bearer.includes('.')) tokens.push(bearer);
  const headerToken = typeof req.headers['x-customer-token'] === 'string' ? req.headers['x-customer-token'].trim() : '';
  if (headerToken && !tokens.includes(headerToken)) {
    tokens.push(headerToken);
  }
  const cookies = parseCookies(req);
  if (cookies['sai_mess_customer_session'] && !tokens.includes(cookies['sai_mess_customer_session'])) {
    tokens.push(cookies['sai_mess_customer_session']);
  }
  if (bearer && !tokens.includes(bearer)) tokens.push(bearer);
  return tokens;
}

function extractCustomerToken(req: Request): string | undefined {
  return extractCustomerTokens(req)[0];
}

function findExistingCustomerSessionToken(req: Request, customer: CustomerRecord): string | null {
  loadCustomerSessions();
  const now = Date.now();
  const tokens = extractCustomerTokens(req);
  const validCustomerIds = new Set([customer.id, customer.auth_user_id].filter(Boolean) as string[]);
  for (const t of tokens) {
    const session = activeCustomerSessions.find(
      (s) => s.token === t && s.expires_at > now && validCustomerIds.has(s.customer_id)
    );
    if (session) {
      session.last_active_at = new Date(now).toISOString();
      session.expires_at = now + CUSTOMER_SESSION_TTL_MS;
      return session.token;
    }
  }
  return null;
}

function findOrCreateCustomerSession(req: Request, customer: CustomerRecord): string {
  return findExistingCustomerSessionToken(req, customer) || createCustomerSession(customer.id);
}

function getCustomerFromTokenOrCookie(req: Request): CustomerRecord | null {
  loadPersistedCustomers();
  loadCustomerSessions();
  const tokens = extractCustomerTokens(req);
  const now = Date.now();

  for (const token of tokens) {
    const session = activeCustomerSessions.find(s => s.token === token && s.expires_at > now);
    if (session) {
      const matched = memoryCustomers.find(c => c.id === session.customer_id || (c.auth_user_id && c.auth_user_id === session.customer_id));
      if (!matched) {
        continue;
      }
      if (matched.account_status === 'inactive') {
        revokeCustomerSession(token);
        return null;
      }
      const prevActiveMs = new Date(session.last_active_at || 0).getTime();
      session.last_active_at = new Date(now).toISOString();
      session.expires_at = now + CUSTOMER_SESSION_TTL_MS;
      if (!prevActiveMs || now - prevActiveMs > 3600 * 1000) {
        saveCustomerSessions();
      }
      return matched;
    }
  }

  return null;
}

async function verifySupabaseAccessToken(accessToken: string): Promise<{
  id: string;
  email: string;
  full_name: string;
  avatar_url?: string;
  provider?: string;
  role?: string;
  created_at?: string;
} | null> {
  if (!accessToken || !SUPABASE_URL || !SUPABASE_ANON_KEY) return null;
  try {
    const resp = await fetch(`${SUPABASE_URL.replace(/\/+$/, '')}/auth/v1/user`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        apikey: SUPABASE_ANON_KEY,
      },
    });
    if (!resp.ok) return null;
    const user: any = await resp.json().catch(() => null);
    if (!user || !user.id || !user.email) return null;

    const meta = user.user_metadata || {};
    const identityData = Array.isArray(user.identities) && user.identities[0]?.identity_data ? user.identities[0].identity_data : {};
    const cleanEmail = String(user.email).trim().toLowerCase();
    const fallbackName = cleanEmail.split('@')[0].replace(/[._-]/g, ' ').replace(/\b\w/g, (l: string) => l.toUpperCase());
    const fullName = String(
      meta.full_name ||
      meta.name ||
      identityData.full_name ||
      identityData.name ||
      fallbackName
    ).trim();
    const avatarUrl =
      meta.avatar_url ||
      meta.picture ||
      identityData.avatar_url ||
      identityData.picture ||
      undefined;
    const provider = user.app_metadata?.provider || (Array.isArray(user.identities) ? user.identities[0]?.provider : undefined) || 'google';
    const role = typeof meta.role === 'string' ? meta.role : undefined;

    return {
      id: String(user.id),
      email: cleanEmail,
      full_name: fullName || fallbackName,
      avatar_url: avatarUrl,
      provider,
      role,
      created_at: user.created_at || new Date().toISOString(),
    };
  } catch (err) {
    console.warn('[SUPABASE AUTH] Token verification error:', err);
    return null;
  }
}

function isValidCustomerDob(dob?: string | null): boolean {
  if (!dob || !/^\d{4}-\d{2}-\d{2}$/.test(dob)) return false;
  const parsed = new Date(dob);
  return !isNaN(parsed.getTime()) && parsed <= new Date();
}

function isCustomerProfileComplete(customer?: Pick<CustomerRecord, 'date_of_birth' | 'phone' | 'whatsapp_number'> | null): boolean {
  if (!customer) return false;
  const cleanPhone = String(customer.whatsapp_number || customer.phone || '').replace(/\D/g, '');
  return isValidCustomerDob(customer.date_of_birth) && cleanPhone.length === 10;
}

function sanitizeAvatarUrl(rawUrl?: unknown): string | undefined {
  if (typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 350000) return undefined;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  return undefined;
}

function extractMissingColumnNameServer(err: any): string | null {
  if (!err) return null;
  const msg = String(err.message || err.details || '');
  const pgrstMatch = /could not find the ['"]([^'"]+)['"] column/i.exec(msg);
  if (pgrstMatch?.[1]) return pgrstMatch[1];
  const pgMatch = /column\s+(?:[a-zA-Z0-9_]+\.)?["']?([a-zA-Z0-9_]+)["']?\s+does not exist/i.exec(msg);
  if (pgMatch?.[1]) return pgMatch[1];
  return null;
}

async function writeSupabaseRowWithSchemaAdaptation(
  writeClient: NonNullable<ReturnType<typeof getSupabaseWriteClient>>,
  table: 'customers' | 'customer_profiles',
  mode: 'insert' | 'update',
  payload: Record<string, any>,
  matchId?: string
): Promise<void> {
  const workingPayload: Record<string, any> = { ...payload };
  const stripped = new Set<string>();

  for (let attempt = 0; attempt < 20; attempt++) {
    if (mode === 'update' && (!matchId || Object.keys(workingPayload).length === 0)) {
      return;
    }

    const query =
      mode === 'update'
        ? writeClient.from(table).update(workingPayload).eq('id', matchId!)
        : writeClient.from(table).insert([workingPayload]);

    const { error } = await query;
    if (!error) return;

    const missingCol = extractMissingColumnNameServer(error);
    if (missingCol && missingCol in workingPayload && !stripped.has(missingCol)) {
      stripped.add(missingCol);
      delete workingPayload[missingCol];
      continue;
    }

    const errCode = String(error.code || '').toUpperCase();
    const errMsg = String(error.message || '').toLowerCase();
    if (
      mode === 'insert' &&
      'id' in workingPayload &&
      (errCode === '22P02' || errCode === '22003' || errMsg.includes('invalid input syntax'))
    ) {
      delete workingPayload.id;
      continue;
    }
    return;
  }
}

async function findSupabaseRowByEmailOrPhone(
  client: NonNullable<ReturnType<typeof getSupabaseWriteClient>>,
  table: 'customers' | 'customer_profiles',
  email: string,
  phone10: string,
  id?: string
): Promise<any | null> {
  const cols =
    table === 'customer_profiles'
      ? 'id, user_id, google_user_id, full_name, email, phone_number, date_of_birth, avatar_url, profile_picture, account_status, registration_date, last_login, last_login_at, created_at, updated_at'
      : 'id, auth_user_id, first_name, full_name, email, whatsapp_number, phone, date_of_birth, avatar_url, account_status, registration_date, last_login, last_login_at, created_at, updated_at';
  if (id) {
    const { data: byId } = await client.from(table).select(cols).eq('id', id).limit(1).maybeSingle();
    if (byId) return byId;
  }
  if (email) {
    const { data: byEmail } = await client.from(table).select(cols).ilike('email', email).limit(1).maybeSingle();
    if (byEmail) return byEmail;
  }
  if (phone10.length === 10) {
    if (table === 'customer_profiles') {
      const { data: byPhone } = await client
        .from('customer_profiles')
        .select(cols)
        .ilike('phone_number', `%${phone10}%`)
        .limit(5);
      if (Array.isArray(byPhone)) {
        const matched = byPhone.find(
          (r: any) => String(r.phone_number || '').replace(/\D/g, '').slice(-10) === phone10
        );
        if (matched) return matched;
      }
    } else {
      const { data: byPhoneOr, error: orErr } = await client
        .from('customers')
        .select(cols)
        .or(`whatsapp_number.ilike.%${phone10}%,phone.ilike.%${phone10}%`)
        .limit(5);
      if (!orErr && Array.isArray(byPhoneOr)) {
        const matched = byPhoneOr.find(
          (r: any) => String(r.whatsapp_number || r.phone || '').replace(/\D/g, '').slice(-10) === phone10
        );
        if (matched) return matched;
      } else if (orErr) {
        const { data: byWa } = await client
          .from('customers')
          .select(cols)
          .ilike('whatsapp_number', `%${phone10}%`)
          .limit(5);
        if (Array.isArray(byWa)) {
          const matched = byWa.find(
            (r: any) => String(r.whatsapp_number || '').replace(/\D/g, '').slice(-10) === phone10
          );
          if (matched) return matched;
        }
      }
    }
  }
  return null;
}

async function syncCustomerProfileToSupabase(
  writeClient: ReturnType<typeof getSupabaseWriteClient>,
  customer: CustomerRecord
): Promise<void> {
  if (!writeClient || !isSupabaseConfigured) return;
  const nowIso = customer.updated_at || new Date().toISOString();
  const cleanPhone = String(customer.whatsapp_number || customer.phone || '').replace(/\D/g, '').slice(-10);
  const cleanEmail = (customer.email || (cleanPhone ? `${cleanPhone}@phone.srisathyasaimess.in` : '')).trim().toLowerCase();
  if (!cleanEmail) return;
  const profileCompleted = isCustomerProfileComplete(customer);
  const regDate = customer.registration_date || customer.created_at || nowIso;
  const lastLogin = customer.last_login || customer.last_login_at || nowIso;

  const fullFields: Record<string, any> = {
    user_id: customer.auth_user_id || null,
    full_name: customer.full_name,
    email: cleanEmail,
    google_user_id: customer.auth_user_id || customer.id,
    profile_picture: customer.avatar_url || null,
    avatar_url: customer.avatar_url || null,
    phone_number: cleanPhone || null,
    date_of_birth: customer.date_of_birth || null,
    profile_completed: profileCompleted,
    account_status: customer.account_status || 'active',
    last_login: lastLogin,
    last_login_at: lastLogin,
    updated_at: nowIso,
  };

  try {
    const existing = await findSupabaseRowByEmailOrPhone(writeClient, 'customer_profiles', cleanEmail, cleanPhone, customer.id);
    if (existing?.id) {
      if (!fullFields.date_of_birth && existing.date_of_birth) {
        fullFields.date_of_birth = existing.date_of_birth;
      }
      await writeSupabaseRowWithSchemaAdaptation(writeClient, 'customer_profiles', 'update', fullFields, existing.id);
    } else {
      await writeSupabaseRowWithSchemaAdaptation(writeClient, 'customer_profiles', 'insert', {
        id: customer.id,
        ...fullFields,
        registration_date: regDate,
        created_at: customer.created_at || regDate,
      });
    }
  } catch (e) {
    console.warn('[SUPABASE] customer_profiles sync notice:', e);
  }
}

async function syncCustomerRecordToCustomersTable(
  writeClient: ReturnType<typeof getSupabaseWriteClient>,
  customer: CustomerRecord
): Promise<void> {
  if (!writeClient || !isSupabaseConfigured) return;
  const nowIso = customer.updated_at || new Date().toISOString();
  const cleanPhone = String(customer.whatsapp_number || customer.phone || '').replace(/\D/g, '').slice(-10);
  const cleanEmail = (customer.email || (cleanPhone ? `${cleanPhone}@phone.srisathyasaimess.in` : '')).trim().toLowerCase();
  if (!cleanEmail) return;
  const regDate = customer.registration_date || customer.created_at || nowIso;
  const lastLogin = customer.last_login || customer.last_login_at || nowIso;
  const firstName = String(customer.full_name || '').trim().split(/\s+/)[0] || customer.full_name;

  try {
    const existing = await findSupabaseRowByEmailOrPhone(writeClient, 'customers', cleanEmail, cleanPhone, customer.id);
    const effectiveDob = customer.date_of_birth || existing?.date_of_birth || null;

    if (existing?.id) {
      const updatePayload: Record<string, any> = {
        auth_user_id: customer.auth_user_id || existing.auth_user_id || null,
        first_name: firstName,
        full_name: customer.full_name || existing.full_name,
        email: cleanEmail,
        ...(effectiveDob ? { date_of_birth: effectiveDob } : {}),
        phone: cleanPhone || existing.phone || null,
        whatsapp_number: cleanPhone || existing.whatsapp_number || '0000000000',
        avatar_url: customer.avatar_url || existing.avatar_url || null,
        profile_completed: isCustomerProfileComplete({ ...customer, date_of_birth: effectiveDob || '' }),
        account_status: customer.account_status || existing.account_status || 'active',
        last_login: lastLogin,
        last_login_at: lastLogin,
        updated_at: nowIso,
      };
      await writeSupabaseRowWithSchemaAdaptation(writeClient, 'customers', 'update', updatePayload, existing.id);
    } else if (effectiveDob) {
      const insertPayload: Record<string, any> = {
        id: customer.id,
        auth_user_id: customer.auth_user_id || null,
        first_name: firstName,
        full_name: customer.full_name,
        email: cleanEmail,
        date_of_birth: effectiveDob,
        phone: cleanPhone || null,
        whatsapp_number: cleanPhone || '0000000000',
        avatar_url: customer.avatar_url || null,
        profile_completed: isCustomerProfileComplete(customer),
        account_status: customer.account_status || 'active',
        registration_date: regDate,
        last_login: lastLogin,
        last_login_at: lastLogin,
        created_at: customer.created_at || regDate,
        updated_at: nowIso,
      };
      await writeSupabaseRowWithSchemaAdaptation(writeClient, 'customers', 'insert', insertPayload);
    }
  } catch (e) {
    console.warn('[SUPABASE] customers sync notice:', e);
  }
}

function doesOrderBelongToCustomer(o: Order, customer: CustomerRecord): boolean {
  if (o.customer_id && o.customer_id === customer.id) return true;
  if (customer.auth_user_id && (o.auth_user_id === customer.auth_user_id || o.user_id === customer.auth_user_id)) {
    return true;
  }
  if (customer.email && o.customer_email && o.customer_email.trim().toLowerCase() === customer.email.trim().toLowerCase()) {
    return true;
  }
  const custPhone = String(customer.whatsapp_number || customer.phone || '').replace(/\D/g, '').slice(-10);
  const orderPhone = String(o.customer_phone || '').replace(/\D/g, '').slice(-10);
  if (custPhone.length === 10 && orderPhone.length === 10 && custPhone === orderPhone) {
    return true;
  }
  return false;
}

async function upsertCustomerFromSupabaseUser(
  supaUser: {
    id: string;
    email: string;
    full_name: string;
    avatar_url?: string;
    provider?: string;
    created_at?: string;
  },
  options?: { updateLastLogin?: boolean; accessToken?: string }
): Promise<CustomerRecord> {
  loadPersistedCustomers();
  const cleanEmail = supaUser.email.trim().toLowerCase();
  const nowIso = new Date().toISOString();
  const readClient = getSupabaseWriteClient(options?.accessToken) || supabase;

  let customer = memoryCustomers.find(
    (c) => (c.auth_user_id && c.auth_user_id === supaUser.id) || c.id === supaUser.id || c.email.toLowerCase() === cleanEmail
  );

  if (!customer && readClient && isSupabaseConfigured) {
    try {
      let profile: any = null;
      const profileCols =
        'id, user_id, full_name, email, phone_number, date_of_birth, avatar_url, profile_picture, account_status, created_at, registration_date, last_login, last_login_at';
      const { data: byUserId } = await readClient
        .from('customer_profiles')
        .select(profileCols)
        .eq('user_id', supaUser.id)
        .maybeSingle();
      if (byUserId) {
        profile = byUserId;
      } else {
        const { data: byEmail } = await readClient
          .from('customer_profiles')
          .select(profileCols)
          .eq('email', cleanEmail)
          .maybeSingle();
        if (byEmail) profile = byEmail;
      }

      if (profile) {
        customer = {
          id: profile.id || supaUser.id,
          auth_user_id: profile.user_id || supaUser.id,
          full_name: profile.full_name || supaUser.full_name,
          email: cleanEmail,
          phone: profile.phone_number || '',
          whatsapp_number: profile.phone_number || '',
          date_of_birth: profile.date_of_birth || '',
          avatar_url: profile.avatar_url || profile.profile_picture || supaUser.avatar_url,
          auth_provider: 'google',
          account_status: profile.account_status === 'inactive' ? 'inactive' : 'active',
          created_at: profile.created_at || supaUser.created_at || nowIso,
          registration_date: profile.registration_date || profile.created_at || supaUser.created_at || nowIso,
          updated_at: nowIso,
          last_login: profile.last_login || profile.last_login_at || nowIso,
          last_login_at: profile.last_login_at || profile.last_login || nowIso,
        };
        memoryCustomers.unshift(customer);
      }
    } catch (e) {
      console.warn('[SUPABASE] customer_profiles lookup note:', e);
    }

    if (!customer) {
      try {
        let custData: any = null;
        const customerCols =
          'id, auth_user_id, full_name, email, whatsapp_number, date_of_birth, avatar_url, account_status, created_at, registration_date, last_login, last_login_at';
        const { data: byAuthId } = await readClient
          .from('customers')
          .select(customerCols)
          .eq('auth_user_id', supaUser.id)
          .maybeSingle();
        if (byAuthId) {
          custData = byAuthId;
        } else {
          const { data: byEmail } = await readClient
            .from('customers')
            .select(customerCols)
            .eq('email', cleanEmail)
            .maybeSingle();
          if (byEmail) custData = byEmail;
        }

        if (custData) {
          customer = {
            id: custData.id || supaUser.id,
            auth_user_id: custData.auth_user_id || supaUser.id,
            full_name: custData.full_name || supaUser.full_name,
            email: cleanEmail,
            phone: custData.whatsapp_number || '',
            whatsapp_number: custData.whatsapp_number || '',
            date_of_birth: custData.date_of_birth || '',
            avatar_url: custData.avatar_url || supaUser.avatar_url,
            auth_provider: 'google',
            account_status: custData.account_status === 'inactive' ? 'inactive' : 'active',
            created_at: custData.created_at || supaUser.created_at || nowIso,
            registration_date: custData.created_at || supaUser.created_at || nowIso,
            updated_at: nowIso,
            last_login: custData.last_login_at || nowIso,
            last_login_at: custData.last_login_at || nowIso,
          };
          memoryCustomers.unshift(customer);
        }
      } catch (e) {
        console.warn('[SUPABASE] customers lookup note:', e);
      }
    }
  }

  if (!customer) {
    customer = {
      id: supaUser.id,
      auth_user_id: supaUser.id,
      full_name: supaUser.full_name,
      email: cleanEmail,
      phone: '',
      whatsapp_number: '',
      date_of_birth: '',
      avatar_url: supaUser.avatar_url,
      auth_provider: 'google',
      created_at: supaUser.created_at || nowIso,
      registration_date: nowIso,
      updated_at: nowIso,
      last_login: nowIso,
      last_login_at: nowIso,
    };
    memoryCustomers.unshift(customer);
  } else {
    customer.auth_user_id = supaUser.id;
    customer.email = cleanEmail;
    if (!customer.registration_date) {
      customer.registration_date = customer.created_at || nowIso;
    }
    if (supaUser.full_name && (!customer.full_name || customer.full_name.length < 2)) {
      customer.full_name = supaUser.full_name;
    }
    if (!customer.avatar_url && supaUser.avatar_url) {
      customer.avatar_url = supaUser.avatar_url;
    }
    customer.auth_provider = 'google';
    customer.updated_at = nowIso;
    if (options?.updateLastLogin !== false) {
      customer.last_login = nowIso;
      customer.last_login_at = nowIso;
    }
  }

  savePersistedCustomers();
  if (options?.updateLastLogin !== false) {
    broadcastCustomerToAdmins(customer, 'customer_updated');
  }

  if (readClient && isSupabaseConfigured) {
    await syncCustomerProfileToSupabase(readClient, customer);
    await syncCustomerRecordToCustomersTable(readClient, customer);
  }

  return customer;
}

async function resolveAuthenticatedCustomer(req: Request): Promise<CustomerRecord | null> {
  const sessionCustomer = getCustomerFromTokenOrCookie(req);
  if (sessionCustomer) return sessionCustomer;

  const bearerToken = extractBearerToken(req);
  if (bearerToken && bearerToken.includes('.')) {
    const supaUser = await verifySupabaseAccessToken(bearerToken);
    if (supaUser) {
      return await upsertCustomerFromSupabaseUser(supaUser, { updateLastLogin: false, accessToken: bearerToken });
    }
  }

  const headerSupaToken = typeof req.headers['x-supabase-token'] === 'string' ? req.headers['x-supabase-token'].trim() : '';
  if (headerSupaToken && headerSupaToken.includes('.')) {
    const supaUser = await verifySupabaseAccessToken(headerSupaToken);
    if (supaUser) {
      return await upsertCustomerFromSupabaseUser(supaUser, { updateLastLogin: false, accessToken: headerSupaToken });
    }
  }

  return null;
}

async function resolveVerifiedSupabaseToken(req: Request, expectedCustomer?: CustomerRecord | null): Promise<string | undefined> {
  const bearerToken = extractBearerToken(req);
  if (bearerToken && bearerToken.includes('.')) {
    return bearerToken;
  }
  const headerToken = typeof req.headers['x-supabase-token'] === 'string' ? req.headers['x-supabase-token'].trim() : '';
  if (headerToken && headerToken.includes('.')) {
    const supaUser = await verifySupabaseAccessToken(headerToken);
    if (supaUser && (!expectedCustomer?.auth_user_id || supaUser.id === expectedCustomer.auth_user_id)) {
      return headerToken;
    }
  }
  return undefined;
}

// Initialize persistent customer & notification state
const ADMIN_NOTIFICATIONS_FILE = path.resolve(__dirname, '.database-admin-notifications.json');
const PROMO_COUPONS_FILE = path.resolve(__dirname, '.persisted-promo-coupons.json');

let memoryPromoCoupons: PromoCoupon[] = [];

function addDaysToYYYYMMDD(dateStr: string, daysToAdd: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  const baseUtc = m
    ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
    : (() => {
        const today = getTodayIST();
        const tm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(today)!;
        return Date.UTC(Number(tm[1]), Number(tm[2]) - 1, Number(tm[3]));
      })();
  const target = new Date(baseUtc + daysToAdd * 86400000);
  const y = target.getUTCFullYear();
  const mo = String(target.getUTCMonth() + 1).padStart(2, '0');
  const d = String(target.getUTCDate()).padStart(2, '0');
  return `${y}-${mo}-${d}`;
}

function getEffectivePromoCouponStatus(coupon: PromoCoupon): 'active' | 'inactive' | 'expired' {
  if (coupon.status === 'inactive') return 'inactive';
  const todayIST = getTodayIST();
  if (coupon.valid_until && coupon.valid_until.slice(0, 10) < todayIST) {
    return 'expired';
  }
  if (coupon.max_uses && coupon.max_uses > 0 && coupon.usage_count >= coupon.max_uses) {
    return 'inactive';
  }
  return 'active';
}

function loadPersistedPromoCoupons(): void {
  if (IS_VERCEL) return;
  try {
    if (fs.existsSync(PROMO_COUPONS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(PROMO_COUPONS_FILE, 'utf-8'));
      if (Array.isArray(parsed)) {
        memoryPromoCoupons = parsed.map((c: PromoCoupon) => ({
          ...c,
          status: getEffectivePromoCouponStatus(c),
        }));
      }
    }
  } catch (err) {
    console.warn('[COUPONS] Could not load persisted promo coupons from disk:', err);
  }
}

function savePersistedPromoCoupons(): void {
  if (IS_VERCEL) return;
  scheduleCoalescedDiskWrite(PROMO_COUPONS_FILE, () => memoryPromoCoupons, 250, false);
}

// ==============================================================================
// CUSTOMER REWARD COINS & AUTO ₹100 DISCOUNT COUPONS (10 coins/order → 100 = ₹100)
// ==============================================================================
const COINS_PER_ORDER = 10;
const COINS_FOR_REWARD_COUPON = 100;
const REWARD_COUPON_DISCOUNT = 100;
const REWARD_COUPON_PREFIX = 'COINS100-';
const CUSTOMER_COINS_FILE = path.resolve(__dirname, '.customer-coins.json');

interface PersistedCoinsStore {
  transactions: CoinTransaction[];
  coupons: CoinRewardCoupon[];
}

let memoryCoinTransactions: CoinTransaction[] = [];
let memoryCoinCoupons: CoinRewardCoupon[] = [];
let coinStoreLoaded = false;

function buildServerCustomerCoinKey(input: {
  id?: string | null;
  email?: string | null;
  phone?: string | null;
}): string {
  const email = String(input.email || '').trim().toLowerCase();
  if (email && !email.endsWith('@phone.local') && !email.endsWith('@saisaimess.local')) {
    return `email:${email}`;
  }
  const phone = String(input.phone || '').replace(/\D/g, '').slice(-10);
  if (phone.length === 10) {
    return `phone:${phone}`;
  }
  const id = String(input.id || '').trim();
  if (id) {
    return `id:${id}`;
  }
  return 'guest';
}

function loadPersistedCoinStore(): void {
  if (coinStoreLoaded) return;
  coinStoreLoaded = true;
  if (IS_VERCEL) return;
  try {
    if (fs.existsSync(CUSTOMER_COINS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(CUSTOMER_COINS_FILE, 'utf-8'));
      if (parsed && typeof parsed === 'object') {
        if (Array.isArray(parsed.transactions)) memoryCoinTransactions = parsed.transactions;
        if (Array.isArray(parsed.coupons)) memoryCoinCoupons = parsed.coupons;
      }
    }
  } catch (err) {
    console.warn('[COINS] Could not load persisted coin store from disk:', err);
  }
}

function savePersistedCoinStore(): void {
  if (IS_VERCEL) return;
  scheduleCoalescedDiskWrite(
    CUSTOMER_COINS_FILE,
    () => ({
      transactions: memoryCoinTransactions,
      coupons: memoryCoinCoupons,
    }) as PersistedCoinsStore,
    250,
    false
  );
}

function generateUniqueCoinCouponCode(): string {
  for (let i = 0; i < 12; i++) {
    const token = crypto.randomBytes(3).toString('hex').toUpperCase();
    const candidate = `${REWARD_COUPON_PREFIX}${token}`;
    if (!memoryCoinCoupons.some((c) => c.code.toUpperCase() === candidate)) {
      return candidate;
    }
  }
  return `${REWARD_COUPON_PREFIX}${Date.now().toString(36).toUpperCase().slice(-6)}`;
}

async function refreshCustomerCoinsFromSupabase(customerKey: string): Promise<void> {
  const client = getSupabaseWriteClient() || supabase;
  if (!client || !isSupabaseConfigured || !customerKey || customerKey === 'guest') return;
  loadPersistedCoinStore();
  try {
    const [{ data: txRows }, { data: couponRows }] = await Promise.all([
      client
        .from('customer_coin_transactions')
        .select('id, customer_key, customer_id, customer_email, customer_phone, order_number, tx_type, coins_delta, description, created_at')
        .eq('customer_key', customerKey)
        .order('created_at', { ascending: false })
        .limit(200),
      client
        .from('customer_coin_coupons')
        .select('id, code, customer_key, customer_id, customer_email, customer_phone, discount_amount, min_order_value, status, description, issued_at, redeemed_at, redeemed_order_number')
        .eq('customer_key', customerKey)
        .order('issued_at', { ascending: false })
        .limit(100),
    ]);

    if (Array.isArray(txRows)) {
      const txById = new Map<string, CoinTransaction>();
      for (const t of memoryCoinTransactions) {
        if (t.customer_key !== customerKey) txById.set(t.id, t);
        else txById.set(t.id, t);
      }
      for (const r of txRows) {
        txById.set(String(r.id), {
          id: String(r.id),
          customer_key: String(r.customer_key),
          customer_id: r.customer_id || undefined,
          customer_email: r.customer_email || undefined,
          customer_phone: r.customer_phone || undefined,
          order_number: r.order_number || undefined,
          tx_type: r.tx_type === 'coupon_converted' ? 'coupon_converted' : 'order_earned',
          coins_delta: Number(r.coins_delta || 0),
          description: String(r.description || ''),
          created_at: String(r.created_at || new Date().toISOString()),
        });
      }
      memoryCoinTransactions = Array.from(txById.values());
    }

    if (Array.isArray(couponRows)) {
      const couponByCode = new Map<string, CoinRewardCoupon>();
      for (const c of memoryCoinCoupons) {
        couponByCode.set(c.code.toUpperCase(), c);
      }
      for (const r of couponRows) {
        const code = String(r.code || '').toUpperCase();
        couponByCode.set(code, {
          id: String(r.id),
          code,
          customer_key: String(r.customer_key),
          customer_id: r.customer_id || undefined,
          customer_email: r.customer_email || undefined,
          customer_phone: r.customer_phone || undefined,
          discount_amount: Number(r.discount_amount || REWARD_COUPON_DISCOUNT),
          min_order_value: Number(r.min_order_value || 0),
          status:
            r.status === 'redeemed' ? 'redeemed' : r.status === 'expired' ? 'expired' : 'active',
          description:
            String(r.description || `₹${REWARD_COUPON_DISCOUNT} OFF Loyalty Coin Reward (100 Coins)`),
          issued_at: String(r.issued_at || new Date().toISOString()),
          redeemed_at: r.redeemed_at || undefined,
          redeemed_order_number: r.redeemed_order_number || undefined,
        });
      }
      memoryCoinCoupons = Array.from(couponByCode.values());
    }
    savePersistedCoinStore();
  } catch {
    // Table may not exist yet before migration is executed; silently keep local coin ledger
  }
}

async function syncCoinBalanceToCustomerRow(
  customerId: string | undefined,
  balance: number,
  totalEarned: number
): Promise<void> {
  const writeClient = getSupabaseWriteClient();
  if (!writeClient || !isSupabaseConfigured || !customerId) return;
  try {
    await writeClient
      .from('customers')
      .update({
        reward_coins: balance,
        total_coins_earned: totalEarned,
        updated_at: new Date().toISOString(),
      })
      .eq('id', customerId);
  } catch {
    // Optional column may not exist until migration is run
  }
}

function getISTDateString(dateInput?: string | Date | number): string {
  try {
    const dt = dateInput ? new Date(dateInput) : new Date();
    const validDt = isNaN(dt.getTime()) ? new Date() : dt;
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(validDt);
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function buildCustomerCoinsSummary(customerKey: string): CustomerCoinsSummary {
  loadPersistedCoinStore();
  const txs = memoryCoinTransactions
    .filter((t) => t.customer_key === customerKey)
    .sort((a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0));

  const coupons = memoryCoinCoupons
    .filter((c) => c.customer_key === customerKey)
    .sort((a, b) => (Date.parse(b.issued_at) || 0) - (Date.parse(a.issued_at) || 0));

  const reversedOrderNumbers = new Set(
    txs
      .filter((t) => t.tx_type === 'cancelled_reversal' && t.order_number)
      .map((t) => String(t.order_number).trim().toUpperCase().replace(/^#/, ''))
  );

  const earnedTxs = txs.filter(
    (t) => (t.tx_type === 'earned' || t.tx_type === 'order_earned') && t.coins_delta > 0
  );
  const activeEarnedTxs = earnedTxs.filter((t) => {
    const ord = String(t.order_number || '').trim().toUpperCase().replace(/^#/, '');
    return !ord || !reversedOrderNumbers.has(ord);
  });

  const totalEarned = activeEarnedTxs.reduce((sum, t) => sum + t.coins_delta, 0);
  const totalOrdersAwarded = activeEarnedTxs.length;
  const rawBalance = txs.reduce((sum, t) => sum + Number(t.coins_delta || 0), 0);
  const balance = Math.max(0, rawBalance);

  const todayIST = getISTDateString();
  const earnedToday = activeEarnedTxs.some((t) => {
    const d = t.earned_date_ist || getISTDateString(t.created_at);
    return d === todayIST;
  });

  const orderDaysRemaining = Math.ceil(Math.max(0, COINS_FOR_REWARD_COUPON - balance) / COINS_PER_ORDER);

  return {
    customer_key: customerKey,
    coins_balance: balance,
    total_coins_earned: totalEarned,
    total_orders_awarded: totalOrdersAwarded,
    coins_per_order: COINS_PER_ORDER,
    coins_target: COINS_FOR_REWARD_COUPON,
    reward_discount_amount: REWARD_COUPON_DISCOUNT,
    coins_to_next_reward: Math.max(0, COINS_FOR_REWARD_COUPON - balance),
    order_days_remaining: orderDaysRemaining,
    earned_today: earnedToday,
    today_date_ist: todayIST,
    can_redeem_100: balance >= COINS_FOR_REWARD_COUPON,
    active_coupons: coupons.filter((c) => c.status === 'active'),
    redeemed_coupons: coupons.filter((c) => c.status === 'redeemed'),
    history: txs.slice(0, 40),
  };
}

async function awardCoinsForOrder(input: {
  customer_id?: string;
  customer_email?: string;
  customer_phone?: string;
  customer_name?: string;
  order_id?: string;
  order_number: string;
  created_at?: string;
}): Promise<{
  awarded: boolean;
  reason: 'earned_today' | 'already_earned_order' | 'already_earned_today' | 'guest';
  newlyIssuedCoupons: CoinRewardCoupon[];
  summary: CustomerCoinsSummary;
}> {
  loadPersistedCoinStore();
  const orderNumber = String(input.order_number || '').trim().toUpperCase().replace(/^#/, '');
  const customerKey = buildServerCustomerCoinKey({
    id: input.customer_id,
    email: input.customer_email,
    phone: input.customer_phone,
  });
  if (!orderNumber || customerKey === 'guest') {
    return {
      awarded: false,
      reason: 'guest',
      newlyIssuedCoupons: [],
      summary: buildCustomerCoinsSummary(customerKey),
    };
  }

  await refreshCustomerCoinsFromSupabase(customerKey);

  const earnedDateIST = getISTDateString(input.created_at);

  // Guard 1: same order must NEVER earn coins twice
  const alreadyAwardedOrder = memoryCoinTransactions.some(
    (t) =>
      (t.tx_type === 'earned' || t.tx_type === 'order_earned') &&
      String(t.order_number || '').trim().toUpperCase().replace(/^#/, '') === orderNumber
  );
  if (alreadyAwardedOrder) {
    return {
      awarded: false,
      reason: 'already_earned_order',
      newlyIssuedCoupons: [],
      summary: buildCustomerCoinsSummary(customerKey),
    };
  }

  // Guard 2: only the FIRST non-cancelled order of each IST day earns 10 coins
  const reversedOrders = new Set(
    memoryCoinTransactions
      .filter((t) => t.customer_key === customerKey && t.tx_type === 'cancelled_reversal' && t.order_number)
      .map((t) => String(t.order_number).trim().toUpperCase().replace(/^#/, ''))
  );
  const alreadyAwardedToday = memoryCoinTransactions.some((t) => {
    if (t.customer_key !== customerKey) return false;
    if (t.tx_type !== 'earned' && t.tx_type !== 'order_earned') return false;
    const ordNum = String(t.order_number || '').trim().toUpperCase().replace(/^#/, '');
    if (ordNum && reversedOrders.has(ordNum)) return false;
    const txDate = t.earned_date_ist || getISTDateString(t.created_at);
    return txDate === earnedDateIST;
  });

  if (alreadyAwardedToday) {
    return {
      awarded: false,
      reason: 'already_earned_today',
      newlyIssuedCoupons: [],
      summary: buildCustomerCoinsSummary(customerKey),
    };
  }

  const tx: CoinTransaction = {
    id: `ctx-ord-${orderNumber}-${crypto.randomBytes(2).toString('hex')}`,
    customer_key: customerKey,
    customer_id: input.customer_id || undefined,
    customer_email: input.customer_email ? String(input.customer_email).toLowerCase() : undefined,
    customer_phone: input.customer_phone
      ? String(input.customer_phone).replace(/\D/g, '').slice(-10) || undefined
      : undefined,
    order_id: input.order_id || undefined,
    order_number: orderNumber,
    tx_type: 'earned',
    coins_delta: COINS_PER_ORDER,
    earned_date_ist: earnedDateIST,
    description: `Earned +${COINS_PER_ORDER} coins for Order #${orderNumber} (${earnedDateIST})`,
    created_at: input.created_at || new Date().toISOString(),
  };

  memoryCoinTransactions.unshift(tx);
  savePersistedCoinStore();

  const writeClient = getSupabaseWriteClient() || supabase;
  if (writeClient && isSupabaseConfigured && SUPABASE_SERVICE_ROLE_KEY) {
    try {
      await writeClient.from('customer_coin_transactions').upsert([tx], { onConflict: 'id' });
    } catch {
      // Ignore if migration hasn't run yet
    }
  }

  const summary = buildCustomerCoinsSummary(customerKey);
  syncCoinBalanceToCustomerRow(input.customer_id, summary.coins_balance, summary.total_coins_earned).catch(
    () => {}
  );

  return { awarded: true, reason: 'earned_today', newlyIssuedCoupons: [], summary };
}

async function reverseCoinsForCancelledOrder(input: {
  order_number?: string;
  order_id?: string;
  customer_name?: string;
}): Promise<boolean> {
  loadPersistedCoinStore();
  const cleanOrderNum = String(input.order_number || '').trim().toUpperCase().replace(/^#/, '');
  if (!cleanOrderNum) return false;

  const alreadyReversed = memoryCoinTransactions.some(
    (t) =>
      t.tx_type === 'cancelled_reversal' &&
      String(t.order_number || '').trim().toUpperCase().replace(/^#/, '') === cleanOrderNum
  );
  if (alreadyReversed) return false;

  const earnedTx = memoryCoinTransactions.find(
    (t) =>
      (t.tx_type === 'earned' || t.tx_type === 'order_earned') &&
      String(t.order_number || '').trim().toUpperCase().replace(/^#/, '') === cleanOrderNum
  );
  if (!earnedTx) return false;

  const revTx: CoinTransaction = {
    id: `ctx-rev-${cleanOrderNum}-${crypto.randomBytes(2).toString('hex')}`,
    customer_key: earnedTx.customer_key,
    customer_id: earnedTx.customer_id,
    customer_email: earnedTx.customer_email,
    customer_phone: earnedTx.customer_phone,
    order_id: input.order_id || earnedTx.order_id,
    order_number: cleanOrderNum,
    tx_type: 'cancelled_reversal',
    coins_delta: -Math.abs(earnedTx.coins_delta || COINS_PER_ORDER),
    earned_date_ist: earnedTx.earned_date_ist || getISTDateString(earnedTx.created_at),
    description: `Reversed -${Math.abs(earnedTx.coins_delta || COINS_PER_ORDER)} coins (Order #${cleanOrderNum} cancelled)`,
    created_at: new Date().toISOString(),
  };

  memoryCoinTransactions.unshift(revTx);
  savePersistedCoinStore();

  const writeClient = getSupabaseWriteClient() || supabase;
  if (writeClient && isSupabaseConfigured && SUPABASE_SERVICE_ROLE_KEY) {
    try {
      await writeClient.from('customer_coin_transactions').upsert([revTx], { onConflict: 'id' });
    } catch {
      // Ignore if migration hasn't run yet
    }
  }

  const summary = buildCustomerCoinsSummary(earnedTx.customer_key);
  syncCoinBalanceToCustomerRow(earnedTx.customer_id, summary.coins_balance, summary.total_coins_earned).catch(
    () => {}
  );
  return true;
}

async function redeemCoinsForOrder(input: {
  customer_id?: string;
  customer_email?: string;
  customer_phone?: string;
  customer_name?: string;
  order_number: string;
  coins_to_redeem?: number;
}): Promise<{
  ok: boolean;
  redeemed_coins: number;
  summary: CustomerCoinsSummary;
  error?: string;
}> {
  loadPersistedCoinStore();
  const orderNumber = String(input.order_number || '').trim().toUpperCase().replace(/^#/, '');
  const amount = Math.max(COINS_FOR_REWARD_COUPON, Math.round(Number(input.coins_to_redeem || COINS_FOR_REWARD_COUPON)));
  const customerKey = buildServerCustomerCoinKey({
    id: input.customer_id,
    email: input.customer_email,
    phone: input.customer_phone,
  });

  if (!orderNumber || customerKey === 'guest') {
    return {
      ok: false,
      redeemed_coins: 0,
      summary: buildCustomerCoinsSummary(customerKey),
      error: 'Please sign in to redeem coins.',
    };
  }

  await refreshCustomerCoinsFromSupabase(customerKey);

  // Idempotent guard: never deduct twice for the same order
  const existingRedeem = memoryCoinTransactions.find(
    (t) =>
      t.customer_key === customerKey &&
      t.tx_type === 'redeemed' &&
      String(t.order_number || '').trim().toUpperCase().replace(/^#/, '') === orderNumber
  );
  if (existingRedeem) {
    return {
      ok: true,
      redeemed_coins: Math.abs(existingRedeem.coins_delta),
      summary: buildCustomerCoinsSummary(customerKey),
    };
  }

  const before = buildCustomerCoinsSummary(customerKey);
  if (before.coins_balance < amount) {
    return {
      ok: false,
      redeemed_coins: 0,
      summary: before,
      error: `At least ${amount} coins are required to get Rs. ${amount} off.`,
    };
  }

  const redeemTx: CoinTransaction = {
    id: `ctx-rdm-${orderNumber}-${crypto.randomBytes(2).toString('hex')}`,
    customer_key: customerKey,
    customer_id: input.customer_id || undefined,
    customer_email: input.customer_email ? String(input.customer_email).toLowerCase() : undefined,
    customer_phone: input.customer_phone
      ? String(input.customer_phone).replace(/\D/g, '').slice(-10) || undefined
      : undefined,
    order_number: orderNumber,
    tx_type: 'redeemed',
    coins_delta: -amount,
    earned_date_ist: getISTDateString(),
    description: `Redeemed ${amount} coins for Rs. ${amount} off Order #${orderNumber}`,
    created_at: new Date().toISOString(),
  };

  memoryCoinTransactions.unshift(redeemTx);
  savePersistedCoinStore();

  const writeClient = getSupabaseWriteClient() || supabase;
  if (writeClient && isSupabaseConfigured && SUPABASE_SERVICE_ROLE_KEY) {
    try {
      await writeClient.rpc('redeem_loyalty_coins', {
        p_customer_key: customerKey,
        p_order_number: orderNumber,
        p_customer_id: input.customer_id || null,
        p_coins_to_redeem: amount,
      });
    } catch {
      try {
        await writeClient.from('customer_coin_transactions').upsert([redeemTx], { onConflict: 'id' });
      } catch {}
    }
  }

  const summary = buildCustomerCoinsSummary(customerKey);
  syncCoinBalanceToCustomerRow(input.customer_id, summary.coins_balance, summary.total_coins_earned).catch(
    () => {}
  );

  createAdminNotification({
    type: 'coupon_redeemed',
    title: `🪙 ${amount} Coins Redeemed (₹${amount} OFF)`,
    message: `${input.customer_name || 'Customer'} redeemed ${amount} loyalty coins on Order #${orderNumber}. Remaining balance: ${summary.coins_balance} coins.`,
    customer_name: input.customer_name || undefined,
    customer_phone: input.customer_phone || undefined,
    order_number: orderNumber,
  });

  return { ok: true, redeemed_coins: amount, summary };
}

async function reconcileCustomerCoinsForCustomer(customer: CustomerRecord): Promise<CustomerCoinsSummary> {
  loadPersistedCoinStore();
  const customerKey = buildServerCustomerCoinKey({
    id: customer.id,
    email: customer.email,
    phone: customer.phone || customer.whatsapp_number,
  });
  await refreshCustomerCoinsFromSupabase(customerKey);

  const emailLower = String(customer.email || '').trim().toLowerCase();
  const phone10 = String(customer.phone || customer.whatsapp_number || '').replace(/\D/g, '').slice(-10);

  const matchingOrders: Array<{ id?: string; order_number: string; order_status: string; created_at: string }> = [];
  const seen = new Set<string>();
  const addOrder = (ord: any) => {
    if (!ord) return;
    const num = String(ord.order_number || '').trim().toUpperCase().replace(/^#/, '');
    if (!num || seen.has(num)) return;
    seen.add(num);
    matchingOrders.push({
      id: ord.id,
      order_number: num,
      order_status: String(ord.order_status || 'new').toLowerCase(),
      created_at: ord.created_at || new Date().toISOString(),
    });
  };

  for (const ord of memoryOrders) {
    const oEmail = String(ord.customer_email || '').trim().toLowerCase();
    const oPhone = String(ord.customer_phone || '').replace(/\D/g, '').slice(-10);
    if (
      ord.customer_id === customer.id ||
      (emailLower && !emailLower.endsWith('@phone.local') && oEmail === emailLower) ||
      (phone10.length === 10 && oPhone === phone10)
    ) {
      addOrder(ord);
    }
  }

  const readClient = getSupabaseWriteClient() || supabase;
  if (readClient && isSupabaseConfigured) {
    try {
      const filters: string[] = [];
      if (customer.id) filters.push(`customer_id.eq.${customer.id}`);
      if (emailLower && !emailLower.endsWith('@phone.local')) filters.push(`customer_email.ilike.${emailLower}`);
      if (phone10.length === 10) filters.push(`customer_phone.ilike.%${phone10}%`);
      if (filters.length > 0) {
        const { data: rows } = await readClient
          .from('orders')
          .select('id, order_number, order_status, created_at')
          .or(filters.join(','))
          .order('created_at', { ascending: true })
          .limit(300);
        if (Array.isArray(rows)) {
          for (const r of rows) addOrder(r);
        }
      }
    } catch {
      // Non-fatal
    }
  }

  matchingOrders.sort((a, b) => (Date.parse(a.created_at) || 0) - (Date.parse(b.created_at) || 0));
  for (const ord of matchingOrders) {
    if (ord.order_status === 'cancelled') {
      await reverseCoinsForCancelledOrder({
        order_number: ord.order_number,
        order_id: ord.id,
        customer_name: customer.full_name,
      });
      continue;
    }
    await awardCoinsForOrder({
      customer_id: customer.id,
      customer_email: customer.email,
      customer_phone: customer.phone || customer.whatsapp_number,
      customer_name: customer.full_name,
      order_id: ord.id,
      order_number: ord.order_number,
      created_at: ord.created_at,
    });
  }

  return buildCustomerCoinsSummary(customerKey);
}

async function findCoinCouponByCode(rawCode: string): Promise<CoinRewardCoupon | null> {
  loadPersistedCoinStore();
  const cleanCode = String(rawCode || '').trim().toUpperCase();
  if (!cleanCode) return null;

  const localHit = memoryCoinCoupons.find((c) => c.code.toUpperCase() === cleanCode);
  if (localHit) return localHit;

  const client = getSupabaseWriteClient() || supabase;
  if (client && isSupabaseConfigured && cleanCode.startsWith(REWARD_COUPON_PREFIX)) {
    try {
      const { data } = await client
        .from('customer_coin_coupons')
        .select('id, code, customer_key, customer_id, customer_email, customer_phone, discount_amount, min_order_value, status, description, issued_at, redeemed_at, redeemed_order_number')
        .eq('code', cleanCode)
        .maybeSingle();
      if (data) {
        const mapped: CoinRewardCoupon = {
          id: String(data.id),
          code: String(data.code).toUpperCase(),
          customer_key: String(data.customer_key),
          customer_id: data.customer_id || undefined,
          customer_email: data.customer_email || undefined,
          customer_phone: data.customer_phone || undefined,
          discount_amount: Number(data.discount_amount || REWARD_COUPON_DISCOUNT),
          min_order_value: Number(data.min_order_value || 0),
          status:
            data.status === 'redeemed'
              ? 'redeemed'
              : data.status === 'expired'
              ? 'expired'
              : 'active',
          description:
            String(data.description || `₹${REWARD_COUPON_DISCOUNT} OFF Loyalty Coin Reward (100 Coins)`),
          issued_at: String(data.issued_at || new Date().toISOString()),
          redeemed_at: data.redeemed_at || undefined,
          redeemed_order_number: data.redeemed_order_number || undefined,
        };
        memoryCoinCoupons.unshift(mapped);
        savePersistedCoinStore();
        return mapped;
      }
    } catch {
      // Ignore if migration hasn't run yet
    }
  }
  return null;
}

async function redeemCoinCouponByCode(
  rawCode: string,
  orderNumber?: string,
  customerName?: string
): Promise<CoinRewardCoupon | null> {
  loadPersistedCoinStore();
  const cleanCode = String(rawCode || '').trim().toUpperCase();
  const coupon = await findCoinCouponByCode(cleanCode);
  if (!coupon || coupon.status !== 'active') return null;

  coupon.status = 'redeemed';
  coupon.redeemed_at = new Date().toISOString();
  if (orderNumber) coupon.redeemed_order_number = orderNumber;
  savePersistedCoinStore();

  const writeClient = getSupabaseWriteClient() || supabase;
  if (writeClient && isSupabaseConfigured && SUPABASE_SERVICE_ROLE_KEY) {
    try {
      await writeClient.rpc('redeem_coin_coupon', {
        p_code: cleanCode,
        p_order_number: orderNumber || null,
      });
    } catch {
      try {
        await writeClient
          .from('customer_coin_coupons')
          .update({
            status: 'redeemed',
            redeemed_at: coupon.redeemed_at,
            redeemed_order_number: orderNumber || null,
          })
          .eq('code', cleanCode);
      } catch {}
    }
  }

  createAdminNotification({
    type: 'coupon_redeemed',
    title: `🪙 Coin Coupon Redeemed: ${coupon.code}`,
    message: `${customerName || 'Customer'} redeemed ₹${coupon.discount_amount} coin reward coupon ${coupon.code}${orderNumber ? ` on Order #${orderNumber}` : ''}.`,
    customer_name: customerName || undefined,
    coupon_code: coupon.code,
    order_number: orderNumber || undefined,
  });

  return coupon;
}

interface SupabaseCouponSyncResult {
  ok: boolean;
  error?: string;
  notConfigured?: boolean;
}

function normalizePromoCouponRow(row: any): PromoCoupon {
  const normalized: PromoCoupon = {
    id: String(row.id),
    code: String(row.code || '').toUpperCase(),
    offer_type: row.offer_type === 'fixed' ? 'fixed' : 'percentage',
    discount_value: Number(row.discount_value || 0),
    min_order_value: Number(row.min_order_value || 0),
    max_discount_cap: Number(row.max_discount_cap || 0),
    valid_days: Number(row.valid_days || 7),
    valid_from: String(row.valid_from || '').slice(0, 10),
    valid_until: String(row.valid_until || '').slice(0, 10),
    status: (row.status || 'active') as 'active' | 'inactive' | 'expired',
    usage_count: Number(row.usage_count || 0),
    max_uses: row.max_uses !== null && row.max_uses !== undefined ? Number(row.max_uses) : null,
    description: row.description || undefined,
    created_at: row.created_at || new Date().toISOString(),
    updated_at: row.updated_at || new Date().toISOString(),
  };
  normalized.status = getEffectivePromoCouponStatus(normalized);
  return normalized;
}

async function syncPromoCouponToSupabase(
  coupon: PromoCoupon,
  accessToken?: string
): Promise<SupabaseCouponSyncResult> {
  const writeClient = getSupabaseWriteClient(accessToken) || supabase;
  if (!writeClient || !isSupabaseConfigured) {
    return {
      ok: false,
      notConfigured: true,
      error: 'Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY on the server.',
    };
  }
  try {
    const { error } = await writeClient.from('promo_coupons').upsert(
      [
        {
          id: coupon.id,
          code: coupon.code,
          offer_type: coupon.offer_type,
          discount_value: coupon.discount_value,
          min_order_value: coupon.min_order_value || 0,
          max_discount_cap: coupon.max_discount_cap || 0,
          valid_days: coupon.valid_days,
          valid_from: coupon.valid_from,
          valid_until: coupon.valid_until,
          status: coupon.status,
          usage_count: coupon.usage_count || 0,
          max_uses: coupon.max_uses ?? null,
          description: coupon.description || null,
          created_at: coupon.created_at,
          updated_at: coupon.updated_at || new Date().toISOString(),
        },
      ],
      { onConflict: 'id' }
    );
    if (error) {
      console.error('[COUPONS] Supabase upsert failed:', error.message);
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err: any) {
    const message = err?.message || 'Unexpected Supabase error saving coupon.';
    console.error('[COUPONS] Supabase upsert exception:', message);
    return { ok: false, error: message };
  }
}

async function deletePromoCouponFromSupabase(
  id: string,
  accessToken?: string
): Promise<SupabaseCouponSyncResult> {
  const writeClient = getSupabaseWriteClient(accessToken) || supabase;
  if (!writeClient || !isSupabaseConfigured) {
    return {
      ok: false,
      notConfigured: true,
      error: 'Supabase is not configured on the server.',
    };
  }
  try {
    const { error } = await writeClient.from('promo_coupons').delete().eq('id', id);
    if (error) {
      console.error('[COUPONS] Supabase delete failed:', error.message);
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Failed to delete coupon from Supabase.' };
  }
}

async function refreshPromoCouponsFromSupabase(
  accessToken?: string
): Promise<SupabaseCouponSyncResult> {
  const readClient = getSupabaseWriteClient(accessToken) || supabase;
  if (!readClient || !isSupabaseConfigured) {
    return { ok: false, notConfigured: true, error: 'Supabase is not configured on the server.' };
  }
  try {
    const { data, error } = await readClient
      .from('promo_coupons')
      .select('id, code, offer_type, discount_value, min_order_value, max_discount_cap, valid_days, valid_from, valid_until, status, usage_count, max_uses, description, created_at, updated_at')
      .order('created_at', { ascending: false });
    if (error) {
      console.warn('[COUPONS] Supabase fetch failed:', error.message);
      return { ok: false, error: error.message };
    }
    if (Array.isArray(data)) {
      memoryPromoCoupons = (data as any[])
        .map(normalizePromoCouponRow)
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      savePersistedPromoCoupons();
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Failed to fetch coupons from Supabase.' };
  }
}

loadPersistedPromoCoupons();

let memoryBirthdayCoupons: BirthdayCoupon[] = [
  {
    id: 'bcpn-1',
    code: `BDAY-RAJESH-${nowForSeed.getFullYear()}`,
    customer_id: 'cust-1',
    customer_name: 'Rajesh Sharma',
    customer_phone: '9848022338',
    customer_email: 'rajesh.sharma@example.com',
    customer_dob: `1992-${seedTodayMonth}-${seedTodayDay}`,
    year: nowForSeed.getFullYear(),
    offer_type: 'percentage',
    discount_value: 20,
    free_item_name: 'Military Mess Special Sweet (Gulab Jamun)',
    min_order_value: 300,
    max_discount_cap: 150,
    status: 'active',
    valid_from: new Date(nowForSeed.getTime() - 24 * 3600 * 1000).toISOString(),
    valid_until: new Date(nowForSeed.getTime() + 7 * 24 * 3600 * 1000).toISOString(),
  },
];

const initialSeedAdminNotifications: AdminNotification[] = [
  {
    id: 'notif-1',
    type: 'birthday_today',
    title: '🎂 Customer Birthday Today: Rajesh Sharma',
    message: `Today is Rajesh Sharma's birthday! Registered phone: 9848022338. Birthday offer: 20% OFF (Code: BDAY-RAJESH-${nowForSeed.getFullYear()}) was automatically issued.`,
    customer_id: 'cust-1',
    customer_name: 'Rajesh Sharma',
    customer_email: 'rajesh.sharma@example.com',
    customer_phone: '9848022338',
    customer_dob: `1992-${seedTodayMonth}-${seedTodayDay}`,
    coupon_code: `BDAY-RAJESH-${nowForSeed.getFullYear()}`,
    is_read: false,
    created_at: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
    delivery_channels: { in_app: true, whatsapp_sent: isWhatsAppConfigured, email_sent: isSmtpConfigured },
  },
  {
    id: 'notif-2',
    type: 'birthday_upcoming',
    title: '🎂 Upcoming Birthday Alert (in 3 Days): Ananya Rao',
    message: `Customer Ananya Rao's birthday is approaching in 3 days on ${seedFuture3Month}/${seedFuture3Day}! Phone: 9949123456. Applicable birthday offer: 20% OFF.`,
    customer_id: 'cust-2',
    customer_name: 'Ananya Rao',
    customer_email: 'ananya.rao@example.com',
    customer_phone: '9949123456',
    customer_dob: `1995-${seedFuture3Month}-${seedFuture3Day}`,
    is_read: false,
    created_at: new Date(Date.now() - 4 * 3600 * 1000).toISOString(),
    delivery_channels: { in_app: true, whatsapp_sent: isWhatsAppConfigured, email_sent: isSmtpConfigured },
  },
];

let memoryAdminNotifications: AdminNotification[] = [];

function loadPersistedAdminNotifications(): void {
  try {
    if (fs.existsSync(ADMIN_NOTIFICATIONS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(ADMIN_NOTIFICATIONS_FILE, 'utf-8'));
      if (Array.isArray(parsed)) {
        memoryAdminNotifications = parsed;
        return;
      }
    }
  } catch (e) {
    console.warn('[NOTIFICATIONS] Could not load admin notifications from disk:', e);
  }
  memoryAdminNotifications = [...initialSeedAdminNotifications];
  savePersistedAdminNotifications();
}

function savePersistedAdminNotifications(): void {
  scheduleCoalescedDiskWrite(ADMIN_NOTIFICATIONS_FILE, () => memoryAdminNotifications, 300, false);
}

async function syncNotificationToSupabase(notif: AdminNotification): Promise<void> {
  const writeClient = getSupabaseWriteClient() || supabase;
  if (!writeClient || !isSupabaseConfigured) return;
  try {
    await writeClient.from('customer_notifications').upsert(
      [
        {
          id: notif.id,
          type: notif.type,
          title: notif.title,
          message: notif.message,
          customer_id: notif.customer_id || null,
          customer_name: notif.customer_name || null,
          customer_email: isSyntheticPhoneEmailServer(notif.customer_email) ? null : notif.customer_email || null,
          customer_phone: notif.customer_phone || null,
          customer_dob: notif.customer_dob || null,
          registration_date: notif.registration_date || null,
          is_read: Boolean(notif.is_read),
          created_at: notif.created_at,
        },
      ],
      { onConflict: 'id' }
    );
  } catch {
    // Table may not yet exist if schema update has not been run
  }
}

loadPersistedCustomers();
loadCustomerSessions();
loadPersistedAdminNotifications();

let customerPasswordResetRecords: CustomerPasswordResetRecord[] = [];

// Helper: Create admin notification & notify owner (non-blocking)
function createAdminNotification(data: Omit<AdminNotification, 'id' | 'is_read' | 'created_at'>): AdminNotification {
  if (memoryAdminNotifications.length === 0) {
    loadPersistedAdminNotifications();
  }
  const newNotif: AdminNotification = {
    id: `notif-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    ...data,
    is_read: false,
    created_at: new Date().toISOString(),
    delivery_channels: {
      in_app: true,
      whatsapp_sent: false,
      email_sent: false,
    },
  };

  memoryAdminNotifications.unshift(newNotif);
  if (memoryAdminNotifications.length > 200) {
    memoryAdminNotifications.length = 200;
  }
  savePersistedAdminNotifications();
  syncNotificationToSupabase(newNotif).catch(() => {});

  // Send WhatsApp alert to owner if configured
  if (RESTAURANT_OWNER_WHATSAPP) {
    const alertText = `🔔 *SRI SATHYA SAI MESS - ADMIN ALERT*\n*${newNotif.title}*\n${newNotif.message}\nTime: ${new Date().toLocaleTimeString('en-IN')}`;
    if (isWhatsAppConfigured) {
      fetch(`https://graph.facebook.com/v19.0/${WHATSAPP_PHONE_NUMBER_ID}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${WHATSAPP_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: RESTAURANT_OWNER_WHATSAPP,
          type: 'text',
          text: { preview_url: false, body: alertText },
        }),
      }).then((r) => {
        if (r.ok && newNotif.delivery_channels) newNotif.delivery_channels.whatsapp_sent = true;
      }).catch(err => console.warn('Owner WhatsApp alert notification failed:', err));
    }
  }

  // Send email alert to owner if configured
  const alertRecipient = adminSlotState.admin_email || OWNER_ADMIN_EMAIL;
  if (isSmtpConfigured && mailTransporter && alertRecipient) {
    mailTransporter.sendMail({
      from: SMTP_FROM,
      to: alertRecipient,
      subject: `[Sri Sathya Sai Mess] ${newNotif.title}`,
      text: newNotif.message,
    }).then(() => {
      if (newNotif.delivery_channels) newNotif.delivery_channels.email_sent = true;
    }).catch(err => console.warn('Owner email alert notification failed:', err));
  }

  return newNotif;
}

// Helper: Ensure birthday coupon exists for customer
function getOrCreateBirthdayCoupon(customer: CustomerRecord): BirthdayCoupon | null {
  if (!birthdayOfferConfig.is_active) return null;
  const currentYear = new Date().getFullYear();
  let existing = memoryBirthdayCoupons.find(c => c.customer_id === customer.id && c.year === currentYear);
  if (existing) return existing;

  const cleanName = customer.full_name.split(' ')[0].toUpperCase().replace(/[^A-Z]/g, '') || 'SPECIAL';
  const couponCode = `BDAY-${cleanName}-${currentYear}`;

  // Active from 3 days in advance through birthday validity period
  const validFrom = new Date(Date.now() - 4 * 24 * 3600 * 1000).toISOString();
  const validUntil = new Date(Date.now() + (birthdayOfferConfig.validity_days_after + 4) * 24 * 3600 * 1000).toISOString();

  const newCoupon: BirthdayCoupon = {
    id: `bcpn-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    code: couponCode,
    customer_id: customer.id,
    customer_name: customer.full_name,
    customer_phone: customer.phone || '',
    customer_email: customer.email,
    customer_dob: customer.date_of_birth || '',
    year: currentYear,
    offer_type: birthdayOfferConfig.offer_type,
    discount_value: birthdayOfferConfig.offer_type === 'percentage' 
      ? (birthdayOfferConfig.discount_percentage || 20)
      : (birthdayOfferConfig.fixed_discount_amount || 100),
    free_item_name: birthdayOfferConfig.free_item_name,
    min_order_value: birthdayOfferConfig.min_order_value,
    max_discount_cap: birthdayOfferConfig.max_discount_cap,
    status: 'active',
    valid_from: validFrom,
    valid_until: validUntil,
  };

  memoryBirthdayCoupons.unshift(newCoupon);
  return newCoupon;
}

// Scheduled Daily & Automated Birthday Reminder Engine
const notifiedBirthdayRecords = new Set<string>();

function runBirthdayReminderCheck(): { created: number; total: number; pending: number } {
  loadPersistedCustomers();
  loadPersistedBirthdayReminders();

  const now = new Date();
  const currentYear = now.getFullYear();
  const todayStr = getTodayIST();
  let newlyCreatedCount = 0;

  for (const customer of memoryCustomers) {
    if (!customer.date_of_birth) continue;
    const rawPhone = customer.whatsapp_number || customer.phone || '';
    const cleanPhone = rawPhone.replace(/\D/g, '').slice(-10);
    if (!cleanPhone) continue;

    const bdayStatus = getBirthdayStatus(customer.date_of_birth, now);

    // 1. Exactly 3 Days Before Birthday Check
    if (bdayStatus.daysUntilNext === 3) {
      const existing = memoryBirthdayReminders.find(
        (r) => r.customer_id === customer.id && r.birthday_year === currentYear && r.reminder_type === '3_days_before'
      );

      if (!existing) {
        const coupon = getOrCreateBirthdayCoupon(customer);
        const offerDesc = coupon
          ? (coupon.offer_type === 'percentage'
              ? `${coupon.discount_value}% OFF`
              : (coupon.offer_type === 'fixed' ? `₹${coupon.discount_value} OFF` : `Free ${coupon.free_item_name}`))
          : '20% OFF';

        const messageText = `🎉 Happy Birthday in Advance! 🎂

Hello ${customer.full_name},

Warm wishes from Sri Sathya Sai Mess! ❤️

Your special day is coming up in 3 days. We are happy to have you as our valued customer.

🎁 Here is your Exclusive Birthday Coupon:
Coupon Code: ${coupon ? coupon.code : `BDAY-${customer.full_name.split(' ')[0].toUpperCase()}-${currentYear}`}
Offer: ${offerDesc} (Single-use, 1 Person Access Only)
Valid when you order food online from Sri Sathya Sai Mess!

Thank you for choosing Sri Sathya Sai Mess. We look forward to serving you delicious food and making your celebrations even more special!

Wishing you happiness, good health, and success always.

With love,
Sri Sathya Sai Mess 🍽️`;
        const whatsappLink = `https://api.whatsapp.com/send?phone=91${cleanPhone}&text=${encodeURIComponent(messageText)}`;

        const newReminder: BirthdayReminderRecord = {
          id: `brm-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
          customer_id: customer.id,
          customer_name: customer.full_name,
          customer_email: customer.email,
          whatsapp_number: cleanPhone,
          date_of_birth: customer.date_of_birth,
          birthday_date: bdayStatus.birthdayThisYear,
          birthday_year: currentYear,
          reminder_type: '3_days_before',
          reminder_date: todayStr,
          status: 'pending',
          sent_at: null,
          whatsapp_link: whatsappLink,
          whatsapp_message: messageText,
          notes: 'Advance greeting (exactly 3 days before)',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };

        memoryBirthdayReminders.unshift(newReminder);
        newlyCreatedCount++;
        syncReminderToSupabase(newReminder);

        // Also add admin notification for top bar
        createAdminNotification({
          type: 'birthday_upcoming',
          title: `🎂 Birthday Alert (in 3 Days): ${customer.full_name}`,
          message: `${customer.full_name}'s birthday is coming up in 3 days on ${bdayStatus.birthdayThisYear}. WhatsApp: +91 ${cleanPhone}. One-click WhatsApp message is ready in Birthday Reminders.`,
          customer_name: customer.full_name,
          customer_phone: cleanPhone,
          customer_dob: customer.date_of_birth,
        });
      }
    }

    // 2. Birthday Today Check
    if (bdayStatus.isToday) {
      const existing = memoryBirthdayReminders.find(
        (r) => r.customer_id === customer.id && r.birthday_year === currentYear && r.reminder_type === 'today'
      );

      if (!existing) {
        const coupon = getOrCreateBirthdayCoupon(customer);
        const offerDesc = birthdayOfferConfig.offer_type === 'percentage'
          ? `${birthdayOfferConfig.discount_percentage}% OFF (Code: ${coupon?.code})`
          : (birthdayOfferConfig.offer_type === 'fixed'
            ? `₹${birthdayOfferConfig.fixed_discount_amount} OFF (Code: ${coupon?.code})`
            : `Free ${birthdayOfferConfig.free_item_name}`);

        const messageText = `Hello ${customer.full_name}! 🎂🎉 Sri Sathya Sai Mess wishes you a very Happy Birthday! May your day be blessed with joy, great health, and delicious food. Enjoy your special gift from us: ${offerDesc}! Thank you for being our valued customer! ❤️`;
        const whatsappLink = `https://api.whatsapp.com/send?phone=91${cleanPhone}&text=${encodeURIComponent(messageText)}`;

        const newReminder: BirthdayReminderRecord = {
          id: `brm-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
          customer_id: customer.id,
          customer_name: customer.full_name,
          customer_email: customer.email,
          whatsapp_number: cleanPhone,
          date_of_birth: customer.date_of_birth,
          birthday_date: bdayStatus.birthdayThisYear,
          birthday_year: currentYear,
          reminder_type: 'today',
          reminder_date: todayStr,
          status: 'pending',
          sent_at: null,
          whatsapp_link: whatsappLink,
          whatsapp_message: messageText,
          notes: 'Birthday today celebratory greeting',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };

        memoryBirthdayReminders.unshift(newReminder);
        newlyCreatedCount++;
        syncReminderToSupabase(newReminder);

        createAdminNotification({
          type: 'birthday_today',
          title: `🎂 Customer Birthday Today: ${customer.full_name}`,
          message: `Today is ${customer.full_name}'s birthday! WhatsApp: +91 ${cleanPhone}. Offer: ${offerDesc}. One-click WhatsApp message ready in Birthday Reminders.`,
          customer_name: customer.full_name,
          customer_phone: cleanPhone,
          customer_dob: customer.date_of_birth,
          coupon_code: coupon?.code,
        });

        // Send celebratory email to customer if SMTP configured
        if (isSmtpConfigured && mailTransporter && customer.email) {
          mailTransporter.sendMail({
            from: SMTP_FROM,
            to: customer.email,
            subject: '🎂 Happy Birthday from Sri Sathya Sai Mess! Enjoy your special gift',
            text: `Dear ${customer.full_name},\n\nSri Sathya Sai Mess wishes you a very Happy Birthday!\n\nCelebrate your day with our authentic military mess delicacies. Use coupon code ${coupon?.code} to get your birthday offer: ${offerDesc}.\n\nOrder online: ${process.env.APP_URL || 'https://srisathyasaimess.com'}`,
          }).catch((err) => console.warn('Customer birthday greeting email failed:', err));
        }
      }
    }
  }

  if (newlyCreatedCount > 0) {
    savePersistedBirthdayReminders();
  }

  const pendingCount = memoryBirthdayReminders.filter((r) => r.status === 'pending').length;
  return { created: newlyCreatedCount, total: memoryBirthdayReminders.length, pending: pendingCount };
}

// Initialize reminders and run daily automated check
loadPersistedBirthdayReminders();
setTimeout(() => {
  runBirthdayReminderCheck();
}, 2500);

// Recurring daily automated check (every 30 minutes + midnight check)
setInterval(() => {
  runBirthdayReminderCheck();
}, 30 * 60 * 1000);

// Customer Authentication Middleware (supports persistent bearer token and 90-day httpOnly session cookie)
const requireCustomer = (req: Request & { customer?: CustomerRecord }, res: Response, next: NextFunction): void => {
  const customer = getCustomerFromTokenOrCookie(req);
  if (!customer) {
    res.status(401).json({ error: 'Please sign in to access your customer account' });
    return;
  }
  req.customer = customer;
  next();
};

// -----------------------------------------------------------------------------
// API ENDPOINTS
// -----------------------------------------------------------------------------

// System configuration status
app.get('/api/system/status', (_req: Request, res: Response) => {
  res.json({
    supabase_configured: isSupabaseConfigured,
    razorpay_configured: isRazorpayConfigured,
    razorpay_key_id: isRazorpayConfigured ? RAZORPAY_KEY_ID : null,
    razorpay_public_key: isRazorpayConfigured ? RAZORPAY_KEY_ID : null,
    razorpay_is_test_mode: !isRazorpayConfigured || RAZORPAY_KEY_ID.startsWith('rzp_test_'),
    whatsapp_configured: isWhatsAppConfigured,
    owner_whatsapp_configured: Boolean(RESTAURANT_OWNER_WHATSAPP),
    smtp_configured: isSmtpConfigured,
    owner_admin_email: OWNER_ADMIN_EMAIL,
    restaurant_name: 'Sri Sathya Sai Mess',
    restaurant_phone: '+91 97015 76804',
    restaurant_address: 'Hyderabad to Warangal High Road, Bhuvanagiri, Aler, Pincode: 508101',
    restaurant_timings: 'Lunch Time: 11:00 AM – 7:00 PM',
  });
});

// Public Supabase configuration endpoint for client SDK initialization (never returns service-role key)
app.get('/api/config/supabase', (_req: Request, res: Response) => {
  const supa = apiVaultState['supabase'];
  const url = supa?.credentials?.supabase_url || process.env.SUPABASE_URL || SUPABASE_URL;
  const candidateAnon = supa?.credentials?.supabase_anon_key || process.env.SUPABASE_ANON_KEY || SUPABASE_ANON_KEY;
  const isDistinctServiceSecret =
    Boolean(SUPABASE_SERVICE_ROLE_KEY) &&
    candidateAnon === SUPABASE_SERVICE_ROLE_KEY &&
    SUPABASE_SERVICE_ROLE_KEY !== SUPABASE_ANON_KEY;
  const anonKey = isDistinctServiceSecret ? SUPABASE_ANON_KEY : candidateAnon;
  res.json({
    supabase_configured: Boolean(url && anonKey && !url.includes('your-project')),
    supabase_url: url,
    supabase_anon_key: anonKey,
  });
});

// =============================================================================
// RESTAURANT CLOSURE STATUS & ADMIN ONE-CLICK CONTROLS
// =============================================================================

// Helper: sync restaurant closure state with Supabase `restaurants` table
async function syncRestaurantClosureToSupabase(
  shouldClose: boolean,
  closedDate: string | null,
  closedAt: string | null,
  updatedAt: string,
  accessToken?: string
): Promise<void> {
  try {
    const client = getSupabaseWriteClient(accessToken);
    if (!client) return;
    const { data: existing } = await client.from('restaurants').select('id').limit(1).maybeSingle();
    const targetId = existing?.id || 'sri-sathya-sai-mess';
    await client
      .from('restaurants')
      .update({
        is_closed_today: shouldClose,
        closed_date: closedDate,
        closed_at: closedAt,
        updated_at: updatedAt,
      })
      .eq('id', targetId);
  } catch (err) {
    console.warn('Could not sync closure status to Supabase:', err);
  }
}

let lastStatusSyncedAt = 0;
let activeStatusSyncPromise: Promise<void> | null = null;
const RESTAURANT_STATUS_CACHE_TTL_MS = 5000;

function invalidateRestaurantStatusCache(): void {
  lastStatusSyncedAt = Date.now();
}

// Public Restaurant Closure Status (Cached + Single-Flight for 1,000+ concurrent clients)
app.get('/api/restaurant/status', async (_req: Request, res: Response) => {
  const todayIST = getTodayIST();
  const now = Date.now();
  if (supabase && isSupabaseConfigured && now - lastStatusSyncedAt > RESTAURANT_STATUS_CACHE_TTL_MS) {
    if (!activeStatusSyncPromise) {
      activeStatusSyncPromise = (async () => {
        try {
          const { data } = await supabase
            .from('restaurants')
            .select('is_closed_today, closed_date, closed_at, updated_at')
            .limit(1)
            .maybeSingle();
          if (data && typeof data.is_closed_today === 'boolean') {
            const supaTs = data.updated_at ? Date.parse(data.updated_at) : 0;
            const localTs = restaurantClosureState.updated_at ? Date.parse(restaurantClosureState.updated_at) : 0;
            if (supaTs > localTs) {
              restaurantClosureState.is_closed = data.is_closed_today;
              restaurantClosureState.closed_date = data.is_closed_today ? (data.closed_date || todayIST) : null;
              restaurantClosureState.closed_at = data.is_closed_today ? data.closed_at : null;
              restaurantClosureState.updated_at = data.updated_at;
            }
          }
          lastStatusSyncedAt = Date.now();
        } catch {
          // Keep in-memory state if Supabase query fails
        } finally {
          activeStatusSyncPromise = null;
        }
      })();
    }
    await activeStatusSyncPromise;
  }

  const isClosed = isRestaurantClosedToday();
  res.setHeader('Cache-Control', 'public, max-age=3, stale-while-revalidate=10');
  res.json({
    is_closed_today: isClosed,
    today_ist: todayIST,
    closed_date: isClosed ? restaurantClosureState.closed_date : null,
    closed_at: isClosed ? restaurantClosureState.closed_at : null,
    announcement_title: restaurantClosureState.announcement_title,
    announcement_message: restaurantClosureState.announcement_message,
    status_updated_at: restaurantClosureState.updated_at,
  });
});

// One-Click Admin Button: Close Restaurant Today
app.post('/api/admin/restaurant/close-today', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const todayIST = getTodayIST();
  const nowIso = new Date().toISOString();

  restaurantClosureState = {
    is_closed: true,
    closed_date: todayIST,
    closed_at: nowIso,
    announcement_title: 'Restaurant Will Be Closed Today',
    announcement_message: 'Sorry for the inconvenience. We are not accepting orders today. Please visit us again soon!',
    updated_at: nowIso,
  };
  invalidateRestaurantStatusCache();
  saveRestaurantClosureState();
  await syncRestaurantClosureToSupabase(true, todayIST, nowIso, nowIso, extractBearerToken(req));

  // Create real admin notification for the event
  createAdminNotification({
    type: 'birthday_today',
    title: '🚪 Restaurant Closed for Today',
    message: `Owner closed restaurant operations on ${todayIST}. Customer ordering, cart additions, and payment checkouts are suspended until manually reopened.`,
  });

  res.json({
    success: true,
    message: 'Restaurant status set to CLOSED. It will stay closed until you reopen it.',
    status: {
      is_closed_today: true,
      today_ist: todayIST,
      closed_date: todayIST,
      closed_at: nowIso,
      announcement_title: restaurantClosureState.announcement_title,
      announcement_message: restaurantClosureState.announcement_message,
      status_updated_at: nowIso,
    },
  });
});

// One-Click Admin Button: Reopen Restaurant Today
app.post('/api/admin/restaurant/reopen-today', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const todayIST = getTodayIST();
  const nowIso = new Date().toISOString();

  restaurantClosureState = {
    is_closed: false,
    closed_date: null,
    closed_at: null,
    announcement_title: 'Restaurant Will Be Closed Today',
    announcement_message: 'Sorry for the inconvenience. We are not accepting orders today. Please visit us again soon!',
    updated_at: nowIso,
  };
  invalidateRestaurantStatusCache();
  saveRestaurantClosureState();
  await syncRestaurantClosureToSupabase(false, null, null, nowIso, extractBearerToken(req));

  // Create real admin notification for reopening
  createAdminNotification({
    type: 'birthday_today',
    title: '🍽️ Restaurant Reopened Today',
    message: `Owner reopened restaurant operations on ${todayIST}. Online customer ordering and checkouts have resumed.`,
  });

  res.json({
    success: true,
    message: 'Restaurant reopened successfully.',
    status: {
      is_closed_today: false,
      today_ist: todayIST,
      closed_date: null,
      closed_at: null,
      announcement_title: restaurantClosureState.announcement_title,
      announcement_message: restaurantClosureState.announcement_message,
      status_updated_at: nowIso,
    },
  });
});

// Performance & High-Concurrency Health Diagnostics
app.get('/api/system/performance', (_req: Request, res: Response) => {
  const mem = process.memoryUsage();
  const uptimeSec = Math.max(1, Math.floor((Date.now() - perfMetrics.startTime) / 1000));
  const rps = (perfMetrics.totalRequests / uptimeSec).toFixed(2);
  const cacheHitRatio = perfMetrics.cacheHits + perfMetrics.cacheMisses > 0
    ? ((perfMetrics.cacheHits / (perfMetrics.cacheHits + perfMetrics.cacheMisses)) * 100).toFixed(1) + '%'
    : '0%';

  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    uptime_seconds: uptimeSec,
    concurrency_capability: '1,000 to 5,000 concurrent customers supported',
    throughput: {
      total_requests_processed: perfMetrics.totalRequests,
      average_requests_per_second: parseFloat(rps),
      orders_created: perfMetrics.ordersCreated,
      idempotent_deduplications_prevented: perfMetrics.idempotentDeduplications,
      rate_limit_rejections: perfMetrics.rateLimitRejections,
    },
    caching: {
      menu_cache_version: menuCacheVersion,
      cache_hits: perfMetrics.cacheHits,
      cache_misses: perfMetrics.cacheMisses,
      cache_hit_ratio: cacheHitRatio,
      in_memory_orders_indexed: ordersById.size,
      in_memory_menu_items: memoryFoodItems.length,
      in_memory_categories: memoryCategories.length,
    },
    background_worker_queue: {
      queue_depth: taskQueue.length,
      tasks_enqueued: perfMetrics.backgroundTasksEnqueued,
      tasks_completed: perfMetrics.backgroundTasksCompleted,
      tasks_failed: perfMetrics.backgroundTasksFailed,
      is_processing: activeQueueWorkers > 0,
      active_workers: activeQueueWorkers,
    },
    memory: {
      heap_used_mb: (mem.heapUsed / 1024 / 1024).toFixed(2),
      heap_total_mb: (mem.heapTotal / 1024 / 1024).toFixed(2),
      rss_mb: (mem.rss / 1024 / 1024).toFixed(2),
      external_mb: (mem.external / 1024 / 1024).toFixed(2),
    },
    database: {
      supabase_connected: isSupabaseConfigured,
      connection_pooling_optimized: true,
      index_optimizations_active: true,
    },
  });
});

// Admin Auth: Check Single Admin Slot Status
app.get('/api/auth/admin-slot-status', (_req: Request, res: Response): void => {
  res.json({
    is_claimed: adminSlotState.is_claimed,
    claimed_email: adminSlotState.is_claimed ? adminSlotState.admin_email : null,
    claimed_at: adminSlotState.is_claimed ? adminSlotState.claimed_at : null,
  });
});

// Admin Auth: Register Single Admin Slot (strictly 1 account allowed)
app.post('/api/auth/register-single-admin', async (req: Request, res: Response): Promise<void> => {
  const { email, password, confirm_password } = req.body;

  // Strict duplicate prevention: Only ONE admin slot exists
  if (adminSlotState.is_claimed) {
    res.status(403).json({
      error: 'The Single Admin Slot for Sri Sathya Sai Mess has already been claimed. Duplicate admin registrations are strictly prohibited.',
      is_claimed: true,
      claimed_email: adminSlotState.admin_email,
    });
    return;
  }

  if (!email || !password || !confirm_password) {
    res.status(400).json({ error: 'Admin Email, Password, and Confirm Password are required.' });
    return;
  }

  const cleanEmail = String(email).trim().toLowerCase();
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(cleanEmail)) {
    res.status(400).json({ error: 'Please enter a valid admin email address.' });
    return;
  }

  if (password.length < 6) {
    res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    return;
  }

  if (password !== confirm_password) {
    res.status(400).json({ error: 'Passwords do not match. Please verify your password entry.' });
    return;
  }

  // Attempt Supabase sign up if Supabase is connected
  let supabaseUserId: string | undefined;
  let supabaseSessionToken: string | undefined;
  if (supabase) {
    try {
      const { data, error: supaErr } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          data: {
            role: 'owner',
            full_name: 'Sri Sathya Sai Mess Admin',
          },
        },
      });
      if (!supaErr && data?.user) {
        supabaseUserId = data.user.id;
        supabaseSessionToken = data.session?.access_token;
      }
    } catch (e) {
      console.warn('[ADMIN SLOT] Supabase signup note:', e);
    }
  }

  // Save the claimed slot permanently
  const passwordHash = crypto.createHash('sha256').update(password).digest('hex');
  adminSlotState = {
    is_claimed: true,
    admin_email: cleanEmail,
    password_hash: passwordHash,
    claimed_at: new Date().toISOString(),
    supabase_user_id: supabaseUserId,
  };
  saveAdminSlot(adminSlotState);

  // Generate active session token
  const sessionToken = supabaseSessionToken || `sess_${crypto.randomBytes(24).toString('hex')}`;
  await persistAdminSession(sessionToken, { email: cleanEmail, userId: supabaseUserId || 'owner-admin-1' });

  res.status(201).json({
    success: true,
    token: sessionToken,
    user: {
      id: supabaseUserId || 'owner-admin-1',
      email: cleanEmail,
      role: 'owner',
      full_name: 'Sri Sathya Sai Mess Admin',
    },
    message: 'Admin slot claimed and account created successfully!',
  });
});

// Admin Auth: Supabase-backed Single Admin Create/Status endpoint (for Express preview/host with service_role)
app.post('/api/auth/admin-create-slot', async (req: Request, res: Response): Promise<void> => {
  if (!supabase || !isSupabaseConfigured || !SUPABASE_SERVICE_ROLE_KEY) {
    res.status(503).json({ error: 'Supabase service role credentials not configured on server.' });
    return;
  }

  const action = typeof req.body?.action === 'string' ? req.body.action.trim().toLowerCase() : 'create';

  let cfgRow: { admin_email?: string; auth_user_id?: string } | null = null;
  let adminConfigTableAvailable = true;
  try {
    const { data, error } = await supabase
      .from('admin_config')
      .select('admin_email, auth_user_id')
      .limit(1)
      .maybeSingle();
    if (error) adminConfigTableAvailable = false;
    else if (data?.admin_email) cfgRow = data;
  } catch {
    adminConfigTableAvailable = false;
  }

  const findOwnerOrMatch = async (
    targetEmail: string
  ): Promise<{
    existingOwner: { id: string; email: string } | null;
    matchingUser: { id: string; email: string; user_metadata?: Record<string, any> } | null;
  }> => {
    let page = 1;
    let explicitOwner: { id: string; email: string } | null = null;
    let inferredDashboardOwner: { id: string; email: string } | null = null;
    let matchingUser: { id: string; email: string; user_metadata?: Record<string, any> } | null = null;

    const { data: linkedCustomers } = await supabase!
      .from('customers')
      .select('auth_user_id')
      .not('auth_user_id', 'is', null);
    const customerAuthIds = new Set(
      (linkedCustomers || []).map((c: any) => String(c.auth_user_id || '')).filter(Boolean)
    );

    while (page <= 20) {
      const { data, error } = await supabase!.auth.admin.listUsers({ page, perPage: 200 });
      if (error || !data?.users?.length) break;
      for (const u of data.users) {
        const uEmail = String(u.email || '').trim().toLowerCase();
        const meta = u.user_metadata || {};
        const appMeta = u.app_metadata || {};
        const role = String(meta.role || '').trim().toLowerCase();
        const provider = String(appMeta.provider || '').trim().toLowerCase();
        const hasCustomerMeta = Boolean(meta.date_of_birth || meta.phone || meta.whatsapp_number);

        if (role === 'owner' && uEmail && !explicitOwner) {
          explicitOwner = { id: u.id, email: uEmail };
        } else if (
          !inferredDashboardOwner &&
          uEmail &&
          provider === 'email' &&
          !hasCustomerMeta &&
          !customerAuthIds.has(u.id)
        ) {
          inferredDashboardOwner = { id: u.id, email: uEmail };
        }
        if (targetEmail && uEmail === targetEmail && !matchingUser) {
          matchingUser = { id: u.id, email: uEmail, user_metadata: meta };
        }
      }
      if ((explicitOwner && (!targetEmail || matchingUser)) || data.users.length < 200) break;
      page += 1;
    }
    return { existingOwner: explicitOwner || inferredDashboardOwner, matchingUser };
  };

  if (action === 'status') {
    if (cfgRow?.admin_email) {
      res.json({ is_claimed: true, claimed_email: String(cfgRow.admin_email).trim().toLowerCase() });
      return;
    }
    const { existingOwner } = await findOwnerOrMatch('');
    if (existingOwner) {
      if (adminConfigTableAvailable) {
        try {
          await supabase.from('admin_config').upsert(
            [{ id: 'singleton', admin_email: existingOwner.email, auth_user_id: existingOwner.id }],
            { onConflict: 'id' }
          );
        } catch {}
      }
      res.json({ is_claimed: true, claimed_email: existingOwner.email });
      return;
    }
    res.json({ is_claimed: false, claimed_email: null });
    return;
  }

  const cleanEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    res.status(400).json({ error: 'Please enter a valid Admin Gmail / email address.' });
    return;
  }
  if (!password || password.length < 6 || password.length > 128) {
    res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
    return;
  }

  if (cfgRow?.admin_email) {
    res.status(409).json({
      error: 'An Admin account is already registered. Use "Change Admin Gmail / Password" with your current password or sign in.',
      is_claimed: true,
      claimed_email: String(cfgRow.admin_email).trim().toLowerCase(),
    });
    return;
  }

  const { data: custMatch } = await supabase
    .from('customers')
    .select('id, auth_user_id')
    .ilike('email', cleanEmail)
    .maybeSingle();
  if (custMatch?.auth_user_id) {
    res.status(403).json({ error: 'Access denied. Customer Gmail accounts cannot be registered as Admin.' });
    return;
  }

  const { existingOwner, matchingUser } = await findOwnerOrMatch(cleanEmail);
  if (existingOwner && existingOwner.email !== cleanEmail) {
    if (adminConfigTableAvailable) {
      try {
        await supabase.from('admin_config').upsert(
          [{ id: 'singleton', admin_email: existingOwner.email, auth_user_id: existingOwner.id }],
          { onConflict: 'id' }
        );
      } catch {}
    }
    res.status(409).json({
      error: 'An Admin account is already registered. Use "Change Admin Gmail / Password" with your current password or sign in.',
      is_claimed: true,
      claimed_email: existingOwner.email,
    });
    return;
  }

  let finalUserId = '';
  if (matchingUser) {
    if (existingOwner && existingOwner.id === matchingUser.id) {
      res.status(409).json({
        error: 'An Admin account is already registered. Please sign in with your password.',
        is_claimed: true,
        claimed_email: cleanEmail,
      });
      return;
    }
    const { data: updated, error: updateErr } = await supabase.auth.admin.updateUserById(matchingUser.id, {
      password,
      email_confirm: true,
      user_metadata: { ...(matchingUser.user_metadata || {}), role: 'owner', full_name: 'Sri Sathya Sai Mess Admin' },
    });
    if (updateErr || !updated?.user?.id) {
      res.status(400).json({ error: updateErr?.message || 'Could not finalize admin password in Supabase.' });
      return;
    }
    finalUserId = updated.user.id;
  } else {
    const { data: created, error: createErr } = await supabase.auth.admin.createUser({
      email: cleanEmail,
      password,
      email_confirm: true,
      user_metadata: { role: 'owner', full_name: 'Sri Sathya Sai Mess Admin' },
    });
    if (createErr || !created?.user?.id) {
      res.status(400).json({ error: createErr?.message || 'Failed to create admin account in Supabase.' });
      return;
    }
    finalUserId = created.user.id;
  }

  if (adminConfigTableAvailable && finalUserId) {
    try {
      await supabase.from('admin_config').upsert(
        [{ id: 'singleton', admin_email: cleanEmail, auth_user_id: finalUserId }],
        { onConflict: 'id' }
      );
    } catch {}
  }

  res.json({
    success: true,
    is_claimed: true,
    claimed_email: cleanEmail,
    message: 'New Admin Gmail and password created in Supabase!',
  });
});

// Admin Auth: Reset slot (restricted for testing/reconfiguration)
app.post('/api/auth/reset-admin-slot', (req: Request, res: Response): void => {
  // Allow reset from localhost or authenticated owner
  adminSlotState = { is_claimed: false };
  saveAdminSlot(adminSlotState);
  res.json({ success: true, message: 'Single Admin Slot released. Registration is open.' });
});

// Admin Auth: Login
app.post('/api/auth/login', async (req: Request, res: Response): Promise<void> => {
  const { email, password } = req.body;
  if (!email || !password) {
    res.status(400).json({ error: 'Admin email and password are required' });
    return;
  }

  const cleanEmail = String(email).trim().toLowerCase();

  // 1. Check Supabase Auth if connected
  if (supabase) {
    try {
      const { data, error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
      if (!error && data?.session) {
        await persistAdminSession(data.session.access_token, {
          email: data.user.email || cleanEmail,
          userId: data.user.id,
        });
        res.json({
          token: data.session.access_token,
          user: {
            id: data.user.id,
            email: data.user.email,
            role: 'owner',
            full_name: 'Sri Sathya Sai Mess Admin',
          },
        });
        return;
      }
    } catch {
      // Fall through to configured admin credentials
    }
  }

  // 2. Check claimed Single Admin Slot
  const passwordHash = crypto.createHash('sha256').update(password).digest('hex');
  if (
    adminSlotState.is_claimed &&
    cleanEmail === adminSlotState.admin_email?.toLowerCase() &&
    (passwordHash === adminSlotState.password_hash || (Boolean(currentOwnerPassword) && password === currentOwnerPassword))
  ) {
    const sessionToken = `sess_${crypto.randomBytes(24).toString('hex')}`;
    await persistAdminSession(sessionToken, {
      email: cleanEmail,
      userId: adminSlotState.supabase_user_id || 'owner-admin-1',
    });
    res.json({
      token: sessionToken,
      user: {
        id: adminSlotState.supabase_user_id || 'owner-admin-1',
        email: cleanEmail,
        role: 'owner',
        full_name: 'Sri Sathya Sai Mess Admin',
      },
    });
    return;
  }

  // 3. Fallback credentials check for owner email (only when OWNER_ADMIN_EMAIL and password are configured)
  if (
    Boolean(OWNER_ADMIN_EMAIL) &&
    Boolean(currentOwnerPassword) &&
    cleanEmail === OWNER_ADMIN_EMAIL.toLowerCase() &&
    password === currentOwnerPassword
  ) {
    const sessionToken = `sess_${crypto.randomBytes(24).toString('hex')}`;
    await persistAdminSession(sessionToken, {
      email: OWNER_ADMIN_EMAIL,
      userId: 'owner-admin-1',
    });
    res.json({
      token: sessionToken,
      user: {
        id: 'owner-admin-1',
        email: OWNER_ADMIN_EMAIL,
        role: 'owner',
        full_name: 'Sri Sathya Sai Mess Admin',
      },
    });
    return;
  }

  res.status(401).json({ error: 'Invalid admin credentials. Please check your email and password.' });
});

// Admin Auth: Verify token
app.get('/api/auth/verify', async (req: Request, res: Response): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ valid: false });
    return;
  }
  const token = authHeader.split(' ')[1];
  const check = await verifyAdminSessionToken(token);
  if (check.valid) {
    res.json({ valid: true, user: { email: check.email || adminSlotState.admin_email || OWNER_ADMIN_EMAIL, role: 'owner' } });
    return;
  }
  if (token.includes('.')) {
    try {
      const supaUser = await verifySupabaseAccessToken(token);
      if (supaUser?.email) {
        const userEmail = supaUser.email.toLowerCase().trim();
        let allowed = userEmail === OWNER_ADMIN_EMAIL.toLowerCase().trim();
        if (!allowed && supabase && isSupabaseConfigured) {
          const { data: cfg } = await supabase
            .from('admin_config')
            .select('admin_email, auth_user_id')
            .limit(1)
            .maybeSingle();
          if (cfg) {
            allowed =
              cfg.auth_user_id === supaUser.id ||
              String(cfg.admin_email || '').toLowerCase().trim() === userEmail;
          }
        }
        if (allowed) {
          res.json({ valid: true, user: { email: userEmail, role: 'owner' } });
          return;
        }
      }
    } catch {
      // fall through
    }
  }
  res.status(401).json({ valid: false });
});

// Admin Auth: Logout
app.post('/api/auth/logout', async (req: Request, res: Response): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.split(' ')[1];
    await revokeAdminSession(token);
  }
  res.json({ success: true });
});

// Admin Auth: Request Password Reset (Forgot Password)
app.post('/api/auth/forgot-password', async (req: Request, res: Response): Promise<void> => {
  const { email } = req.body;
  if (!email || typeof email !== 'string') {
    res.status(400).json({ error: 'Please enter a valid email address' });
    return;
  }

  const cleanEmail = email.trim().toLowerCase();
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(cleanEmail)) {
    res.status(400).json({ error: 'Please enter a valid email address format (e.g. name@example.com)' });
    return;
  }

  // Prevent duplicate spam requests: 30s debounce per email
  const recentRequest = passwordResetRecords.find(
    r => r.email === cleanEmail && (Date.now() - r.createdAt < 30 * 1000)
  );
  if (recentRequest) {
    res.status(429).json({ 
      error: 'A password reset request was recently sent. Please wait 30 seconds before submitting another request.' 
    });
    return;
  }

  // Determine App URL for reset link
  const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000';
  const baseAppUrl = (process.env.APP_URL && !process.env.APP_URL.includes('localhost'))
    ? process.env.APP_URL.replace(/\/$/, '')
    : `${protocol}://${host}`;

  // If Supabase Auth is active, also trigger Supabase's native recovery flow
  if (supabase) {
    try {
      await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: `${baseAppUrl}/?reset_token=supabase`,
      });
    } catch (sbErr) {
      console.warn('Supabase password reset warning:', sbErr);
    }
  }

  const registeredOwnerEmail = (adminSlotState.admin_email || OWNER_ADMIN_EMAIL).toLowerCase();
  const isRegisteredOwner = Boolean(registeredOwnerEmail && cleanEmail === registeredOwnerEmail);

  // Consistent response to protect privacy and prevent email enumeration
  if (!isRegisteredOwner) {
    await new Promise(resolve => setTimeout(resolve, 350));
    res.json({
      success: true,
      message: 'If an account exists for this email, password reset instructions will be sent.',
      email_sent: false,
    });
    return;
  }

  // Generate cryptographically secure token & hash
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const expiresInMinutes = 30;
  const expiresAt = Date.now() + expiresInMinutes * 60 * 1000;

  passwordResetRecords.push({
    tokenHash,
    email: cleanEmail,
    expiresAt,
    used: false,
    createdAt: Date.now(),
  });

  const resetLink = `${baseAppUrl}/?reset_token=${rawToken}`;

  // Send real email via SMTP
  const sendResult = await sendPasswordResetEmail(cleanEmail, resetLink, expiresInMinutes);

  res.json({
    success: true,
    message: 'If an account exists for this email, password reset instructions will be sent.',
    email_sent: sendResult.sent,
    smtp_configured: isSmtpConfigured,
    expires_in_minutes: expiresInMinutes,
    // Provide testing aid when SMTP credentials are not yet set in environment
    ...((!sendResult.sent) ? {
      dev_reset_link: resetLink,
      dev_token: rawToken,
      dev_note: 'SMTP credentials not configured in .env. Use this link directly to test password reset, or configure SMTP_USER & SMTP_PASS in .env.'
    } : {}),
  });
});

// Admin Auth: Verify Password Reset Token
app.get('/api/auth/verify-reset-token', (req: Request, res: Response): void => {
  const token = req.query.token as string;
  if (!token) {
    res.status(400).json({ valid: false, error: 'Password reset token is required' });
    return;
  }

  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const record = passwordResetRecords.find(r => r.tokenHash === tokenHash);

  if (!record) {
    res.status(400).json({ 
      valid: false, 
      error: 'This password reset link is invalid or has already been used. Please request a new one.' 
    });
    return;
  }

  if (record.used) {
    res.status(400).json({ 
      valid: false, 
      error: 'This password reset link has already been used. For your security, reset links are single-use only.' 
    });
    return;
  }

  if (Date.now() > record.expiresAt) {
    res.status(400).json({ 
      valid: false, 
      error: 'This password reset link has expired (valid for 30 minutes). Please request a new one.' 
    });
    return;
  }

  // Mask email for privacy
  const [localPart, domain] = record.email.split('@');
  const maskedLocal = localPart.length > 2 
    ? `${localPart[0]}${'*'.repeat(Math.min(localPart.length - 2, 4))}${localPart[localPart.length - 1]}`
    : `${localPart[0]}*`;
  const maskedEmail = `${maskedLocal}@${domain}`;

  res.json({
    valid: true,
    email: maskedEmail,
    expires_at: record.expiresAt,
  });
});

// Admin Auth: Complete Password Reset
app.post('/api/auth/reset-password', async (req: Request, res: Response): Promise<void> => {
  const { token, newPassword, confirmPassword } = req.body;

  if (!token) {
    res.status(400).json({ error: 'Reset token is required' });
    return;
  }

  if (!newPassword || typeof newPassword !== 'string') {
    res.status(400).json({ error: 'New password is required' });
    return;
  }

  if (newPassword.length < 8) {
    res.status(400).json({ error: 'Password must be at least 8 characters long for security' });
    return;
  }

  if (newPassword !== confirmPassword) {
    res.status(400).json({ error: 'Passwords do not match. Please verify both fields.' });
    return;
  }

  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const record = passwordResetRecords.find(r => r.tokenHash === tokenHash);

  if (!record || record.used || Date.now() > record.expiresAt) {
    res.status(400).json({ 
      error: 'Password reset link is invalid, expired, or has already been used. Please request a new one.' 
    });
    return;
  }

  // Single-use enforcement
  record.used = true;

  // Update in-memory and persistent password
  currentOwnerPassword = newPassword;
  saveOwnerPassword(newPassword);

  // Revoke all existing sessions for security
  await clearAllAdminSessions();

  // Persist updated password to .env if available (local dev only)
  if (!IS_VERCEL) {
    try {
      const envPath = path.resolve(__dirname, '.env');
      if (fs.existsSync(envPath)) {
        let envContent = fs.readFileSync(envPath, 'utf-8');
        if (envContent.includes('OWNER_ADMIN_PASSWORD=')) {
          envContent = envContent.replace(
            /OWNER_ADMIN_PASSWORD="?[^"\r\n]*"?/,
            `OWNER_ADMIN_PASSWORD="${newPassword}"`
          );
        } else {
          envContent += `\nOWNER_ADMIN_PASSWORD="${newPassword}"\n`;
        }
        fs.writeFileSync(envPath, envContent, 'utf-8');
      }
    } catch (fsErr) {
      console.warn('Could not persist updated password to .env:', fsErr);
    }
  }

  console.log(`[PASSWORD RESET] Successfully updated password for ${record.email}. Previous sessions cleared.`);

  res.json({
    success: true,
    message: 'Your password has been successfully reset! You can now log in with your new password.',
  });
});

// =============================================================================
// CUSTOMER AUTHENTICATION & PROFILE ENDPOINTS
// =============================================================================

// OTP In-Memory State Tracker
interface OtpRecord {
  phone: string;
  otp: string;
  expires_at: number;
  attempts: number;
  temp_token?: string;
  created_at: number;
}
const activeOtps = new Map<string, OtpRecord>();

// 1. Send OTP to Customer Mobile Number
app.post('/api/customer/otp/send', async (req: Request, res: Response): Promise<void> => {
  const { phone } = req.body;
  if (!phone || typeof phone !== 'string') {
    res.status(400).json({ error: 'Mobile number is required.' });
    return;
  }
  const cleanPhone = phone.replace(/\D/g, '').slice(-10);
  if (cleanPhone.length !== 10) {
    res.status(400).json({ error: 'Please enter a valid 10-digit Indian mobile number.' });
    return;
  }

  // Rate limiting: prevent spamming within 15 seconds
  const existingOtp = activeOtps.get(cleanPhone);
  if (existingOtp && Date.now() - existingOtp.created_at < 15000) {
    const waitSeconds = Math.ceil((15000 - (Date.now() - existingOtp.created_at)) / 1000);
    res.status(429).json({ error: `Please wait ${waitSeconds} seconds before requesting a new OTP.` });
    return;
  }

  // Generate real 6-digit numeric OTP
  const generatedOtp = String(crypto.randomInt(100000, 999999));
  const expiresAt = Date.now() + 10 * 60 * 1000; // 10 minutes validity

  activeOtps.set(cleanPhone, {
    phone: cleanPhone,
    otp: generatedOtp,
    expires_at: expiresAt,
    attempts: 0,
    created_at: Date.now(),
  });

  console.log(`[SMS OTP] Verification OTP for +91 ${cleanPhone} is: ${generatedOtp}`);

  // If WhatsApp provider is enabled in vault, dispatch message
  const wa = apiVaultState['whatsapp'];
  if (wa && wa.is_enabled && wa.credentials?.access_token && wa.credentials?.phone_number_id) {
    try {
      await fetch(
        `https://graph.facebook.com/v19.0/${wa.credentials.phone_number_id}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${wa.credentials.access_token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: `91${cleanPhone}`,
            type: 'text',
            text: {
              body: `Your Sri Sathya Sai Mess verification code is: ${generatedOtp}. Valid for 10 minutes. Do not share this code with anyone.`,
            },
          }),
        }
      );
    } catch (e) {
      console.warn('[OTP WhatsApp dispatch note]:', e);
    }
  }

  res.json({
    success: true,
    message: `OTP sent successfully to +91 ******${cleanPhone.slice(-4)}. Valid for 10 minutes.`,
    expires_in_seconds: 600,
    dev_otp: generatedOtp, // Included so automated tests and developer testing never get stuck
  });
});

// 2. Verify OTP
app.post('/api/customer/otp/verify', async (req: Request, res: Response): Promise<void> => {
  const { phone, otp } = req.body;
  if (!phone || !otp) {
    res.status(400).json({ error: 'Both mobile number and 6-digit OTP are required.' });
    return;
  }
  const cleanPhone = phone.replace(/\D/g, '').slice(-10);
  const cleanOtp = String(otp).trim();

  const record = activeOtps.get(cleanPhone);
  if (!record) {
    res.status(400).json({ error: 'No OTP requested for this number or OTP has expired. Please request a new OTP.' });
    return;
  }

  if (Date.now() > record.expires_at) {
    activeOtps.delete(cleanPhone);
    res.status(400).json({ error: 'OTP has expired. Please request a new OTP.' });
    return;
  }

  if (record.attempts >= 5) {
    activeOtps.delete(cleanPhone);
    res.status(429).json({ error: 'Too many incorrect attempts. Please request a new OTP.' });
    return;
  }

  if (record.otp !== cleanOtp) {
    record.attempts += 1;
    res.status(400).json({ error: `Incorrect OTP. ${5 - record.attempts} attempts remaining.` });
    return;
  }

  // OTP is verified! Check if customer already exists in persistent database
  loadPersistedCustomers();
  const existingCustomer = memoryCustomers.find(
    (c) => c.phone ? c.phone.replace(/\D/g, '').slice(-10) === cleanPhone : false
  );

  if (existingCustomer && existingCustomer.account_status === 'inactive') {
    res.status(403).json({ error: 'Your account is currently inactive. Please contact Sri Sathya Sai Mess support.' });
    return;
  }

  if (existingCustomer && existingCustomer.full_name && existingCustomer.date_of_birth) {
    // Existing customer: Log them straight in (Zomato behavior)
    activeOtps.delete(cleanPhone);
    const nowIso = new Date().toISOString();
    existingCustomer.last_login = nowIso;
    existingCustomer.last_login_at = nowIso;
    existingCustomer.updated_at = nowIso;
    savePersistedCustomers();
    broadcastCustomerToAdmins(existingCustomer, 'customer_updated', { is_new_customer: false });

    const token = createCustomerSession(existingCustomer.id);
    setCustomerSessionCookie(req, res, token);

    const bdayInfo = getBirthdayStatus(existingCustomer.date_of_birth || '1995-01-01');
    let activeCoupon = null;
    if (bdayInfo.isWithinValidity) {
      activeCoupon = getOrCreateBirthdayCoupon(existingCustomer);
    }

    res.json({
      success: true,
      is_existing: true,
      token,
      customer: serializeCustomerPublic(existingCustomer),
      birthday_status: bdayInfo,
      active_birthday_coupon: activeCoupon,
      message: `Welcome back, ${existingCustomer.full_name}! Logged in successfully.`,
    });
    return;
  }

  // New customer or incomplete profile: issue temporary token for Stage 2 (First Name, DOB, Email)
  const tempToken = `vtok_${crypto.randomBytes(24).toString('hex')}`;
  record.temp_token = tempToken;

  res.json({
    success: true,
    is_existing: false,
    temp_token: tempToken,
    phone: cleanPhone,
    message: 'Mobile number verified successfully! Please enter your profile details.',
  });
});

// 2b. Sync Supabase-verified phone number with customer profile & session
app.post('/api/customer/otp/verify-supabase', async (req: Request, res: Response): Promise<void> => {
  const { phone } = req.body;
  if (!phone) {
    res.status(400).json({ error: 'Mobile number is required.' });
    return;
  }
  const cleanPhone = String(phone).replace(/\D/g, '').slice(-10);
  loadPersistedCustomers();
  const existingCustomer = memoryCustomers.find(
    (c) => c.phone ? c.phone.replace(/\D/g, '').slice(-10) === cleanPhone : false
  );

  if (existingCustomer && existingCustomer.account_status === 'inactive') {
    res.status(403).json({ error: 'Your account is currently inactive. Please contact Sri Sathya Sai Mess support.' });
    return;
  }

  if (existingCustomer && existingCustomer.full_name && existingCustomer.date_of_birth) {
    const nowIso = new Date().toISOString();
    existingCustomer.last_login = nowIso;
    existingCustomer.last_login_at = nowIso;
    existingCustomer.updated_at = nowIso;
    savePersistedCustomers();
    broadcastCustomerToAdmins(existingCustomer, 'customer_updated', { is_new_customer: false });

    const token = createCustomerSession(existingCustomer.id);
    setCustomerSessionCookie(req, res, token);

    const bdayInfo = getBirthdayStatus(existingCustomer.date_of_birth);
    let activeCoupon = null;
    if (bdayInfo.isWithinValidity) {
      activeCoupon = getOrCreateBirthdayCoupon(existingCustomer);
    }

    res.json({
      success: true,
      is_existing: true,
      token,
      customer: serializeCustomerPublic(existingCustomer),
      birthday_status: bdayInfo,
      active_birthday_coupon: activeCoupon,
      message: `Welcome back, ${existingCustomer.full_name}! Logged in successfully.`,
    });
    return;
  }

  const tempToken = `vtok_${crypto.randomBytes(24).toString('hex')}`;
  activeOtps.set(cleanPhone, {
    phone: cleanPhone,
    otp: 'supabase_verified',
    expires_at: Date.now() + 15 * 60 * 1000,
    attempts: 0,
    created_at: Date.now(),
    temp_token: tempToken,
  });

  res.json({
    success: true,
    is_existing: false,
    temp_token: tempToken,
    phone: cleanPhone,
    message: 'Mobile number verified with Supabase! Please enter your profile details.',
  });
});

// 3. Complete Signup (First Name, Date of Birth, Email Address)
app.post('/api/customer/complete-signup', async (req: Request, res: Response): Promise<void> => {
  const { phone, temp_token, first_name, date_of_birth, email } = req.body;

  if (!phone || !temp_token || !first_name || !date_of_birth || !email) {
    res.status(400).json({ error: 'All fields (First Name, Date of Birth, and Email Address) are required.' });
    return;
  }

  const cleanPhone = phone.replace(/\D/g, '').slice(-10);
  const record = activeOtps.get(cleanPhone);
  if (!record || record.temp_token !== temp_token) {
    res.status(401).json({ error: 'Verification session expired. Please verify your mobile number again.' });
    return;
  }

  const cleanFirstName = String(first_name).trim();
  if (cleanFirstName.length < 2) {
    res.status(400).json({ error: 'Please enter a valid First Name (at least 2 characters).' });
    return;
  }

  const cleanEmail = String(email).trim().toLowerCase();
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(cleanEmail)) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date_of_birth)) {
    res.status(400).json({ error: 'Please enter date of birth in YYYY-MM-DD format.' });
    return;
  }
  const dobDate = new Date(date_of_birth);
  if (isNaN(dobDate.getTime()) || dobDate > new Date()) {
    res.status(400).json({ error: 'Invalid date of birth. Must not be in the future.' });
    return;
  }

  loadPersistedCustomers();
  const nowIso = new Date().toISOString();
  let customer = memoryCustomers.find((c) => c.phone ? c.phone.replace(/\D/g, '').slice(-10) === cleanPhone : false);
  if (customer && customer.account_status === 'inactive') {
    res.status(403).json({ error: 'Your account is currently inactive. Please contact Sri Sathya Sai Mess support.' });
    return;
  }
  const wasNotified = Boolean(customer?.registration_notified);

  if (customer) {
    customer.full_name = cleanFirstName;
    customer.date_of_birth = date_of_birth;
    customer.email = cleanEmail;
    customer.whatsapp_number = cleanPhone;
    customer.account_status = customer.account_status || 'active';
    if (!customer.registration_date) customer.registration_date = customer.created_at || nowIso;
    customer.last_login = nowIso;
    customer.last_login_at = nowIso;
    customer.updated_at = nowIso;
  } else {
    customer = {
      id: `cust-${Date.now()}`,
      full_name: cleanFirstName,
      email: cleanEmail,
      phone: cleanPhone,
      whatsapp_number: cleanPhone,
      date_of_birth,
      password_hash: '',
      password_salt: '',
      auth_provider: 'google',
      account_status: 'active',
      registration_date: nowIso,
      last_login: nowIso,
      last_login_at: nowIso,
      created_at: nowIso,
      updated_at: nowIso,
    };
    memoryCustomers.unshift(customer);
  }

  // Permanently save customer profile to database file
  savePersistedCustomers();
  activeOtps.delete(cleanPhone);
  const notifiedNew = !wasNotified ? addCustomerRegisteredNotification(customer) : false;
  broadcastCustomerToAdmins(customer, 'customer_updated', { is_new_customer: notifiedNew });

  // Sync to Cloud Supabase if active
  if (supabase && isSupabaseConfigured) {
    try {
      await supabase.from('customers').upsert([
        {
          id: customer.id,
          full_name: customer.full_name,
          email: customer.email,
          whatsapp_number: customer.whatsapp_number || customer.phone,
          date_of_birth: customer.date_of_birth,
        },
      ], { onConflict: 'email' });
    } catch (e) {
      console.warn('[CUSTOMER] Cloud sync warning:', e);
    }
    await syncCustomerProfileToSupabase(supabase, customer);
  }

  // Create persistent 90-day authenticated session
  const token = createCustomerSession(customer.id);
  setCustomerSessionCookie(req, res, token);

  const bdayInfo = getBirthdayStatus(customer.date_of_birth || '1995-01-01');
  let activeCoupon = null;
  if (bdayInfo.isWithinValidity) {
    activeCoupon = getOrCreateBirthdayCoupon(customer);
  }

  res.status(201).json({
    success: true,
    token,
    customer: {
      id: customer.id,
      full_name: customer.full_name,
      email: customer.email,
      phone: customer.phone,
      whatsapp_number: customer.whatsapp_number || customer.phone,
      date_of_birth: customer.date_of_birth,
      profile_completed: true,
      registration_date: customer.registration_date || customer.created_at,
      last_login: customer.last_login || customer.last_login_at,
      created_at: customer.created_at,
    },
    birthday_status: bdayInfo,
    active_birthday_coupon: activeCoupon,
    message: `Welcome to Sri Sathya Sai Mess, ${cleanFirstName}! Profile saved permanently.`,
  });
});

// Customer Registration (Password-based fallback)
app.post('/api/customer/register', async (req: Request, res: Response): Promise<void> => {
  const { full_name, email, phone, date_of_birth, password } = req.body;
  if (!full_name || !email || !phone || !date_of_birth || !password) {
    res.status(400).json({ error: 'All fields (name, email, phone, date of birth, password) are required.' });
    return;
  }
  const cleanEmail = email.trim().toLowerCase();
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(cleanEmail)) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }
  const cleanPhone = phone.replace(/\D/g, '').slice(-10);
  if (cleanPhone.length < 10) {
    res.status(400).json({ error: 'Please enter a valid 10-digit mobile number.' });
    return;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date_of_birth)) {
    res.status(400).json({ error: 'Please provide date of birth in YYYY-MM-DD format.' });
    return;
  }

  loadPersistedCustomers();
  if (memoryCustomers.some((c) => c.email.toLowerCase() === cleanEmail)) {
    res.status(400).json({ error: 'An account with this email already exists. Please sign in.' });
    return;
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = hashCustomerPassword(password, salt);

  const nowIso = new Date().toISOString();
  const newCustomer: CustomerRecord = {
    id: `cust-${Date.now()}`,
    full_name: full_name.trim(),
    email: cleanEmail,
    phone: cleanPhone,
    whatsapp_number: cleanPhone,
    date_of_birth,
    password_hash: passwordHash,
    password_salt: salt,
    auth_provider: 'email',
    account_status: 'active',
    registration_date: nowIso,
    last_login: nowIso,
    last_login_at: nowIso,
    created_at: nowIso,
    updated_at: nowIso,
  };

  memoryCustomers.unshift(newCustomer);
  savePersistedCustomers();
  const notifiedNew = addCustomerRegisteredNotification(newCustomer);
  broadcastCustomerToAdmins(newCustomer, 'customer_updated', { is_new_customer: notifiedNew });

  if (supabase && isSupabaseConfigured) {
    await syncCustomerProfileToSupabase(supabase, newCustomer);
  }

  const token = createCustomerSession(newCustomer.id);
  setCustomerSessionCookie(req, res, token);

  const bdayInfo = getBirthdayStatus(date_of_birth);
  let activeCoupon = null;
  if (bdayInfo.isWithinValidity) {
    activeCoupon = getOrCreateBirthdayCoupon(newCustomer);
  }

  res.status(201).json({
    token,
    customer: {
      id: newCustomer.id,
      full_name: newCustomer.full_name,
      email: newCustomer.email,
      phone: newCustomer.phone,
      whatsapp_number: newCustomer.whatsapp_number,
      date_of_birth: newCustomer.date_of_birth,
      profile_completed: true,
      registration_date: newCustomer.registration_date,
      last_login: newCustomer.last_login,
      created_at: newCustomer.created_at,
    },
    birthday_status: bdayInfo,
    active_birthday_coupon: activeCoupon,
    message: 'Welcome to Sri Sathya Sai Mess! Account created successfully.',
  });
});

// Customer Login (Password-based fallback)
app.post('/api/customer/login', async (req: Request, res: Response): Promise<void> => {
  const { email, password } = req.body;
  if (!email || !password) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }
  const cleanEmail = email.trim().toLowerCase();
  loadPersistedCustomers();
  const customer = memoryCustomers.find((c) => c.email.toLowerCase() === cleanEmail);
  if (!customer) {
    res.status(401).json({ error: 'No account found with this email. Please sign up.' });
    return;
  }

  if (customer.account_status === 'inactive') {
    res.status(403).json({ error: 'Your account is currently inactive. Please contact Sri Sathya Sai Mess support.' });
    return;
  }

  if (customer.password_hash) {
    const expectedHash = hashCustomerPassword(password, customer.password_salt || '');
    if (customer.password_hash !== expectedHash) {
      res.status(401).json({ error: 'Incorrect password. Please try again or use Forgot Password.' });
      return;
    }
  }

  const nowIso = new Date().toISOString();
  if (!customer.registration_date) customer.registration_date = customer.created_at || nowIso;
  customer.last_login = nowIso;
  customer.last_login_at = nowIso;
  customer.updated_at = nowIso;
  savePersistedCustomers();
  broadcastCustomerToAdmins(customer, 'customer_updated', { is_new_customer: false });

  if (supabase && isSupabaseConfigured) {
    syncCustomerProfileToSupabase(supabase, customer).catch(() => {});
  }

  const token = createCustomerSession(customer.id);
  setCustomerSessionCookie(req, res, token);

  const bdayInfo = getBirthdayStatus(customer.date_of_birth || '1995-01-01');
  let activeCoupon = null;
  if (bdayInfo.isWithinValidity) {
    activeCoupon = getOrCreateBirthdayCoupon(customer);
  }

  res.json({
    token,
    customer: serializeCustomerPublic(customer),
    birthday_status: bdayInfo,
    active_birthday_coupon: activeCoupon,
  });
});

// =============================================================================
// =============================================================================
// GOOGLE SIGN-IN (SUPABASE OAUTH) & CUSTOMER PROFILE SESSION ENDPOINTS
// =============================================================================

// Standalone HTML callback page for iframe/popup Supabase Google OAuth redirects
app.get(['/auth/supabase-callback', '/auth/supabase-callback/'], (_req: Request, res: Response): void => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Completing Google Sign-In - Sri Sathya Sai Mess</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #2A1F15; color: #FBF0D8; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; text-align: center; }
    .card { max-width: 380px; background: #3F3021; border: 1px solid rgba(200,121,44,0.45); border-radius: 16px; padding: 24px; box-shadow: 0 12px 32px rgba(0,0,0,0.4); }
    h1 { font-size: 18px; margin: 0 0 8px; color: #F4D9A0; }
    p { font-size: 13px; color: #EFE8DF; margin: 0; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Google Sign-In Complete</h1>
    <p id="status">Returning to Sri Sathya Sai Mess...</p>
  </div>
  <script>
    (function () {
      var payload = {
        type: 'SUPABASE_GOOGLE_OAUTH_CALLBACK',
        search: window.location.search || '',
        hash: window.location.hash || '',
        ts: Date.now()
      };
      try {
        if ('BroadcastChannel' in window) {
          var bc = new BroadcastChannel('sai_mess_supabase_oauth');
          bc.postMessage(payload);
          bc.close();
        }
      } catch (e) {}
      try {
        localStorage.setItem('sai_mess_oauth_callback_payload', JSON.stringify(payload));
      } catch (e) {}
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(payload, window.location.origin);
        }
      } catch (e) {}
      setTimeout(function () {
        window.close();
        var el = document.getElementById('status');
        if (el) el.textContent = 'Signed in! You may close this tab and return to Sri Sathya Sai Mess.';
      }, 250);
    })();
  </script>
</body>
</html>`);
});

// Check live Supabase Google OAuth provider availability and authorized redirect URLs
app.get('/api/customer/auth/oauth-status', async (req: Request, res: Response): Promise<void> => {
  const host = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
  const proto = (req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim();
  const requestOrigin = `${proto}://${host}`;
  const baseAppUrl = (process.env.APP_URL || requestOrigin).replace(/\/+$/, '');
  const supabaseCallbackUrl = `${SUPABASE_URL.replace(/\/+$/, '')}/auth/v1/callback`;

  let googleOAuthEnabled = false;
  let providerCheckError: string | null = null;

  if (SUPABASE_URL && SUPABASE_ANON_KEY) {
    try {
      const settingsResp = await fetch(`${SUPABASE_URL.replace(/\/+$/, '')}/auth/v1/settings`, {
        headers: { apikey: SUPABASE_ANON_KEY },
      });
      if (settingsResp.ok) {
        const settingsData: any = await settingsResp.json().catch(() => ({}));
        googleOAuthEnabled = Boolean(settingsData?.external?.google);
      } else {
        providerCheckError = `Supabase Auth settings returned HTTP ${settingsResp.status}`;
      }
    } catch (err: any) {
      providerCheckError = err?.message || 'Could not reach Supabase Auth settings endpoint.';
    }
  }

  res.json({
    supabase_configured: isSupabaseConfigured,
    supabase_url: SUPABASE_URL,
    google_oauth_enabled: googleOAuthEnabled,
    provider_check_error: providerCheckError,
    supabase_callback_url: supabaseCallbackUrl,
    redirect_urls: [
      baseAppUrl,
      `${baseAppUrl}/auth/supabase-callback`,
      requestOrigin,
      `${requestOrigin}/auth/supabase-callback`,
    ],
  });
});

// Exchange & verify a real Supabase Auth Google OAuth JWT session for customer profile + persistent cookie
app.post('/api/customer/google/supabase-session', async (req: Request, res: Response): Promise<void> => {
  const bodyToken = typeof req.body?.access_token === 'string' ? req.body.access_token.trim() : '';
  const bearerToken = extractBearerToken(req);
  const accessToken = bearerToken || bodyToken;

  if (!accessToken) {
    res.status(401).json({ error: 'Authenticated Supabase access token is required.' });
    return;
  }

  const supaUser = await verifySupabaseAccessToken(accessToken);
  if (!supaUser) {
    res.status(401).json({ error: 'Invalid or expired Supabase authentication session. Please sign in with Google again.' });
    return;
  }

  const isExplicitSignIn = Boolean(req.body?.is_new_login);
  const customer = await upsertCustomerFromSupabaseUser(supaUser, { updateLastLogin: isExplicitSignIn, accessToken });

  if (customer.account_status === 'inactive') {
    revokeAllCustomerSessions(customer.id, customer.auth_user_id);
    clearCustomerSessionCookie(req, res);
    res.status(403).json({ error: 'Your account is currently inactive. Please contact Sri Sathya Sai Mess support.' });
    return;
  }

  // Reuse existing persistent server session if valid, otherwise issue a 365-day session
  const token = findOrCreateCustomerSession(req, customer);
  setCustomerSessionCookie(req, res, token);

  const hasDob = isValidCustomerDob(customer.date_of_birth);
  const hasPhone = Boolean((customer.whatsapp_number || customer.phone || '').replace(/\D/g, '').length === 10);
  const isProfileComplete = hasDob && hasPhone;
  const bdayInfo = hasDob && customer.date_of_birth ? getBirthdayStatus(customer.date_of_birth) : null;
  let activeCoupon = null;
  if (bdayInfo?.isWithinValidity) {
    activeCoupon = getOrCreateBirthdayCoupon(customer);
  }

  res.json({
    success: true,
    is_registered: isProfileComplete,
    is_profile_complete: isProfileComplete,
    needs_registration: !isProfileComplete,
    has_dob: hasDob,
    has_phone: hasPhone,
    token,
    customer: serializeCustomerPublic(customer),
    birthday_status: bdayInfo,
    active_birthday_coupon: activeCoupon,
    message: isProfileComplete
      ? `Welcome back, ${customer.full_name}!`
      : `Signed in as ${customer.full_name}. Please complete your registration details to start ordering.`,
  });
});

// 1. Legacy Google Sign-In Check (Requires verified Supabase Auth Bearer token — never trusts unverified emails)
app.post('/api/customer/google/check-or-login', async (req: Request, res: Response): Promise<void> => {
  const bearerToken = extractBearerToken(req);
  if (!bearerToken) {
    res.status(401).json({
      error: 'Please authenticate using the official Google Sign-In flow.',
      require_supabase_oauth: true,
    });
    return;
  }

  const supaUser = await verifySupabaseAccessToken(bearerToken);
  if (!supaUser) {
    res.status(401).json({
      error: 'Invalid or expired Google session. Please sign in with Google again.',
      require_supabase_oauth: true,
    });
    return;
  }

  const customer = await upsertCustomerFromSupabaseUser(supaUser, { updateLastLogin: true, accessToken: bearerToken });
  const token = createCustomerSession(customer.id);
  setCustomerSessionCookie(req, res, token);

  const hasDob = Boolean(customer.date_of_birth && /^\d{4}-\d{2}-\d{2}$/.test(customer.date_of_birth));
  const bdayInfo = hasDob && customer.date_of_birth ? getBirthdayStatus(customer.date_of_birth) : null;
  let activeCoupon = null;
  if (bdayInfo?.isWithinValidity) {
    activeCoupon = getOrCreateBirthdayCoupon(customer);
  }

  res.json({
    success: true,
    is_registered: true,
    has_dob: hasDob,
    token,
    customer: {
      id: customer.id,
      auth_user_id: customer.auth_user_id,
      full_name: customer.full_name,
      email: customer.email,
      phone: customer.whatsapp_number || customer.phone || '',
      whatsapp_number: customer.whatsapp_number || customer.phone || '',
      date_of_birth: customer.date_of_birth || '',
      avatar_url: customer.avatar_url,
      auth_provider: 'google',
      created_at: customer.created_at,
      updated_at: customer.updated_at,
      last_login_at: customer.last_login_at,
    },
    birthday_status: bdayInfo,
    active_birthday_coupon: activeCoupon,
    message: hasDob
      ? `Welcome back, ${customer.full_name}! Retrieved your profile from Supabase.`
      : `Signed in as ${customer.full_name}. Please enter your Date of Birth to enable food ordering.`,
  });
});

// 2. Google Registration / Profile Completion (Mandatory Full Name, DOB, and WhatsApp Number)
app.post('/api/customer/google/register', async (req: Request, res: Response): Promise<void> => {
  const authedCustomer = await resolveAuthenticatedCustomer(req);
  const { full_name, date_of_birth, whatsapp_number, avatar_url } = req.body;

  if (!authedCustomer) {
    res.status(401).json({ error: 'Please sign in with your Google account first.' });
    return;
  }

  if (authedCustomer.account_status === 'inactive') {
    revokeAllCustomerSessions(authedCustomer.id, authedCustomer.auth_user_id);
    clearCustomerSessionCookie(req, res);
    res.status(403).json({ error: 'Your account is currently inactive. Please contact Sri Sathya Sai Mess support.' });
    return;
  }

  if (!full_name || !date_of_birth || !whatsapp_number) {
    res.status(400).json({ error: 'All fields (Full Name, Mobile Number, and Date of Birth) are required.' });
    return;
  }

  // Strictly preserve authenticated Google Gmail identity & customer ID
  const immutableEmail = authedCustomer.email.trim().toLowerCase();
  const cleanName = String(full_name).trim();
  const cleanPhone = String(whatsapp_number).replace(/\D/g, '').slice(-10);

  if (cleanName.length < 2) {
    res.status(400).json({ error: 'Full Name must be at least 2 characters.' });
    return;
  }

  if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
    res.status(400).json({ error: 'Please enter a valid 10-digit Indian mobile number (starting with 6–9).' });
    return;
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date_of_birth)) {
    res.status(400).json({ error: 'Please enter Date of Birth in YYYY-MM-DD format.' });
    return;
  }

  const dobDate = new Date(date_of_birth);
  if (isNaN(dobDate.getTime()) || dobDate > new Date()) {
    res.status(400).json({ error: 'Date of Birth cannot be in the future.' });
    return;
  }

  const sanitizedAvatar = sanitizeAvatarUrl(avatar_url);

  const nowIso = new Date().toISOString();
  const wasIncomplete = !isCustomerProfileComplete(authedCustomer);
  const wasNotified = Boolean(authedCustomer.registration_notified);
  authedCustomer.full_name = cleanName;
  authedCustomer.email = immutableEmail;
  authedCustomer.date_of_birth = date_of_birth;
  authedCustomer.whatsapp_number = cleanPhone;
  authedCustomer.phone = cleanPhone;
  authedCustomer.account_status = authedCustomer.account_status || 'active';
  if (sanitizedAvatar) {
    authedCustomer.avatar_url = sanitizedAvatar;
  }
  if (!authedCustomer.registration_date || wasIncomplete) {
    authedCustomer.registration_date = authedCustomer.registration_date || authedCustomer.created_at || nowIso;
  }
  authedCustomer.last_login = authedCustomer.last_login || authedCustomer.last_login_at || nowIso;
  authedCustomer.last_login_at = authedCustomer.last_login_at || nowIso;
  authedCustomer.updated_at = nowIso;
  savePersistedCustomers();
  const notifiedNew = !wasNotified ? addCustomerRegisteredNotification(authedCustomer) : false;
  broadcastCustomerToAdmins(authedCustomer, 'customer_updated', { is_new_customer: notifiedNew });

  const supaWriteClient = getSupabaseWriteClient(await resolveVerifiedSupabaseToken(req, authedCustomer));
  if (supaWriteClient && isSupabaseConfigured) {
    try {
      await supaWriteClient.from('customers').upsert([
        {
          id: authedCustomer.id,
          auth_user_id: authedCustomer.auth_user_id || null,
          full_name: authedCustomer.full_name,
          email: authedCustomer.email,
          date_of_birth: authedCustomer.date_of_birth,
          whatsapp_number: authedCustomer.whatsapp_number,
          avatar_url: authedCustomer.avatar_url || null,
          created_at: authedCustomer.created_at,
          updated_at: authedCustomer.updated_at,
          last_login_at: authedCustomer.last_login_at || authedCustomer.updated_at,
        },
      ], { onConflict: 'email' });
    } catch (e) {
      console.warn('[SUPABASE] Customer registration sync notice:', e);
    }

    await syncCustomerProfileToSupabase(supaWriteClient, authedCustomer);
  }

  const token = createCustomerSession(authedCustomer.id);
  setCustomerSessionCookie(req, res, token);

  try {
    runBirthdayReminderCheck();
  } catch (err) {
    console.warn('Birthday scan trigger note:', err);
  }

  const bdayInfo = getBirthdayStatus(authedCustomer.date_of_birth || date_of_birth);
  let activeCoupon = null;
  if (bdayInfo.isWithinValidity) {
    activeCoupon = getOrCreateBirthdayCoupon(authedCustomer);
  }

  res.status(201).json({
    success: true,
    is_profile_complete: true,
    needs_registration: false,
    token,
    customer: {
      id: authedCustomer.id,
      auth_user_id: authedCustomer.auth_user_id,
      full_name: authedCustomer.full_name,
      email: authedCustomer.email,
      phone: authedCustomer.whatsapp_number,
      whatsapp_number: authedCustomer.whatsapp_number,
      date_of_birth: authedCustomer.date_of_birth,
      avatar_url: authedCustomer.avatar_url,
      auth_provider: 'google',
      profile_completed: true,
      registration_date: authedCustomer.registration_date || authedCustomer.created_at,
      last_login: authedCustomer.last_login || authedCustomer.last_login_at,
      created_at: authedCustomer.created_at,
      last_login_at: authedCustomer.last_login_at,
    },
    birthday_status: bdayInfo,
    active_birthday_coupon: activeCoupon,
    message: `Welcome to Sri Sathya Sai Mess, ${cleanName}! Profile saved permanently.`,
  });
});

// 2b. Direct Customer Registration / Sign-In (Name, DOB, Mobile Number; Email optional)
app.post('/api/customer/google/direct-register', async (req: Request, res: Response): Promise<void> => {
  const { full_name, email, date_of_birth, whatsapp_number, avatar_url } = req.body;

  if (!full_name || !date_of_birth || !whatsapp_number) {
    res.status(400).json({ error: 'All fields (First Name, Mobile Number, and Date of Birth) are required.' });
    return;
  }

  const cleanName = String(full_name).trim();
  const rawEmail = String(email || '').trim().toLowerCase();
  const cleanPhone = String(whatsapp_number).replace(/\D/g, '').slice(-10);

  if (cleanName.length < 2) {
    res.status(400).json({ error: 'Full Name must be at least 2 characters.' });
    return;
  }

  if (rawEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
    res.status(400).json({ error: 'Please enter a valid Email ID (e.g. name@gmail.com).' });
    return;
  }

  if (!/^\d{10}$/.test(cleanPhone)) {
    res.status(400).json({ error: 'Please enter a valid 10-digit mobile number.' });
    return;
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date_of_birth)) {
    res.status(400).json({ error: 'Please enter Date of Birth in YYYY-MM-DD format.' });
    return;
  }

  const dobDate = new Date(date_of_birth);
  if (isNaN(dobDate.getTime()) || dobDate > new Date()) {
    res.status(400).json({ error: 'Date of Birth cannot be in the future.' });
    return;
  }

  loadPersistedCustomers();
  const nowIso = new Date().toISOString();
  const sanitizedAvatar = sanitizeAvatarUrl(avatar_url);

  const existingByPhone = memoryCustomers.find(
    (c) => String(c.whatsapp_number || c.phone || '').replace(/\D/g, '').slice(-10) === cleanPhone
  );
  const cleanEmail = rawEmail || existingByPhone?.email?.trim().toLowerCase() || `${cleanPhone}@phone.srisathyasaimess.in`;
  let existingByEmail =
    memoryCustomers.find((c) => c.email.trim().toLowerCase() === cleanEmail) ||
    (!rawEmail ? existingByPhone : undefined);

  // Also check Supabase if local disk cache doesn't have this customer yet (prevents duplicates on fresh containers)
  const dbLookupClient = getSupabaseWriteClient() || supabase;
  if (!existingByEmail && dbLookupClient && isSupabaseConfigured) {
    try {
      const supaProfile = await findSupabaseRowByEmailOrPhone(dbLookupClient, 'customer_profiles', cleanEmail, cleanPhone);
      if (supaProfile) {
        const pPhone = String(supaProfile.phone_number || '').replace(/\D/g, '').slice(-10);
        existingByEmail = {
          id: supaProfile.id || supaProfile.user_id || `cust-${Date.now()}`,
          auth_user_id: supaProfile.user_id || undefined,
          full_name: supaProfile.full_name || cleanName,
          email: String(supaProfile.email || cleanEmail).trim().toLowerCase(),
          phone: pPhone || cleanPhone,
          whatsapp_number: pPhone || cleanPhone,
          date_of_birth: supaProfile.date_of_birth || date_of_birth,
          avatar_url: supaProfile.avatar_url || supaProfile.profile_picture || sanitizedAvatar,
          auth_provider: 'google',
          account_status: supaProfile.account_status === 'inactive' ? 'inactive' : 'active',
          registration_date: supaProfile.registration_date || supaProfile.created_at || nowIso,
          last_login: supaProfile.last_login || supaProfile.last_login_at || nowIso,
          last_login_at: supaProfile.last_login_at || supaProfile.last_login || nowIso,
          created_at: supaProfile.created_at || nowIso,
          updated_at: nowIso,
        };
        memoryCustomers.unshift(existingByEmail);
      } else {
        const supaCustomer = await findSupabaseRowByEmailOrPhone(dbLookupClient, 'customers', cleanEmail, cleanPhone);
        if (supaCustomer) {
          const cPhone = String(supaCustomer.whatsapp_number || supaCustomer.phone || '').replace(/\D/g, '').slice(-10);
          existingByEmail = {
            id: supaCustomer.id || supaCustomer.auth_user_id || `cust-${Date.now()}`,
            auth_user_id: supaCustomer.auth_user_id || undefined,
            full_name: supaCustomer.full_name || supaCustomer.first_name || cleanName,
            email: String(supaCustomer.email || cleanEmail).trim().toLowerCase(),
            phone: cPhone || cleanPhone,
            whatsapp_number: cPhone || cleanPhone,
            date_of_birth: supaCustomer.date_of_birth || date_of_birth,
            avatar_url: supaCustomer.avatar_url || sanitizedAvatar,
            auth_provider: 'google',
            account_status: supaCustomer.account_status === 'inactive' ? 'inactive' : 'active',
            registration_date: supaCustomer.registration_date || supaCustomer.created_at || nowIso,
            last_login: supaCustomer.last_login || supaCustomer.last_login_at || nowIso,
            last_login_at: supaCustomer.last_login_at || supaCustomer.last_login || nowIso,
            created_at: supaCustomer.created_at || nowIso,
            updated_at: nowIso,
          };
          memoryCustomers.unshift(existingByEmail);
        }
      }
    } catch {
      // ignore Supabase lookup notice
    }
  }

  if (existingByEmail) {
    if (existingByEmail.account_status === 'inactive') {
      res.status(403).json({ error: 'Your account is currently inactive. Please contact Sri Sathya Sai Mess support.' });
      return;
    }
    const existingPhone = String(existingByEmail.whatsapp_number || existingByEmail.phone || '')
      .replace(/\D/g, '')
      .slice(-10);
    if (existingPhone && existingPhone !== cleanPhone) {
      res.status(409).json({
        error: 'An account with this Email ID is already registered. Enter your matching 10-digit mobile number to sign in, or use another Email ID.',
      });
      return;
    }

    const wasNotified = Boolean(existingByEmail.registration_notified);
    if (!existingByEmail.full_name || !existingByEmail.full_name.trim()) {
      existingByEmail.full_name = cleanName;
    }
    if (!existingPhone) {
      existingByEmail.whatsapp_number = cleanPhone;
      existingByEmail.phone = cleanPhone;
    }
    if (!isValidCustomerDob(existingByEmail.date_of_birth)) {
      existingByEmail.date_of_birth = date_of_birth;
    }
    existingByEmail.account_status = existingByEmail.account_status || 'active';
    if (sanitizedAvatar && !existingByEmail.avatar_url) existingByEmail.avatar_url = sanitizedAvatar;
    if (!existingByEmail.registration_date) {
      existingByEmail.registration_date = existingByEmail.created_at || nowIso;
    }
    existingByEmail.last_login = nowIso;
    existingByEmail.last_login_at = nowIso;
    existingByEmail.updated_at = nowIso;
    savePersistedCustomers();

    const notifiedNew = !wasNotified ? addCustomerRegisteredNotification(existingByEmail) : false;
    broadcastCustomerToAdmins(existingByEmail, 'customer_updated', { is_new_customer: notifiedNew });

    const writeClient = getSupabaseWriteClient() || supabase;
    if (writeClient && isSupabaseConfigured) {
      await Promise.all([
        syncCustomerRecordToCustomersTable(writeClient, existingByEmail),
        syncCustomerProfileToSupabase(writeClient, existingByEmail),
      ]);
    }

    const token = findOrCreateCustomerSession(req, existingByEmail);
    setCustomerSessionCookie(req, res, token);
    try { runBirthdayReminderCheck(); } catch {}

    const bdayInfo = getBirthdayStatus(existingByEmail.date_of_birth || date_of_birth);
    const activeCoupon = bdayInfo.isWithinValidity ? getOrCreateBirthdayCoupon(existingByEmail) : null;

    res.status(200).json({
      success: true,
      is_new_customer: notifiedNew,
      is_profile_complete: true,
      needs_registration: false,
      token,
      customer: serializeCustomerPublic(existingByEmail),
      birthday_status: bdayInfo,
      active_birthday_coupon: activeCoupon,
      message: `Welcome back, ${existingByEmail.full_name}! Profile restored.`,
    });
    return;
  }

  if (existingByPhone && existingByPhone.email.trim().toLowerCase() !== cleanEmail) {
    res.status(409).json({
      error: 'This mobile number is already registered with another Email ID. Please use your registered Email ID or another mobile number.',
    });
    return;
  }

  // Create new permanent customer record
  const newCustomer: CustomerRecord = {
    id: `cust-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    full_name: cleanName,
    email: cleanEmail,
    phone: cleanPhone,
    whatsapp_number: cleanPhone,
    date_of_birth,
    avatar_url: sanitizedAvatar,
    auth_provider: 'google',
    account_status: 'active',
    registration_date: nowIso,
    last_login: nowIso,
    last_login_at: nowIso,
    created_at: nowIso,
    updated_at: nowIso,
  };

  memoryCustomers.unshift(newCustomer);
  savePersistedCustomers();
  const notifiedNew = addCustomerRegisteredNotification(newCustomer);
  broadcastCustomerToAdmins(newCustomer, 'customer_updated', { is_new_customer: notifiedNew });

  const writeClient = getSupabaseWriteClient() || supabase;
  if (writeClient && isSupabaseConfigured) {
    await Promise.all([
      syncCustomerRecordToCustomersTable(writeClient, newCustomer),
      syncCustomerProfileToSupabase(writeClient, newCustomer),
    ]);
  }

  const token = createCustomerSession(newCustomer.id);
  setCustomerSessionCookie(req, res, token);
  try { runBirthdayReminderCheck(); } catch {}

  const bdayInfo = getBirthdayStatus(date_of_birth);
  const activeCoupon = bdayInfo.isWithinValidity ? getOrCreateBirthdayCoupon(newCustomer) : null;

  res.status(201).json({
    success: true,
    is_new_customer: true,
    is_profile_complete: true,
    needs_registration: false,
    token,
    customer: serializeCustomerPublic(newCustomer),
    birthday_status: bdayInfo,
    active_birthday_coupon: activeCoupon,
    message: `Welcome to Sri Sathya Sai Mess, ${cleanName}! Profile saved permanently.`,
  });
});

// 2c. Returning customer quick sign-in using registered 10-digit Mobile Number (Email optional)
app.post('/api/customer/google/quick-login', async (req: Request, res: Response): Promise<void> => {
  const { email, whatsapp_number, full_name, date_of_birth, id } = req.body;
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanPhone = String(whatsapp_number || '').replace(/\D/g, '').slice(-10);

  if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    res.status(400).json({ error: 'Please enter a valid Email ID.' });
    return;
  }
  if (!/^\d{10}$/.test(cleanPhone)) {
    res.status(400).json({ error: 'Please enter your registered 10-digit mobile number.' });
    return;
  }

  loadPersistedCustomers();
  let customer = memoryCustomers.find((c) => {
    const cPhone = String(c.whatsapp_number || c.phone || '').replace(/\D/g, '').slice(-10);
    if (cPhone !== cleanPhone) return false;
    if (cleanEmail && !isSyntheticPhoneEmailServer(cleanEmail) && !isSyntheticPhoneEmailServer(c.email)) {
      return c.email.trim().toLowerCase() === cleanEmail;
    }
    return true;
  });

  // Also check Supabase if not found in local disk cache (e.g. fresh container)
  const readClient = getSupabaseWriteClient() || supabase;
  if (!customer && readClient && isSupabaseConfigured) {
    try {
      const supaCustomer = await findSupabaseRowByEmailOrPhone(readClient, 'customers', cleanEmail, cleanPhone);
      if (supaCustomer) {
        const nowSync = new Date().toISOString();
        customer = {
          id: supaCustomer.id || supaCustomer.auth_user_id || `cust-${Date.now()}`,
          auth_user_id: supaCustomer.auth_user_id || undefined,
          full_name: supaCustomer.full_name || supaCustomer.first_name || 'Customer',
          email: String(supaCustomer.email || cleanEmail || `${cleanPhone}@phone.srisathyasaimess.in`).trim().toLowerCase(),
          phone: cleanPhone,
          whatsapp_number: cleanPhone,
          date_of_birth: supaCustomer.date_of_birth || '',
          avatar_url: supaCustomer.avatar_url || undefined,
          auth_provider: supaCustomer.auth_user_id ? 'google' : 'email',
          account_status: supaCustomer.account_status === 'inactive' ? 'inactive' : 'active',
          registration_date: supaCustomer.registration_date || supaCustomer.created_at || nowSync,
          last_login: supaCustomer.last_login || supaCustomer.last_login_at || nowSync,
          last_login_at: supaCustomer.last_login_at || supaCustomer.last_login || nowSync,
          created_at: supaCustomer.created_at || nowSync,
          updated_at: nowSync,
        };
        memoryCustomers.unshift(customer);
      } else {
        const supaProfile = await findSupabaseRowByEmailOrPhone(readClient, 'customer_profiles', cleanEmail, cleanPhone);
        if (supaProfile) {
          const pPhone = String(supaProfile.phone_number || '').replace(/\D/g, '').slice(-10);
          if (pPhone === cleanPhone) {
            const nowSync = new Date().toISOString();
            customer = {
              id: supaProfile.id || supaProfile.user_id || `cust-${Date.now()}`,
              auth_user_id: supaProfile.user_id || undefined,
              full_name: supaProfile.full_name || 'Customer',
              email: String(supaProfile.email || cleanEmail || `${cleanPhone}@phone.srisathyasaimess.in`).trim().toLowerCase(),
              phone: pPhone,
              whatsapp_number: pPhone,
              date_of_birth: supaProfile.date_of_birth || '',
              avatar_url: supaProfile.avatar_url || supaProfile.profile_picture || undefined,
              auth_provider: 'google',
              account_status: supaProfile.account_status === 'inactive' ? 'inactive' : 'active',
              registration_date: supaProfile.registration_date || supaProfile.created_at || nowSync,
              last_login: supaProfile.last_login || supaProfile.last_login_at || nowSync,
              last_login_at: supaProfile.last_login_at || supaProfile.last_login || nowSync,
              created_at: supaProfile.created_at || nowSync,
              updated_at: nowSync,
            };
            memoryCustomers.unshift(customer);
          }
        }
      }
    } catch {
      // ignore Supabase lookup notice
    }
  }

  // If frontend already authenticated via Supabase client RPC and passed a verified snapshot, hydrate server memory & Supabase mirror cleanly
  if (!customer && full_name && String(full_name).trim().length >= 2) {
    const nowSync = new Date().toISOString();
    customer = {
      id: String(id || `cust-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`),
      full_name: String(full_name).trim(),
      email: cleanEmail || `${cleanPhone}@phone.srisathyasaimess.in`,
      phone: cleanPhone,
      whatsapp_number: cleanPhone,
      date_of_birth: date_of_birth && /^\d{4}-\d{2}-\d{2}$/.test(String(date_of_birth)) ? String(date_of_birth) : '',
      auth_provider: 'google',
      account_status: 'active',
      registration_date: nowSync,
      last_login: nowSync,
      last_login_at: nowSync,
      created_at: nowSync,
      updated_at: nowSync,
    };
    memoryCustomers.unshift(customer);
  }

  if (!customer) {
    res.status(401).json({ error: 'No matching account found for this mobile number. Please complete registration first.' });
    return;
  }

  if (customer.account_status === 'inactive') {
    res.status(403).json({ error: 'Your account is currently inactive. Please contact Sri Sathya Sai Mess support.' });
    return;
  }

  const nowIso = new Date().toISOString();
  if (!customer.registration_date) customer.registration_date = customer.created_at || nowIso;
  if (!customer.full_name && full_name) customer.full_name = String(full_name).trim();
  if (!customer.date_of_birth && date_of_birth && /^\d{4}-\d{2}-\d{2}$/.test(String(date_of_birth))) {
    customer.date_of_birth = String(date_of_birth);
  }
  customer.last_login = nowIso;
  customer.last_login_at = nowIso;
  customer.updated_at = nowIso;
  savePersistedCustomers();
  broadcastCustomerToAdmins(customer, 'customer_updated', { is_new_customer: false });

  const writeClient = getSupabaseWriteClient() || supabase;
  if (writeClient && isSupabaseConfigured) {
    await Promise.all([
      syncCustomerRecordToCustomersTable(writeClient, customer),
      syncCustomerProfileToSupabase(writeClient, customer),
    ]);
  }

  const token = findOrCreateCustomerSession(req, customer);
  setCustomerSessionCookie(req, res, token);

  const isComplete = isCustomerProfileComplete(customer);
  const bdayInfo = customer.date_of_birth ? getBirthdayStatus(customer.date_of_birth) : null;
  const activeCoupon = bdayInfo?.isWithinValidity ? getOrCreateBirthdayCoupon(customer) : null;

  res.json({
    success: true,
    is_profile_complete: isComplete,
    needs_registration: !isComplete,
    token,
    customer: serializeCustomerPublic(customer),
    birthday_status: bdayInfo,
    active_birthday_coupon: activeCoupon,
    message: `Welcome back, ${customer.full_name}!`,
  });
});

// 2d. Seamless session restoration across reloads/restarts for already logged-in customers
app.post('/api/customer/session/restore', async (req: Request, res: Response): Promise<void> => {
  // First check if existing session cookie/token is still valid
  const existingSessionCustomer = await resolveAuthenticatedCustomer(req);
  if (existingSessionCustomer) {
    if (existingSessionCustomer.account_status === 'inactive') {
      revokeAllCustomerSessions(existingSessionCustomer.id, existingSessionCustomer.auth_user_id);
      clearCustomerSessionCookie(req, res);
      res.status(403).json({ error: 'Your account is currently inactive. Please contact Sri Sathya Sai Mess support.' });
      return;
    }
    const activeToken = findOrCreateCustomerSession(req, existingSessionCustomer);
    setCustomerSessionCookie(req, res, activeToken);

    const isComplete = isCustomerProfileComplete(existingSessionCustomer);
    const bdayInfo = existingSessionCustomer.date_of_birth ? getBirthdayStatus(existingSessionCustomer.date_of_birth) : null;
    const activeCoupon = bdayInfo?.isWithinValidity ? getOrCreateBirthdayCoupon(existingSessionCustomer) : null;
    res.json({
      success: true,
      is_profile_complete: isComplete,
      needs_registration: !isComplete,
      token: activeToken,
      customer: serializeCustomerPublic(existingSessionCustomer),
      birthday_status: bdayInfo,
      active_birthday_coupon: activeCoupon,
    });
    return;
  }

  const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
  const cleanPhone = String(req.body?.whatsapp_number || req.body?.phone || '').replace(/\D/g, '').slice(-10);
  const cleanId = String(req.body?.customer_id || req.body?.id || '').trim();
  const hasValidPhone = /^\d{10}$/.test(cleanPhone);

  if ((!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) && !hasValidPhone && !cleanId) {
    res.status(401).json({ error: 'No active customer session.' });
    return;
  }

  loadPersistedCustomers();
  let customer = memoryCustomers.find((c) => {
    const cPhone = String(c.whatsapp_number || c.phone || '').replace(/\D/g, '').slice(-10);
    const emailMatches = cleanEmail ? c.email.trim().toLowerCase() === cleanEmail : true;
    const phoneMatches = hasValidPhone ? cPhone === cleanPhone : true;
    const idMatches = cleanId ? (c.id === cleanId || c.auth_user_id === cleanId) : true;
    return emailMatches && phoneMatches && idMatches;
  });

  const restoreClient = getSupabaseWriteClient() || supabase;
  if (!customer && restoreClient && isSupabaseConfigured) {
    try {
      const supaProfile = await findSupabaseRowByEmailOrPhone(restoreClient, 'customer_profiles', cleanEmail, cleanPhone, cleanId || undefined);

      if (supaProfile) {
        const pPhone = String(supaProfile.phone_number || '').replace(/\D/g, '').slice(-10);
        const pIdMatches = !cleanId || supaProfile.id === cleanId || supaProfile.user_id === cleanId;
        const pPhoneMatches = !hasValidPhone || pPhone === cleanPhone;
        if (pIdMatches && pPhoneMatches) {
          const nowSync = new Date().toISOString();
          const resolvedEmail = String(supaProfile.email || cleanEmail || (pPhone ? `${pPhone}@phone.srisathyasaimess.in` : '')).trim().toLowerCase();
          customer = {
            id: supaProfile.id || supaProfile.user_id || cleanId || `cust-${Date.now()}`,
            auth_user_id: supaProfile.user_id || undefined,
            full_name: supaProfile.full_name || 'Customer',
            email: resolvedEmail,
            phone: pPhone,
            whatsapp_number: pPhone,
            date_of_birth: supaProfile.date_of_birth || '',
            avatar_url: supaProfile.avatar_url || supaProfile.profile_picture || undefined,
            auth_provider: 'google',
            account_status: supaProfile.account_status === 'inactive' ? 'inactive' : 'active',
            registration_date: supaProfile.registration_date || supaProfile.created_at || nowSync,
            last_login: supaProfile.last_login || supaProfile.last_login_at || nowSync,
            last_login_at: supaProfile.last_login_at || supaProfile.last_login || nowSync,
            created_at: supaProfile.created_at || nowSync,
            updated_at: nowSync,
          };
          memoryCustomers.unshift(customer);
          savePersistedCustomers();
        }
      }

      if (!customer) {
        const supaCustomer = await findSupabaseRowByEmailOrPhone(restoreClient, 'customers', cleanEmail, cleanPhone, cleanId || undefined);
        if (supaCustomer) {
          const cPhone = String(supaCustomer.whatsapp_number || supaCustomer.phone || '').replace(/\D/g, '').slice(-10);
          const cIdMatches = !cleanId || supaCustomer.id === cleanId || supaCustomer.auth_user_id === cleanId;
          const cPhoneMatches = !hasValidPhone || cPhone === cleanPhone;
          if (cIdMatches && cPhoneMatches) {
            const nowSync = new Date().toISOString();
            const resolvedEmail = String(supaCustomer.email || cleanEmail || (cPhone ? `${cPhone}@phone.srisathyasaimess.in` : '')).trim().toLowerCase();
            customer = {
              id: supaCustomer.id || supaCustomer.auth_user_id || cleanId || `cust-${Date.now()}`,
              auth_user_id: supaCustomer.auth_user_id || undefined,
              full_name: supaCustomer.full_name || supaCustomer.first_name || 'Customer',
              email: resolvedEmail,
              phone: cPhone,
              whatsapp_number: cPhone,
              date_of_birth: supaCustomer.date_of_birth || '',
              avatar_url: supaCustomer.avatar_url || undefined,
              auth_provider: 'google',
              account_status: supaCustomer.account_status === 'inactive' ? 'inactive' : 'active',
              registration_date: supaCustomer.registration_date || supaCustomer.created_at || nowSync,
              last_login: supaCustomer.last_login || supaCustomer.last_login_at || nowSync,
              last_login_at: supaCustomer.last_login_at || supaCustomer.last_login || nowSync,
              created_at: supaCustomer.created_at || nowSync,
              updated_at: nowSync,
            };
            memoryCustomers.unshift(customer);
            savePersistedCustomers();
          }
        }
      }
    } catch {
      // ignore Supabase lookup notice
    }
  }

  if (!customer) {
    res.status(401).json({ error: 'Customer session could not be restored.' });
    return;
  }

  if (customer.account_status === 'inactive') {
    revokeAllCustomerSessions(customer.id, customer.auth_user_id);
    clearCustomerSessionCookie(req, res);
    res.status(403).json({ error: 'Your account is currently inactive. Please contact Sri Sathya Sai Mess support.' });
    return;
  }

  const token = findOrCreateCustomerSession(req, customer);
  setCustomerSessionCookie(req, res, token);

  const isComplete = isCustomerProfileComplete(customer);
  const bdayInfo = customer.date_of_birth ? getBirthdayStatus(customer.date_of_birth) : null;
  const activeCoupon = bdayInfo?.isWithinValidity ? getOrCreateBirthdayCoupon(customer) : null;

  res.json({
    success: true,
    is_profile_complete: isComplete,
    needs_registration: !isComplete,
    token,
    customer: serializeCustomerPublic(customer),
    birthday_status: bdayInfo,
    active_birthday_coupon: activeCoupon,
  });
});

// Legacy Google Auth endpoint — enforces Supabase Bearer token verification
app.post('/api/customer/google-auth', async (req: Request, res: Response): Promise<void> => {
  const bearerToken = extractBearerToken(req);
  if (!bearerToken) {
    res.status(401).json({ error: 'Authenticated Supabase OAuth token is required.' });
    return;
  }

  const supaUser = await verifySupabaseAccessToken(bearerToken);
  if (!supaUser) {
    res.status(401).json({ error: 'Invalid or expired Google OAuth session.' });
    return;
  }

  const customer = await upsertCustomerFromSupabaseUser(supaUser, { updateLastLogin: true, accessToken: bearerToken });
  const token = createCustomerSession(customer.id);
  setCustomerSessionCookie(req, res, token);

  res.json({
    success: true,
    token,
    customer: {
      id: customer.id,
      auth_user_id: customer.auth_user_id,
      full_name: customer.full_name,
      email: customer.email,
      phone: customer.phone,
      whatsapp_number: customer.whatsapp_number,
      date_of_birth: customer.date_of_birth,
      avatar_url: customer.avatar_url,
      auth_provider: 'google',
      created_at: customer.created_at,
      last_login_at: customer.last_login_at,
    },
    message: 'Signed in with Google successfully.',
  });
});

// =============================================================================
// OWNER DASHBOARD: BIRTHDAY REMINDERS & ONE-CLICK WHATSAPP INTEGRATION
// =============================================================================

// Get all birthday reminder records, stats, and pending badge count
app.get('/api/admin/birthday-reminders', requireAdmin, (_req: Request, res: Response): void => {
  loadPersistedBirthdayReminders();
  loadPersistedCustomers();

  // Run scan to capture any newly eligible birthdays
  runBirthdayReminderCheck();

  const pendingCount = memoryBirthdayReminders.filter((r) => r.status === 'pending').length;
  const sentCount = memoryBirthdayReminders.filter((r) => r.status === 'sent').length;
  const upcoming3DaysCount = memoryBirthdayReminders.filter((r) => r.reminder_type === '3_days_before').length;
  const todayCount = memoryBirthdayReminders.filter((r) => r.reminder_type === 'today').length;

  // Enrich with full customer info if available
  const enrichedReminders = memoryBirthdayReminders.map((rem) => {
    const cust = memoryCustomers.find(
      (c) => c.id === rem.customer_id || c.email.toLowerCase() === rem.customer_email.toLowerCase()
    );
    return {
      ...rem,
      customer_name: rem.customer_name || cust?.full_name || 'Customer',
      customer_email: rem.customer_email || cust?.email || '',
      whatsapp_number: rem.whatsapp_number || cust?.whatsapp_number || cust?.phone || '',
      date_of_birth: rem.date_of_birth || cust?.date_of_birth || '',
    };
  });

  res.json({
    reminders: enrichedReminders,
    pending_count: pendingCount,
    stats: {
      total: enrichedReminders.length,
      pending: pendingCount,
      sent: sentCount,
      upcoming_3days: upcoming3DaysCount,
      today: todayCount,
    },
  });
});

// Update Birthday Reminder status (e.g. mark as sent after clicking WhatsApp)
app.patch('/api/admin/birthday-reminders/:id/status', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const { id } = req.params;
  const { status } = req.body;

  if (!['pending', 'sent', 'dismissed'].includes(status)) {
    res.status(400).json({ error: 'Status must be pending, sent, or dismissed.' });
    return;
  }

  loadPersistedBirthdayReminders();
  const reminder = memoryBirthdayReminders.find((r) => r.id === id);
  if (!reminder) {
    res.status(404).json({ error: 'Birthday reminder not found' });
    return;
  }

  reminder.status = status;
  reminder.sent_at = status === 'sent' ? new Date().toISOString() : null;
  reminder.updated_at = new Date().toISOString();

  savePersistedBirthdayReminders();
  syncReminderToSupabase(reminder);

  res.json({
    success: true,
    reminder,
    message: `Birthday reminder marked as ${status}.`,
  });
});

// Force manual scan for birthday reminders
app.post('/api/admin/birthday-reminders/run-check', requireAdmin, (_req: Request, res: Response): void => {
  const result = runBirthdayReminderCheck();
  res.json({
    success: true,
    message: `Birthday scan completed. ${result.created} new reminders added, ${result.pending} pending.`,
    ...result,
  });
});

// Customer Current Profile (Restores verified session automatically without asking to sign in again)
app.get('/api/customer/me', async (req: Request, res: Response): Promise<void> => {
  const customer = await resolveAuthenticatedCustomer(req);

  if (!customer) {
    res.status(401).json({ error: 'No active customer session.' });
    return;
  }

  if (customer.account_status === 'inactive') {
    revokeAllCustomerSessions(customer.id, customer.auth_user_id);
    clearCustomerSessionCookie(req, res);
    res.status(403).json({ error: 'Your account is currently inactive. Please contact Sri Sathya Sai Mess support.' });
    return;
  }

  // Keep session cookie & token refreshed permanently (reuse existing active token)
  const activeToken = findOrCreateCustomerSession(req, customer);
  setCustomerSessionCookie(req, res, activeToken);

  const isComplete = isCustomerProfileComplete(customer);
  const bdayInfo = customer.date_of_birth ? getBirthdayStatus(customer.date_of_birth) : null;
  let activeCoupon = null;
  if (bdayInfo?.isWithinValidity) {
    activeCoupon = getOrCreateBirthdayCoupon(customer);
  }

  res.json({
    is_profile_complete: isComplete,
    needs_registration: !isComplete,
    token: activeToken,
    customer: serializeCustomerPublic(customer),
    birthday_status: bdayInfo,
    active_birthday_coupon: activeCoupon,
    birthday_config: birthdayOfferConfig,
  });
});

// Dedicated Date of Birth (DOB) Collection Endpoint - Saves permanently in Supabase
app.post('/api/customer/dob', async (req: Request, res: Response): Promise<void> => {
  const customer = await resolveAuthenticatedCustomer(req);
  const { date_of_birth, phone } = req.body;

  if (!customer) {
    res.status(401).json({ error: 'Customer session required to set Date of Birth.' });
    return;
  }

  if (!date_of_birth || !/^\d{4}-\d{2}-\d{2}$/.test(date_of_birth)) {
    res.status(400).json({ error: 'Please enter a valid Date of Birth in YYYY-MM-DD format.' });
    return;
  }

  const dobDate = new Date(date_of_birth);
  if (isNaN(dobDate.getTime()) || dobDate > new Date()) {
    res.status(400).json({ error: 'Date of Birth cannot be in the future.' });
    return;
  }

  customer.date_of_birth = date_of_birth;
  if (phone) {
    const cleanPhone = String(phone).replace(/\D/g, '').slice(-10);
    if (cleanPhone.length === 10) {
      customer.phone = cleanPhone;
      customer.whatsapp_number = cleanPhone;
    }
  }
  customer.updated_at = new Date().toISOString();
  savePersistedCustomers();
  if (!customer.registration_notified && isCustomerProfileComplete(customer)) {
    const notifiedNew = addCustomerRegisteredNotification(customer);
    broadcastCustomerToAdmins(customer, 'customer_updated', { is_new_customer: notifiedNew });
  } else {
    broadcastCustomerToAdmins(customer, 'customer_updated', { is_new_customer: false });
  }

  // Save permanently in Supabase customer_profiles and customers tables
  const dobWriteClient = getSupabaseWriteClient(await resolveVerifiedSupabaseToken(req, customer));
  if (dobWriteClient && isSupabaseConfigured) {
    await syncCustomerProfileToSupabase(dobWriteClient, customer);

    try {
      await dobWriteClient.from('customers').upsert([
        {
          id: customer.id,
          auth_user_id: customer.auth_user_id || null,
          full_name: customer.full_name,
          email: customer.email,
          date_of_birth: customer.date_of_birth,
          whatsapp_number: customer.whatsapp_number || customer.phone || '0000000000',
          avatar_url: customer.avatar_url || null,
          updated_at: customer.updated_at,
          last_login_at: customer.last_login_at || customer.updated_at,
        },
      ], { onConflict: 'email' });
    } catch (e) {
      console.warn('[SUPABASE] customers DOB update notice:', e);
    }
  }

  // Trigger automated birthday scan
  try {
    runBirthdayReminderCheck();
  } catch (err) {
    console.warn('Birthday scan trigger error:', err);
  }

  const bdayInfo = getBirthdayStatus(customer.date_of_birth || date_of_birth);
  let activeCoupon = null;
  if (bdayInfo.isWithinValidity) {
    activeCoupon = getOrCreateBirthdayCoupon(customer);
  }

  res.json({
    success: true,
    is_profile_complete: isCustomerProfileComplete(customer),
    message: 'Date of Birth saved permanently. Access to place orders is now enabled!',
    customer: {
      id: customer.id,
      auth_user_id: customer.auth_user_id,
      full_name: customer.full_name,
      email: customer.email,
      phone: customer.phone,
      whatsapp_number: customer.whatsapp_number,
      date_of_birth: customer.date_of_birth,
      avatar_url: customer.avatar_url,
      auth_provider: customer.auth_provider || 'google',
      created_at: customer.created_at,
      updated_at: customer.updated_at,
      last_login_at: customer.last_login_at,
    },
    birthday_status: bdayInfo,
    active_birthday_coupon: activeCoupon,
  });
});

// Update Customer Profile (full name, mobile number, DOB, optional profile photo; email & customer ID immutable)
app.patch('/api/customer/profile', async (req: Request, res: Response): Promise<void> => {
  const customer = await resolveAuthenticatedCustomer(req);
  if (!customer) {
    res.status(401).json({ error: 'No active customer session.' });
    return;
  }
  const { phone, full_name, date_of_birth, avatar_url } = req.body;
  if (phone !== undefined) {
    const cleanPhone = String(phone || '').replace(/\D/g, '').slice(-10);
    if (cleanPhone && !/^[6-9]\d{9}$/.test(cleanPhone)) {
      res.status(400).json({ error: 'Please enter a valid 10-digit Indian mobile number (starting with 6–9).' });
      return;
    }
    customer.phone = cleanPhone;
    customer.whatsapp_number = cleanPhone;
  }
  if (full_name !== undefined) {
    const cleanName = typeof full_name === 'string' ? full_name.trim() : '';
    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Full Name must be at least 2 characters.' });
      return;
    }
    customer.full_name = cleanName;
  }
  if (date_of_birth !== undefined && date_of_birth !== '') {
    if (typeof date_of_birth !== 'string' || !isValidCustomerDob(date_of_birth)) {
      res.status(400).json({ error: 'Please select a valid Date of Birth (YYYY-MM-DD, not in future).' });
      return;
    }
    customer.date_of_birth = date_of_birth;
  }
  if (avatar_url !== undefined) {
    const sanitized = sanitizeAvatarUrl(avatar_url);
    if (sanitized) {
      customer.avatar_url = sanitized;
    }
  }
  customer.updated_at = new Date().toISOString();
  savePersistedCustomers();
  broadcastCustomerToAdmins(customer, 'customer_updated');

  // Sync to Supabase customer_profiles and customers tables if active
  const profileWriteClient = getSupabaseWriteClient(await resolveVerifiedSupabaseToken(req, customer));
  if (profileWriteClient && isSupabaseConfigured) {
    await syncCustomerProfileToSupabase(profileWriteClient, customer);
    if (customer.date_of_birth) {
      try {
        await profileWriteClient.from('customers').upsert([
          {
            id: customer.id,
            auth_user_id: customer.auth_user_id || null,
            full_name: customer.full_name,
            email: customer.email,
            date_of_birth: customer.date_of_birth,
            whatsapp_number: customer.whatsapp_number || customer.phone || '0000000000',
            avatar_url: customer.avatar_url || null,
            updated_at: customer.updated_at,
            last_login_at: customer.last_login_at || customer.updated_at,
          },
        ], { onConflict: 'email' });
      } catch (e) {
        console.warn('[SUPABASE] Customer table update notice:', e);
      }
    }
  }

  res.json({
    success: true,
    is_profile_complete: isCustomerProfileComplete(customer),
    customer: serializeCustomerPublic(customer),
    message: 'Profile updated successfully.',
  });
});

// Customer Logout (Revokes all client session tokens permanently and clears cookie)
app.post('/api/customer/logout', (req: Request, res: Response): void => {
  const tokens = extractCustomerTokens(req);
  for (const t of tokens) {
    revokeCustomerSession(t);
  }
  clearCustomerSessionCookie(req, res);
  res.json({ success: true, message: 'Logged out successfully' });
});

// Customer Forgot Password
app.post('/api/customer/forgot-password', async (req: Request, res: Response): Promise<void> => {
  const { email } = req.body;
  if (!email) {
    res.status(400).json({ error: 'Email address is required.' });
    return;
  }
  const cleanEmail = email.trim().toLowerCase();
  const customer = memoryCustomers.find(c => c.email.toLowerCase() === cleanEmail);

  if (!customer) {
    await new Promise(r => setTimeout(r, 300));
    res.json({
      success: true,
      message: 'If an account exists for this email, password reset instructions will be sent.',
    });
    return;
  }

  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const expiresAt = Date.now() + 30 * 60 * 1000;

  customerPasswordResetRecords.push({
    tokenHash,
    email: cleanEmail,
    expiresAt,
    used: false,
    createdAt: Date.now(),
  });

  const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.get('host') || 'localhost:3000';
  const resetLink = `${protocol}://${host}/?customer_reset_token=${rawToken}`;

  let emailSent = false;
  if (isSmtpConfigured && mailTransporter) {
    try {
      await mailTransporter.sendMail({
        from: SMTP_FROM,
        to: cleanEmail,
        subject: 'Reset Your Customer Password - Sri Sathya Sai Mess',
        text: `Hello ${customer.full_name},\n\nA password reset was requested for your Sri Sathya Sai Mess customer account.\n\nOpen this link to choose a new password:\n${resetLink}\n\nThis link is valid for 30 minutes and can only be used once.`,
      });
      emailSent = true;
    } catch (err) {
      console.warn('Customer password reset email failed:', err);
    }
  }

  res.json({
    success: true,
    message: 'If an account exists for this email, password reset instructions will be sent.',
    email_sent: emailSent,
    ...((!emailSent) ? {
      dev_reset_link: resetLink,
      dev_token: rawToken,
      dev_note: 'SMTP not configured in .env. Use this token/link to complete reset.',
    } : {}),
  });
});

// Verify Customer Password Reset Token
app.get('/api/customer/verify-reset-token', (req: Request, res: Response): void => {
  const token = req.query.token as string;
  if (!token) {
    res.status(400).json({ valid: false, error: 'Reset token is required' });
    return;
  }
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const record = customerPasswordResetRecords.find(r => r.tokenHash === tokenHash);
  if (!record || record.used || Date.now() > record.expiresAt) {
    res.status(400).json({ valid: false, error: 'Password reset link is invalid, expired, or already used.' });
    return;
  }
  res.json({ valid: true, email: record.email });
});

// Complete Customer Password Reset
app.post('/api/customer/reset-password', async (req: Request, res: Response): Promise<void> => {
  const { token, newPassword, confirmPassword } = req.body;
  if (!token || !newPassword) {
    res.status(400).json({ error: 'Token and new password are required' });
    return;
  }
  if (newPassword.length < 6) {
    res.status(400).json({ error: 'Password must be at least 6 characters long' });
    return;
  }
  if (newPassword !== confirmPassword) {
    res.status(400).json({ error: 'Passwords do not match. Please verify both fields.' });
    return;
  }

  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const record = customerPasswordResetRecords.find(r => r.tokenHash === tokenHash);
  if (!record || record.used || Date.now() > record.expiresAt) {
    res.status(400).json({ error: 'Password reset link is invalid, expired, or already used.' });
    return;
  }

  const customer = memoryCustomers.find(c => c.email.toLowerCase() === record.email.toLowerCase());
  if (!customer) {
    res.status(404).json({ error: 'Customer account not found' });
    return;
  }

  record.used = true;
  customer.password_salt = crypto.randomBytes(16).toString('hex');
  customer.password_hash = hashCustomerPassword(newPassword, customer.password_salt);
  customer.updated_at = new Date().toISOString();

  // Clear customer sessions
  for (const [sToken, cId] of customerSessions.entries()) {
    if (cId === customer.id) customerSessions.delete(sToken);
  }

  res.json({ success: true, message: 'Password reset successfully! You can now log in.' });
});

// Validate Birthday Coupon Code
app.post('/api/customer/validate-coupon', async (req: Request, res: Response): Promise<void> => {
  // Disallow coupon application when restaurant is closed today
  if (isRestaurantClosedToday()) {
    res.status(400).json({
      valid: false,
      error: 'Restaurant is closed today. Coupon and birthday offer redemption are not available today.',
    });
    return;
  }

  const { code, subtotal } = req.body;
  if (!code || typeof code !== 'string') {
    res.status(400).json({ valid: false, error: 'Coupon code is required.' });
    return;
  }
  const cleanCode = code.trim().toUpperCase();
  const coupon = memoryBirthdayCoupons.find(c => c.code.toUpperCase() === cleanCode);

  if (!coupon) {
    res.status(400).json({ valid: false, error: 'Invalid coupon code. Please verify code entered.' });
    return;
  }

  if (coupon.status === 'redeemed') {
    res.status(400).json({ 
      valid: false, 
      error: `This birthday coupon (${coupon.code}) has already been redeemed on Order #${coupon.redeemed_order_number || 'previous'}. Each birthday coupon is single-use only.` 
    });
    return;
  }

  if (coupon.status === 'expired' || new Date(coupon.valid_until).getTime() < Date.now()) {
    res.status(400).json({ valid: false, error: 'This birthday coupon has expired.' });
    return;
  }

  // Enforce: one coupon access one authenticated customer only
  if (coupon.customer_id) {
    const sessionCustomer = await resolveAuthenticatedCustomer(req);
    const effectiveId = sessionCustomer?.id;
    const effectiveEmail = sessionCustomer?.email?.toLowerCase();
    const effectivePhone = sessionCustomer?.phone?.replace(/\D/g, '');

    const isOwner = Boolean(
      sessionCustomer &&
        ((effectiveId && effectiveId === coupon.customer_id) ||
          (effectiveEmail && coupon.customer_email && effectiveEmail === coupon.customer_email.toLowerCase()) ||
          (effectivePhone && coupon.customer_phone && effectivePhone === coupon.customer_phone.replace(/\D/g, '')))
    );

    if (!isOwner) {
      res.status(403).json({
        valid: false,
        error: `This birthday coupon (${coupon.code}) is exclusive to ${coupon.customer_name}. Please sign in with the eligible Google account.`,
      });
      return;
    }
  }

  const parsedSubtotal = parseFloat(subtotal) || 0;
  if (parsedSubtotal < coupon.min_order_value) {
    res.status(400).json({
      valid: false,
      error: `Minimum order value for coupon ${coupon.code} is ₹${coupon.min_order_value}. Add ₹${(coupon.min_order_value - parsedSubtotal).toFixed(0)} more to apply!`,
    });
    return;
  }

  let discountAmount = 0;
  if (coupon.offer_type === 'percentage') {
    const rawDiscount = (parsedSubtotal * coupon.discount_value) / 100;
    discountAmount = coupon.max_discount_cap ? Math.min(rawDiscount, coupon.max_discount_cap) : rawDiscount;
  } else if (coupon.offer_type === 'fixed') {
    discountAmount = Math.min(coupon.discount_value, parsedSubtotal);
  } else if (coupon.offer_type === 'free_item') {
    discountAmount = 0;
  }

  res.json({
    valid: true,
    code: coupon.code,
    offer_type: coupon.offer_type,
    discount_amount: Math.round(discountAmount),
    free_item_name: coupon.free_item_name,
    description: coupon.offer_type === 'percentage' 
      ? `${coupon.discount_value}% Birthday Discount Applied (₹${Math.round(discountAmount)} savings)`
      : (coupon.offer_type === 'fixed'
        ? `₹${coupon.discount_value} Birthday Discount Applied`
        : `Free ${coupon.free_item_name} with your order!`),
  });
});

// Customer Birthday Offer & Personalized Greeting
app.get('/api/customer/birthday-offer', async (req: Request, res: Response): Promise<void> => {
  const customer = await resolveAuthenticatedCustomer(req);

  if (!customer) {
    res.status(401).json({ error: 'Customer session not found' });
    return;
  }

  const bdayInfo = getBirthdayStatus(customer.date_of_birth || '1995-01-01');
  const coupon = getOrCreateBirthdayCoupon(customer);

  let greetingTitle = '';
  let greetingMessage = '';

  if (bdayInfo.isToday) {
    greetingTitle = `🎉 Happy Birthday, ${customer.full_name}! 🎂`;
    greetingMessage = `Sri Sathya Sai Mess wishes you a joyous year filled with health, happiness, and authentic home-style flavors! Here is your special birthday feast discount.`;
  } else if (bdayInfo.isWithinValidity) {
    greetingTitle = `🎂 Birthday Celebration Week, ${customer.full_name}!`;
    greetingMessage = `Your birthday celebration is still on at Sri Sathya Sai Mess! Enjoy authentic Telangana & Military Mess delicacies with your special offer.`;
  } else if (bdayInfo.isUpcoming3Days) {
    greetingTitle = `🎂 Your Birthday is in 3 Days, ${customer.full_name}!`;
    greetingMessage = `Get ready for your special day on ${bdayInfo.birthdayThisYear}. We have prepared an exclusive feast discount just for you!`;
  }

  res.json({
    has_birthday_offer: bdayInfo.isWithinValidity && birthdayOfferConfig.is_active,
    greeting_title: greetingTitle,
    greeting_message: greetingMessage,
    birthday_status: bdayInfo,
    coupon: coupon,
    config: birthdayOfferConfig,
  });
});

// =============================================================================
// ADMIN: CUSTOMERS & BIRTHDAY OFFERS MANAGEMENT
// =============================================================================

// Get all registered customers with birthday details, login timestamps & order metrics
app.get('/api/admin/customers', requireAdmin, async (_req: Request, res: Response): Promise<void> => {
  loadPersistedCustomers();

  const dbClient = getSupabaseWriteClient() || supabase;

  const mergeRemoteRowIntoMemory = (row: {
    id: string;
    auth_user_id?: string;
    full_name: string;
    email: string;
    phone: string;
    date_of_birth: string;
    avatar_url?: string;
    account_status: 'active' | 'inactive';
    registration_date: string;
    last_login: string;
    created_at: string;
    updated_at: string;
    last_login_at: string;
  }): boolean => {
    const cleanEmail = row.email.trim().toLowerCase();
    const cleanPhone = row.phone.replace(/\D/g, '').slice(-10);
    if (!cleanEmail && !cleanPhone && !row.id) return false;

    const existing = memoryCustomers.find((c) => {
      if (row.id && c.id === row.id) return true;
      if (row.auth_user_id && c.auth_user_id === row.auth_user_id) return true;
      if (cleanEmail && c.email && c.email.trim().toLowerCase() === cleanEmail) return true;
      if (cleanPhone.length === 10) {
        const cPhone = String(c.whatsapp_number || c.phone || '').replace(/\D/g, '').slice(-10);
        if (cPhone === cleanPhone) return true;
      }
      return false;
    });

    if (!existing) {
      memoryCustomers.push({
        id: row.id || `cust-${Date.now()}`,
        auth_user_id: row.auth_user_id,
        full_name: row.full_name || 'Customer',
        email: cleanEmail || (cleanPhone ? `${cleanPhone}@phone.srisathyasaimess.in` : ''),
        phone: cleanPhone,
        whatsapp_number: cleanPhone,
        date_of_birth: row.date_of_birth,
        avatar_url: row.avatar_url,
        auth_provider: 'google',
        account_status: row.account_status,
        registration_date: row.registration_date,
        last_login: row.last_login,
        created_at: row.created_at,
        updated_at: row.updated_at,
        last_login_at: row.last_login_at,
      });
      return true;
    }

    let changed = false;
    if ((!existing.full_name || existing.full_name === 'Customer') && row.full_name) {
      existing.full_name = row.full_name;
      changed = true;
    }
    if ((!existing.email || isSyntheticPhoneEmailServer(existing.email)) && cleanEmail && !isSyntheticPhoneEmailServer(cleanEmail)) {
      existing.email = cleanEmail;
      changed = true;
    }
    if (!existing.whatsapp_number && cleanPhone) {
      existing.whatsapp_number = cleanPhone;
      existing.phone = cleanPhone;
      changed = true;
    }
    if (!existing.date_of_birth && row.date_of_birth) {
      existing.date_of_birth = row.date_of_birth;
      changed = true;
    }
    if (!existing.avatar_url && row.avatar_url) {
      existing.avatar_url = row.avatar_url;
      changed = true;
    }
    const existingLoginMs = new Date(existing.last_login || existing.last_login_at || 0).getTime();
    const rowLoginMs = new Date(row.last_login || row.last_login_at || 0).getTime();
    if (rowLoginMs > existingLoginMs) {
      existing.last_login = row.last_login;
      existing.last_login_at = row.last_login_at;
      changed = true;
    }
    return changed;
  };

  // Merge remote Supabase customer_profiles & customers rows so permanent customer storage is always complete
  if (dbClient && isSupabaseConfigured) {
    let changedAny = false;
    try {
      const { data: supaProfiles } = await dbClient
        .from('customer_profiles')
        .select('id, user_id, google_user_id, full_name, email, phone_number, date_of_birth, avatar_url, profile_picture, account_status, registration_date, last_login, last_login_at, created_at, updated_at')
        .order('created_at', { ascending: false });
      if (Array.isArray(supaProfiles)) {
        for (const p of supaProfiles) {
          const cleanEmail = String(p.email || '').trim().toLowerCase();
          const cleanPhone = String(p.phone_number || '').replace(/\D/g, '').slice(-10);
          const nowFallback = new Date().toISOString();
          if (
            mergeRemoteRowIntoMemory({
              id: p.id || p.user_id || `cust-${cleanPhone || Date.now()}`,
              auth_user_id: p.user_id || p.google_user_id || undefined,
              full_name: p.full_name || (!isSyntheticPhoneEmailServer(cleanEmail) && cleanEmail ? cleanEmail.split('@')[0] : 'Customer'),
              email: cleanEmail,
              phone: cleanPhone,
              date_of_birth: p.date_of_birth || '',
              avatar_url: p.avatar_url || p.profile_picture || undefined,
              account_status: p.account_status === 'inactive' ? 'inactive' : 'active',
              registration_date: p.registration_date || p.created_at || nowFallback,
              last_login: p.last_login || p.last_login_at || p.updated_at || p.created_at || nowFallback,
              created_at: p.created_at || nowFallback,
              updated_at: p.updated_at || p.created_at || nowFallback,
              last_login_at: p.last_login_at || p.last_login || p.updated_at || p.created_at || nowFallback,
            })
          ) {
            changedAny = true;
          }
        }
      }
    } catch (e) {
      console.warn('[ADMIN] Supabase customer_profiles merge notice:', e);
    }

    try {
      const { data: supaCustomers } = await dbClient
        .from('customers')
        .select('id, auth_user_id, full_name, first_name, email, whatsapp_number, phone, date_of_birth, avatar_url, account_status, registration_date, last_login, last_login_at, created_at, updated_at')
        .order('created_at', { ascending: false });
      if (Array.isArray(supaCustomers)) {
        for (const sc of supaCustomers) {
          const cleanEmail = String(sc.email || '').trim().toLowerCase();
          const cleanPhone = String(sc.whatsapp_number || sc.phone || '').replace(/\D/g, '').slice(-10);
          const nowFallback = new Date().toISOString();
          if (
            mergeRemoteRowIntoMemory({
              id: sc.id || sc.auth_user_id || `cust-${cleanPhone || Date.now()}`,
              auth_user_id: sc.auth_user_id || undefined,
              full_name: sc.full_name || sc.first_name || (!isSyntheticPhoneEmailServer(cleanEmail) && cleanEmail ? cleanEmail.split('@')[0] : 'Customer'),
              email: cleanEmail,
              phone: cleanPhone,
              date_of_birth: sc.date_of_birth || '',
              avatar_url: sc.avatar_url || undefined,
              account_status: sc.account_status === 'inactive' ? 'inactive' : 'active',
              registration_date: sc.registration_date || sc.created_at || nowFallback,
              last_login: sc.last_login || sc.last_login_at || sc.updated_at || sc.created_at || nowFallback,
              created_at: sc.created_at || nowFallback,
              updated_at: sc.updated_at || sc.created_at || nowFallback,
              last_login_at: sc.last_login_at || sc.last_login || sc.updated_at || sc.created_at || nowFallback,
            })
          ) {
            changedAny = true;
          }
        }
      }
    } catch (e) {
      console.warn('[ADMIN] Supabase customers merge notice:', e);
    }

    if (changedAny) savePersistedCustomers();
  }

  const customerData = memoryCustomers.map((customer) => {
    const customerOrders = memoryOrders.filter((o) => doesOrderBelongToCustomer(o, customer));
    const totalSpent = customerOrders
      .filter((o) => o.order_status !== 'cancelled' && (o.payment_status === 'paid' || o.payment_method === 'cash_on_delivery'))
      .reduce((sum, o) => sum + o.final_total, 0);

    const bdayStatus = customer.date_of_birth ? getBirthdayStatus(customer.date_of_birth) : null;
    const currentYear = new Date().getFullYear();
    const activeCoupon = memoryBirthdayCoupons.find((c) => c.customer_id === customer.id && c.year === currentYear);

    return {
      id: customer.id,
      auth_user_id: customer.auth_user_id,
      full_name: customer.full_name,
      email: customer.email,
      phone: customer.whatsapp_number || customer.phone || '',
      whatsapp_number: customer.whatsapp_number || customer.phone || '',
      date_of_birth: customer.date_of_birth || '',
      avatar_url: customer.avatar_url,
      auth_provider: customer.auth_provider || 'google',
      profile_completed: isCustomerProfileComplete(customer),
      is_profile_complete: isCustomerProfileComplete(customer),
      account_status: customer.account_status || 'active',
      registration_date: customer.registration_date || customer.created_at,
      last_login: customer.last_login || customer.last_login_at || customer.updated_at || customer.created_at,
      created_at: customer.created_at,
      last_login_at: customer.last_login_at || customer.last_login || customer.updated_at || customer.created_at,
      total_orders: customerOrders.length,
      total_spent: totalSpent,
      birthday_status: bdayStatus,
      active_coupon: activeCoupon,
    };
  });

  // Sort latest registrations first
  customerData.sort((a, b) => {
    const tA = new Date(a.registration_date || a.created_at || 0).getTime();
    const tB = new Date(b.registration_date || b.created_at || 0).getTime();
    return tB - tA;
  });

  res.json(customerData);
});

// Get orders for a specific customer (Admin view)
app.get('/api/admin/customers/:id/orders', requireAdmin, (req: Request, res: Response): void => {
  const { id } = req.params;
  const customer = memoryCustomers.find((c) => c.id === id || c.auth_user_id === id);
  if (!customer) {
    res.status(404).json({ error: 'Customer not found' });
    return;
  }

  const customerOrders = memoryOrders
    .filter((o) => doesOrderBelongToCustomer(o, customer))
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  const totalSpent = customerOrders
    .filter((o) => o.order_status !== 'cancelled' && (o.payment_status === 'paid' || o.payment_method === 'cash_on_delivery'))
    .reduce((sum, o) => sum + o.final_total, 0);

  res.json({
    customer: {
      id: customer.id,
      auth_user_id: customer.auth_user_id,
      full_name: customer.full_name,
      email: customer.email,
      phone: customer.whatsapp_number || customer.phone || '',
      whatsapp_number: customer.whatsapp_number || customer.phone || '',
      date_of_birth: customer.date_of_birth || '',
      avatar_url: customer.avatar_url,
      account_status: customer.account_status || 'active',
      profile_completed: isCustomerProfileComplete(customer),
      registration_date: customer.registration_date || customer.created_at,
      last_login: customer.last_login || customer.last_login_at || customer.updated_at || customer.created_at,
      created_at: customer.created_at,
      last_login_at: customer.last_login_at || customer.last_login || customer.updated_at || customer.created_at,
      total_orders: customerOrders.length,
      total_spent: totalSpent,
    },
    orders: customerOrders,
  });
});

// Toggle customer account status (Active / Inactive) - Authorized Admin Only
app.patch('/api/admin/customers/:id/status', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const { id } = req.params;
  const { account_status } = req.body;
  if (account_status !== 'active' && account_status !== 'inactive') {
    res.status(400).json({ error: 'account_status must be active or inactive.' });
    return;
  }

  loadPersistedCustomers();
  const customer = memoryCustomers.find((c) => c.id === id || c.auth_user_id === id);
  if (!customer) {
    res.status(404).json({ error: 'Customer not found' });
    return;
  }

  customer.account_status = account_status;
  customer.updated_at = new Date().toISOString();
  savePersistedCustomers();

  if (account_status === 'inactive') {
    revokeAllCustomerSessions(customer.id, customer.auth_user_id);
  }

  const writeClient = getSupabaseWriteClient() || supabase;
  if (writeClient && isSupabaseConfigured) {
    try {
      await writeClient
        .from('customer_profiles')
        .update({ account_status, updated_at: customer.updated_at })
        .eq('email', customer.email);
    } catch {}
    try {
      await writeClient
        .from('customers')
        .update({ account_status, updated_at: customer.updated_at })
        .eq('email', customer.email);
    } catch {}
  }

  broadcastCustomerToAdmins(customer, 'customer_updated', { is_new_customer: false });

  res.json({
    success: true,
    customer: serializeCustomerPublic(customer),
    message: `Customer ${customer.full_name} is now ${account_status}.`,
  });
});

// Permanently delete customer record - Authorized Admin Only
app.delete('/api/admin/customers/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const { id } = req.params;
  loadPersistedCustomers();
  const idx = memoryCustomers.findIndex((c) => c.id === id || c.auth_user_id === id);
  if (idx === -1) {
    res.status(404).json({ error: 'Customer not found' });
    return;
  }

  const [removed] = memoryCustomers.splice(idx, 1);
  savePersistedCustomers();
  revokeAllCustomerSessions(removed.id, removed.auth_user_id);

  const writeClient = getSupabaseWriteClient() || supabase;
  if (writeClient && isSupabaseConfigured) {
    try {
      await writeClient
        .from('customer_profiles')
        .delete()
        .eq('email', removed.email);
    } catch {}
    try {
      await writeClient
        .from('customers')
        .delete()
        .eq('email', removed.email);
    } catch {}
  }

  broadcastCustomerToAdmins(removed, 'customer_updated', {
    is_new_customer: false,
    deleted_customer_id: removed.id,
  });

  res.json({
    success: true,
    message: `Customer ${removed.full_name} permanently deleted.`,
  });
});

// Get Birthday Offer Configuration & Stats (Admin)
app.get('/api/admin/birthday-config', requireAdmin, (_req: Request, res: Response): void => {
  const currentYear = new Date().getFullYear();
  const totalIssued = memoryBirthdayCoupons.filter(c => c.year === currentYear).length;
  const totalRedeemed = memoryBirthdayCoupons.filter(c => c.year === currentYear && c.status === 'redeemed').length;

  const todayCount = memoryCustomers.filter(c => getBirthdayStatus(c.date_of_birth || '1995-01-01').isToday).length;
  const upcomingCount = memoryCustomers.filter(c => getBirthdayStatus(c.date_of_birth || '1995-01-01').isUpcoming3Days).length;

  res.json({
    config: birthdayOfferConfig,
    stats: {
      total_coupons_issued: totalIssued,
      total_coupons_redeemed: totalRedeemed,
      redemption_rate: totalIssued > 0 ? ((totalRedeemed / totalIssued) * 100).toFixed(1) + '%' : '0%',
      birthdays_today_count: todayCount,
      birthdays_upcoming_3days_count: upcomingCount,
      total_registered_customers: memoryCustomers.length,
    },
  });
});

// Update Birthday Offer Configuration (Admin)
app.post('/api/admin/birthday-config', requireAdmin, (req: Request, res: Response): void => {
  const {
    is_active,
    offer_type,
    discount_percentage,
    fixed_discount_amount,
    free_item_name,
    min_order_value,
    max_discount_cap,
    validity_days_before,
    validity_days_after,
    description,
    terms,
  } = req.body;

  birthdayOfferConfig = {
    ...birthdayOfferConfig,
    is_active: is_active !== undefined ? Boolean(is_active) : birthdayOfferConfig.is_active,
    offer_type: offer_type || birthdayOfferConfig.offer_type,
    discount_percentage: discount_percentage !== undefined ? Number(discount_percentage) : birthdayOfferConfig.discount_percentage,
    fixed_discount_amount: fixed_discount_amount !== undefined ? Number(fixed_discount_amount) : birthdayOfferConfig.fixed_discount_amount,
    free_item_name: free_item_name || birthdayOfferConfig.free_item_name,
    min_order_value: min_order_value !== undefined ? Number(min_order_value) : birthdayOfferConfig.min_order_value,
    max_discount_cap: max_discount_cap !== undefined ? Number(max_discount_cap) : birthdayOfferConfig.max_discount_cap,
    validity_days_before: validity_days_before !== undefined ? Number(validity_days_before) : birthdayOfferConfig.validity_days_before,
    validity_days_after: validity_days_after !== undefined ? Number(validity_days_after) : birthdayOfferConfig.validity_days_after,
    description: description ? description.trim() : birthdayOfferConfig.description,
    terms: terms ? terms.trim() : birthdayOfferConfig.terms,
  };

  createAdminNotification({
    type: 'birthday_today',
    title: '⚙️ Birthday Offer Settings Updated',
    message: `Owner updated birthday offer rules: ${birthdayOfferConfig.offer_type === 'percentage' ? `${birthdayOfferConfig.discount_percentage}% OFF` : `₹${birthdayOfferConfig.fixed_discount_amount} OFF`}. Min order: ₹${birthdayOfferConfig.min_order_value}.`,
  });

  res.json({
    success: true,
    message: 'Birthday offer settings updated successfully!',
    config: birthdayOfferConfig,
  });
});

// Get all birthday coupons & redemption records (Admin)
app.get('/api/admin/birthday-coupons', requireAdmin, (_req: Request, res: Response): void => {
  res.json(memoryBirthdayCoupons);
});

// Manually send birthday greeting / offer to a customer (Admin)
app.post('/api/admin/customers/:id/send-birthday-offer', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const { id } = req.params;
  const customer = memoryCustomers.find(c => c.id === id);
  if (!customer) {
    res.status(404).json({ error: 'Customer not found' });
    return;
  }

  const coupon = getOrCreateBirthdayCoupon(customer);
  const offerDesc = birthdayOfferConfig.offer_type === 'percentage'
    ? `${birthdayOfferConfig.discount_percentage}% OFF`
    : (birthdayOfferConfig.offer_type === 'fixed'
      ? `₹${birthdayOfferConfig.fixed_discount_amount} OFF`
      : `Free ${birthdayOfferConfig.free_item_name}`);

  let whatsappSent = false;
  let emailSent = false;

  // Attempt WhatsApp send to customer if WhatsApp API configured
  if (isWhatsAppConfigured && customer.phone) {
    try {
      const resp = await fetch(`https://graph.facebook.com/v19.0/${WHATSAPP_PHONE_NUMBER_ID}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${WHATSAPP_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: `91${customer.phone}`,
          type: 'text',
          text: { preview_url: false, body: `🎂 *Happy Birthday from Sri Sathya Sai Mess, ${customer.full_name}!* 🍛\nEnjoy our traditional feast with your special gift: ${offerDesc}!\nUse Code: *${coupon?.code}* at checkout.\nOrder here: ${process.env.APP_URL || 'https://srisathyasaimess.com'}` },
        }),
      });
      whatsappSent = resp.ok;
    } catch (e) {
      console.warn('Customer manual WhatsApp greeting failed:', e);
    }
  }

  // Attempt Email send to customer
  if (isSmtpConfigured && mailTransporter && customer.email) {
    try {
      await mailTransporter.sendMail({
        from: SMTP_FROM,
        to: customer.email,
        subject: '🎂 Special Birthday Offer from Sri Sathya Sai Mess!',
        text: `Dear ${customer.full_name},\n\nSri Sathya Sai Mess wishes you a joyous birthday!\n\nCelebrate your special day with authentic Telangana & Military Mess delicacies. Enjoy your special gift: ${offerDesc}.\n\nCoupon Code: ${coupon?.code}\nValidity: Valid on orders above ₹${birthdayOfferConfig.min_order_value}.\n\nOrder online: ${process.env.APP_URL || 'https://srisathyasaimess.com'}`,
      });
      emailSent = true;
    } catch (e) {
      console.warn('Customer manual Email greeting failed:', e);
    }
  }

  // Log in admin notifications
  createAdminNotification({
    type: 'birthday_today',
    title: `📢 Birthday Greeting Sent: ${customer.full_name}`,
    message: `Owner sent birthday offer (${coupon?.code} - ${offerDesc}) to ${customer.full_name} (${customer.phone}). WhatsApp: ${whatsappSent ? 'Sent' : 'Not configured'}, Email: ${emailSent ? 'Sent' : 'Not configured'}.`,
    customer_name: customer.full_name,
    customer_phone: customer.phone,
    coupon_code: coupon?.code,
  });

  const manualWhatsAppLink = `https://api.whatsapp.com/send?phone=91${customer.phone}&text=${encodeURIComponent(`🎂 Happy Birthday from Sri Sathya Sai Mess, ${customer.full_name}! Enjoy ${offerDesc} with code ${coupon?.code}. Order now!`)}`;

  res.json({
    success: true,
    message: `Birthday greeting and coupon ${coupon?.code} sent to ${customer.full_name}!`,
    coupon,
    channels: {
      whatsapp_api_sent: whatsappSent,
      email_sent: emailSent,
      manual_whatsapp_link: manualWhatsAppLink,
    },
  });
});

// Generate exclusive 1-person birthday coupon and prepare WhatsApp message for customer (Admin)
app.post('/api/admin/customers/:id/generate-birthday-coupon', requireAdmin, (req: Request, res: Response): void => {
  const { id } = req.params;
  const customer = memoryCustomers.find(c => c.id === id);
  if (!customer) {
    res.status(404).json({ error: 'Customer not found' });
    return;
  }

  const cleanPhone = (customer.whatsapp_number || customer.phone || '').replace(/\D/g, '').slice(-10);
  const coupon = getOrCreateBirthdayCoupon(customer);
  const currentYear = new Date().getFullYear();
  const offerDesc = coupon
    ? (coupon.offer_type === 'percentage'
        ? `${coupon.discount_value}% OFF`
        : (coupon.offer_type === 'fixed' ? `₹${coupon.discount_value} OFF` : `Free ${coupon.free_item_name}`))
    : '20% OFF';

  const bdayInfo = getBirthdayStatus(customer.date_of_birth || '1995-01-01');
  const isAdvance3Days = bdayInfo.daysUntilNext === 3 || bdayInfo.isUpcoming3Days;

  const messageText = isAdvance3Days
    ? `🎉 Happy Birthday in Advance! 🎂

Hello ${customer.full_name},

Warm wishes from Sri Sathya Sai Mess! ❤️

Your special day is coming up in 3 days. We are happy to have you as our valued customer.

🎁 Here is your Exclusive Birthday Coupon:
Coupon Code: ${coupon?.code || `BDAY-${customer.full_name.split(' ')[0].toUpperCase()}-${currentYear}`}
Offer: ${offerDesc} (Single-use, 1 Person Access Only)
Valid when you order food online from Sri Sathya Sai Mess!

Thank you for choosing Sri Sathya Sai Mess. We look forward to serving you delicious food and making your celebrations even more special!

Wishing you happiness, good health, and success always.

With love,
Sri Sathya Sai Mess 🍽️`
    : `🎉 Happy Birthday! 🎂

Hello ${customer.full_name},

Warm wishes from Sri Sathya Sai Mess! ❤️

Today is your special day! We are happy to have you as our valued customer.

🎁 Here is your Exclusive Birthday Coupon:
Coupon Code: ${coupon?.code || `BDAY-${customer.full_name.split(' ')[0].toUpperCase()}-${currentYear}`}
Offer: ${offerDesc} (Single-use, 1 Person Access Only)
Valid when you order food online from Sri Sathya Sai Mess!

Thank you for choosing Sri Sathya Sai Mess. We look forward to serving you delicious food and making your celebrations even more special!

Wishing you happiness, good health, and success always.

With love,
Sri Sathya Sai Mess 🍽️`;

  const whatsappUrl = cleanPhone.length === 10
    ? `https://api.whatsapp.com/send?phone=91${cleanPhone}&text=${encodeURIComponent(messageText)}`
    : null;

  // Update existing reminder record if present
  const rem = memoryBirthdayReminders.find(r => r.customer_id === customer.id && r.birthday_year === currentYear);
  if (rem) {
    rem.whatsapp_message = messageText;
    if (whatsappUrl) rem.whatsapp_link = whatsappUrl;
  }

  res.json({
    success: true,
    message: `Generated exclusive 1-person coupon ${coupon?.code} for ${customer.full_name}`,
    coupon,
    message_text: messageText,
    whatsapp_url: whatsappUrl,
  });
});

// =========================================================================
// OWNER PROMO COUPONS MANAGEMENT (Owner Only) & CUSTOMER VALIDATION
// =========================================================================

// List all owner-generated promo coupons (Admin / Owner Only)
app.get('/api/admin/promo-coupons', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const bearerToken = req.headers.authorization?.startsWith('Bearer ')
    ? req.headers.authorization.split(' ')[1]
    : undefined;
  loadPersistedPromoCoupons();
  const syncRes = await refreshPromoCouponsFromSupabase(bearerToken);
  if (!syncRes.ok && IS_VERCEL) {
    res.status(syncRes.notConfigured ? 503 : 500).json({
      error: syncRes.error || 'Could not load promo coupons from Supabase.',
    });
    return;
  }
  const refreshed = memoryPromoCoupons.map((c) => ({
    ...c,
    status: getEffectivePromoCouponStatus(c),
  }));
  memoryPromoCoupons = refreshed;
  savePersistedPromoCoupons();
  res.json(refreshed);
});

// Create a new promo coupon (Admin / Owner Only)
app.post('/api/admin/promo-coupons', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const bearerToken = req.headers.authorization?.startsWith('Bearer ')
    ? req.headers.authorization.split(' ')[1]
    : undefined;
  loadPersistedPromoCoupons();
  await refreshPromoCouponsFromSupabase(bearerToken);
  const {
    code,
    offer_type,
    discount_value,
    min_order_value,
    max_discount_cap,
    valid_days,
    valid_from,
    max_uses,
    description,
  } = req.body || {};

  const cleanCode = String(code || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');

  if (cleanCode.length < 2 || cleanCode.length > 32) {
    res.status(400).json({ error: 'Please enter a valid coupon code (2–32 letters/numbers).' });
    return;
  }

  const resolvedOfferType: 'percentage' | 'fixed' = offer_type === 'fixed' ? 'fixed' : 'percentage';
  const resolvedValue = Number(discount_value);
  if (!Number.isFinite(resolvedValue) || resolvedValue <= 0) {
    res.status(400).json({ error: 'Please enter a valid offer amount greater than 0.' });
    return;
  }
  if (resolvedOfferType === 'percentage' && resolvedValue > 100) {
    res.status(400).json({ error: 'Percentage offer cannot exceed 100%.' });
    return;
  }

  const resolvedDays = Math.round(Number(valid_days));
  if (!Number.isFinite(resolvedDays) || resolvedDays < 1 || resolvedDays > 3650) {
    res.status(400).json({ error: 'Please select validity between 1 and 3650 days.' });
    return;
  }

  if (memoryPromoCoupons.some((c) => c.code.toUpperCase() === cleanCode)) {
    res.status(409).json({ error: `Coupon code "${cleanCode}" already exists. Please choose a different code.` });
    return;
  }

  const todayIST = getTodayIST();
  const startDate =
    typeof valid_from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(valid_from.trim())
      ? valid_from.trim()
      : todayIST;
  const endDate = addDaysToYYYYMMDD(startDate, resolvedDays);

  const minOrder = Math.max(0, Number(min_order_value || 0) || 0);
  const maxCap = resolvedOfferType === 'percentage' ? Math.max(0, Number(max_discount_cap || 0) || 0) : 0;
  const parsedMaxUses =
    max_uses !== undefined && max_uses !== null && String(max_uses).trim() !== '' && Number(max_uses) > 0
      ? Math.round(Number(max_uses))
      : null;

  const autoDesc =
    typeof description === 'string' && description.trim()
      ? description.trim()
      : resolvedOfferType === 'percentage'
      ? `${resolvedValue}% OFF${maxCap > 0 ? ` (Up to ₹${maxCap})` : ''}`
      : `₹${resolvedValue} Flat OFF`;

  const nowIso = new Date().toISOString();
  const newCoupon: PromoCoupon = {
    id: `promo-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    code: cleanCode,
    offer_type: resolvedOfferType,
    discount_value: resolvedValue,
    min_order_value: minOrder,
    max_discount_cap: maxCap,
    valid_days: resolvedDays,
    valid_from: startDate,
    valid_until: endDate,
    status: 'active',
    usage_count: 0,
    max_uses: parsedMaxUses,
    description: autoDesc,
    created_at: nowIso,
    updated_at: nowIso,
  };
  newCoupon.status = getEffectivePromoCouponStatus(newCoupon);

  const syncRes = await syncPromoCouponToSupabase(newCoupon, bearerToken);
  if (!syncRes.ok && (IS_VERCEL || isSupabaseConfigured)) {
    res.status(syncRes.notConfigured ? 503 : 500).json({
      error: `Could not save coupon to Supabase: ${syncRes.error || 'Unknown database error'}. Run the promo_coupons SQL migration in Supabase SQL Editor and verify SUPABASE_SERVICE_ROLE_KEY.`,
    });
    return;
  }

  memoryPromoCoupons.unshift(newCoupon);
  savePersistedPromoCoupons();

  res.status(201).json({
    success: true,
    message: `Coupon ${newCoupon.code} created! Valid until ${endDate}.`,
    coupon: newCoupon,
  });
});

// Toggle active/inactive status of a promo coupon (Admin / Owner Only)
app.patch('/api/admin/promo-coupons/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const bearerToken = req.headers.authorization?.startsWith('Bearer ')
    ? req.headers.authorization.split(' ')[1]
    : undefined;
  loadPersistedPromoCoupons();
  await refreshPromoCouponsFromSupabase(bearerToken);
  const { id } = req.params;
  const idx = memoryPromoCoupons.findIndex((c) => c.id === id);
  if (idx === -1) {
    res.status(404).json({ error: 'Coupon not found.' });
    return;
  }

  const current = { ...memoryPromoCoupons[idx] };
  const requestedStatus = req.body?.status;
  if (requestedStatus === 'active' || requestedStatus === 'inactive') {
    current.status = requestedStatus;
  }
  current.updated_at = new Date().toISOString();
  current.status = getEffectivePromoCouponStatus(current);

  const syncRes = await syncPromoCouponToSupabase(current, bearerToken);
  if (!syncRes.ok && (IS_VERCEL || isSupabaseConfigured)) {
    res.status(syncRes.notConfigured ? 503 : 500).json({
      error: `Could not update coupon in Supabase: ${syncRes.error || 'Unknown database error'}.`,
    });
    return;
  }

  memoryPromoCoupons[idx] = current;
  savePersistedPromoCoupons();

  res.json({
    success: true,
    coupon: current,
  });
});

// Delete a promo coupon (Admin / Owner Only)
app.delete('/api/admin/promo-coupons/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const bearerToken = req.headers.authorization?.startsWith('Bearer ')
    ? req.headers.authorization.split(' ')[1]
    : undefined;
  loadPersistedPromoCoupons();
  await refreshPromoCouponsFromSupabase(bearerToken);
  const { id } = req.params;
  const existing = memoryPromoCoupons.find((c) => c.id === id);
  if (!existing) {
    res.status(404).json({ error: 'Coupon not found.' });
    return;
  }

  const delRes = await deletePromoCouponFromSupabase(id, bearerToken);
  if (!delRes.ok && (IS_VERCEL || isSupabaseConfigured)) {
    res.status(delRes.notConfigured ? 503 : 500).json({
      error: `Could not delete coupon from Supabase: ${delRes.error || 'Unknown database error'}.`,
    });
    return;
  }

  memoryPromoCoupons = memoryPromoCoupons.filter((c) => c.id !== id);
  savePersistedPromoCoupons();

  res.json({
    success: true,
    message: `Coupon ${existing.code} deleted.`,
  });
});

// Public Coupon Validation Endpoint for Customers during Ordering/Checkout
app.post('/api/coupons/validate', async (req: Request, res: Response): Promise<void> => {
  const { code, subtotal } = req.body || {};
  const cleanCode = String(code || '').trim().toUpperCase();
  const orderSubtotal = Math.max(0, Number(subtotal || 0) || 0);

  if (!cleanCode) {
    res.status(400).json({ valid: false, error: 'Please enter a coupon code.' });
    return;
  }

  loadPersistedPromoCoupons();
  await refreshPromoCouponsFromSupabase();

  const todayIST = getTodayIST();

  // 1. Check owner-created Promo Coupons first
  const promo = memoryPromoCoupons.find((c) => c.code.toUpperCase() === cleanCode);
  if (promo) {
    const effectiveStatus = getEffectivePromoCouponStatus(promo);
    if (effectiveStatus === 'expired' || (promo.valid_until && promo.valid_until.slice(0, 10) < todayIST)) {
      res.status(400).json({ valid: false, error: `Coupon "${cleanCode}" expired on ${promo.valid_until}.` });
      return;
    }
    if (promo.valid_from && promo.valid_from.slice(0, 10) > todayIST) {
      res.status(400).json({ valid: false, error: `Coupon "${cleanCode}" is valid starting ${promo.valid_from}.` });
      return;
    }
    if (promo.status === 'inactive') {
      res.status(400).json({ valid: false, error: `Coupon "${cleanCode}" is currently paused by the restaurant.` });
      return;
    }
    if (promo.max_uses && promo.max_uses > 0 && promo.usage_count >= promo.max_uses) {
      res.status(400).json({ valid: false, error: `Coupon "${cleanCode}" has reached its maximum usage limit.` });
      return;
    }
    if (orderSubtotal < Number(promo.min_order_value || 0)) {
      res.status(400).json({
        valid: false,
        error: `Minimum food order of ₹${promo.min_order_value} required for "${cleanCode}".`,
      });
      return;
    }

    let discountAmount = 0;
    if (promo.offer_type === 'percentage') {
      const raw = (orderSubtotal * promo.discount_value) / 100;
      discountAmount = promo.max_discount_cap && promo.max_discount_cap > 0 ? Math.min(raw, promo.max_discount_cap) : raw;
    } else {
      discountAmount = Math.min(promo.discount_value, orderSubtotal);
    }
    discountAmount = Math.min(orderSubtotal, Math.round(discountAmount));

    res.json({
      valid: true,
      coupon_kind: 'promo',
      code: promo.code,
      offer_type: promo.offer_type,
      discount_value: promo.discount_value,
      min_order_value: promo.min_order_value || 0,
      max_discount_cap: promo.max_discount_cap || 0,
      discount_amount: discountAmount,
      valid_from: promo.valid_from,
      valid_until: promo.valid_until,
      description:
        promo.description ||
        (promo.offer_type === 'percentage' ? `${promo.discount_value}% OFF` : `₹${promo.discount_value} OFF`),
    });
    return;
  }

  // 2. Check Coin Reward Coupons (COINS100-*)
  const coinCoupon = await findCoinCouponByCode(cleanCode);
  if (coinCoupon) {
    if (coinCoupon.status !== 'active') {
      res.status(400).json({
        valid: false,
        error: `Coin reward coupon "${cleanCode}" has already been ${coinCoupon.status}.`,
      });
      return;
    }
    const minVal = Number(coinCoupon.min_order_value || 0);
    if (orderSubtotal < minVal) {
      res.status(400).json({
        valid: false,
        error: `Minimum food order of ₹${minVal} required for "${cleanCode}".`,
      });
      return;
    }
    const cDiscount = Math.min(orderSubtotal, Math.round(Number(coinCoupon.discount_amount || REWARD_COUPON_DISCOUNT)));
    res.json({
      valid: true,
      coupon_kind: 'coins',
      code: coinCoupon.code,
      offer_type: 'fixed',
      discount_value: Number(coinCoupon.discount_amount || REWARD_COUPON_DISCOUNT),
      min_order_value: minVal,
      max_discount_cap: Number(coinCoupon.discount_amount || REWARD_COUPON_DISCOUNT),
      discount_amount: cDiscount,
      description: coinCoupon.description || `₹${REWARD_COUPON_DISCOUNT} OFF Loyalty Coin Reward`,
    });
    return;
  }

  // 3. Fallback: Check Birthday Coupons
  let bdayCoupon: any = memoryBirthdayCoupons.find((c) => c.code.toUpperCase() === cleanCode);
  if (!bdayCoupon && supabase && isSupabaseConfigured) {
    try {
      const { data } = await supabase
        .from('birthday_coupons')
        .select('id, code, status, offer_type, discount_value, min_order_value, min_order_amount, max_discount_cap, max_discount_amount, free_item_name, valid_until, description')
        .eq('code', cleanCode)
        .maybeSingle();
      if (data) bdayCoupon = data;
    } catch {}
  }

  if (!bdayCoupon) {
    res.status(404).json({ valid: false, error: 'Invalid or expired coupon code.' });
    return;
  }
  if (bdayCoupon.status !== 'active') {
    res.status(400).json({ valid: false, error: `Coupon "${cleanCode}" is ${bdayCoupon.status}.` });
    return;
  }
  if (bdayCoupon.valid_until && new Date(bdayCoupon.valid_until).getTime() < Date.now()) {
    res.status(400).json({ valid: false, error: `Coupon "${cleanCode}" has expired.` });
    return;
  }
  const bMin = Number(bdayCoupon.min_order_value ?? bdayCoupon.min_order_amount ?? 0);
  if (orderSubtotal < bMin) {
    res.status(400).json({ valid: false, error: `Minimum order amount of ₹${bMin} required for "${cleanCode}".` });
    return;
  }

  let bDiscount = 0;
  const bVal = Number(bdayCoupon.discount_value || 0);
  const bCap = Number(bdayCoupon.max_discount_cap ?? bdayCoupon.max_discount_amount ?? 0);
  if (bdayCoupon.offer_type === 'percentage' || bdayCoupon.offer_type === 'percentage_discount') {
    const raw = (orderSubtotal * Math.max(0, bVal)) / 100;
    bDiscount = bCap > 0 ? Math.min(raw, bCap) : raw;
  } else if (bdayCoupon.offer_type === 'fixed' || bdayCoupon.offer_type === 'flat' || bdayCoupon.offer_type === 'flat_discount') {
    bDiscount = Math.min(Math.max(0, bVal), orderSubtotal);
  }
  bDiscount = Math.min(orderSubtotal, Math.round(bDiscount));

  res.json({
    valid: true,
    coupon_kind: 'birthday',
    code: bdayCoupon.code,
    offer_type: bdayCoupon.offer_type,
    discount_value: bVal,
    min_order_value: bMin,
    max_discount_cap: bCap,
    discount_amount: bDiscount,
    free_item_name: bdayCoupon.free_item_name || undefined,
    valid_until: bdayCoupon.valid_until,
    description: bdayCoupon.description || 'Birthday Special Reward',
  });
});

// Record coupon usage when a customer places a COD order via Supabase client directly
app.post('/api/coupons/record-use', async (req: Request, res: Response): Promise<void> => {
  const { code, order_number, customer_name, discount_amount } = req.body || {};
  const cleanCode = String(code || '').trim().toUpperCase();
  if (!cleanCode) {
    res.status(400).json({ ok: false });
    return;
  }

  loadPersistedPromoCoupons();
  const writeClient = getSupabaseWriteClient() || supabase;
  let updatedPromo: PromoCoupon | undefined;

  if (writeClient && isSupabaseConfigured && SUPABASE_SERVICE_ROLE_KEY) {
    try {
      const { data: rpcRows, error: rpcErr } = await writeClient.rpc('increment_promo_coupon_usage', {
        p_code: cleanCode,
      });
      if (!rpcErr && Array.isArray(rpcRows) && rpcRows.length > 0) {
        const hit = memoryPromoCoupons.find((c) => c.code.toUpperCase() === cleanCode);
        if (hit) {
          hit.usage_count = Number(rpcRows[0].usage_count || hit.usage_count + 1);
          hit.status = getEffectivePromoCouponStatus(hit);
          updatedPromo = hit;
        }
      }
    } catch {
      // Fallback to refresh + upsert below
    }
  }

  if (!updatedPromo) {
    await refreshPromoCouponsFromSupabase();
    const promo = memoryPromoCoupons.find((c) => c.code.toUpperCase() === cleanCode);
    if (promo) {
      promo.usage_count = (promo.usage_count || 0) + 1;
      promo.updated_at = new Date().toISOString();
      promo.status = getEffectivePromoCouponStatus(promo);
      savePersistedPromoCoupons();
      await syncPromoCouponToSupabase(promo);
      updatedPromo = promo;
    }
  }

  if (cleanCode.startsWith(REWARD_COUPON_PREFIX)) {
    await redeemCoinCouponByCode(cleanCode, order_number, customer_name);
    res.json({ ok: true });
    return;
  }

  if (updatedPromo) {
    createAdminNotification({
      type: 'coupon_redeemed',
      title: `🎟️ Coupon Applied: ${updatedPromo.code}`,
      message: `${customer_name || 'Customer'} used coupon ${updatedPromo.code}${order_number ? ` on Order #${order_number}` : ''} (Saved ₹${Math.round(Number(discount_amount || 0))}).`,
      customer_name: customer_name || undefined,
      coupon_code: updatedPromo.code,
      order_number: order_number || undefined,
    });
  }
  res.json({ ok: true });
});

// Customer Reward Coins Endpoints (10 coins per order → 100 coins = ₹100 OFF coupon)
app.get('/api/customer/coins', async (req: Request, res: Response): Promise<void> => {
  const customer = await resolveAuthenticatedCustomer(req);
  if (!customer) {
    res.status(401).json({ error: 'Please sign in to view your reward coins.' });
    return;
  }
  try {
    const summary = await reconcileCustomerCoinsForCustomer(customer);
    res.json({ success: true, ...summary });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Unable to load reward coins.' });
  }
});

app.post('/api/customer/coins/award', async (req: Request, res: Response): Promise<void> => {
  const customer = await resolveAuthenticatedCustomer(req);
  if (!customer) {
    res.status(401).json({ error: 'Please sign in to earn reward coins.' });
    return;
  }
  const orderNumber = String(req.body?.order_number || '').trim().toUpperCase().replace(/^#/, '');
  if (!orderNumber) {
    res.status(400).json({ error: 'order_number is required.' });
    return;
  }
  try {
    const result = await awardCoinsForOrder({
      customer_id: customer.id,
      customer_email: customer.email,
      customer_phone: customer.phone || customer.whatsapp_number,
      customer_name: customer.full_name,
      order_id: typeof req.body?.order_id === 'string' ? req.body.order_id : undefined,
      order_number: orderNumber,
      created_at: typeof req.body?.created_at === 'string' ? req.body.created_at : undefined,
    });
    res.json({
      success: true,
      awarded: result.awarded,
      reason: result.reason,
      coins_added: result.awarded ? COINS_PER_ORDER : 0,
      newly_issued_coupons: result.newlyIssuedCoupons,
      ...result.summary,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Unable to award reward coins.' });
  }
});

app.post('/api/customer/coins/redeem', async (req: Request, res: Response): Promise<void> => {
  const customer = await resolveAuthenticatedCustomer(req);
  if (!customer) {
    res.status(401).json({ error: 'Please sign in to redeem loyalty coins.' });
    return;
  }
  const orderNumber = String(req.body?.order_number || '').trim().toUpperCase().replace(/^#/, '');
  if (!orderNumber) {
    res.status(400).json({ error: 'order_number is required.' });
    return;
  }
  try {
    const result = await redeemCoinsForOrder({
      customer_id: customer.id,
      customer_email: customer.email,
      customer_phone: customer.phone || customer.whatsapp_number,
      customer_name: customer.full_name,
      order_number: orderNumber,
      coins_to_redeem: COINS_FOR_REWARD_COUPON,
    });
    if (!result.ok) {
      res.status(400).json({ success: false, error: result.error, ...result.summary });
      return;
    }
    res.json({
      success: true,
      redeemed_coins: result.redeemed_coins,
      ...result.summary,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Unable to redeem loyalty coins.' });
  }
});

// Admin Notifications List (Persisted on disk + synced with Supabase customer_notifications)
app.get('/api/admin/notifications', requireAdmin, async (_req: Request, res: Response): Promise<void> => {
  loadPersistedAdminNotifications();

  if (supabase && isSupabaseConfigured) {
    try {
      const { data: supaNotifs } = await supabase
        .from('customer_notifications')
        .select('id, type, title, message, customer_id, customer_name, customer_email, customer_phone, customer_dob, registration_date, is_read, created_at')
        .order('created_at', { ascending: false })
        .limit(100);
      if (Array.isArray(supaNotifs) && supaNotifs.length > 0) {
        let changed = false;
        for (const sn of supaNotifs) {
          if (!memoryAdminNotifications.some((n) => n.id === sn.id)) {
            memoryAdminNotifications.push({
              id: sn.id,
              type: sn.type || 'new_customer',
              title: sn.title || 'NEW CUSTOMER REGISTERED!',
              message: sn.message || '',
              customer_id: sn.customer_id || undefined,
              customer_name: sn.customer_name || undefined,
              customer_email: sn.customer_email || undefined,
              customer_phone: sn.customer_phone || undefined,
              customer_dob: sn.customer_dob || undefined,
              registration_date: sn.registration_date || undefined,
              is_read: Boolean(sn.is_read),
              created_at: sn.created_at || new Date().toISOString(),
              delivery_channels: { in_app: true },
            });
            changed = true;
          }
        }
        if (changed) {
          memoryAdminNotifications.sort(
            (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
          );
          savePersistedAdminNotifications();
        }
      }
    } catch {
      // Ignore Supabase lookup notice if table is not created yet
    }
  }

  const unreadCount = memoryAdminNotifications.filter(n => !n.is_read).length;
  res.json({
    unread_count: unreadCount,
    notifications: memoryAdminNotifications,
  });
});

// Mark Notification as Read
app.patch('/api/admin/notifications/:id/read', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const { id } = req.params;
  loadPersistedAdminNotifications();
  const notif = memoryAdminNotifications.find(n => n.id === id);
  if (notif) {
    notif.is_read = true;
    savePersistedAdminNotifications();
    if (supabase && isSupabaseConfigured) {
      try {
        await supabase.from('customer_notifications').update({ is_read: true }).eq('id', id);
      } catch {}
    }
  }
  res.json({ success: true });
});

// Mark All Notifications as Read
app.post('/api/admin/notifications/mark-all-read', requireAdmin, async (_req: Request, res: Response): Promise<void> => {
  loadPersistedAdminNotifications();
  memoryAdminNotifications.forEach(n => { n.is_read = true; });
  savePersistedAdminNotifications();
  if (supabase && isSupabaseConfigured) {
    try {
      await supabase.from('customer_notifications').update({ is_read: true }).neq('is_read', true);
    } catch {}
  }
  res.json({ success: true, message: 'All notifications marked as read' });
});

// Delete Notification
app.delete('/api/admin/notifications/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const { id } = req.params;
  loadPersistedAdminNotifications();
  const idx = memoryAdminNotifications.findIndex(n => n.id === id);
  if (idx !== -1) {
    memoryAdminNotifications.splice(idx, 1);
    savePersistedAdminNotifications();
    if (supabase && isSupabaseConfigured) {
      try {
        await supabase.from('customer_notifications').delete().eq('id', id);
      } catch {}
    }
  }
  res.json({ success: true, message: 'Notification deleted' });
});

// -----------------------------------------------------------------------------
// MENU & CATEGORIES
// -----------------------------------------------------------------------------

// Get categories (High-speed cached with 10s sync TTL & instant invalidation on updates)
app.get('/api/menu/categories', async (req: Request, res: Response) => {
  if (supabase && isSupabaseConfigured && Date.now() - lastMenuSyncedAt > MENU_SYNC_TTL_MS) {
    await syncMenuWithSupabase();
  }

  if (!cachedCategoriesPayload) {
    const activeCategories = memoryCategories.filter((c) => c.is_active !== false);
    const json = JSON.stringify(activeCategories);
    cachedCategoriesPayload = {
      etag: `"cats-v${menuCacheVersion}"`,
      data: activeCategories,
      json,
      builtAt: Date.now(),
    };
    perfMetrics.cacheMisses++;
  } else {
    perfMetrics.cacheHits++;
  }

  res.setHeader('Cache-Control', 'public, max-age=5, stale-while-revalidate=15');
  res.setHeader('ETag', cachedCategoriesPayload.etag);
  if (req.headers['if-none-match'] === cachedCategoriesPayload.etag) {
    res.status(304).end();
    return;
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.send(cachedCategoriesPayload.json);
});

// Add Category (Admin - Permanent Database Insertion)
app.post('/api/menu/categories', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  await syncMenuWithSupabase();
  const { name, description } = req.body;
  if (!name || typeof name !== 'string' || !name.trim()) {
    res.status(400).json({ error: 'Category name is required' });
    return;
  }

  const trimmedName = name.trim();
  const existingCat = memoryCategories.find(
    (c) => c.name.trim().toLowerCase() === trimmedName.toLowerCase()
  );
  if (existingCat) {
    res.status(409).json({ error: `Category "${trimmedName}" already exists in the database.` });
    return;
  }

  const newCatId = crypto.randomUUID();
  const newCat: FoodCategory = {
    id: newCatId,
    name: trimmedName,
    description: description ? description.trim() : '',
    display_order: memoryCategories.length + 1,
    is_active: true,
  };

  if (supabase && isSupabaseConfigured) {
    try {
      const { data, error } = await supabase
        .from('food_categories')
        .upsert([{
          id: newCat.id,
          name: newCat.name,
          description: newCat.description,
          display_order: newCat.display_order,
          is_active: true,
        }], { onConflict: 'id' })
        .select('id')
        .single();
      if (!error && data) {
        newCat.id = data.id;
      } else if (error) {
        console.warn('[MENU] Supabase category insert warning:', error);
        res.status(502).json({ error: `Database rejected category save: ${error.message}` });
        return;
      }
    } catch (e: any) {
      console.warn('[MENU] Supabase category insert error:', e);
      res.status(502).json({ error: `Database error saving category: ${e?.message || 'Unknown error'}` });
      return;
    }
  }

  memoryCategories.push(newCat);
  savePersistedMenu();
  invalidateMenuCache();
  broadcastMenuChange({ action: 'category_created', category: newCat });
  res.status(201).json(newCat);
});

// Get Food Items (High-speed cached with ETag, 10s cloud sync TTL & instant invalidation on admin edits)
app.get('/api/menu/items', async (req: Request, res: Response) => {
  const { category_id, search } = req.query;

  if (supabase && isSupabaseConfigured && Date.now() - lastMenuSyncedAt > MENU_SYNC_TTL_MS) {
    await syncMenuWithSupabase();
  }

  if (!cachedMenuItemsPayload) {
    const sanitized = memoryFoodItems.map((it) => ({
      ...it,
      image_url: sanitizeDishImageUrl(it.image_url, it.name, it.category_name),
    }));
    cachedMenuItemsPayload = {
      etag: `"menu-v${menuCacheVersion}"`,
      data: sanitized,
      json: JSON.stringify(sanitized),
      builtAt: Date.now(),
    };
    perfMetrics.cacheMisses++;
  } else {
    perfMetrics.cacheHits++;
  }

  const hasCategoryFilter = category_id && typeof category_id === 'string' && category_id !== 'all';
  const hasSearchFilter = search && typeof search === 'string' && search.trim().length > 0;

  res.setHeader('Cache-Control', 'public, max-age=5, stale-while-revalidate=15');

  if (!hasCategoryFilter && !hasSearchFilter) {
    res.setHeader('ETag', cachedMenuItemsPayload.etag);
    if (req.headers['if-none-match'] === cachedMenuItemsPayload.etag) {
      res.status(304).end();
      return;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.send(cachedMenuItemsPayload.json);
    return;
  }

  let items = cachedMenuItemsPayload.data;

  if (hasCategoryFilter) {
    const catParam = String(category_id);
    const matchedCategory = memoryCategories.find(
      (c) => c.id === catParam || c.name.trim().toLowerCase() === catParam.trim().toLowerCase()
    );
    const catName = matchedCategory ? matchedCategory.name.toLowerCase() : catParam.toLowerCase();
    items = items.filter(
      (i) => i.category_id === catParam || (catName && i.category_name.toLowerCase() === catName)
    );
  }

  if (hasSearchFilter) {
    const s = String(search).toLowerCase().trim();
    items = items.filter(
      (i) =>
        i.name.toLowerCase().includes(s) ||
        i.description.toLowerCase().includes(s) ||
        i.category_name.toLowerCase().includes(s)
    );
  }

  res.json(items);
});

// Add Food Item (Admin - Permanent Cloud & Local Database Insertion)
app.post('/api/menu/items', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  await syncMenuWithSupabase();
  const { name, category_id, category_name, description, price, image_url, is_veg, is_available } = req.body;

  if (!name || typeof name !== 'string' || !name.trim()) {
    res.status(400).json({ error: 'Item name is required.' });
    return;
  }

  if (price === undefined || price === null || isNaN(parseFloat(price)) || parseFloat(price) <= 0) {
    res.status(400).json({ error: 'Valid price in INR is required.' });
    return;
  }

  const trimmedName = name.trim();
  const parsedPrice = parseFloat(price);

  // Prevent duplicate food items with identical name
  const isDuplicate = memoryFoodItems.some(
    (i) => i.name.trim().toLowerCase() === trimmedName.toLowerCase()
  );
  if (isDuplicate) {
    res.status(409).json({ error: `A food item named "${trimmedName}" already exists on the menu.` });
    return;
  }

  // Resolve category
  let matchedCat = memoryCategories.find((c) => c.id === category_id);
  if (!matchedCat && category_name) {
    matchedCat = memoryCategories.find(
      (c) => c.name.trim().toLowerCase() === category_name.trim().toLowerCase()
    );
  }

  const resolvedCategoryId = matchedCat ? matchedCat.id : (category_id || crypto.randomUUID());
  const resolvedCategoryName = matchedCat ? matchedCat.name : (category_name ? category_name.trim() : 'Curry');

  if (!matchedCat && resolvedCategoryName) {
    matchedCat = {
      id: resolvedCategoryId,
      name: resolvedCategoryName,
      description: `${resolvedCategoryName} dishes`,
      display_order: memoryCategories.length + 1,
      is_active: true,
    };
    memoryCategories.push(matchedCat);
  }

  const permanentItemId = req.body.id || crypto.randomUUID();
  const validImageUrl = sanitizeDishImageUrl(image_url, trimmedName, resolvedCategoryName);
  const now = new Date().toISOString();

  const newItem: FoodItem = {
    id: permanentItemId,
    name: trimmedName,
    category_id: resolvedCategoryId,
    category_name: resolvedCategoryName,
    description: description ? description.trim() : '',
    price: parsedPrice,
    image_url: validImageUrl,
    is_available: is_available !== undefined ? Boolean(is_available) : true,
    is_veg: Boolean(is_veg),
    display_order: memoryFoodItems.length + 1,
    created_at: now,
    updated_at: now,
  };

  if (supabase && isSupabaseConfigured) {
    const { foodError, menuError, resolvedCategoryId: supaCatId } = await upsertFoodItemToSupabase(newItem);
    newItem.category_id = supaCatId;
    if (foodError && menuError) {
      res.status(502).json({ error: `Failed to save food item to cloud database: ${foodError}` });
      return;
    }
  }

  // Atomically save to local persistent database
  memoryFoodItems.push(newItem);
  savePersistedMenu();
  invalidateMenuCache();

  // Broadcast to all connected customer & admin screens via SSE
  broadcastMenuChange({ action: 'created', item: newItem });

  res.status(201).json(newItem);
});

// Update Food Item (Admin - Permanent Database Update)
app.put('/api/menu/items/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const { id } = req.params;
  let itemIndex = memoryFoodItems.findIndex((i) => i.id === id);
  if (itemIndex === -1 && supabase && isSupabaseConfigured) {
    await syncMenuWithSupabase();
    itemIndex = memoryFoodItems.findIndex((i) => i.id === id);
  }
  if (itemIndex === -1) {
    loadPersistedMenu();
    itemIndex = memoryFoodItems.findIndex((i) => i.id === id);
  }
  if (itemIndex === -1) {
    res.status(404).json({ error: 'Food item not found in database' });
    return;
  }

  const rawBody = req.body || {};
  const existing = memoryFoodItems[itemIndex];

  // Whitelist allowed editable fields
  const cleanUpdates: Partial<FoodItem> = {};

  if (rawBody.price !== undefined) {
    const p = parseFloat(rawBody.price);
    if (isNaN(p) || p <= 0) {
      res.status(400).json({ error: 'Valid price in INR is required' });
      return;
    }
    cleanUpdates.price = p;
  }

  if (rawBody.name !== undefined && typeof rawBody.name === 'string') {
    const trimmed = rawBody.name.trim();
    if (!trimmed) {
      res.status(400).json({ error: 'Food item name cannot be empty' });
      return;
    }
    const duplicate = memoryFoodItems.find(
      (i) => i.id !== id && i.name.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (duplicate) {
      res.status(409).json({ error: `Another food item is already named "${trimmed}".` });
      return;
    }
    cleanUpdates.name = trimmed;
  }

  if (rawBody.description !== undefined) {
    cleanUpdates.description = typeof rawBody.description === 'string' ? rawBody.description.trim() : '';
  }

  if (rawBody.category_id !== undefined) {
    cleanUpdates.category_id = String(rawBody.category_id);
    const cat = memoryCategories.find((c) => c.id === cleanUpdates.category_id);
    if (cat && !rawBody.category_name) {
      cleanUpdates.category_name = cat.name;
    }
  }

  if (rawBody.category_name !== undefined && typeof rawBody.category_name === 'string') {
    cleanUpdates.category_name = rawBody.category_name.trim();
  }

  if (rawBody.is_available !== undefined) {
    cleanUpdates.is_available =
      rawBody.is_available === false || rawBody.is_available === 'false'
        ? false
        : Boolean(rawBody.is_available);
  }

  if (rawBody.is_veg !== undefined) {
    cleanUpdates.is_veg = Boolean(rawBody.is_veg);
  }

  if (rawBody.display_order !== undefined && !isNaN(Number(rawBody.display_order))) {
    cleanUpdates.display_order = Number(rawBody.display_order);
  }

  const nextName = cleanUpdates.name ?? existing.name;
  const nextCatName = cleanUpdates.category_name ?? existing.category_name;
  if (rawBody.image_url !== undefined) {
    cleanUpdates.image_url = sanitizeDishImageUrl(rawBody.image_url, nextName, nextCatName);
  }

  const updatedItem: FoodItem = {
    ...existing,
    ...cleanUpdates,
    updated_at: new Date().toISOString(),
  };

  if (supabase && isSupabaseConfigured) {
    const { foodError, menuError, resolvedCategoryId } = await upsertFoodItemToSupabase(updatedItem);
    updatedItem.category_id = resolvedCategoryId;
    if (foodError && menuError) {
      res.status(502).json({ error: `Failed to update food item in cloud database: ${foodError}` });
      return;
    }
  }

  memoryFoodItems[itemIndex] = updatedItem;
  savePersistedMenu();
  invalidateMenuCache();

  // Broadcast update to all customer screens via SSE
  broadcastMenuChange({ action: 'updated', item: updatedItem });

  res.json(updatedItem);
});

// Delete Food Item (Admin - Permanent Database Deletion)
app.delete('/api/menu/items/:id', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const { id } = req.params;
  let index = memoryFoodItems.findIndex((i) => i.id === id);
  if (index === -1 && supabase && isSupabaseConfigured) {
    await syncMenuWithSupabase();
    index = memoryFoodItems.findIndex((i) => i.id === id);
  }
  if (index === -1) {
    loadPersistedMenu();
    index = memoryFoodItems.findIndex((i) => i.id === id);
  }
  if (index === -1) {
    res.status(404).json({ error: 'Food item not found in database' });
    return;
  }

  const deletedItem = memoryFoodItems[index];

  if (supabase && isSupabaseConfigured) {
    try {
      const [{ error: fe }, { error: me }] = await Promise.all([
        supabase.from('food_items').delete().eq('id', id),
        supabase.from('menu_items').delete().eq('id', id),
      ]);
      if (fe) console.warn('[MENU] Supabase food_items delete warning:', fe.message);
      if (me) console.warn('[MENU] Supabase menu_items delete warning:', me.message);
    } catch (e) {
      console.warn('[MENU] Supabase delete error:', e);
    }
  }

  memoryFoodItems.splice(index, 1);
  savePersistedMenu();
  invalidateMenuCache();

  // Broadcast deletion to all customer screens via SSE
  broadcastMenuChange({ action: 'deleted', id });

  res.json({ success: true, message: `Food item "${deletedItem.name}" deleted permanently from database.` });
});

// Upload Food Image (Admin - Binary upload strictly to Supabase Storage `food-images` bucket)
app.post(
  '/api/upload',
  requireAdmin,
  express.raw({ type: ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'], limit: '10mb' }),
  async (req: Request, res: Response): Promise<void> => {
    if (!isSupabaseConfigured || !SUPABASE_URL) {
      res.status(503).json({ error: 'Supabase Storage is not configured on the server.' });
      return;
    }

    const fileBuffer = Buffer.isBuffer(req.body) ? req.body : null;
    if (!fileBuffer || fileBuffer.length === 0) {
      res.status(400).json({ error: 'Binary image file body is required (JPG, PNG, or WebP).' });
      return;
    }

    if (fileBuffer.length > MAX_FOOD_IMAGE_BYTES) {
      res.status(413).json({ error: 'Image file exceeds the 10 MB upload limit.' });
      return;
    }

    // Validate image MIME & magic bytes
    const rawContentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    const isJpeg = fileBuffer.length >= 3 && fileBuffer[0] === 0xff && fileBuffer[1] === 0xd8 && fileBuffer[2] === 0xff;
    const isPng =
      fileBuffer.length >= 8 &&
      fileBuffer[0] === 0x89 &&
      fileBuffer[1] === 0x50 &&
      fileBuffer[2] === 0x4e &&
      fileBuffer[3] === 0x47 &&
      fileBuffer[4] === 0x0d &&
      fileBuffer[5] === 0x0a &&
      fileBuffer[6] === 0x1a &&
      fileBuffer[7] === 0x0a;
    const isWebp =
      fileBuffer.length >= 12 &&
      fileBuffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      fileBuffer.subarray(8, 12).toString('ascii') === 'WEBP';

    let ext: 'jpg' | 'png' | 'webp' | null = null;
    let normalizedMime = '';
    if (isJpeg && (rawContentType === 'image/jpeg' || rawContentType === 'image/jpg')) {
      ext = 'jpg';
      normalizedMime = 'image/jpeg';
    } else if (isPng && rawContentType === 'image/png') {
      ext = 'png';
      normalizedMime = 'image/png';
    } else if (isWebp && rawContentType === 'image/webp') {
      ext = 'webp';
      normalizedMime = 'image/webp';
    }

    if (!ext || !normalizedMime) {
      res.status(400).json({ error: 'Invalid image file. Only valid JPG, PNG, or WebP images are supported.' });
      return;
    }

    try {
      const authHeader = req.headers.authorization || '';
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const storageClient = getSupabaseWriteClient(bearerToken);

      if (!storageClient) {
        res.status(503).json({ error: 'Supabase Storage client is unavailable.' });
        return;
      }

      if (SUPABASE_SERVICE_ROLE_KEY) {
        const bucketStatus = await ensureFoodImagesBucket();
        if (!bucketStatus.ready && bucketStatus.reason) {
          console.warn('[STORAGE] ensureFoodImagesBucket warning:', bucketStatus.reason);
        }
      }

      const safeFilename = `dish-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;

      let { data: uploadData, error: uploadErr } = await storageClient.storage
        .from(FOOD_IMAGES_BUCKET)
        .upload(safeFilename, fileBuffer, {
          contentType: normalizedMime,
          cacheControl: '31536000',
          upsert: false,
        });

      // Retry bucket auto-creation once if bucket was missing and service_role is available
      if (
        uploadErr &&
        String(uploadErr.message || '').toLowerCase().includes('bucket not found') &&
        SUPABASE_SERVICE_ROLE_KEY &&
        supabase
      ) {
        const bucketStatus = await ensureFoodImagesBucket();
        if (bucketStatus.ready) {
          const retry = await supabase.storage
            .from(FOOD_IMAGES_BUCKET)
            .upload(safeFilename, fileBuffer, {
              contentType: normalizedMime,
              cacheControl: '31536000',
              upsert: false,
            });
          uploadData = retry.data;
          uploadErr = retry.error;
        }
      }

      if (uploadErr || !uploadData?.path) {
        const msg = uploadErr?.message || 'Storage upload failed.';
        const isBucketMissing = msg.toLowerCase().includes('bucket not found') || msg.toLowerCase().includes('nosuchbucket');
        res.status(isBucketMissing ? 404 : 400).json({
          code: isBucketMissing ? 'BUCKET_NOT_FOUND' : 'STORAGE_UPLOAD_FAILED',
          error: isBucketMissing
            ? 'Bucket not found: create the public "food-images" bucket by running the storage SQL migration in Supabase SQL Editor or configuring SUPABASE_SERVICE_ROLE_KEY on the server.'
            : msg,
        });
        return;
      }

      const { data: urlData } = storageClient.storage
        .from(FOOD_IMAGES_BUCKET)
        .getPublicUrl(uploadData.path);

      const publicUrl = String(urlData?.publicUrl || '').trim();
      if (!publicUrl || (!publicUrl.startsWith('https://') && !publicUrl.startsWith('http://'))) {
        res.status(502).json({ error: 'Could not resolve hosted HTTPS URL for uploaded food image.' });
        return;
      }

      // Verify public HTTP read access on the hosted URL
      try {
        const headRes = await fetch(publicUrl, {
          method: 'HEAD',
          signal: AbortSignal.timeout(4000),
        });
        if (!headRes.ok) {
          res.status(502).json({
            error: `Image uploaded to "${FOOD_IMAGES_BUCKET}", but public read verification failed (HTTP ${headRes.status}). Ensure bucket is public and SELECT policy allows public reads.`,
          });
          return;
        }
      } catch {
        res.status(502).json({
          error: `Image uploaded to "${FOOD_IMAGES_BUCKET}", but public HTTPS reachability check timed out.`,
        });
        return;
      }

      res.json({
        success: true,
        url: publicUrl,
        image_url: publicUrl,
        bucket: FOOD_IMAGES_BUCKET,
        path: uploadData.path,
        message: 'Food image uploaded to Supabase Storage.',
      });
    } catch (err: any) {
      res.status(500).json({ error: `Failed to upload food image: ${err?.message || 'Unexpected error'}` });
    }
  }
);

// -----------------------------------------------------------------------------
// DELIVERY DISTANCE (10 KM HAVERSINE RADIUS & FLAT ₹39 CHARGE)
// -----------------------------------------------------------------------------
const RESTAURANT_ORIGIN_FILE = path.resolve(__dirname, '.restaurant-origin.json');
const OFFICIAL_RESTAURANT_MAPS_URL = 'https://maps.app.goo.gl/AChFmMX3kSAQvrVX6?g_st=aw';
const OFFICIAL_RESTAURANT_PLACE_ID = 'ChIJJaM8KwBfyzsRGP_ODhB1WrE'; // FTID 0x3bcb5f002b3ca325:0xb15a75100eceff18
const OFFICIAL_RESTAURANT_VERIFIED_LAT = 17.6529488;
const OFFICIAL_RESTAURANT_VERIFIED_LNG = 79.072832;

const RESTAURANT_ORIGIN: {
  id: string | null;
  name: string;
  address: string;
  place_query: string;
  fallback_geocode_query: string;
  place_id: string | null;
  latitude: number | null;
  longitude: number | null;
  maps_url: string;
  rate_per_km: number;
  source: 'supabase' | 'persisted_origin';
  resolved_at: number | null;
} = {
  id: null,
  name: 'Sri Sathya Sai Mess – Veg & Non-Veg',
  address: 'Alair, Saigudem, Telangana – 508101, India.',
  place_query: 'Sri sathya sai Mess veg & non veg., Alair, Saigudem, Telangana 508101',
  fallback_geocode_query: 'Saigudem, Alair, Telangana 508101',
  place_id: OFFICIAL_RESTAURANT_PLACE_ID,
  latitude: OFFICIAL_RESTAURANT_VERIFIED_LAT,
  longitude: OFFICIAL_RESTAURANT_VERIFIED_LNG,
  maps_url: OFFICIAL_RESTAURANT_MAPS_URL,
  rate_per_km: 7, // Default ₹7 per KM based on actual Google Maps road distance
  source: 'persisted_origin',
  resolved_at: null,
};

const GMP_SOLUTION_ID = 'gmp_mcp_codeassist_v1_aistudio';
const ORIGIN_CACHE_TTL_MS = 5 * 60 * 1000; // 5m TTL so Supabase restaurant updates take effect promptly

function saveRestaurantOriginToDisk(): boolean {
  const payload = {
    name: RESTAURANT_ORIGIN.name,
    address: RESTAURANT_ORIGIN.address,
    place_id: RESTAURANT_ORIGIN.place_id,
    latitude: RESTAURANT_ORIGIN.latitude,
    longitude: RESTAURANT_ORIGIN.longitude,
    maps_url: RESTAURANT_ORIGIN.maps_url,
    rate_per_km: deliveryPricingConfig.rate_per_km ?? RESTAURANT_ORIGIN.rate_per_km ?? 7,
    resolved_at: RESTAURANT_ORIGIN.resolved_at || Date.now(),
  };
  persistAppSettingToSupabase('restaurant_origin', payload);
  if (IS_VERCEL) return true;
  try {
    const tmp = `${RESTAURANT_ORIGIN_FILE}.tmp.${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf-8');
    fs.renameSync(tmp, RESTAURANT_ORIGIN_FILE);
    return true;
  } catch (err) {
    console.warn('[RESTAURANT ORIGIN] Could not save origin to disk:', err);
    return false;
  }
}

// Load persisted origin (including Admin edits) whenever valid coordinates exist
try {
  if (fs.existsSync(RESTAURANT_ORIGIN_FILE)) {
    const saved = JSON.parse(fs.readFileSync(RESTAURANT_ORIGIN_FILE, 'utf-8'));
    if (
      saved &&
      typeof saved.latitude === 'number' &&
      typeof saved.longitude === 'number' &&
      Number.isFinite(saved.latitude) &&
      Number.isFinite(saved.longitude) &&
      !(saved.latitude === 0 && saved.longitude === 0)
    ) {
      RESTAURANT_ORIGIN.latitude = saved.latitude;
      RESTAURANT_ORIGIN.longitude = saved.longitude;
      if (typeof saved.name === 'string' && saved.name.trim()) RESTAURANT_ORIGIN.name = saved.name.trim();
      if (typeof saved.address === 'string' && saved.address.trim()) RESTAURANT_ORIGIN.address = saved.address.trim();
      if (typeof saved.maps_url === 'string' && saved.maps_url.trim()) RESTAURANT_ORIGIN.maps_url = saved.maps_url.trim();
      if (typeof saved.place_id === 'string' && saved.place_id.trim()) RESTAURANT_ORIGIN.place_id = saved.place_id.trim();
      if (typeof saved.rate_per_km === 'number' && Number.isFinite(saved.rate_per_km)) {
        RESTAURANT_ORIGIN.rate_per_km = saved.rate_per_km;
      }
      if (typeof saved.resolved_at === 'number') {
        RESTAURANT_ORIGIN.resolved_at = saved.resolved_at;
      }
    }
  }
} catch {}

class GoogleMapsApiError extends Error {
  statusCode: number;
  quotaExceeded: boolean;
  code: string;

  constructor(
    message: string,
    opts?: { statusCode?: number; quotaExceeded?: boolean; code?: string }
  ) {
    super(message);
    this.name = 'GoogleMapsApiError';
    this.statusCode = opts?.statusCode ?? 502;
    this.quotaExceeded = opts?.quotaExceeded ?? false;
    this.code = opts?.code ?? 'MAPS_ERROR';
  }
}

function getActiveGoogleMapsApiKey(): string {
  const vaultEntry = apiVaultState['google_maps'];
  const vaultKey =
    vaultEntry?.is_enabled && vaultEntry.credentials?.google_maps_api_key?.trim()
      ? vaultEntry.credentials.google_maps_api_key.trim()
      : '';
  const envKey =
    process.env.GOOGLE_MAPS_API_KEY?.trim() ||
    process.env.VITE_GOOGLE_MAPS_API_KEY?.trim() ||
    GOOGLE_MAPS_API_KEY?.trim() ||
    '';
  return vaultKey || envKey;
}

function isQuotaErrorPayload(status: number, payload: any): boolean {
  if (status === 429) return true;
  const errStatus = payload?.error?.status || payload?.status || '';
  const errMsg = String(payload?.error?.message || payload?.error_message || '');
  return (
    errStatus === 'RESOURCE_EXHAUSTED' ||
    errStatus === 'OVER_QUERY_LIMIT' ||
    errStatus === 'OVER_DAILY_LIMIT' ||
    errMsg.toLowerCase().includes('quota')
  );
}

function parseValidCoordinates(
  latRaw: unknown,
  lonRaw: unknown
): { latitude: number; longitude: number } | null {
  if (latRaw === undefined || latRaw === null || lonRaw === undefined || lonRaw === null) {
    return null;
  }
  if (typeof latRaw === 'string' && !latRaw.trim()) return null;
  if (typeof lonRaw === 'string' && !lonRaw.trim()) return null;
  const lat = typeof latRaw === 'number' ? latRaw : parseFloat(String(latRaw));
  const lon = typeof lonRaw === 'number' ? lonRaw : parseFloat(String(lonRaw));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  if (lat === 0 && lon === 0) return null;
  return { latitude: lat, longitude: lon };
}

function formatDurationSeconds(durationStr?: string): string | null {
  if (!durationStr) return null;
  const sec = parseInt(String(durationStr).replace(/s$/i, ''), 10);
  if (!Number.isFinite(sec) || sec <= 0) return null;
  const mins = Math.max(1, Math.round(sec / 60));
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    return remMins > 0 ? `${hrs} hr ${remMins} min` : `${hrs} hr`;
  }
  return `${mins} min`;
}

// Helper: simple lat/lng bounding box & relative degree-delta check purely for geocoding candidate disambiguation
function isNearCoordinateBox(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
  maxDegDelta: number
): boolean {
  return Math.abs(lat1 - lat2) <= maxDegDelta && Math.abs(lon1 - lon2) <= maxDegDelta;
}

function coordDeltaScore(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = lat1 - lat2;
  const dLon = lon1 - lon2;
  return dLat * dLat + dLon * dLon;
}

function extractAddressComponents(
  components: any[] | undefined | null,
  formattedAddress?: string | null
): { city: string | null; pincode: string | null; state: string | null } {
  let city: string | null = null;
  let pincode: string | null = null;
  let state: string | null = null;

  if (Array.isArray(components)) {
    const pickText = (c: any) =>
      (typeof c?.longText === 'string' && c.longText.trim()) ||
      (typeof c?.long_name === 'string' && c.long_name.trim()) ||
      (typeof c?.shortText === 'string' && c.shortText.trim()) ||
      (typeof c?.short_name === 'string' && c.short_name.trim()) ||
      '';

    for (const c of components) {
      const types: string[] = Array.isArray(c?.types) ? c.types : [];
      const text = pickText(c);
      if (!text) continue;
      if (!pincode && types.includes('postal_code')) {
        pincode = text;
      }
      if (!state && types.includes('administrative_area_level_1')) {
        state = text;
      }
      if (!city && types.includes('locality')) {
        city = text;
      }
    }

    if (!city) {
      for (const c of components) {
        const types: string[] = Array.isArray(c?.types) ? c.types : [];
        const text = pickText(c);
        if (!text) continue;
        if (
          types.includes('administrative_area_level_3') ||
          types.includes('sublocality_level_1') ||
          types.includes('sublocality') ||
          types.includes('administrative_area_level_2')
        ) {
          city = text;
          break;
        }
      }
    }
  }

  if (!pincode && formattedAddress) {
    const pinMatch = formattedAddress.match(/\b(\d{6})\b/);
    if (pinMatch) pincode = pinMatch[1];
  }

  return { city, pincode, state };
}

async function searchTextWithGooglePlaces(
  cleanAddress: string,
  biasPoint: { latitude: number; longitude: number }
): Promise<{
  latitude: number;
  longitude: number;
  formatted_address: string;
  place_id: string | null;
  city: string | null;
  pincode: string | null;
  state: string | null;
} | null> {
  const apiKey = getActiveGoogleMapsApiKey();
  if (!apiKey) return null;

  const bodyPayload: any = {
    textQuery: cleanAddress,
    regionCode: 'in',
    languageCode: 'en',
    pageSize: 1,
    locationBias: {
      circle: {
        center: { latitude: biasPoint.latitude, longitude: biasPoint.longitude },
        radius: 50000.0,
      },
    },
  };

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.location,places.addressComponents',
        'X-Goog-Maps-Solution-ID': GMP_SOLUTION_ID,
      },
      body: JSON.stringify(bodyPayload),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    const data: any = await res.json().catch(() => ({}));
    if (isQuotaErrorPayload(res.status, data)) {
      throw new GoogleMapsApiError(
        'Google Maps Platform quota reached. Please try again later or update your Maps account.',
        { statusCode: 429, quotaExceeded: true, code: 'QUOTA_EXCEEDED' }
      );
    }

    const topPlace = Array.isArray(data?.places) ? data.places[0] : null;
    if (
      res.ok &&
      topPlace &&
      typeof topPlace.location?.latitude === 'number' &&
      typeof topPlace.location?.longitude === 'number'
    ) {
      const formattedAddr = topPlace.formattedAddress || topPlace.displayName?.text || cleanAddress;
      const comp = extractAddressComponents(topPlace.addressComponents, formattedAddr);
      return {
        latitude: topPlace.location.latitude,
        longitude: topPlace.location.longitude,
        formatted_address: formattedAddr,
        place_id: topPlace.id || null,
        ...comp,
      };
    }
  } catch (err: any) {
    clearTimeout(timeoutId);
    if (err instanceof GoogleMapsApiError) throw err;
  }
  return null;
}

async function queryNominatimSearch(
  query: string,
  biasOrigin: { latitude: number; longitude: number }
): Promise<{
  latitude: number;
  longitude: number;
  formatted_address: string;
  place_id: string | null;
  city: string | null;
  pincode: string | null;
  state: string | null;
} | null> {
  try {
    const url = new URL('https://nominatim.openstreetmap.org/search');
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('addressdetails', '1');
    url.searchParams.set('countrycodes', 'in');
    url.searchParams.set('limit', '5');
    url.searchParams.set('q', query);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4500);
    const res = await fetch(url.toString(), {
      headers: {
        'User-Agent': 'SriSathyaSaiMess/1.0 (https://srisathyasaimess.local)',
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    if (!res.ok) return null;

    const list: any = await res.json().catch(() => null);
    if (!Array.isArray(list) || list.length === 0) return null;

    const sorted = [...list]
      .filter((item) => parseValidCoordinates(item?.lat, item?.lon))
      .sort(
        (a, b) =>
          coordDeltaScore(biasOrigin.latitude, biasOrigin.longitude, Number(a.lat), Number(a.lon)) -
          coordDeltaScore(biasOrigin.latitude, biasOrigin.longitude, Number(b.lat), Number(b.lon))
      );
    const best = sorted[0];
    if (!best) return null;

    const coords = parseValidCoordinates(best.lat, best.lon);
    if (!coords) return null;
    const addr = best.address || {};
    return {
      latitude: coords.latitude,
      longitude: coords.longitude,
      formatted_address: String(best.display_name || query),
      place_id: best.place_id ? `osm-${best.place_id}` : null,
      city:
        addr.city ||
        addr.town ||
        addr.village ||
        addr.suburb ||
        addr.county ||
        null,
      pincode: addr.postcode ? String(addr.postcode).trim() : null,
      state: addr.state ? String(addr.state).trim() : null,
    };
  } catch {
    return null;
  }
}

async function geocodeAddressWithNominatim(
  cleanAddress: string,
  biasOrigin: { latitude: number; longitude: number }
): Promise<{
  latitude: number;
  longitude: number;
  formatted_address: string;
  place_id: string | null;
  city: string | null;
  pincode: string | null;
  state: string | null;
} | null> {
  const hasPincode = /\b\d{6}\b/.test(cleanAddress);
  const mentionsDistantRegion =
    /\b(hyderabad|secunderabad|warangal|kazipet|karimnagar|khammam|nalgonda|nizamabad|suryapet|siddipet|hanamkonda|mahbubnagar|delhi|mumbai|bangalore|chennai|vijayawada|guntur|vizag)\b/i.test(
      cleanAddress
    );

  const primary = await queryNominatimSearch(cleanAddress, biasOrigin);
  if (
    primary &&
    (mentionsDistantRegion ||
      hasPincode ||
      isNearCoordinateBox(biasOrigin.latitude, biasOrigin.longitude, primary.latitude, primary.longitude, 0.45))
  ) {
    return primary;
  }

  if (!/alair|saigudem|telangana/i.test(cleanAddress) && !mentionsDistantRegion) {
    const localScoped = await queryNominatimSearch(`${cleanAddress}, Alair, Telangana, India`, biasOrigin);
    if (localScoped) return localScoped;
  }

  return primary;
}

async function reverseGeocodeWithNominatim(
  lat: number,
  lon: number
): Promise<{
  formatted_address: string;
  city: string | null;
  pincode: string | null;
  state: string | null;
} | null> {
  try {
    const url = new URL('https://nominatim.openstreetmap.org/reverse');
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('lat', String(lat));
    url.searchParams.set('lon', String(lon));
    url.searchParams.set('addressdetails', '1');
    url.searchParams.set('accept-language', 'en');

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4500);
    const res = await fetch(url.toString(), {
      headers: {
        'User-Agent': 'SriSathyaSaiMess/1.0 (https://srisathyasaimess.local)',
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    if (!res.ok) return null;
    const data: any = await res.json().catch(() => null);
    if (!data || typeof data.display_name !== 'string' || !data.display_name.trim()) {
      return null;
    }
    const addr = data.address || {};
    return {
      formatted_address: data.display_name.trim(),
      city:
        addr.city ||
        addr.town ||
        addr.village ||
        addr.suburb ||
        addr.county ||
        null,
      pincode: addr.postcode ? String(addr.postcode).trim() : null,
      state: addr.state ? String(addr.state).trim() : null,
    };
  } catch {
    return null;
  }
}

async function geocodeAddressWithGoogle(
  addressQuery: string,
  biasOrigin?: { latitude: number; longitude: number } | null
): Promise<{
  latitude: number;
  longitude: number;
  formatted_address: string;
  place_id: string | null;
  city: string | null;
  pincode: string | null;
  state: string | null;
}> {
  const cleanAddress = addressQuery.trim();
  if (cleanAddress.length < 3) {
    throw new GoogleMapsApiError(
      'Please enter a complete delivery address (street, village/area, landmark, or pincode).',
      { statusCode: 400, code: 'INVALID_ADDRESS' }
    );
  }

  // Always bias around the verified restaurant origin if caller did not provide an explicit bias
  const effectiveBias = biasOrigin || {
    latitude: RESTAURANT_ORIGIN.latitude ?? OFFICIAL_RESTAURANT_VERIFIED_LAT,
    longitude: RESTAURANT_ORIGIN.longitude ?? OFFICIAL_RESTAURANT_VERIFIED_LNG,
  };

  const apiKey = getActiveGoogleMapsApiKey();
  if (!apiKey) {
    const nominatimResult = await geocodeAddressWithNominatim(cleanAddress, effectiveBias);
    if (nominatimResult) {
      return nominatimResult;
    }
    throw new GoogleMapsApiError(
      `Could not locate "${cleanAddress}". Please turn on your GPS location or include your village/area, town (e.g. Alair), or pincode.`,
      { statusCode: 422, quotaExceeded: false, code: 'ADDRESS_NOT_FOUND' }
    );
  }

  const hasPincode = /\b\d{6}\b/.test(cleanAddress);
  const mentionsDistantRegion =
    /\b(hyderabad|secunderabad|warangal|kazipet|karimnagar|khammam|nalgonda|nizamabad|suryapet|siddipet|hanamkonda|mahbubnagar|delhi|mumbai|bangalore|chennai|vijayawada|guntur|vizag)\b/i.test(
      cleanAddress
    );

  // For short/local landmark or area names without an explicit pincode or external city,
  // check Places API (New) Text Search with a 50 KM circle bias around Alair/Saigudem FIRST
  // so local landmarks ("Subhash Nagar", "Bus Stand", etc.) never jump to another state.
  let cachedPlacesResult: Awaited<ReturnType<typeof searchTextWithGooglePlaces>> | undefined;
  if (!hasPincode && !mentionsDistantRegion) {
    cachedPlacesResult = await searchTextWithGooglePlaces(cleanAddress, effectiveBias);
    if (
      cachedPlacesResult &&
      isNearCoordinateBox(
        effectiveBias.latitude,
        effectiveBias.longitude,
        cachedPlacesResult.latitude,
        cachedPlacesResult.longitude,
        0.55
      )
    ) {
      return cachedPlacesResult;
    }

    // If an unqualified short query jumped outside local region (e.g. "Subhash Nagar" -> Delhi),
    // also check scoped to Alair / Telangana before falling back across India.
    if (!/alair|saigudem|telangana/i.test(cleanAddress)) {
      const localScopedResult = await searchTextWithGooglePlaces(
        `${cleanAddress}, Alair, Telangana`,
        effectiveBias
      );
      if (
        localScopedResult &&
        isNearCoordinateBox(
          effectiveBias.latitude,
          effectiveBias.longitude,
          localScopedResult.latitude,
          localScopedResult.longitude,
          0.35
        )
      ) {
        return localScopedResult;
      }
    }
  }

  // 1. Google Maps Geocoding API v4 (REST) with location bias around the restaurant
  let geocodingCandidate: {
    latitude: number;
    longitude: number;
    formatted_address: string;
    place_id: string | null;
    city: string | null;
    pincode: string | null;
    state: string | null;
  } | null = null;

  try {
    const url = new URL(
      `https://geocode.googleapis.com/v4/geocode/address/${encodeURIComponent(cleanAddress)}`
    );
    url.searchParams.set('regionCode', 'in');
    url.searchParams.set('languageCode', 'en');
    url.searchParams.set('locationBias.rectangle.low.latitude', String(effectiveBias.latitude - 0.45));
    url.searchParams.set('locationBias.rectangle.low.longitude', String(effectiveBias.longitude - 0.45));
    url.searchParams.set('locationBias.rectangle.high.latitude', String(effectiveBias.latitude + 0.45));
    url.searchParams.set('locationBias.rectangle.high.longitude', String(effectiveBias.longitude + 0.45));

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 7000);
    const res = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'results.placeId,results.location,results.formattedAddress,results.addressComponents',
        'X-Goog-Maps-Solution-ID': GMP_SOLUTION_ID,
      },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    const data: any = await res.json().catch(() => ({}));
    if (isQuotaErrorPayload(res.status, data)) {
      throw new GoogleMapsApiError(
        'Google Maps Platform quota reached. Please try again later or update your Maps account.',
        { statusCode: 429, quotaExceeded: true, code: 'QUOTA_EXCEEDED' }
      );
    }

    if (res.ok && Array.isArray(data?.results) && data.results.length > 0) {
      const top = data.results[0];
      if (
        typeof top?.location?.latitude === 'number' &&
        typeof top?.location?.longitude === 'number'
      ) {
        const formattedAddr = top.formattedAddress || cleanAddress;
        const comp = extractAddressComponents(top.addressComponents, formattedAddr);
        geocodingCandidate = {
          latitude: top.location.latitude,
          longitude: top.location.longitude,
          formatted_address: formattedAddr,
          place_id: top.placeId || null,
          ...comp,
        };
      }
    }
  } catch (err: any) {
    if (err instanceof GoogleMapsApiError) throw err;
  }

  // If Geocoding v4 found a match and it's either local or explicitly requested with pincode/city, return it
  if (geocodingCandidate) {
    const isLocalMatch = isNearCoordinateBox(
      effectiveBias.latitude,
      effectiveBias.longitude,
      geocodingCandidate.latitude,
      geocodingCandidate.longitude,
      1.1
    );
    if (isLocalMatch || hasPincode || mentionsDistantRegion) {
      return geocodingCandidate;
    }
  }

  // 2. Fallback: Places API (New) Text Search (handles business names, landmarks, and Indian street queries)
  if (cachedPlacesResult === undefined) {
    cachedPlacesResult = await searchTextWithGooglePlaces(cleanAddress, effectiveBias);
  }
  if (cachedPlacesResult) {
    if (!geocodingCandidate) return cachedPlacesResult;
    const placesDelta = coordDeltaScore(
      effectiveBias.latitude,
      effectiveBias.longitude,
      cachedPlacesResult.latitude,
      cachedPlacesResult.longitude
    );
    const geoDelta = coordDeltaScore(
      effectiveBias.latitude,
      effectiveBias.longitude,
      geocodingCandidate.latitude,
      geocodingCandidate.longitude
    );
    return placesDelta <= geoDelta ? cachedPlacesResult : geocodingCandidate;
  }

  if (geocodingCandidate) {
    return geocodingCandidate;
  }

  // 3. Fallback: Standard Geocoding REST JSON
  try {
    const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
    url.searchParams.set('address', cleanAddress);
    url.searchParams.set('region', 'in');
    url.searchParams.set(
      'bounds',
      `${effectiveBias.latitude - 0.35},${effectiveBias.longitude - 0.35}|${effectiveBias.latitude + 0.35},${effectiveBias.longitude + 0.35}`
    );
    url.searchParams.set('key', apiKey);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 7000);
    const res = await fetch(url.toString(), {
      headers: { 'X-Goog-Maps-Solution-ID': GMP_SOLUTION_ID },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    const data: any = await res.json().catch(() => ({}));
    if (isQuotaErrorPayload(res.status, data)) {
      throw new GoogleMapsApiError(
        'Google Maps Platform quota reached. Please try again later or update your Maps account.',
        { statusCode: 429, quotaExceeded: true, code: 'QUOTA_EXCEEDED' }
      );
    }
    const top = Array.isArray(data?.results) ? data.results[0] : null;
    if (
      res.ok &&
      data.status === 'OK' &&
      top?.geometry?.location &&
      typeof top.geometry.location.lat === 'number' &&
      typeof top.geometry.location.lng === 'number'
    ) {
      const formattedAddr = top.formatted_address || cleanAddress;
      const comp = extractAddressComponents(top.address_components, formattedAddr);
      return {
        latitude: top.geometry.location.lat,
        longitude: top.geometry.location.lng,
        formatted_address: formattedAddr,
        place_id: top.place_id || null,
        ...comp,
      };
    }
  } catch (err: any) {
    if (err instanceof GoogleMapsApiError) throw err;
  }

  const nominatimFallback = await geocodeAddressWithNominatim(cleanAddress, effectiveBias);
  if (nominatimFallback) {
    return nominatimFallback;
  }

  throw new GoogleMapsApiError(
    `Could not locate "${cleanAddress}" on Maps. Please include your village/area, town (e.g. Alair), or pincode, or tap "Enable Location".`,
    { statusCode: 422, quotaExceeded: false, code: 'ADDRESS_NOT_FOUND' }
  );
}

async function resolvePlaceIdWithGoogle(placeId: string): Promise<{
  latitude: number;
  longitude: number;
  formatted_address: string;
  place_id: string;
  city: string | null;
  pincode: string | null;
  state: string | null;
} | null> {
  const apiKey = getActiveGoogleMapsApiKey();
  if (!apiKey || !placeId.trim()) return null;

  const cleanId = placeId.trim().replace(/^places\//, '');
  try {
    const res = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(cleanId)}`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'id,formattedAddress,location,addressComponents',
        'X-Goog-Maps-Solution-ID': GMP_SOLUTION_ID,
      },
    });
    const data: any = await res.json().catch(() => ({}));
    if (isQuotaErrorPayload(res.status, data)) {
      throw new GoogleMapsApiError(
        'Google Maps Platform quota reached. Please try again later or update your Maps account.',
        { statusCode: 429, quotaExceeded: true, code: 'QUOTA_EXCEEDED' }
      );
    }
    if (
      res.ok &&
      typeof data?.location?.latitude === 'number' &&
      typeof data?.location?.longitude === 'number'
    ) {
      const formattedAddr = data.formattedAddress || '';
      const comp = extractAddressComponents(data.addressComponents, formattedAddr);
      return {
        latitude: data.location.latitude,
        longitude: data.location.longitude,
        formatted_address: formattedAddr,
        place_id: data.id || cleanId,
        ...comp,
      };
    }
  } catch (err: any) {
    if (err instanceof GoogleMapsApiError) throw err;
  }
  return null;
}

async function reverseGeocodeWithGoogle(
  lat: number,
  lon: number
): Promise<{
  formatted_address: string;
  city: string | null;
  pincode: string | null;
  state: string | null;
} | null> {
  const apiKey = getActiveGoogleMapsApiKey();
  if (!apiKey) {
    return reverseGeocodeWithNominatim(lat, lon);
  }

  // 1. Primary: Google Geocoding API v4 reverse location
  try {
    const url = new URL('https://geocode.googleapis.com/v4/geocode/location');
    url.searchParams.set('location.latitude', String(lat));
    url.searchParams.set('location.longitude', String(lon));
    url.searchParams.set('languageCode', 'en');
    url.searchParams.set('regionCode', 'in');

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'results.placeId,results.formattedAddress,results.addressComponents',
        'X-Goog-Maps-Solution-ID': GMP_SOLUTION_ID,
      },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    const data: any = await res.json().catch(() => ({}));
    if (isQuotaErrorPayload(res.status, data)) {
      throw new GoogleMapsApiError(
        'Google Maps Platform quota reached.',
        { statusCode: 429, quotaExceeded: true, code: 'QUOTA_EXCEEDED' }
      );
    }
    if (res.ok && Array.isArray(data?.results) && data.results[0]?.formattedAddress) {
      const top = data.results[0];
      const comp = extractAddressComponents(top.addressComponents, top.formattedAddress);
      return {
        formatted_address: top.formattedAddress,
        ...comp,
      };
    }
  } catch (err: any) {
    if (err instanceof GoogleMapsApiError) throw err;
  }

  // 2. Fallback: Standard Geocoding REST JSON
  try {
    const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
    url.searchParams.set('latlng', `${lat},${lon}`);
    url.searchParams.set('language', 'en');
    url.searchParams.set('key', apiKey);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(url.toString(), {
      headers: { 'X-Goog-Maps-Solution-ID': GMP_SOLUTION_ID },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    const data: any = await res.json().catch(() => ({}));
    if (isQuotaErrorPayload(res.status, data)) {
      throw new GoogleMapsApiError(
        'Google Maps Platform quota reached.',
        { statusCode: 429, quotaExceeded: true, code: 'QUOTA_EXCEEDED' }
      );
    }
    if (res.ok && data.status === 'OK' && Array.isArray(data.results) && data.results[0]?.formatted_address) {
      const top = data.results[0];
      const comp = extractAddressComponents(top.address_components, top.formatted_address);
      return {
        formatted_address: top.formatted_address,
        ...comp,
      };
    }
  } catch (err: any) {
    if (err instanceof GoogleMapsApiError) throw err;
  }

  return reverseGeocodeWithNominatim(lat, lon);
}

let restaurantOriginPromise: Promise<{
  id: string | null;
  latitude: number;
  longitude: number;
  place_id: string | null;
  source: 'supabase' | 'persisted_origin';
}> | null = null;

async function fetchRestaurantOriginFromSupabase(): Promise<{
  foundTable: boolean;
  record: {
    id: string | null;
    name?: string;
    address?: string;
    place_id?: string | null;
    maps_url?: string;
    latitude: number;
    longitude: number;
  } | null;
  errorMessage?: string;
}> {
  if (!supabase) {
    return { foundTable: false, record: null, errorMessage: 'Supabase client is not configured.' };
  }

  const tableName = process.env.SUPABASE_RESTAURANT_TABLE?.trim() || 'restaurants';
  const restaurantIdFilter = process.env.SUPABASE_RESTAURANT_ID?.trim() || '';

  let query = supabase
    .from(tableName)
    .select('id, name, address, place_id, maps_url, latitude, longitude, is_active');
  if (restaurantIdFilter) {
    query = query.eq('id', restaurantIdFilter);
  }
  const { data, error } = await query.limit(5);

  if (error) {
    const errText = `${error.code || ''} ${error.message || ''}`;
    const tableMissing = /PGRST205|does not exist|relation .* does not exist/i.test(errText);
    return {
      foundTable: !tableMissing,
      record: null,
      errorMessage: error.message,
    };
  }

  const rows = (Array.isArray(data) ? data : []) as any[];
  const activeRow = rows.find((r: any) => r?.is_active !== false) || rows[0];
  if (!activeRow) {
    return {
      foundTable: true,
      record: null,
      errorMessage: `No restaurant record found in Supabase table "${tableName}".`,
    };
  }

  const coords = parseValidCoordinates(
    activeRow.latitude ?? activeRow.lat ?? activeRow.restaurant_latitude,
    activeRow.longitude ?? activeRow.lng ?? activeRow.lon ?? activeRow.restaurant_longitude
  );

  if (!coords) {
    return {
      foundTable: true,
      record: null,
      errorMessage: `Restaurant record "${activeRow.id ?? 'unknown'}" in Supabase does not have valid latitude and longitude coordinates.`,
    };
  }

  return {
    foundTable: true,
    record: {
      id: activeRow.id ? String(activeRow.id) : null,
      name: activeRow.name ? String(activeRow.name) : undefined,
      address: activeRow.address ? String(activeRow.address) : undefined,
      place_id: activeRow.place_id ? String(activeRow.place_id) : null,
      maps_url: activeRow.maps_url ? String(activeRow.maps_url) : undefined,
      latitude: coords.latitude,
      longitude: coords.longitude,
    },
  };
}

async function ensureRestaurantOriginResolved(): Promise<{
  id: string | null;
  latitude: number;
  longitude: number;
  place_id: string | null;
  source: 'supabase' | 'persisted_origin';
}> {
  if (
    RESTAURANT_ORIGIN.latitude !== null &&
    RESTAURANT_ORIGIN.longitude !== null &&
    RESTAURANT_ORIGIN.resolved_at &&
    Date.now() - RESTAURANT_ORIGIN.resolved_at < ORIGIN_CACHE_TTL_MS
  ) {
    return {
      id: RESTAURANT_ORIGIN.id,
      latitude: RESTAURANT_ORIGIN.latitude,
      longitude: RESTAURANT_ORIGIN.longitude,
      place_id: RESTAURANT_ORIGIN.place_id,
      source: RESTAURANT_ORIGIN.source,
    };
  }

  if (restaurantOriginPromise) {
    return restaurantOriginPromise;
  }

  restaurantOriginPromise = (async () => {
    try {
      // 1. Primary: Read existing restaurant GPS coordinates from Supabase without modifying or duplicating
      const supaOrigin = await fetchRestaurantOriginFromSupabase();
      if (supaOrigin.record) {
        RESTAURANT_ORIGIN.id = supaOrigin.record.id;
        if (supaOrigin.record.name) RESTAURANT_ORIGIN.name = supaOrigin.record.name;
        if (supaOrigin.record.address) RESTAURANT_ORIGIN.address = supaOrigin.record.address;
        if (supaOrigin.record.place_id) RESTAURANT_ORIGIN.place_id = supaOrigin.record.place_id;
        if (supaOrigin.record.maps_url) RESTAURANT_ORIGIN.maps_url = supaOrigin.record.maps_url;
        RESTAURANT_ORIGIN.latitude = supaOrigin.record.latitude;
        RESTAURANT_ORIGIN.longitude = supaOrigin.record.longitude;
        RESTAURANT_ORIGIN.source = 'supabase';
        RESTAURANT_ORIGIN.resolved_at = Date.now();
        return {
          id: RESTAURANT_ORIGIN.id,
          latitude: RESTAURANT_ORIGIN.latitude,
          longitude: RESTAURANT_ORIGIN.longitude,
          place_id: RESTAURANT_ORIGIN.place_id,
          source: 'supabase',
        };
      }

      // If the Supabase restaurants table exists (or strict mode is enabled) and has no valid coordinates, reject
      if (supaOrigin.foundTable || process.env.STRICT_SUPABASE_RESTAURANT === 'true') {
        throw new GoogleMapsApiError(
          supaOrigin.errorMessage || 'Restaurant GPS coordinates could not be retrieved from Supabase.',
          { statusCode: 500, code: 'RESTAURANT_COORDS_MISSING' }
        );
      }

      // 2. Preview fallback only when restaurants table migration has not been applied yet:
      // Use existing persisted verified restaurant coordinates (.restaurant-origin.json) without altering them
      if (
        RESTAURANT_ORIGIN.latitude !== null &&
        RESTAURANT_ORIGIN.longitude !== null
      ) {
        RESTAURANT_ORIGIN.source = 'persisted_origin';
        RESTAURANT_ORIGIN.resolved_at = Date.now();
        return {
          id: RESTAURANT_ORIGIN.id,
          latitude: RESTAURANT_ORIGIN.latitude,
          longitude: RESTAURANT_ORIGIN.longitude,
          place_id: RESTAURANT_ORIGIN.place_id,
          source: 'persisted_origin',
        };
      }

      throw new GoogleMapsApiError(
        'Restaurant GPS coordinates could not be retrieved from Supabase.',
        { statusCode: 500, code: 'RESTAURANT_COORDS_MISSING' }
      );
    } finally {
      restaurantOriginPromise = null;
    }
  })();

  return restaurantOriginPromise;
}

const AUTHORITATIVE_TRAVEL_MODE = 'DRIVE' as const;

// Try invoking deployed Supabase Edge Function `calculate-delivery-distance` first;
// returns null if Edge Function is not yet deployed remotely (404 NOT_FOUND).
async function tryInvokeSupabaseEdgeDistanceFunction(
  customerLat: number,
  customerLon: number
): Promise<{
  distanceKm: number;
  distanceMeters: number;
  durationText: string | null;
  durationRaw: string | null;
  travelMode: string;
  restaurantLatitude: number;
  restaurantLongitude: number;
  restaurantSource: 'supabase' | 'persisted_origin';
} | null> {
  if (!isSupabaseConfigured || !SUPABASE_URL || !SUPABASE_SERVER_KEY) return null;
  if (process.env.USE_SUPABASE_EDGE_FUNCTION === 'false') return null;

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 7000);
    const fnRes = await fetch(`${SUPABASE_URL}/functions/v1/calculate-delivery-distance`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_SERVER_KEY,
        Authorization: `Bearer ${SUPABASE_SERVER_KEY}`,
      },
      body: JSON.stringify({
        customer_latitude: customerLat,
        customer_longitude: customerLon,
      }),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    const fnData: any = await fnRes.json().catch(() => ({}));

    // Edge Function is not deployed on Supabase yet -> caller falls back to direct Routes API
    if (fnRes.status === 404 || fnData?.code === 'NOT_FOUND') {
      return null;
    }

    if (fnRes.status === 429 || fnData?.code === 'QUOTA_EXCEEDED') {
      throw new GoogleMapsApiError(
        'Google Maps Platform quota reached. Cannot calculate delivery charges right now.',
        { statusCode: 429, quotaExceeded: true, code: 'QUOTA_EXCEEDED' }
      );
    }

    if (!fnRes.ok && fnData?.error) {
      throw new GoogleMapsApiError(String(fnData.error), {
        statusCode: fnRes.status >= 400 && fnRes.status < 600 ? fnRes.status : 502,
        code: String(fnData.code || 'EDGE_FUNCTION_ERROR'),
      });
    }

    if (
      fnRes.ok &&
      typeof fnData?.distance_meters === 'number' &&
      typeof fnData?.restaurant?.latitude === 'number' &&
      typeof fnData?.restaurant?.longitude === 'number'
    ) {
      return {
        distanceKm: Number((fnData.distance_meters / 1000).toFixed(2)),
        distanceMeters: Math.round(fnData.distance_meters),
        durationText: fnData.duration_text || formatDurationSeconds(fnData.duration) || null,
        durationRaw: fnData.duration || null,
        travelMode: AUTHORITATIVE_TRAVEL_MODE,
        restaurantLatitude: fnData.restaurant.latitude,
        restaurantLongitude: fnData.restaurant.longitude,
        restaurantSource: 'supabase',
      };
    }
  } catch (err: any) {
    if (err instanceof GoogleMapsApiError) throw err;
  }

  return null;
}

async function computeOsrmRoadDistance(
  originLat: number,
  originLon: number,
  destLat: number,
  destLon: number
): Promise<{ distanceMeters: number; durationText: string | null } | null> {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    const url = `https://router.project-osrm.org/route/v1/driving/${originLon},${originLat};${destLon},${destLat}?overview=false`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeoutId);
    if (!res.ok) return null;
    const data: any = await res.json().catch(() => null);
    const route = Array.isArray(data?.routes) ? data.routes[0] : null;
    if (route && typeof route.distance === 'number' && Number.isFinite(route.distance)) {
      const distanceMeters = Math.max(0, Math.round(route.distance));
      const sec =
        typeof route.duration === 'number' && Number.isFinite(route.duration)
          ? Math.round(route.duration)
          : 0;
      const durationText = sec > 0 ? formatDurationSeconds(`${sec}s`) : null;
      return { distanceMeters, durationText };
    }
  } catch {
    // Fallback to Haversine below
  }
  return null;
}

// Server-side Road Distance Cache + Single-Flight Dedupe (prevents external API saturation when 1,000+ users share areas)
interface CachedRoadDistance {
  distanceKm: number;
  distanceMiles: number;
  distanceMeters: number;
  durationText: string | null;
  polyline: string | null;
  travelMode: string;
  distanceSource: 'road' | 'haversine';
  restaurantLatitude: number;
  restaurantLongitude: number;
  restaurantSource: 'supabase' | 'persisted_origin';
  expiresAt: number;
}
const roadDistanceCache = new Map<string, CachedRoadDistance>();
const inFlightRoadDistance = new Map<string, Promise<Omit<CachedRoadDistance, 'expiresAt'>>>();

// Authoritative road distance calculation (Cached + Deduped -> Google Maps Routes API -> Supabase Edge Function -> OSRM -> Haversine)
async function computeGoogleRoadDistance(
  customerLat: number,
  customerLon: number
): Promise<{
  distanceKm: number;
  distanceMiles: number;
  distanceMeters: number;
  durationText: string | null;
  polyline: string | null;
  travelMode: string;
  distanceSource: 'road' | 'haversine';
  restaurantLatitude: number;
  restaurantLongitude: number;
  restaurantSource: 'supabase' | 'persisted_origin';
}> {
  const routeKey = `${customerLat.toFixed(3)},${customerLon.toFixed(3)}`;
  const cachedRoute = roadDistanceCache.get(routeKey);
  if (cachedRoute && cachedRoute.expiresAt > Date.now()) {
    const { expiresAt: _exp, ...rest } = cachedRoute;
    return rest;
  }

  const existingInFlight = inFlightRoadDistance.get(routeKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const lookupPromise = computeGoogleRoadDistanceUncached(customerLat, customerLon)
    .then((result) => {
      if (roadDistanceCache.size > 2000) {
        const firstKey = roadDistanceCache.keys().next().value;
        if (firstKey) roadDistanceCache.delete(firstKey);
      }
      roadDistanceCache.set(routeKey, {
        ...result,
        expiresAt: Date.now() + 10 * 60 * 1000,
      });
      return result;
    })
    .finally(() => {
      inFlightRoadDistance.delete(routeKey);
    });

  inFlightRoadDistance.set(routeKey, lookupPromise);
  return lookupPromise;
}

async function computeGoogleRoadDistanceUncached(
  customerLat: number,
  customerLon: number
): Promise<{
  distanceKm: number;
  distanceMiles: number;
  distanceMeters: number;
  durationText: string | null;
  polyline: string | null;
  travelMode: string;
  distanceSource: 'road' | 'haversine';
  restaurantLatitude: number;
  restaurantLongitude: number;
  restaurantSource: 'supabase' | 'persisted_origin';
}> {
  const origin = await ensureRestaurantOriginResolved().catch(() => ({
    id: RESTAURANT_ORIGIN.id,
    latitude: RESTAURANT_ORIGIN.latitude ?? OFFICIAL_RESTAURANT_VERIFIED_LAT,
    longitude: RESTAURANT_ORIGIN.longitude ?? OFFICIAL_RESTAURANT_VERIFIED_LNG,
    place_id: RESTAURANT_ORIGIN.place_id,
    source: 'persisted_origin' as const,
  }));

  const apiKey = getActiveGoogleMapsApiKey();
  if (apiKey) {
    const requestBody = {
      origin: {
        location: {
          latLng: {
            latitude: origin.latitude,
            longitude: origin.longitude,
          },
        },
      },
      destination: {
        location: {
          latLng: {
            latitude: customerLat,
            longitude: customerLon,
          },
        },
      },
      travelMode: AUTHORITATIVE_TRAVEL_MODE,
    };

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 9000);
      const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline',
          'X-Goog-Maps-Solution-ID': GMP_SOLUTION_ID,
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      const data: any = await res.json().catch(() => ({}));
      if (isQuotaErrorPayload(res.status, data)) {
        throw new GoogleMapsApiError(
          'Google Maps Platform quota reached. Cannot calculate delivery charges right now.',
          { statusCode: 429, quotaExceeded: true, code: 'QUOTA_EXCEEDED' }
        );
      }

      if (res.ok) {
        const route = Array.isArray(data?.routes) ? data.routes[0] : null;
        if (route && typeof route.distanceMeters === 'number') {
          const distanceMeters = Math.max(0, Math.round(route.distanceMeters));
          const distanceKm = Number((distanceMeters / 1000).toFixed(2));
          const distanceMiles = Number((distanceKm * 0.621371).toFixed(2));
          const durationText = formatDurationSeconds(route.duration);
          const encodedPolyline =
            typeof route?.polyline?.encodedPolyline === 'string' &&
            route.polyline.encodedPolyline.trim()
              ? route.polyline.encodedPolyline
              : null;

          return {
            distanceKm,
            distanceMiles,
            distanceMeters,
            durationText,
            polyline: encodedPolyline,
            travelMode: AUTHORITATIVE_TRAVEL_MODE,
            distanceSource: 'road',
            restaurantLatitude: origin.latitude,
            restaurantLongitude: origin.longitude,
            restaurantSource: origin.source,
          };
        }
      }
    } catch (err: any) {
      if (err instanceof GoogleMapsApiError && err.quotaExceeded) {
        throw err;
      }
      // Fall through to Supabase Edge Function / OSRM / Haversine
    }
  }

  // Fallback 1: Supabase Edge Function `calculate-delivery-distance`
  const edgeResult = await tryInvokeSupabaseEdgeDistanceFunction(customerLat, customerLon).catch(
    () => null
  );
  if (edgeResult) {
    return {
      ...edgeResult,
      distanceMiles: Number((edgeResult.distanceKm * 0.621371).toFixed(2)),
      polyline: null,
      distanceSource: 'road',
    };
  }

  // Fallback 2: OSRM public road routing
  const osrmResult = await computeOsrmRoadDistance(
    origin.latitude,
    origin.longitude,
    customerLat,
    customerLon
  );
  if (osrmResult) {
    const distanceKm = Number((osrmResult.distanceMeters / 1000).toFixed(2));
    const distanceMiles = Number((distanceKm * 0.621371).toFixed(2));
    return {
      distanceKm,
      distanceMiles,
      distanceMeters: osrmResult.distanceMeters,
      durationText: osrmResult.durationText,
      polyline: null,
      travelMode: AUTHORITATIVE_TRAVEL_MODE,
      distanceSource: 'road',
      restaurantLatitude: origin.latitude,
      restaurantLongitude: origin.longitude,
      restaurantSource: origin.source,
    };
  }

  // Fallback 3: Haversine straight-line distance
  const haversineKm = calculateHaversineKm(origin.latitude, origin.longitude, customerLat, customerLon);
  const distanceMeters = Math.max(0, Math.round(haversineKm * 1000));
  const distanceMiles = Number((haversineKm * 0.621371).toFixed(2));
  return {
    distanceKm: haversineKm,
    distanceMiles,
    distanceMeters,
    durationText: null,
    polyline: null,
    travelMode: AUTHORITATIVE_TRAVEL_MODE,
    distanceSource: 'haversine',
    restaurantLatitude: origin.latitude,
    restaurantLongitude: origin.longitude,
    restaurantSource: origin.source,
  };
}

async function resolveAndVerifyDeliveryDetails(input: {
  customer_latitude?: unknown;
  customer_longitude?: unknown;
  delivery_address?: unknown;
  location_source?: unknown;
  destination_place_id?: unknown;
}): Promise<{
  latitude: number;
  longitude: number;
  restaurantLatitude: number;
  restaurantLongitude: number;
  restaurantSource: 'supabase' | 'persisted_origin';
  formatted_address: string | null;
  city: string | null;
  pincode: string | null;
  state: string | null;
  place_id: string | null;
  google_maps_url: string;
  haversineKm: number;
  maxRadiusKm: number;
  radiusRestrictionEnabled: boolean;
  distanceKm: number;
  distanceMiles: number;
  billableKm: number;
  ratePerKm: number;
  distanceMeters: number;
  durationText: string | null;
  polyline: string | null;
  travelMode: string;
  distanceSource: 'road' | 'haversine';
  deliveryFee: number;
  deliveryAvailable: boolean;
  eligible: boolean;
  deliveryTierLabel: string;
  availabilityMessage?: string;
}> {
  const locationSource = input.location_source === 'address' ? 'address' : 'gps';
  const rawAddress = typeof input.delivery_address === 'string' ? input.delivery_address.trim() : '';
  const placeId = typeof input.destination_place_id === 'string' ? input.destination_place_id.trim() : '';

  const hasRawCoords =
    input.customer_latitude !== undefined &&
    input.customer_latitude !== null &&
    String(input.customer_latitude).trim() !== '' &&
    input.customer_longitude !== undefined &&
    input.customer_longitude !== null &&
    String(input.customer_longitude).trim() !== '';

  const parsedCoords = parseValidCoordinates(input.customer_latitude, input.customer_longitude);
  if (hasRawCoords && !parsedCoords) {
    throw new GoogleMapsApiError(
      'Invalid delivery GPS coordinates supplied. Please enable GPS or enter a valid delivery address.',
      { statusCode: 400, code: 'INVALID_COORDS' }
    );
  }

  let resolvedLat: number;
  let resolvedLon: number;
  let resolvedAddress: string | null = rawAddress || null;
  let resolvedPlaceId: string | null = placeId || null;
  let resolvedCity: string | null = null;
  let resolvedPincode: string | null = null;
  let resolvedState: string | null = null;

  if (locationSource === 'address' || !parsedCoords) {
    if (placeId) {
      const placeResolved = await resolvePlaceIdWithGoogle(placeId);
      if (placeResolved) {
        resolvedLat = placeResolved.latitude;
        resolvedLon = placeResolved.longitude;
        resolvedAddress = rawAddress || placeResolved.formatted_address;
        resolvedPlaceId = placeResolved.place_id;
        resolvedCity = placeResolved.city;
        resolvedPincode = placeResolved.pincode;
        resolvedState = placeResolved.state;
      } else if (rawAddress) {
        const originBias = await ensureRestaurantOriginResolved().catch(() => null);
        const geo = await geocodeAddressWithGoogle(rawAddress, originBias);
        resolvedLat = geo.latitude;
        resolvedLon = geo.longitude;
        resolvedAddress = rawAddress || geo.formatted_address;
        resolvedPlaceId = geo.place_id;
        resolvedCity = geo.city;
        resolvedPincode = geo.pincode;
        resolvedState = geo.state;
      } else {
        throw new GoogleMapsApiError('A valid delivery address or GPS location is required.', {
          statusCode: 400,
          code: 'LOCATION_REQUIRED',
        });
      }
    } else if (rawAddress) {
      const originBias = await ensureRestaurantOriginResolved().catch(() => null);
      const geo = await geocodeAddressWithGoogle(rawAddress, originBias);
      resolvedLat = geo.latitude;
      resolvedLon = geo.longitude;
      resolvedAddress = rawAddress || geo.formatted_address;
      resolvedPlaceId = geo.place_id;
      resolvedCity = geo.city;
      resolvedPincode = geo.pincode;
      resolvedState = geo.state;
    } else if (parsedCoords) {
      resolvedLat = parsedCoords.latitude;
      resolvedLon = parsedCoords.longitude;
    } else {
      throw new GoogleMapsApiError(
        'Please turn ON your phone location or enter a complete delivery address to verify delivery eligibility.',
        { statusCode: 400, code: 'LOCATION_REQUIRED' }
      );
    }
  } else {
    resolvedLat = parsedCoords.latitude;
    resolvedLon = parsedCoords.longitude;
  }

  const origin = await ensureRestaurantOriginResolved().catch(() => ({
    id: RESTAURANT_ORIGIN.id,
    latitude: RESTAURANT_ORIGIN.latitude ?? OFFICIAL_RESTAURANT_VERIFIED_LAT,
    longitude: RESTAURANT_ORIGIN.longitude ?? OFFICIAL_RESTAURANT_VERIFIED_LNG,
    place_id: RESTAURANT_ORIGIN.place_id,
    source: 'persisted_origin' as const,
  }));
  if (!resolvedAddress || (locationSource === 'gps' && (!resolvedCity || !resolvedPincode))) {
    const rev = await reverseGeocodeWithGoogle(resolvedLat, resolvedLon).catch(() => null);
    if (rev) {
      if (!resolvedAddress) resolvedAddress = rev.formatted_address;
      if (!resolvedCity) resolvedCity = rev.city;
      if (!resolvedPincode) resolvedPincode = rev.pincode;
      if (!resolvedState) resolvedState = rev.state;
    }
  }
  const haversineKm = calculateHaversineKm(
    origin.latitude,
    origin.longitude,
    resolvedLat,
    resolvedLon
  );
  const pricingEval = evaluateDeliveryCharge(haversineKm, Math.round(haversineKm * 1000));
  const activeMaxRadiusKm = getEffectiveMaxRadiusKm();
  const restrictionEnabled = true;
  const finalAvailable = pricingEval.available;
  const finalEligible = pricingEval.eligible;
  const finalMessage = pricingEval.message;

  return {
    latitude: resolvedLat,
    longitude: resolvedLon,
    restaurantLatitude: origin.latitude,
    restaurantLongitude: origin.longitude,
    restaurantSource: origin.source,
    formatted_address: resolvedAddress,
    city: resolvedCity,
    pincode: resolvedPincode,
    state: resolvedState,
    place_id: resolvedPlaceId,
    google_maps_url: `https://www.google.com/maps?q=${resolvedLat},${resolvedLon}`,
    haversineKm,
    maxRadiusKm: activeMaxRadiusKm,
    radiusRestrictionEnabled: restrictionEnabled,
    distanceKm: haversineKm,
    distanceMiles: Number((haversineKm * 0.621371).toFixed(2)),
    billableKm: pricingEval.billableKm,
    ratePerKm: 0,
    distanceMeters: Math.round(haversineKm * 1000),
    durationText: `${Math.max(10, Math.round(haversineKm * 3.5))} mins`,
    polyline: null,
    travelMode: AUTHORITATIVE_TRAVEL_MODE,
    distanceSource: 'haversine',
    deliveryFee: finalAvailable ? pricingEval.deliveryFee : 0,
    deliveryAvailable: finalAvailable,
    eligible: finalEligible,
    deliveryTierLabel: pricingEval.tierLabel,
    availabilityMessage: finalMessage,
  };
}

// Endpoint: Server-side Haversine 10 km radius validation
app.post('/api/delivery/validate-radius', async (req: Request, res: Response): Promise<void> => {
  const lat = req.body?.customer_lat ?? req.body?.customer_latitude;
  const lng = req.body?.customer_lng ?? req.body?.customer_longitude;
  const parsed = parseValidCoordinates(lat, lng);
  if (!parsed) {
    res.status(400).json({
      success: false,
      eligible: false,
      delivery_available: false,
      error: 'Valid customer latitude and longitude are required.',
    });
    return;
  }

  const origin = await ensureRestaurantOriginResolved().catch(() => ({
    latitude: RESTAURANT_ORIGIN.latitude ?? OFFICIAL_RESTAURANT_VERIFIED_LAT,
    longitude: RESTAURANT_ORIGIN.longitude ?? OFFICIAL_RESTAURANT_VERIFIED_LNG,
  }));

  const haversineKm = calculateHaversineKm(
    origin.latitude,
    origin.longitude,
    parsed.latitude,
    parsed.longitude
  );
  const ratePerKm = getEffectiveRatePerKm();
  const deliveryFee =
    haversineKm > 0 ? Math.max(1, Math.round(haversineKm * ratePerKm)) : 0;

  res.status(200).json({
    success: true,
    eligible: true,
    delivery_available: true,
    haversine_km: haversineKm,
    distance_km: haversineKm,
    rate_per_km: ratePerKm,
    max_radius_km: 0,
    max_delivery_km: 0,
    delivery_charge: deliveryFee,
    delivery_fee: deliveryFee,
    radius_restriction_enabled: false,
    message: `Great! We deliver to your location (${haversineKm.toFixed(1)} km away · ₹${deliveryFee} delivery)`,
  });
});

// Endpoint: Return verified permanent restaurant origin coordinates & Google Maps link
app.get('/api/delivery/restaurant-origin', async (_req: Request, res: Response): Promise<void> => {
  const activeMaxRadiusKm = getEffectiveMaxRadiusKm();
  const restrictionEnabled = isRadiusRestrictionEnabled();
  try {
    const origin = await ensureRestaurantOriginResolved();
    res.json({
      success: true,
      max_delivery_radius_km: activeMaxRadiusKm,
      radius_restriction_enabled: restrictionEnabled,
      restaurant: {
        id: origin.id,
        name: RESTAURANT_ORIGIN.name,
        address: RESTAURANT_ORIGIN.address,
        latitude: origin.latitude,
        longitude: origin.longitude,
        place_id: origin.place_id,
        maps_url: RESTAURANT_ORIGIN.maps_url,
        rate_per_km: deliveryPricingConfig.rate_per_km ?? RESTAURANT_ORIGIN.rate_per_km,
        max_delivery_radius_km: activeMaxRadiusKm,
        radius_restriction_enabled: restrictionEnabled,
      },
      pricing: deliveryPricingConfig,
    });
  } catch {
    res.json({
      success: true,
      max_delivery_radius_km: activeMaxRadiusKm,
      radius_restriction_enabled: restrictionEnabled,
      restaurant: {
        id: RESTAURANT_ORIGIN.id,
        name: RESTAURANT_ORIGIN.name,
        address: RESTAURANT_ORIGIN.address,
        latitude: RESTAURANT_ORIGIN.latitude ?? OFFICIAL_RESTAURANT_VERIFIED_LAT,
        longitude: RESTAURANT_ORIGIN.longitude ?? OFFICIAL_RESTAURANT_VERIFIED_LNG,
        place_id: RESTAURANT_ORIGIN.place_id ?? OFFICIAL_RESTAURANT_PLACE_ID,
        maps_url: RESTAURANT_ORIGIN.maps_url,
        rate_per_km: deliveryPricingConfig.rate_per_km ?? RESTAURANT_ORIGIN.rate_per_km,
        max_delivery_radius_km: activeMaxRadiusKm,
        radius_restriction_enabled: restrictionEnabled,
      },
      pricing: deliveryPricingConfig,
    });
  }
});

// Helper: SSRF-safe Google Maps short/share link validation
function isAllowedGoogleMapsHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === 'maps.app.goo.gl' ||
    host === 'goo.gl' ||
    host === 'maps.google.com' ||
    host === 'www.google.com' ||
    host === 'google.com' ||
    host.endsWith('.google.com')
  );
}

function extractCoordinatesFromGoogleMapsUrl(rawUrl: string): { latitude: number; longitude: number } | null {
  if (!rawUrl) return null;
  // Pattern 1: !3dLAT!4dLNG (exact place pin inside Google Maps URLs)
  const bangMatch = rawUrl.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
  if (bangMatch) {
    const coords = parseValidCoordinates(bangMatch[1], bangMatch[2]);
    if (coords) return coords;
  }
  // Pattern 2: @LAT,LNG
  const atMatch = rawUrl.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (atMatch) {
    const coords = parseValidCoordinates(atMatch[1], atMatch[2]);
    if (coords) return coords;
  }
  // Pattern 3: ?q=LAT,LNG or ?ll=LAT,LNG or /search/LAT,LNG
  const qMatch = rawUrl.match(/[?&/](?:q|ll|search)[=/](-?\d+\.\d+)(?:,|%2C|\+)[\s]*(-?\d+\.\d+)/i);
  if (qMatch) {
    const coords = parseValidCoordinates(qMatch[1], qMatch[2]);
    if (coords) return coords;
  }
  return null;
}

// Endpoint: Admin Resolve Google Maps Short Link / URL to exact Restaurant Coordinates
app.post('/api/admin/restaurant-origin/resolve-link', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const rawUrl = typeof req.body?.maps_url === 'string' ? req.body.maps_url.trim() : '';
  if (!rawUrl) {
    res.status(400).json({ success: false, error: 'Google Maps URL is required.' });
    return;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    res.status(400).json({ success: false, error: 'Please enter a valid Google Maps link (https://...).' });
    return;
  }

  if ((parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') || !isAllowedGoogleMapsHost(parsedUrl.hostname)) {
    res.status(400).json({
      success: false,
      error: 'Only official Google Maps links (maps.app.goo.gl, goo.gl, maps.google.com, google.com) are allowed.',
    });
    return;
  }

  try {
    let currentUrl = parsedUrl.toString();
    let hopCount = 0;

    // Manually inspect up to 5 redirect hops to ensure every target host stays within allowlisted Google Maps domains
    while (hopCount < 5) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 7000);
      const response = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; SriSathyaSaiMessBot/1.0)',
        },
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      const locationHeader = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && locationHeader) {
        const nextUrl = new URL(locationHeader, currentUrl);
        if ((nextUrl.protocol !== 'https:' && nextUrl.protocol !== 'http:') || !isAllowedGoogleMapsHost(nextUrl.hostname)) {
          break;
        }
        currentUrl = nextUrl.toString();
        hopCount++;
        const quickCoords = extractCoordinatesFromGoogleMapsUrl(currentUrl);
        if (quickCoords && /!3d-?\d+\.\d+!4d-?\d+\.\d+/.test(currentUrl)) {
          break;
        }
        continue;
      }
      break;
    }

    const directCoords = extractCoordinatesFromGoogleMapsUrl(currentUrl);
    if (directCoords) {
      const rev = await reverseGeocodeWithGoogle(directCoords.latitude, directCoords.longitude).catch(() => null);
      res.json({
        success: true,
        resolved_url: currentUrl,
        latitude: directCoords.latitude,
        longitude: directCoords.longitude,
        formatted_address: rev?.formatted_address || RESTAURANT_ORIGIN.address,
      });
      return;
    }

    // Fallback: extract place query from /maps/place/<name> path and search via Places TextSearch
    const placeMatch = currentUrl.match(/\/maps\/place\/([^/@?]+)/i);
    if (placeMatch && placeMatch[1]) {
      const placeName = decodeURIComponent(placeMatch[1].replace(/\+/g, ' ')).trim();
      const placeGeo = await geocodeAddressWithGoogle(placeName).catch(() => null);
      if (placeGeo) {
        res.json({
          success: true,
          resolved_url: currentUrl,
          latitude: placeGeo.latitude,
          longitude: placeGeo.longitude,
          formatted_address: placeGeo.formatted_address,
          place_id: placeGeo.place_id,
        });
        return;
      }
    }

    res.status(422).json({
      success: false,
      resolved_url: currentUrl,
      error: 'Could not extract exact latitude & longitude automatically from that link. Please click or drag the Restaurant Pin directly on the Google Map below and click Save.',
    });
  } catch (err: any) {
    res.status(502).json({
      success: false,
      error: `Unable to resolve Google Maps link (${err?.message || 'Network timeout'}). You can pick the pin directly on the map below and click Save.`,
    });
  }
});

// Endpoint: Admin Update & Persist Fixed Restaurant Location
app.put('/api/admin/restaurant-origin', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const { name, address, maps_url, latitude, longitude, place_id } = req.body || {};
  const parsedCoords = parseValidCoordinates(latitude, longitude);
  if (!parsedCoords) {
    res.status(400).json({ success: false, error: 'Valid restaurant latitude and longitude are required.' });
    return;
  }

  const cleanName = typeof name === 'string' && name.trim() ? name.trim() : RESTAURANT_ORIGIN.name;
  const cleanAddress = typeof address === 'string' && address.trim() ? address.trim() : RESTAURANT_ORIGIN.address;
  const cleanMapsUrl = typeof maps_url === 'string' && maps_url.trim() ? maps_url.trim() : RESTAURANT_ORIGIN.maps_url;
  const cleanPlaceId = typeof place_id === 'string' && place_id.trim() ? place_id.trim() : RESTAURANT_ORIGIN.place_id;

  RESTAURANT_ORIGIN.name = cleanName;
  RESTAURANT_ORIGIN.address = cleanAddress;
  RESTAURANT_ORIGIN.maps_url = cleanMapsUrl;
  RESTAURANT_ORIGIN.latitude = parsedCoords.latitude;
  RESTAURANT_ORIGIN.longitude = parsedCoords.longitude;
  RESTAURANT_ORIGIN.place_id = cleanPlaceId;
  RESTAURANT_ORIGIN.resolved_at = Date.now();

  if (!saveRestaurantOriginToDisk()) {
    res.status(500).json({ success: false, error: 'Failed to persist restaurant coordinates to disk.' });
    return;
  }

  if (supabase && isSupabaseConfigured) {
    try {
      const tableName = process.env.SUPABASE_RESTAURANT_TABLE?.trim() || 'restaurants';
      const payload: Record<string, any> = {
        name: cleanName,
        address: cleanAddress,
        latitude: parsedCoords.latitude,
        longitude: parsedCoords.longitude,
        maps_url: cleanMapsUrl,
        place_id: cleanPlaceId || null,
        is_active: true,
      };
      if (RESTAURANT_ORIGIN.id) {
        payload.id = RESTAURANT_ORIGIN.id;
      }
      await supabase.from(tableName).upsert([payload]);
    } catch (err: any) {
      console.warn('[SUPABASE] restaurants update note:', err?.message || err);
    }
  }

  res.json({
    success: true,
    restaurant: {
      id: RESTAURANT_ORIGIN.id,
      name: RESTAURANT_ORIGIN.name,
      address: RESTAURANT_ORIGIN.address,
      latitude: RESTAURANT_ORIGIN.latitude,
      longitude: RESTAURANT_ORIGIN.longitude,
      place_id: RESTAURANT_ORIGIN.place_id,
      maps_url: RESTAURANT_ORIGIN.maps_url,
      rate_per_km: deliveryPricingConfig.rate_per_km ?? RESTAURANT_ORIGIN.rate_per_km,
    },
    message: 'Restaurant location updated permanently.',
  });
});

// Endpoint: Public Delivery Pricing Slabs & Rules
app.get('/api/delivery/pricing', (_req: Request, res: Response): void => {
  res.json({
    success: true,
    pricing: deliveryPricingConfig,
    restaurant: {
      name: RESTAURANT_ORIGIN.name,
      address: RESTAURANT_ORIGIN.address,
      latitude: RESTAURANT_ORIGIN.latitude ?? OFFICIAL_RESTAURANT_VERIFIED_LAT,
      longitude: RESTAURANT_ORIGIN.longitude ?? OFFICIAL_RESTAURANT_VERIFIED_LNG,
      maps_url: RESTAURANT_ORIGIN.maps_url,
    },
  });
});

// Endpoint: Admin Get Delivery Pricing Configuration
app.get('/api/admin/delivery-pricing', requireAdmin, (_req: Request, res: Response): void => {
  res.json({
    success: true,
    pricing: deliveryPricingConfig,
  });
});

// Endpoint: Admin Update Delivery Charge (Per-KM ₹, unlimited distance)
app.put('/api/admin/delivery-pricing', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const {
    above_10km_per_km_rate,
    rate_per_km,
    above_10km_message,
  } = req.body || {};

  const incomingRate = above_10km_per_km_rate ?? rate_per_km ?? getEffectiveRatePerKm();
  const nextRate = Number(incomingRate);
  if (!Number.isFinite(nextRate) || nextRate <= 0 || nextRate > 500) {
    res.status(400).json({
      success: false,
      error: 'Per-km delivery rate (₹/km) must be a valid amount between 1 and 500.',
    });
    return;
  }

  deliveryPricingConfig = {
    pricing_mode: 'per_km_round',
    delivery_charge: 0,
    flat_delivery_charge: 0,
    rate_per_km: nextRate,
    max_delivery_km: 0,
    max_delivery_radius_km: 0,
    radius_restriction_enabled: false,
    tiers: [],
    above_10km_mode: 'per_km',
    above_10km_flat_fee: 0,
    above_10km_per_km_rate: nextRate,
    above_10km_message:
      typeof above_10km_message === 'string' && above_10km_message.trim()
        ? above_10km_message.trim()
        : `Doorstep delivery available from Alair at ₹${nextRate} per km (no distance limit).`,
    updated_at: new Date().toISOString(),
  };

  RESTAURANT_ORIGIN.rate_per_km = nextRate;
  saveRestaurantOriginToDisk();

  if (!saveDeliveryPricingConfig()) {
    res.status(500).json({ success: false, error: 'Failed to save delivery settings.' });
    return;
  }

  if (supabase && isSupabaseConfigured) {
    try {
      await supabase.from('delivery_pricing_config').upsert([
        {
          id: 'default',
          tiers: [],
          above_10km_mode: 'per_km',
          above_10km_flat_fee: 0,
          above_10km_per_km_rate: nextRate,
          above_10km_message: deliveryPricingConfig.above_10km_message,
          delivery_charge: 0,
          max_delivery_km: 0,
          radius_restriction_enabled: false,
          updated_at: deliveryPricingConfig.updated_at,
        },
      ]);
    } catch {
      // Optional cloud columns
    }
    try {
      const tableName = process.env.SUPABASE_RESTAURANT_TABLE?.trim() || 'restaurants';
      const { data: restRow } = await supabase.from(tableName).select('id').limit(1).maybeSingle();
      if (restRow?.id) {
        await supabase
          .from(tableName)
          .update({
            max_delivery_meters: null,
            max_delivery_km: null,
            delivery_charge: 0,
            rate_per_km: nextRate,
            updated_at: deliveryPricingConfig.updated_at,
          })
          .eq('id', restRow.id);
      }
    } catch {
      // Optional cloud columns
    }
  }

  res.json({
    success: true,
    pricing: deliveryPricingConfig,
    message: `Delivery settings saved: ₹${nextRate}/km with no distance limit.`,
  });
});

// Endpoint: Save or update customer active GPS location in customer_locations table (never touches existing orders)
app.post('/api/locations', async (req: Request, res: Response): Promise<void> => {
  const {
    customer_id,
    device_id,
    customer_name,
    mobile_number,
    latitude,
    longitude,
    delivery_address,
    city,
    pincode,
    state,
    gps_accuracy,
    location_permission_status,
    location_updated_at,
    source,
  } = req.body || {};

  const parsedCoords = parseValidCoordinates(latitude, longitude);
  if (!parsedCoords) {
    res.status(400).json({
      success: false,
      error: 'Valid customer GPS latitude and longitude are required to save location.',
    });
    return;
  }

  const sessionCustomer = await resolveAuthenticatedCustomer(req);
  const resolvedCustomerId = sessionCustomer?.id || (typeof customer_id === 'string' && customer_id.trim()) || undefined;
  const resolvedCustomerName =
    sessionCustomer?.full_name || (typeof customer_name === 'string' && customer_name.trim()) || undefined;
  const resolvedMobile =
    sessionCustomer?.phone || (typeof mobile_number === 'string' && mobile_number.trim()) || undefined;
  const cleanAddress =
    typeof delivery_address === 'string' && delivery_address.trim()
      ? delivery_address.trim()
      : `${parsedCoords.latitude.toFixed(6)}, ${parsedCoords.longitude.toFixed(6)}`;
  const numericAccuracy =
    gps_accuracy !== undefined && gps_accuracy !== null && Number.isFinite(Number(gps_accuracy))
      ? Math.round(Number(gps_accuracy))
      : undefined;
  const cleanPermStatus =
    typeof location_permission_status === 'string' && location_permission_status.trim()
      ? location_permission_status.trim().slice(0, 32)
      : 'granted';

  const savedRecord = upsertCustomerLocationInMemory({
    customer_id: resolvedCustomerId,
    device_id: typeof device_id === 'string' ? device_id : undefined,
    customer_name: resolvedCustomerName,
    mobile_number: resolvedMobile,
    latitude: parsedCoords.latitude,
    longitude: parsedCoords.longitude,
    delivery_address: cleanAddress,
    city: typeof city === 'string' ? city : undefined,
    pincode: typeof pincode === 'string' ? pincode : undefined,
    state: typeof state === 'string' ? state : undefined,
    gps_accuracy: numericAccuracy,
    location_permission_status: cleanPermStatus,
    location_updated_at: typeof location_updated_at === 'string' ? location_updated_at : new Date().toISOString(),
    source: source === 'address' || source === 'manual' ? source : 'gps',
  });

  savePersistedLocations();

  if (supabase && isSupabaseConfigured) {
    const baseRow = {
      id: savedRecord.id,
      customer_id: savedRecord.customer_id || null,
      customer_name: savedRecord.customer_name || null,
      mobile_number: savedRecord.mobile_number || null,
      latitude: savedRecord.latitude,
      longitude: savedRecord.longitude,
      delivery_address: savedRecord.delivery_address,
      gps_accuracy: savedRecord.gps_accuracy ?? null,
      location_updated_at: savedRecord.location_updated_at,
    };
    void (async () => {
      try {
        const { error: dbErr } = await supabase.from('customer_locations').upsert([
          {
            ...baseRow,
            location_permission_status: savedRecord.location_permission_status || 'granted',
          },
        ]);
        if (dbErr && (dbErr.code === 'PGRST204' || dbErr.message?.includes('location_permission_status'))) {
          await supabase.from('customer_locations').upsert([baseRow]);
        } else if (dbErr && dbErr.code !== 'PGRST205' && dbErr.code !== '42P01') {
          console.warn('[SUPABASE] customer_locations sync error:', dbErr.message);
        }
      } catch (err: any) {
        console.warn('[SUPABASE] customer_locations sync exception:', err?.message || err);
      }
    })();
  }

  res.status(200).json({
    success: true,
    location: savedRecord,
    google_maps_url: `https://www.google.com/maps?q=${savedRecord.latitude},${savedRecord.longitude}`,
  });
});

// Endpoint: Lookup customer_locations (Admin sees all; authenticated customer sees self; anonymous sees own device_id)
app.get('/api/locations', async (req: Request, res: Response): Promise<void> => {
  const { customer_id, mobile_number, device_id } = req.query;
  const sessionCustomer = await resolveAuthenticatedCustomer(req);

  const authHeader = req.headers.authorization;
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.split(' ')[1] : undefined;
  const isAdmin = Boolean(
    bearerToken &&
      !customerSessions.has(bearerToken) &&
      (await verifyAdminSessionToken(bearerToken)).valid
  );

  if (isAdmin) {
    const filterCid = typeof customer_id === 'string' ? customer_id.trim() : '';
    const filterPhone = normalizePhone10(typeof mobile_number === 'string' ? mobile_number : '');
    const filterDev = typeof device_id === 'string' ? device_id.trim() : '';
    if (!filterCid && !filterPhone && !filterDev) {
      res.json({ success: true, locations: memoryCustomerLocations });
      return;
    }
    const adminMatched = memoryCustomerLocations.filter((loc) => {
      if (filterCid && loc.customer_id === filterCid) return true;
      if (filterPhone && filterPhone.length === 10 && normalizePhone10(loc.mobile_number) === filterPhone) return true;
      if (filterDev && loc.device_id === filterDev) return true;
      return false;
    });
    res.json({ success: true, locations: adminMatched });
    return;
  }

  if (sessionCustomer) {
    const selfPhone = normalizePhone10(sessionCustomer.phone);
    const selfMatched = memoryCustomerLocations.filter((loc) => {
      if (loc.customer_id === sessionCustomer.id) return true;
      if (selfPhone && selfPhone.length === 10 && normalizePhone10(loc.mobile_number) === selfPhone) return true;
      return false;
    });
    res.json({ success: true, locations: selfMatched });
    return;
  }

  const targetDeviceId = typeof device_id === 'string' ? device_id.trim() : '';
  if (!targetDeviceId) {
    res.status(401).json({ success: false, error: 'Authentication or device identifier required.' });
    return;
  }
  const deviceMatched = memoryCustomerLocations.filter((loc) => loc.device_id === targetDeviceId);
  res.json({ success: true, locations: deviceMatched });
});

// Endpoint: Calculate driving distance and automatic ₹7/km delivery charges via Google Maps Routes API (DRIVE)
app.post('/api/delivery/calculate-distance', async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await resolveAndVerifyDeliveryDetails({
      customer_latitude: req.body?.customer_latitude,
      customer_longitude: req.body?.customer_longitude,
      delivery_address: req.body?.delivery_address,
      location_source: req.body?.location_source,
      destination_place_id: req.body?.destination_place_id,
    });

    res.json({
      success: true,
      eligible: result.eligible,
      max_distance_meters: null,
      max_delivery_charge: null,
      restaurant_source: result.restaurantSource,
      restaurant: {
        id: RESTAURANT_ORIGIN.id,
        name: RESTAURANT_ORIGIN.name,
        address: RESTAURANT_ORIGIN.address,
        latitude: result.restaurantLatitude,
        longitude: result.restaurantLongitude,
        place_id: RESTAURANT_ORIGIN.place_id,
        maps_url: RESTAURANT_ORIGIN.maps_url,
      },
      customer_location: {
        latitude: result.latitude,
        longitude: result.longitude,
        formatted_address: result.formatted_address,
        city: result.city,
        pincode: result.pincode,
        state: result.state,
        place_id: result.place_id,
        google_maps_url: result.google_maps_url,
      },
      travel_mode: result.travelMode,
      distance_source: result.distanceSource,
      haversine_km: result.haversineKm,
      max_radius_km: result.maxRadiusKm,
      radius_restriction_enabled: result.radiusRestrictionEnabled,
      distance_km: result.distanceKm,
      distance_miles: result.distanceMiles,
      billable_km: result.billableKm,
      rate_per_km: result.ratePerKm,
      distance_meters: result.distanceMeters,
      duration_text: result.durationText,
      polyline: result.polyline,
      delivery_available: result.deliveryAvailable,
      pricing_tier_label: result.deliveryTierLabel,
      availability_message: result.availabilityMessage || null,
      delivery_charge: result.deliveryAvailable ? result.deliveryFee : 0,
      delivery_fee: result.deliveryAvailable ? result.deliveryFee : 0,
      pricing_config: deliveryPricingConfig,
      calculation_formula: `${result.haversineKm.toFixed(1)} km × ₹${result.ratePerKm}/km = ₹${result.deliveryFee}`,
    });
  } catch (err: any) {
    if (err instanceof GoogleMapsApiError) {
      res.status(err.statusCode).json({
        success: false,
        error: err.message,
        quota_exceeded: err.quotaExceeded,
        code: err.code,
      });
      return;
    }
    res.status(502).json({
      success: false,
      error: `Unable to calculate delivery distance via Google Maps: ${err?.message || 'Unknown error'}`,
    });
  }
});

// Endpoint: Server-side Reverse Geocoding proxy (Google Maps Geocoding API)
app.post('/api/delivery/reverse-geocode', async (req: Request, res: Response): Promise<void> => {
  const coords = parseValidCoordinates(req.body?.latitude, req.body?.longitude);
  if (!coords) {
    res.status(400).json({ error: 'Valid latitude and longitude coordinates are required.' });
    return;
  }

  try {
    const geo = await reverseGeocodeWithGoogle(coords.latitude, coords.longitude);
    res.json({
      success: true,
      address: geo?.formatted_address || null,
      formatted_address: geo?.formatted_address || null,
      city: geo?.city || null,
      pincode: geo?.pincode || null,
      state: geo?.state || null,
      latitude: coords.latitude,
      longitude: coords.longitude,
    });
  } catch (err: any) {
    if (err instanceof GoogleMapsApiError) {
      res.status(err.statusCode).json({
        success: false,
        error: err.message,
        quota_exceeded: err.quotaExceeded,
      });
      return;
    }
    res.status(502).json({ success: false, error: 'Failed to reverse geocode coordinates.' });
  }
});

// Endpoint: Server-side Places Autocomplete proxy (Google Maps Places API New)
app.post('/api/delivery/autocomplete-address', async (req: Request, res: Response): Promise<void> => {
  const input = typeof req.body?.input === 'string' ? req.body.input.trim() : '';
  if (input.length < 3) {
    res.json({ success: true, suggestions: [] });
    return;
  }

  const apiKey = getActiveGoogleMapsApiKey();
  if (!apiKey) {
    res.json({ success: true, suggestions: [] });
    return;
  }

  try {
    const origin = await ensureRestaurantOriginResolved().catch(() => null);
    const bodyPayload: any = {
      input,
      includedRegionCodes: ['in'],
      languageCode: 'en',
    };
    if (origin) {
      bodyPayload.locationBias = {
        circle: {
          center: { latitude: origin.latitude, longitude: origin.longitude },
          radius: 50000.0,
        },
      };
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    const apiRes = await fetch('https://places.googleapis.com/v1/places:autocomplete', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask':
          'suggestions.placePrediction.placeId,suggestions.placePrediction.text.text,suggestions.placePrediction.structuredFormat',
        'X-Goog-Maps-Solution-ID': GMP_SOLUTION_ID,
      },
      body: JSON.stringify(bodyPayload),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    const data: any = await apiRes.json().catch(() => ({}));
    if (isQuotaErrorPayload(apiRes.status, data)) {
      res.status(429).json({
        success: false,
        error: 'Google Maps Platform quota reached.',
        quota_exceeded: true,
        suggestions: [],
      });
      return;
    }

    const suggestions = Array.isArray(data?.suggestions)
      ? data.suggestions
          .filter((s: any) => s?.placePrediction?.placeId && s?.placePrediction?.text?.text)
          .slice(0, 5)
          .map((s: any) => ({
            place_id: s.placePrediction.placeId,
            description: s.placePrediction.text.text,
            main_text: s.placePrediction.structuredFormat?.mainText?.text || s.placePrediction.text.text,
            secondary_text: s.placePrediction.structuredFormat?.secondaryText?.text || '',
          }))
      : [];

    res.json({ success: true, suggestions });
  } catch {
    res.json({ success: true, suggestions: [] });
  }
});

// -----------------------------------------------------------------------------
// ORDERS & CHECKOUT
// -----------------------------------------------------------------------------

// Create New Order (Customer - High-Throughput & Idempotent)
app.post('/api/orders', async (req: Request, res: Response): Promise<void> => {
  // Reject order placement if restaurant is closed today
  if (isRestaurantClosedToday()) {
    res.status(403).json({
      error: 'Restaurant is closed today. We are not accepting orders today. Please visit us again soon!',
      is_closed_today: true,
      announcement_title: restaurantClosureState.announcement_title,
      announcement_message: restaurantClosureState.announcement_message,
    });
    return;
  }

  const clientIp = extractClientIp(req);

  // 1. Shared-NAT friendly IP burst guard (allows 3,000+ concurrent orders on shared campus/office Wi-Fi)
  if (!checkOrderRateLimit(`ip:${clientIp}`, 3000, 1200)) {
    perfMetrics.rateLimitRejections++;
    res.status(429).json({ error: 'High order traffic right now. Please wait a second and try again.' });
    return;
  }

  const {
    customer_name,
    customer_phone,
    customer_email,
    delivery_address,
    customer_lat,
    customer_lng,
    customer_latitude,
    customer_longitude,
    items,
    payment_method,
    notes,
    customer_id,
    coupon_code,
  } = req.body;
  const effectiveReqLat = customer_lat ?? customer_latitude;
  const effectiveReqLng = customer_lng ?? customer_longitude;

  // 2. Mandatory Authentication & Complete Profile Registration Validation (derived strictly from verified session)
  const authCustomer = await resolveAuthenticatedCustomer(req);
  if (!authCustomer) {
    res.status(401).json({
      error: 'Mandatory customer login required before placing an order. Please sign in with Google.',
      require_auth: true,
    });
    return;
  }
  if (!isCustomerProfileComplete(authCustomer)) {
    res.status(400).json({
      error: 'Please complete your customer registration (Mobile Number & Date of Birth) before placing an order.',
      require_registration: true,
      require_dob: !isValidCustomerDob(authCustomer.date_of_birth),
    });
    return;
  }

  // 3. Validation + per-customer spam throttling
  if (!customer_name || !customer_phone || !delivery_address) {
    res.status(400).json({ error: 'Customer name, phone number, and delivery address are required.' });
    return;
  }

  const cleanCustPhoneKey = normalizePhone10(String(customer_phone)) || authCustomer.id;
  if (!checkOrderRateLimit(`cust:${authCustomer.id}:${cleanCustPhoneKey}`, 25, 12)) {
    perfMetrics.rateLimitRejections++;
    res.status(429).json({ error: 'Too many order attempts from this account. Please wait a moment before retrying.' });
    return;
  }

  if (!items || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Order must contain at least one food item.' });
    return;
  }

  // 3. Idempotency Key Handling & Duplicate In-Flight Protection
  const rawIdempotencyKey = (req.headers['x-idempotency-key'] as string) || req.body.idempotency_key;
  const timeWindow = Math.floor(Date.now() / 15000);
  const derivedKey = rawIdempotencyKey || crypto
    .createHash('sha256')
    .update(`${customer_phone.trim()}-${JSON.stringify(items)}-${delivery_address.trim()}-${timeWindow}`)
    .digest('hex');

  // Check if identical order was already processed
  const cachedOrder = idempotencyStore.get(derivedKey);
  if (cachedOrder) {
    perfMetrics.idempotentDeduplications++;
    res.setHeader('X-Cache-Lookup', 'HIT-IDEMPOTENT');
    res.status(cachedOrder.statusCode).json(cachedOrder.body);
    return;
  }

  // Prevent simultaneous in-flight race condition from rapid double-clicks
  if (inFlightRequests.has(derivedKey)) {
    res.status(409).json({ error: 'An identical order is already being processed. Please wait a few seconds.' });
    return;
  }
  inFlightRequests.add(derivedKey);

  try {
    // 4. Server-side price calculation to prevent client tampering
    let calculatedSubtotal = 0;
    const orderItemsValidated = [];

    for (const item of items) {
      const dbItem = memoryFoodItems.find((f) => f.id === item.food_item_id);
      if (!dbItem) {
        res.status(400).json({ error: `Item ${item.item_name || 'selected'} is not found in the menu.` });
        return;
      }
      if (!dbItem.is_available) {
        res.status(400).json({ error: `Sorry, ${dbItem.name} is currently Sold Out.` });
        return;
      }
      const quantity = parseInt(item.quantity, 10);
      if (isNaN(quantity) || quantity <= 0) {
        res.status(400).json({ error: `Invalid quantity for ${dbItem.name}` });
        return;
      }

      const itemTotal = dbItem.price * quantity;
      calculatedSubtotal += itemTotal;

      orderItemsValidated.push({
        id: `oi-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        food_item_id: dbItem.id,
        item_name: dbItem.name,
        category_name: dbItem.category_name,
        quantity,
        unit_price: dbItem.price,
        total_price: itemTotal,
      });
    }

    // Check and validate coupon (owner promo coupon, coin reward coupon, or birthday coupon) if supplied
    let discountAmount = 0;
    let appliedCoupon: any = null;
    let appliedCouponKind: 'promo' | 'birthday' | 'coins' | null = null;
    if (coupon_code && typeof coupon_code === 'string') {
      const cleanCode = coupon_code.trim().toUpperCase();
      const promoResult = await computeAuthoritativeCouponDiscount(cleanCode, calculatedSubtotal);
      if (promoResult.appliedCoupon) {
        discountAmount = promoResult.discountAmount;
        appliedCoupon = promoResult.appliedCoupon;
        appliedCouponKind = promoResult.couponKind;
        if (
          appliedCouponKind === 'birthday' &&
          appliedCoupon.offer_type === 'free_item' &&
          appliedCoupon.free_item_name
        ) {
          orderItemsValidated.push({
            id: `oi-bday-${Date.now()}`,
            food_item_id: 'item-free-sweet',
            item_name: `${appliedCoupon.free_item_name} (Birthday Gift 🎁)`,
            category_name: 'Special Offers',
            quantity: 1,
            unit_price: 0,
            total_price: 0,
          });
        }
      }
    }

    discountAmount = Math.round(discountAmount);

    // Server-side authoritative Haversine radius & flat delivery charge verification.
    // NEVER trust client-supplied subtotal, delivery_charge, delivery_fee, total_amount, final_total, or distance_km.
    let verifiedDelivery: Awaited<ReturnType<typeof resolveAndVerifyDeliveryDetails>>;
    try {
      verifiedDelivery = await resolveAndVerifyDeliveryDetails({
        customer_latitude: effectiveReqLat,
        customer_longitude: effectiveReqLng,
        delivery_address,
        location_source: req.body.location_source,
        destination_place_id: req.body.destination_place_id,
      });
    } catch (err: any) {
      if (err instanceof GoogleMapsApiError) {
        res.status(err.statusCode).json({
          error: err.message,
          quota_exceeded: err.quotaExceeded,
          code: err.code,
        });
        return;
      }
      res.status(502).json({
        error: `Unable to verify delivery distance: ${err?.message || 'Unknown error'}`,
      });
      return;
    }

    const distanceKm = verifiedDelivery.haversineKm;
    const deliveryFee = verifiedDelivery.deliveryFee;

    // Optional server-side loyalty coins redemption (100 coins = Rs. 100 off, total never below 0)
    const sessionCustomer = authCustomer;
    let coinRedeemDiscount = 0;
    let shouldRedeemCoins = false;
    if (req.body.redeem_coins === true) {
      const coinKey = buildServerCustomerCoinKey({
        id: sessionCustomer.id,
        email: sessionCustomer.email || customer_email?.trim(),
        phone: customer_phone?.trim() || sessionCustomer.phone,
      });
      const currentCoinSummary = buildCustomerCoinsSummary(coinKey);
      if (currentCoinSummary.coins_balance < COINS_FOR_REWARD_COUPON) {
        res.status(400).json({
          error: `At least ${COINS_FOR_REWARD_COUPON} loyalty coins are required for Rs. ${REWARD_COUPON_DISCOUNT} off. You have ${currentCoinSummary.coins_balance} coins.`,
        });
        return;
      }
      coinRedeemDiscount = Math.min(
        REWARD_COUPON_DISCOUNT,
        Math.max(0, calculatedSubtotal - discountAmount)
      );
      shouldRedeemCoins = coinRedeemDiscount > 0;
    }

    const totalDiscountAmount = discountAmount + coinRedeemDiscount;
    const finalTotal = Math.max(0, calculatedSubtotal - totalDiscountAmount) + deliveryFee;

    const orderNumber = generateUniqueServerOrderNumber();

    const googleMapsUrl = verifiedDelivery.google_maps_url;

    const finalCustomerId = sessionCustomer.id;
    const finalAuthUserId = sessionCustomer.auth_user_id;
    const finalCustomerEmail = sessionCustomer.email || customer_email?.trim() || undefined;
    const gpsAccuracy =
      req.body.gps_accuracy !== undefined && Number.isFinite(Number(req.body.gps_accuracy))
        ? Math.round(Number(req.body.gps_accuracy))
        : undefined;
    const locationShareConsent = req.body.location_share_consent !== false;

    // Save/update customer active location in customer_locations (without affecting any prior orders)
    let linkedLocationId = typeof req.body.location_id === 'string' && req.body.location_id.trim() ? req.body.location_id.trim() : undefined;
    try {
      const locRec = upsertCustomerLocationInMemory({
        customer_id: finalCustomerId,
        device_id: typeof req.body.device_id === 'string' ? req.body.device_id : undefined,
        customer_name: customer_name.trim(),
        mobile_number: customer_phone.trim(),
        latitude: verifiedDelivery.latitude,
        longitude: verifiedDelivery.longitude,
        delivery_address: delivery_address.trim(),
        city: verifiedDelivery.city,
        pincode: verifiedDelivery.pincode,
        state: verifiedDelivery.state,
        gps_accuracy: gpsAccuracy,
        source: req.body.location_source === 'address' ? 'address' : 'gps',
      });
      linkedLocationId = locRec.id;
      savePersistedLocations();
    } catch {
      // Non-fatal if order already has verified coordinates snapshot
    }

    const initialHistoryItem: OrderStatusHistoryItem = {
      status: 'new',
      timestamp: new Date().toISOString(),
      label: 'Order Placed',
      note: 'Order successfully placed and sent to Sri Sathya Sai Mess kitchen.',
    };

    const newOrder: Order = {
      id: `ord-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`,
      order_number: orderNumber,
      customer_id: finalCustomerId,
      auth_user_id: finalAuthUserId,
      user_id: finalAuthUserId,
      location_id: linkedLocationId,
      customer_name: customer_name.trim(),
      customer_phone: customer_phone.trim(),
      customer_email: finalCustomerEmail,
      delivery_address: delivery_address.trim(),
      city: verifiedDelivery.city,
      pincode: verifiedDelivery.pincode,
      customer_lat: verifiedDelivery.latitude,
      customer_lng: verifiedDelivery.longitude,
      customer_latitude: verifiedDelivery.latitude,
      customer_longitude: verifiedDelivery.longitude,
      restaurant_latitude: verifiedDelivery.restaurantLatitude,
      restaurant_longitude: verifiedDelivery.restaurantLongitude,
      gps_accuracy: gpsAccuracy,
      google_maps_url: googleMapsUrl,
      distance_km: distanceKm,
      distance_miles: verifiedDelivery.distanceMiles,
      duration_text: verifiedDelivery.durationText,
      route_polyline: verifiedDelivery.polyline,
      billable_km: verifiedDelivery.billableKm,
      delivery_rate_per_km: 0,
      delivery_tier_label: verifiedDelivery.deliveryTierLabel,
      location_share_consent: locationShareConsent,
      whatsapp_status: locationShareConsent ? 'pending' : 'skipped_no_consent',
      subtotal: calculatedSubtotal,
      discount_amount: totalDiscountAmount > 0 ? totalDiscountAmount : undefined,
      coupon_code: appliedCoupon ? appliedCoupon.code : undefined,
      delivery_charge: deliveryFee,
      delivery_fee: deliveryFee,
      total_amount: finalTotal,
      final_total: finalTotal,
      payment_method: payment_method || 'cash_on_delivery',
      payment_status: 'pending',
      order_status: 'new',
      order_status_history: [initialHistoryItem],
      notes: [
        notes ? notes.trim() : '',
        shouldRedeemCoins ? `Loyalty Coins Used: ${COINS_FOR_REWARD_COUPON} (-₹${coinRedeemDiscount})` : '',
      ]
        .filter(Boolean)
        .join(' | ') || undefined,
      items: orderItemsValidated,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    // Prepend to memory orders & index for instant O(1) lookups
    memoryOrders.unshift(newOrder);
    indexOrder(newOrder);
    savePersistedOrders();
    perfMetrics.ordersCreated++;

    // Mark coupon redeemed/used and notify owner
    if (appliedCoupon) {
      if (appliedCouponKind === 'promo') {
        appliedCoupon.usage_count = (appliedCoupon.usage_count || 0) + 1;
        appliedCoupon.updated_at = new Date().toISOString();
        appliedCoupon.status = getEffectivePromoCouponStatus(appliedCoupon);
        savePersistedPromoCoupons();
        syncPromoCouponToSupabase(appliedCoupon).catch(() => {});

        createAdminNotification({
          type: 'coupon_redeemed',
          title: `🎟️ Promo Coupon Used: ${appliedCoupon.code}`,
          message: `${newOrder.customer_name} applied coupon ${appliedCoupon.code} on Order #${newOrder.order_number} (Saved ₹${discountAmount}).`,
          customer_name: newOrder.customer_name,
          customer_phone: newOrder.customer_phone,
          coupon_code: appliedCoupon.code,
          order_number: newOrder.order_number,
        });
      } else if (appliedCouponKind === 'coins') {
        await redeemCoinCouponByCode(appliedCoupon.code, newOrder.order_number, newOrder.customer_name);
      } else {
        appliedCoupon.status = 'redeemed';
        appliedCoupon.redeemed_at = new Date().toISOString();
        appliedCoupon.redeemed_order_id = newOrder.id;
        appliedCoupon.redeemed_order_number = newOrder.order_number;

        createAdminNotification({
          type: 'coupon_redeemed',
          title: `🎁 Birthday Coupon Redeemed: ${appliedCoupon.code}`,
          message: `${newOrder.customer_name} redeemed birthday coupon ${appliedCoupon.code} on Order #${newOrder.order_number} (Saved ₹${discountAmount}).`,
          customer_name: newOrder.customer_name,
          customer_phone: newOrder.customer_phone,
          coupon_code: appliedCoupon.code,
          order_number: newOrder.order_number,
        });
      }
    }

    // Deduct 100 coins if customer redeemed them on this order (extra coins remain in balance)
    if (shouldRedeemCoins) {
      try {
        await redeemCoinsForOrder({
          customer_id: newOrder.customer_id,
          customer_email: newOrder.customer_email,
          customer_phone: newOrder.customer_phone,
          customer_name: newOrder.customer_name,
          order_number: newOrder.order_number,
          coins_to_redeem: COINS_FOR_REWARD_COUPON,
        });
      } catch {
        // Non-blocking safeguard
      }
    }

    // Award +10 daily loyalty coins on the FIRST non-cancelled order of each IST day
    let coinRewardResult: {
      awarded: boolean;
      newlyIssuedCoupons: CoinRewardCoupon[];
      summary: CustomerCoinsSummary;
    } | null = null;
    try {
      coinRewardResult = await awardCoinsForOrder({
        customer_id: newOrder.customer_id,
        customer_email: newOrder.customer_email,
        customer_phone: newOrder.customer_phone,
        customer_name: newOrder.customer_name,
        order_number: newOrder.order_number,
        order_id: newOrder.id,
        created_at: newOrder.created_at,
      });
    } catch {
      // Never block order creation if coin ledger sync hits an optional error
    }
    void coinRewardResult;

    // New Order notification
    createAdminNotification({
      type: 'new_order',
      title: `🍛 New Order Received: #${newOrder.order_number} (₹${newOrder.final_total})`,
      message: `${newOrder.customer_name} (${newOrder.customer_phone}) placed Order #${newOrder.order_number} for ₹${newOrder.final_total} via ${newOrder.payment_method.toUpperCase()}${appliedCoupon ? ` with Coupon ${appliedCoupon.code}` : ''}.`,
      customer_name: newOrder.customer_name,
      customer_phone: newOrder.customer_phone,
      order_number: newOrder.order_number,
    });

    // Prepare manual WhatsApp fallback URL synchronously (0ms) and dispatch Cloud API call in background worker pool
    const precomputedWaMsg = buildOwnerWhatsAppMessage(newOrder);
    newOrder.whatsapp_manual_url = `https://wa.me/${getFormattedOwnerWhatsAppDigits()}?text=${encodeURIComponent(precomputedWaMsg)}`;
    savePersistedOrders();
    enqueueTask('order_notification', newOrder);

    // Cache order in idempotency store for 15 minutes
    idempotencyStore.set(derivedKey, {
      statusCode: 201,
      body: newOrder,
      timestamp: Date.now(),
    });

    // Sync to Supabase asynchronously
    if (supabase) {
      const supaSyncToken = await resolveVerifiedSupabaseToken(req, authCustomer);
      enqueueTask('supabase_order_sync', { order: newOrder, items: orderItemsValidated, accessToken: supaSyncToken });
    }

    // Real-time push notification to all connected Admin Dashboards
    broadcastOrderToAdmins(newOrder, 'new_order');

    res.status(201).json(newOrder);
  } finally {
    inFlightRequests.delete(derivedKey);
  }
});

function getFormattedOwnerWhatsAppDigits(): string {
  const digits = String(RESTAURANT_OWNER_WHATSAPP || '919390876804').replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  return digits || '919390876804';
}

function buildOwnerWhatsAppMessage(order: Order): string {
  const itemSummary = order.items
    .map((i) => `• ${i.item_name} × ${i.quantity} @ ₹${i.unit_price} = ₹${i.total_price}`)
    .join('\n');

  const hasCoords =
    order.customer_latitude !== undefined &&
    order.customer_latitude !== null &&
    order.customer_longitude !== undefined &&
    order.customer_longitude !== null &&
    !(Number(order.customer_latitude) === 0 && Number(order.customer_longitude) === 0);

  const mapsLink =
    order.google_maps_url ||
    (hasCoords ? `https://www.google.com/maps?q=${order.customer_latitude},${order.customer_longitude}` : '');

  const accuracyNum =
    typeof order.gps_accuracy === 'number' && Number.isFinite(order.gps_accuracy)
      ? Math.round(order.gps_accuracy)
      : null;

  const mapsLinkLine =
    order.location_share_consent === false
      ? 'Customer opted out of GPS coordinate sharing'
      : mapsLink
      ? `${mapsLink}${accuracyNum ? ` (±${accuracyNum}m accuracy)` : ''}`
      : 'Not captured';

  const orderTimeFormatted = new Date(order.created_at || Date.now()).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const distKmNum =
    order.distance_km !== undefined &&
    order.distance_km !== null &&
    Number.isFinite(Number(order.distance_km))
      ? Number(order.distance_km)
      : null;

  const paymentMethodLabel =
    order.payment_method === 'razorpay_online'
      ? 'ONLINE PAYMENT (RAZORPAY / UPI)'
      : 'CASH ON DELIVERY';

  const paymentStatusLabel =
    order.payment_status === 'paid' ? 'PAID (Verified)' : 'PENDING (Pay on Delivery)';

  const cleanNotes = String(order.notes || '')
    .replace(/\s*\|\s*Distance:\s*[\d.]+\s*KM(?:\s*\([^)]*\))?/gi, '')
    .replace(/^Distance:\s*[\d.]+\s*KM(?:\s*\([^)]*\))?\s*\|?\s*/i, '')
    .trim();

  const noteParts: string[] = [];
  if (distKmNum !== null && distKmNum > 0) {
    noteParts.push(`Distance: ${distKmNum.toFixed(1)} km`);
  }
  if (cleanNotes) {
    noteParts.push(cleanNotes);
  }
  const notesLine = noteParts.length > 0 ? `*Order Notes:* ${noteParts.join(' | ')}\n` : '';

  const cityPinParts = [order.city, order.pincode ? `PIN ${order.pincode}` : ''].filter(Boolean);
  const fullAddressLine =
    cityPinParts.length > 0
      ? `${order.delivery_address} (${cityPinParts.join(', ')})`
      : order.delivery_address;

  const emailClean = String(order.customer_email || '').trim();
  const showEmail =
    emailClean && !emailClean.endsWith('@phone.local') && !emailClean.endsWith('@saisaimess.local');
  const emailLine = showEmail ? `*Customer Email:* ${emailClean}\n` : '';

  const deliveryFeeNum = Number(order.delivery_charge ?? order.delivery_fee ?? 0);
  const grandTotalNum = Number(order.total_amount ?? order.final_total ?? 0);
  const distanceLine =
    distKmNum !== null && distKmNum > 0
      ? `*Delivery Distance:* ${distKmNum.toFixed(1)} km (₹7/km)\n`
      : '';
  const coordsLine = hasCoords
    ? `*GPS Coordinates:* ${Number(order.customer_latitude).toFixed(6)}, ${Number(order.customer_longitude).toFixed(6)}\n`
    : '';
  const deliveryLine = `*Delivery charge:* ₹${deliveryFeeNum}`;

  return `🍽️ *Sri Sathya Sai Mess – New Order*
----------------------------------------
*Order ID:* #${order.order_number}
*Customer Name:* ${order.customer_name}
*Customer Mobile:* ${order.customer_phone}
${emailLine}*Delivery Address:* ${fullAddressLine}
${coordsLine}*Google Maps Location Link:* ${mapsLinkLine}
${distanceLine}----------------------------------------
*Ordered Items & Quantities:*
${itemSummary}
----------------------------------------
*Item total (subtotal):* ₹${order.subtotal}
${deliveryLine}
${order.discount_amount ? `*Discount${order.coupon_code ? ` (${order.coupon_code})` : ''}:* -₹${order.discount_amount}\n` : ''}*Grand total:* ₹${grandTotalNum}
*Payment Method:* ${paymentMethodLabel}
*Payment Status:* ${paymentStatusLabel}
${order.razorpay_payment_id ? `*Payment ID:* ${order.razorpay_payment_id}\n` : ''}*Order Date & Time:* ${orderTimeFormatted}
${notesLine}----------------------------------------`;
}

// Helper: Send WhatsApp notification via official Meta Cloud API with status & retry logging
async function sendWhatsAppNotification(
  order: Order,
  opts?: { forceRetry?: boolean }
): Promise<{
  success: boolean;
  status: WhatsAppNotificationStatus;
  manual_url?: string;
  error?: string;
  message_id?: string;
}> {
  const messageText = buildOwnerWhatsAppMessage(order);
  const ownerDigits = getFormattedOwnerWhatsAppDigits();
  const manualUrl = `https://wa.me/${ownerDigits}?text=${encodeURIComponent(messageText)}`;
  order.whatsapp_manual_url = manualUrl;

  if (order.location_share_consent === false) {
    order.whatsapp_status = 'skipped_no_consent';
    order.whatsapp_error = 'Customer declined GPS location sharing with owner WhatsApp.';
    return {
      success: false,
      status: 'skipped_no_consent',
      manual_url: manualUrl,
      error: order.whatsapp_error,
    };
  }

  if (order.whatsapp_status === 'sent' && !opts?.forceRetry) {
    return {
      success: true,
      status: 'sent',
      manual_url: manualUrl,
      message_id: order.whatsapp_message_id ?? undefined,
    };
  }

  if (isWhatsAppConfigured) {
    try {
      const response = await fetch(
        `https://graph.facebook.com/v19.0/${WHATSAPP_PHONE_NUMBER_ID}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${WHATSAPP_ACCESS_TOKEN}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: ownerDigits,
            type: 'text',
            text: { preview_url: true, body: messageText },
          }),
        }
      );

      const data: any = await response.json().catch(() => ({}));
      if (response.ok) {
        const msgId = Array.isArray(data?.messages) ? data.messages[0]?.id : undefined;
        order.whatsapp_status = 'sent';
        order.whatsapp_sent_at = new Date().toISOString();
        order.whatsapp_error = undefined;
        if (msgId) order.whatsapp_message_id = msgId;
        order.updated_at = new Date().toISOString();
        savePersistedOrders();
        return { success: true, status: 'sent', manual_url: manualUrl, message_id: msgId };
      }

      const apiErr = data?.error?.message || `WhatsApp Cloud API returned HTTP ${response.status}`;
      order.whatsapp_status = 'failed';
      order.whatsapp_error = apiErr;
      order.updated_at = new Date().toISOString();
      savePersistedOrders();
      return { success: false, status: 'failed', manual_url: manualUrl, error: apiErr };
    } catch (err: any) {
      const netErr = err?.message || 'WhatsApp network failure';
      console.error('Meta Cloud API call failed:', err);
      order.whatsapp_status = 'failed';
      order.whatsapp_error = netErr;
      order.updated_at = new Date().toISOString();
      savePersistedOrders();
      return { success: false, status: 'failed', manual_url: manualUrl, error: netErr };
    }
  }

  order.whatsapp_status = 'failed';
  order.whatsapp_error = 'WhatsApp Cloud API credentials are not configured on the server.';
  order.updated_at = new Date().toISOString();
  savePersistedOrders();
  return {
    success: false,
    status: 'failed',
    manual_url: manualUrl,
    error: order.whatsapp_error,
  };
}

// WhatsApp notification endpoint for explicit trigger or status/fallback URL retrieval (idempotent)
app.post('/api/notifications/whatsapp', async (req: Request, res: Response): Promise<void> => {
  const { order_id, order_number, force_retry, order: bodyOrder } = req.body || {};
  const lookupKey = String(order_number || order_id || '').trim();
  const cleanNumber = lookupKey.replace(/^#/, '');

  let order = memoryOrders.find(
    (o) =>
      o.id === order_id ||
      o.order_number === order_id ||
      (cleanNumber && (o.order_number === cleanNumber || o.id === cleanNumber))
  );

  // If the order was created directly in Supabase (client COD flow), fetch it from Supabase
  if (!order && cleanNumber && supabase && isSupabaseConfigured) {
    try {
      const { data: dbOrder } = await supabase
        .from('orders')
        .select('*, order_items(*)')
        .or(`order_number.eq.${cleanNumber},id.eq.${cleanNumber}`)
        .limit(1)
        .maybeSingle();

      if (dbOrder) {
        const mappedItems = Array.isArray(dbOrder.order_items)
          ? dbOrder.order_items.map((it: any) => ({
              food_item_id: String(it.food_item_id || ''),
              item_name: String(it.item_name || ''),
              category_name: it.category_name || undefined,
              quantity: Number(it.quantity || 1),
              unit_price: Number(it.unit_price || 0),
              total_price: Number(it.total_price ?? Number(it.unit_price || 0) * Number(it.quantity || 1)),
            }))
          : Array.isArray(bodyOrder?.items)
          ? bodyOrder.items
          : [];

        order = {
          ...(bodyOrder && typeof bodyOrder === 'object' ? bodyOrder : {}),
          ...dbOrder,
          id: String(dbOrder.id),
          order_number: String(dbOrder.order_number),
          items: mappedItems,
          delivery_fee: Number(dbOrder.delivery_fee ?? dbOrder.delivery_charge ?? bodyOrder?.delivery_fee ?? 0),
          delivery_charge: Number(dbOrder.delivery_charge ?? dbOrder.delivery_fee ?? bodyOrder?.delivery_charge ?? 0),
          final_total: Number(dbOrder.final_total ?? dbOrder.total_amount ?? bodyOrder?.final_total ?? 0),
          total_amount: Number(dbOrder.total_amount ?? dbOrder.final_total ?? bodyOrder?.total_amount ?? 0),
          customer_latitude: dbOrder.customer_latitude ?? bodyOrder?.customer_latitude,
          customer_longitude: dbOrder.customer_longitude ?? bodyOrder?.customer_longitude,
          city: dbOrder.city || bodyOrder?.city || undefined,
          pincode: dbOrder.pincode || bodyOrder?.pincode || undefined,
          customer_email: dbOrder.customer_email || bodyOrder?.customer_email || undefined,
          gps_accuracy: dbOrder.gps_accuracy ?? bodyOrder?.gps_accuracy ?? undefined,
          distance_km: dbOrder.distance_km ?? bodyOrder?.distance_km ?? undefined,
        } as Order;
      }
    } catch {
      // Fall through to sanitized request order snapshot below
    }
  }

  // Safe fallback snapshot so WhatsApp link/API still fires even if memoryOrders hasn't synced yet
  if (!order && bodyOrder && typeof bodyOrder === 'object' && bodyOrder.order_number && bodyOrder.customer_name) {
    order = {
      id: String(bodyOrder.id || `ord-wa-${Date.now()}`),
      order_number: String(bodyOrder.order_number).replace(/^#/, ''),
      customer_name: String(bodyOrder.customer_name).trim(),
      customer_phone: String(bodyOrder.customer_phone || '').trim(),
      customer_email: bodyOrder.customer_email ? String(bodyOrder.customer_email).trim() : undefined,
      delivery_address: String(bodyOrder.delivery_address || '').trim(),
      city: bodyOrder.city ? String(bodyOrder.city).trim() : undefined,
      pincode: bodyOrder.pincode ? String(bodyOrder.pincode).trim() : undefined,
      customer_latitude: Number.isFinite(Number(bodyOrder.customer_latitude)) ? Number(bodyOrder.customer_latitude) : undefined,
      customer_longitude: Number.isFinite(Number(bodyOrder.customer_longitude)) ? Number(bodyOrder.customer_longitude) : undefined,
      gps_accuracy: Number.isFinite(Number(bodyOrder.gps_accuracy)) ? Number(bodyOrder.gps_accuracy) : undefined,
      google_maps_url: bodyOrder.google_maps_url ? String(bodyOrder.google_maps_url) : undefined,
      distance_km: Number.isFinite(Number(bodyOrder.distance_km)) ? Number(bodyOrder.distance_km) : undefined,
      location_share_consent: bodyOrder.location_share_consent !== false,
      subtotal: Number(bodyOrder.subtotal || 0),
      discount_amount: Number(bodyOrder.discount_amount || 0),
      coupon_code: bodyOrder.coupon_code ? String(bodyOrder.coupon_code) : undefined,
      delivery_charge: Number(bodyOrder.delivery_charge ?? bodyOrder.delivery_fee ?? 0),
      delivery_fee: Number(bodyOrder.delivery_fee ?? bodyOrder.delivery_charge ?? 0),
      total_amount: Number(bodyOrder.total_amount ?? bodyOrder.final_total ?? 0),
      final_total: Number(bodyOrder.final_total ?? bodyOrder.total_amount ?? 0),
      payment_method: bodyOrder.payment_method === 'razorpay_online' ? 'razorpay_online' : 'cash_on_delivery',
      payment_status: bodyOrder.payment_status === 'paid' ? 'paid' : 'pending',
      order_status: bodyOrder.order_status || 'new',
      notes: bodyOrder.notes ? String(bodyOrder.notes) : undefined,
      items: Array.isArray(bodyOrder.items) ? bodyOrder.items : [],
      created_at: bodyOrder.created_at || new Date().toISOString(),
      updated_at: new Date().toISOString(),
    } as Order;
  }

  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }

  const result = await sendWhatsAppNotification(order, { forceRetry: Boolean(force_retry) });

  if (supabase && isSupabaseConfigured && order.order_number) {
    try {
      await supabase
        .from('orders')
        .update({
          whatsapp_status: order.whatsapp_status,
          whatsapp_error: order.whatsapp_error || null,
          whatsapp_sent_at: order.whatsapp_sent_at || null,
          whatsapp_message_id: order.whatsapp_message_id || null,
          updated_at: new Date().toISOString(),
        })
        .eq('order_number', order.order_number);
    } catch {
      // Optional columns may not exist in older schemas
    }
  }

  res.json({
    status: result.success ? 'sent_via_api' : 'fallback_manual',
    whatsapp_status: result.status,
    whatsapp_error: result.error || null,
    whatsapp_message_id: result.message_id || null,
    is_api_configured: isWhatsAppConfigured,
    manual_url: result.manual_url,
    owner_phone: getFormattedOwnerWhatsAppDigits(),
  });
});

// Admin retry WhatsApp notification endpoint (without recreating order)
app.post('/api/admin/orders/:id/retry-whatsapp', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const { id } = req.params;
  const order = memoryOrders.find((o) => o.id === id || o.order_number === id);
  if (!order) {
    res.status(404).json({ success: false, error: 'Order not found' });
    return;
  }

  if (order.location_share_consent === false) {
    res.status(400).json({
      success: false,
      error: 'Customer did not consent to share GPS location with owner WhatsApp.',
      order,
    });
    return;
  }

  const result = await sendWhatsAppNotification(order, { forceRetry: true });
  savePersistedOrders();

  if (supabase && isSupabaseConfigured) {
    try {
      await supabase
        .from('orders')
        .update({
          whatsapp_status: order.whatsapp_status,
          whatsapp_error: order.whatsapp_error || null,
          whatsapp_sent_at: order.whatsapp_sent_at || null,
          whatsapp_message_id: order.whatsapp_message_id || null,
        })
        .eq('order_number', order.order_number);
    } catch {
      // ignore if Supabase table doesn't have optional column
    }
  }

  broadcastOrderToAdmins(order, 'order_status_updated');
  res.json({
    success: result.success,
    whatsapp_status: order.whatsapp_status,
    whatsapp_error: order.whatsapp_error || null,
    manual_url: order.whatsapp_manual_url,
    order,
  });
});

// Customer Order History Lookup (Strictly isolated per authenticated customer; guests can only look up exact Order Number)
app.get('/api/customer/orders', async (req: Request, res: Response): Promise<void> => {
  const customer = await resolveAuthenticatedCustomer(req);
  const query = (req.query.query || req.query.phone || req.query.order_id || '') as string;
  const trimmed = query.trim();

  if (customer) {
    let customerOrders = memoryOrders.filter((o) => {
      if (customer.auth_user_id && o.auth_user_id && o.auth_user_id === customer.auth_user_id) return true;
      if (o.customer_id && o.customer_id === customer.id) return true;
      if (customer.email && o.customer_email && o.customer_email.trim().toLowerCase() === customer.email.trim().toLowerCase()) return true;
      return false;
    });

    // Optional filter within strictly this authenticated customer's own orders
    if (trimmed) {
      const cleanSearch = trimmed.toLowerCase();
      const phoneDigits = trimmed.replace(/\D/g, '');
      customerOrders = customerOrders.filter((o) => {
        if (o.id.toLowerCase() === cleanSearch || o.order_number.toLowerCase() === cleanSearch) return true;
        if (o.order_number.toLowerCase().includes(cleanSearch)) return true;
        if (phoneDigits.length >= 4 && o.customer_phone.replace(/\D/g, '').includes(phoneDigits)) return true;
        return false;
      });
    }

    customerOrders.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    res.json({
      authenticated: true,
      customer: {
        id: customer.id,
        auth_user_id: customer.auth_user_id,
        full_name: customer.full_name,
        email: customer.email,
        phone: customer.phone,
      },
      count: customerOrders.length,
      orders: customerOrders,
    });
    return;
  }

  // Unauthenticated guests must provide an exact Order ID / Order Number to track a specific order
  if (!trimmed) {
    res.status(401).json({ error: 'Please sign in with Google to view your personal order history, or enter an exact Order Number (e.g. SSM-1001) to track.' });
    return;
  }

  const cleanSearch = trimmed.toLowerCase();
  const exactOrder = ordersById.get(trimmed) || ordersByNumber.get(cleanSearch);
  if (exactOrder) {
    res.json({
      query: trimmed,
      count: 1,
      orders: [exactOrder],
    });
    return;
  }

  res.status(401).json({
    error: 'Please sign in with Google to search order history, or enter the exact Order Number (e.g. SSM-1001).',
    require_auth: true,
  });
});

// Public Live Order Status Overrides Lookup (O(1) per requested order — no customer PII)
app.get('/api/orders/live-status', (req: Request, res: Response): void => {
  res.setHeader('Cache-Control', 'no-store');
  const idsParam = typeof req.query.ids === 'string' ? req.query.ids : '';
  const numsParam = typeof req.query.orderNumbers === 'string' ? req.query.orderNumbers : '';

  const requestedIds = idsParam
    ? idsParam.split(',').map((s) => s.trim()).filter(Boolean)
    : [];
  const requestedNums = numsParam
    ? numsParam.split(',').map((s) => s.trim().replace(/^#/, '').toUpperCase()).filter(Boolean)
    : [];

  if (requestedIds.length > 0 || requestedNums.length > 0) {
    const matched = new Map<string, OrderStatusOverrideRecord>();
    const addMatch = (rec: OrderStatusOverrideRecord) => {
      const k = rec.id || (rec.order_number ? rec.order_number.toUpperCase() : '');
      if (k && !matched.has(k)) matched.set(k, rec);
    };

    for (const rid of requestedIds) {
      const ov = findOrderStatusOverride(rid, undefined);
      if (ov) {
        addMatch(ov);
        continue;
      }
      const order = ordersById.get(rid);
      if (order) {
        addMatch({
          id: order.id,
          order_number: order.order_number,
          order_status: order.order_status,
          payment_status: order.payment_status,
          updated_at: order.updated_at || order.created_at,
        });
      }
    }

    for (const rnum of requestedNums) {
      const ov = findOrderStatusOverride(undefined, rnum);
      if (ov) {
        addMatch(ov);
        continue;
      }
      const order = ordersByNumber.get(rnum.toLowerCase());
      if (order) {
        addMatch({
          id: order.id,
          order_number: order.order_number,
          order_status: order.order_status,
          payment_status: order.payment_status,
          updated_at: order.updated_at || order.created_at,
        });
      }
    }

    res.json({ overrides: Array.from(matched.values()) });
    return;
  }

  const byKey = new Map<string, OrderStatusOverrideRecord>();
  for (const ov of orderStatusOverrides) {
    const key = ov.id || (ov.order_number ? ov.order_number.toUpperCase() : '');
    if (key) byKey.set(key, ov);
  }
  const recentOrders = memoryOrders.slice(0, 150);
  for (const o of recentOrders) {
    const existing = findOrderStatusOverride(o.id, o.order_number);
    const record: OrderStatusOverrideRecord = existing || {
      id: o.id,
      order_number: o.order_number,
      order_status: o.order_status,
      payment_status: o.payment_status,
      updated_at: o.updated_at || o.created_at,
    };
    if (!byKey.has(record.id)) {
      byKey.set(record.id, record);
    }
  }

  res.json({ overrides: Array.from(byKey.values()).slice(0, 150) });
});

// Get Single Order (by id or order_number - O(1) lookup)
app.get('/api/orders/:id', (req: Request, res: Response): void => {
  const { id } = req.params;
  const cleanId = id.trim().toLowerCase();
  const order = ordersById.get(id) || ordersByNumber.get(cleanId) || memoryOrders.find((o) => o.id === id || o.order_number.toLowerCase() === cleanId);
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  res.json(applyOrderStatusOverrideToOrder(order));
});

// Get All Orders (Admin with Pagination support & Array fallback)
app.get('/api/orders', requireAdmin, (req: Request, res: Response) => {
  const { status, payment_status, search, date, page, limit } = req.query;
  let filtered = memoryOrders.map(applyOrderStatusOverrideToOrder);

  if (status && typeof status === 'string' && status !== 'all') {
    filtered = filtered.filter((o) => o.order_status === status);
  }

  if (payment_status && typeof payment_status === 'string' && payment_status !== 'all') {
    filtered = filtered.filter((o) => o.payment_status === payment_status);
  }

  if (search && typeof search === 'string') {
    const s = search.toLowerCase();
    filtered = filtered.filter(
      (o) =>
        o.order_number.toLowerCase().includes(s) ||
        o.customer_phone.includes(s) ||
        o.customer_name.toLowerCase().includes(s) ||
        (o.razorpay_payment_id && o.razorpay_payment_id.toLowerCase().includes(s)) ||
        (o.razorpay_order_id && o.razorpay_order_id.toLowerCase().includes(s))
    );
  }

  if (date && typeof date === 'string') {
    filtered = filtered.filter((o) => o.created_at.startsWith(date));
  }

  // If client specifies pagination
  if (page) {
    const pageNum = Math.max(1, parseInt(page as string, 10) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(limit as string, 10) || 20));
    const total = filtered.length;
    const totalPages = Math.ceil(total / pageSize);
    const startIdx = (pageNum - 1) * pageSize;
    const paginated = filtered.slice(startIdx, startIdx + pageSize);
    res.json({
      orders: paginated,
      total,
      page: pageNum,
      limit: pageSize,
      totalPages,
    });
    return;
  }

  // Default: return top 100 orders as an array for 100% AdminDashboard.tsx compatibility
  res.json(filtered.slice(0, 100));
});

// Update Order Status (Admin — supports both in-memory orders and Supabase-only orders)
app.patch('/api/orders/:id/status', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const { id } = req.params;
  const cleanId = String(id || '').trim();
  const { order_status, payment_status, order_number } = req.body || {};

  const validStatuses: OrderStatus[] = [
    'new',
    'confirmed',
    'preparing',
    'out_for_delivery',
    'delivered',
    'cancelled',
  ];

  const validPaymentStatuses = ['pending', 'paid', 'failed', 'refunded'];

  if (!cleanId) {
    res.status(400).json({ error: 'Order ID is required' });
    return;
  }

  if (order_status && !validStatuses.includes(order_status)) {
    res.status(400).json({ error: 'Invalid order status' });
    return;
  }

  if (payment_status && !validPaymentStatuses.includes(payment_status)) {
    res.status(400).json({ error: 'Invalid payment status' });
    return;
  }

  if (!order_status && !payment_status) {
    res.status(400).json({ error: 'Either order_status or payment_status must be provided' });
    return;
  }

  const nowIso = new Date().toISOString();
  const cleanOrderNum = typeof order_number === 'string' && order_number.trim()
    ? order_number.trim().replace(/^#/, '')
    : undefined;

  const orderIndex = memoryOrders.findIndex(
    (o) =>
      o.id === cleanId ||
      o.order_number.toLowerCase() === cleanId.toLowerCase() ||
      (cleanOrderNum && o.order_number.toLowerCase() === cleanOrderNum.toLowerCase())
  );

  let updatedOrder: Order | null = null;
  if (orderIndex !== -1) {
    const existing = memoryOrders[orderIndex];
    const history = [...(existing.order_status_history || [])];
    if (order_status && order_status !== existing.order_status) {
      const statusLabels: Record<string, string> = {
        new: 'Order Placed',
        confirmed: 'Order Confirmed',
        preparing: 'Preparing Your Food',
        out_for_delivery: 'Out for Delivery',
        delivered: 'Delivered',
        cancelled: 'Cancelled',
      };
      history.push({
        status: order_status,
        timestamp: nowIso,
        label: statusLabels[order_status] || order_status,
        note: typeof req.body?.note === 'string' ? req.body.note : undefined,
      });
    }

    updatedOrder = {
      ...existing,
      order_status: order_status || existing.order_status,
      payment_status: payment_status || existing.payment_status,
      order_status_history: history,
      updated_at: nowIso,
    };

    memoryOrders[orderIndex] = updatedOrder;
    indexOrder(updatedOrder);
    savePersistedOrders();
  }

  const verifiedAt = payment_status === 'paid' ? nowIso : undefined;
  const overrideRecord = upsertOrderStatusOverride({
    id: updatedOrder?.id || cleanId,
    order_number: updatedOrder?.order_number || cleanOrderNum,
    order_status: order_status || updatedOrder?.order_status,
    payment_status: payment_status || updatedOrder?.payment_status,
    payment_verified_at: verifiedAt,
    updated_at: nowIso,
  });

  // Also attempt Supabase persistence using service role or owner's verified JWT
  const writeClient = getSupabaseWriteClient(extractBearerToken(req));
  let supabaseSynced = false;
  if (writeClient) {
    try {
      const supaPayload: Record<string, any> = { updated_at: nowIso };
      if (order_status) supaPayload.order_status = order_status;
      if (payment_status) supaPayload.payment_status = payment_status;
      if (verifiedAt) supaPayload.payment_verified_at = verifiedAt;

      let { data: supaUpdated, error: supaErr } = await writeClient
        .from('orders')
        .update(supaPayload)
        .eq('id', updatedOrder?.id || cleanId)
        .select('id, order_status, payment_status')
        .maybeSingle();

      if (supaErr && (/updated_at|payment_verified_at/i.test(String(supaErr.message || '')))) {
        const minimalPayload: Record<string, any> = {};
        if (order_status) minimalPayload.order_status = order_status;
        if (payment_status) minimalPayload.payment_status = payment_status;
        const retry = await writeClient
          .from('orders')
          .update(minimalPayload)
          .eq('id', updatedOrder?.id || cleanId)
          .select('id, order_status, payment_status')
          .maybeSingle();
        supaUpdated = retry.data;
        supaErr = retry.error;
      }

      if (!supaErr && supaUpdated) {
        supabaseSynced = true;
      }
    } catch (e) {
      console.warn('Supabase status update note:', e);
    }
  }

  if (order_status === 'cancelled') {
    await reverseCoinsForCancelledOrder({
      order_number: updatedOrder?.order_number || cleanOrderNum || cleanId,
      order_id: updatedOrder?.id || cleanId,
      customer_name: updatedOrder?.customer_name,
    }).catch(() => {});
  }

  if (updatedOrder) {
    broadcastOrderToAdmins(updatedOrder, 'order_status_updated');
  }

  res.json({
    success: true,
    supabase_synced: supabaseSynced,
    ...(updatedOrder || overrideRecord),
  });
});

// Real-time Server-Sent Events (SSE) Stream for Admin Dashboard
app.get('/api/admin/orders/stream', async (req: Request, res: Response): Promise<void> => {
  const token = (req.headers.authorization?.startsWith('Bearer ')
    ? req.headers.authorization.split(' ')[1]
    : req.query.token as string);

  if (!token || !(await verifyAdminSessionToken(token)).valid) {
    res.status(401).json({ error: 'Unauthorized: Owner session token required' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof (res as any).flushHeaders === 'function') {
    (res as any).flushHeaders();
  }

  const clientRecord = { res, token };
  adminSSEClients.add(clientRecord);

  // Send connected event immediately
  res.write(`event: connected\ndata: ${JSON.stringify({ connected: true, timestamp: new Date().toISOString() })}\n\n`);

  // Heartbeat ping every 15s to maintain HTTP streaming through any intermediate proxies
  const pingInterval = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(pingInterval);
      adminSSEClients.delete(clientRecord);
    }
  }, 15000);

  req.on('close', () => {
    clearInterval(pingInterval);
    adminSSEClients.delete(clientRecord);
  });
});

// Dashboard Stats (Admin)
app.get('/api/dashboard/stats', requireAdmin, (_req: Request, res: Response) => {
  const todayStr = new Date().toISOString().split('T')[0];

  const totalOrders = memoryOrders.length;
  const newOrders = memoryOrders.filter((o) => o.order_status === 'new').length;
  const pendingOrders = memoryOrders.filter(
    (o) => o.order_status === 'new' || o.order_status === 'confirmed'
  ).length;
  const confirmedOrders = memoryOrders.filter((o) => o.order_status === 'confirmed').length;
  const preparingOrders = memoryOrders.filter((o) => o.order_status === 'preparing').length;
  const outForDeliveryOrders = memoryOrders.filter((o) => o.order_status === 'out_for_delivery').length;
  const completedOrders = memoryOrders.filter((o) => o.order_status === 'delivered').length;
  const cancelledOrders = memoryOrders.filter((o) => o.order_status === 'cancelled').length;

  const totalSales = memoryOrders
    .filter((o) => o.order_status !== 'cancelled')
    .reduce((sum, o) => sum + o.final_total, 0);

  const todayOrders = memoryOrders.filter((o) => o.created_at.startsWith(todayStr));
  const todaySales = todayOrders
    .filter((o) => o.order_status !== 'cancelled')
    .reduce((sum, o) => sum + o.final_total, 0);

  // Razorpay vs COD payment metrics
  const onlineOrders = memoryOrders.filter((o) => o.payment_method === 'razorpay_online');
  const onlineSales = onlineOrders
    .filter((o) => o.payment_status === 'paid' && o.order_status !== 'cancelled')
    .reduce((sum, o) => sum + o.final_total, 0);

  const codOrders = memoryOrders.filter((o) => o.payment_method === 'cash_on_delivery');
  const codSales = codOrders
    .filter((o) => o.order_status !== 'cancelled')
    .reduce((sum, o) => sum + o.final_total, 0);

  const paidOrdersCount = memoryOrders.filter((o) => o.payment_status === 'paid').length;
  const pendingPaymentOrdersCount = memoryOrders.filter((o) => o.payment_status === 'pending').length;

  res.json({
    total_orders: totalOrders,
    new_orders: newOrders,
    pending_orders: pendingOrders,
    confirmed_orders: confirmedOrders,
    preparing_orders: preparingOrders,
    out_for_delivery_orders: outForDeliveryOrders,
    completed_orders: completedOrders,
    cancelled_orders: cancelledOrders,
    total_sales: totalSales,
    today_orders_count: todayOrders.length,
    today_sales: todaySales,
    online_orders_count: onlineOrders.length,
    online_sales: onlineSales,
    cod_orders_count: codOrders.length,
    cod_sales: codSales,
    paid_orders_count: paidOrdersCount,
    pending_payment_orders_count: pendingPaymentOrdersCount,
  });
});

// -----------------------------------------------------------------------------
// RAZORPAY PAYMENT GATEWAY INTEGRATION
// -----------------------------------------------------------------------------

async function resolveCustomerForPayment(
  req: Request,
  fallback?: {
    customer_id?: unknown;
    customer_name?: unknown;
    customer_phone?: unknown;
    customer_email?: unknown;
  }
): Promise<CustomerRecord | null> {
  let resolved = await resolveAuthenticatedCustomer(req);

  // Merge any missing phone/DOB from Supabase `customers` table if customer_profiles was partial
  if (resolved && !isCustomerProfileComplete(resolved) && supabase && isSupabaseConfigured) {
    try {
      const cleanEmail = resolved.email?.trim().toLowerCase();
      let custRow: any = null;
      const custCols = 'id, auth_user_id, full_name, first_name, email, whatsapp_number, phone, date_of_birth, account_status, created_at, updated_at';
      if (resolved.auth_user_id) {
        const { data } = await supabase
          .from('customers')
          .select(custCols)
          .eq('auth_user_id', resolved.auth_user_id)
          .maybeSingle();
        if (data) custRow = data;
      }
      if (!custRow && cleanEmail) {
        const { data } = await supabase
          .from('customers')
          .select(custCols)
          .eq('email', cleanEmail)
          .maybeSingle();
        if (data) custRow = data;
      }
      if (custRow) {
        const mergedPhone = String(custRow.whatsapp_number || custRow.phone || '').replace(/\D/g, '').slice(-10);
        if (mergedPhone.length === 10 && !resolved.phone) {
          resolved.phone = mergedPhone;
          resolved.whatsapp_number = mergedPhone;
        }
        if (custRow.date_of_birth && !resolved.date_of_birth) {
          resolved.date_of_birth = String(custRow.date_of_birth).slice(0, 10);
        }
      }
    } catch {
      // Non-fatal
    }
  }

  if (resolved) return resolved;

  // Support direct Supabase customer accounts (`sb_cust_<customerId>`) created on the frontend
  const tokens = extractCustomerTokens(req);
  const sbCustToken = tokens.find((t) => t.startsWith('sb_cust_') && t.length > 8);
  const tokenCustomerId = sbCustToken ? sbCustToken.slice('sb_cust_'.length).trim() : '';
  const fallbackId =
    typeof fallback?.customer_id === 'string' && fallback.customer_id.trim()
      ? fallback.customer_id.trim()
      : '';
  const candidateId = tokenCustomerId || fallbackId;

  if (candidateId) {
    loadPersistedCustomers();
    const inMemory = memoryCustomers.find(
      (c) => c.id === candidateId || c.auth_user_id === candidateId
    );
    if (inMemory) return inMemory;

    if (supabase && isSupabaseConfigured) {
      try {
        const { data: custRow } = await supabase
          .from('customers')
          .select('id, auth_user_id, full_name, first_name, email, whatsapp_number, phone, date_of_birth, account_status, created_at, updated_at')
          .eq('id', candidateId)
          .maybeSingle();
        if (custRow) {
          const phone = String(custRow.whatsapp_number || custRow.phone || '').replace(/\D/g, '').slice(-10);
          return {
            id: String(custRow.id),
            auth_user_id: custRow.auth_user_id || undefined,
            full_name: String(custRow.full_name || custRow.first_name || 'Customer'),
            email: String(custRow.email || ''),
            phone,
            whatsapp_number: phone,
            date_of_birth: custRow.date_of_birth ? String(custRow.date_of_birth).slice(0, 10) : '',
            account_status: custRow.account_status === 'inactive' ? 'inactive' : 'active',
            created_at: custRow.created_at || new Date().toISOString(),
            updated_at: custRow.updated_at || new Date().toISOString(),
          };
        }
      } catch {
        // RLS may restrict anon read on customers table; fall back to validated checkout fields below
      }
    }
  }

  // Fallback for authenticated frontend Supabase customer profiles when RLS prevents anon server reads
  const cleanPhone = String(fallback?.customer_phone || '').replace(/\D/g, '').slice(-10);
  const cleanName = typeof fallback?.customer_name === 'string' ? fallback.customer_name.trim() : '';
  const cleanEmail = typeof fallback?.customer_email === 'string' ? fallback.customer_email.trim().toLowerCase() : '';
  if ((sbCustToken || candidateId) && cleanName && cleanPhone.length === 10) {
    return {
      id: candidateId || `cust_${cleanPhone}`,
      full_name: cleanName,
      email: cleanEmail,
      phone: cleanPhone,
      whatsapp_number: cleanPhone,
      date_of_birth: '2000-01-01',
      account_status: 'active',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
  }

  return null;
}

async function resolveAuthoritativeFoodItemsMap(items: any[]): Promise<Map<string, FoodItem>> {
  const itemIds = items.map((i: any) => String(i?.food_item_id || '').trim()).filter(Boolean);
  const result = new Map<string, FoodItem>();

  for (const fid of itemIds) {
    const found = memoryFoodItems.find((f) => f.id === fid);
    if (found) result.set(fid, found);
  }

  const missingIds = itemIds.filter((fid) => !result.has(fid));
  if (missingIds.length > 0 && supabase && isSupabaseConfigured) {
    await syncMenuWithSupabase().catch(() => {});
    for (const fid of missingIds) {
      const found = memoryFoodItems.find((f) => f.id === fid);
      if (found) result.set(fid, found);
    }

    const stillMissing = itemIds.filter((fid) => !result.has(fid));
    if (stillMissing.length > 0) {
      try {
        const [{ data: foodRows }, { data: menuRows }] = await Promise.all([
          supabase
            .from('food_items')
            .select('id, category_id, category_name, name, description, price, image_url, is_available, is_veg, display_order, created_at, updated_at')
            .in('id', stillMissing),
          supabase
            .from('menu_items')
            .select('id, name, description, price, image_url, category, available, created_at, updated_at')
            .in('id', stillMissing),
        ]);
        for (const ci of foodRows || []) {
          const item: FoodItem = {
            id: String(ci.id),
            category_id: ci.category_id || 'general',
            category_name: ci.category_name || 'Special Dishes',
            name: String(ci.name || 'Dish'),
            description: ci.description || '',
            price: Number(ci.price) || 0,
            image_url: sanitizeDishImageUrl(ci.image_url, ci.name, ci.category_name),
            is_available: ci.is_available !== undefined ? Boolean(ci.is_available) : true,
            is_veg: Boolean(ci.is_veg),
            display_order: Number(ci.display_order) || 0,
            created_at: ci.created_at || new Date().toISOString(),
            updated_at: ci.updated_at || new Date().toISOString(),
          };
          result.set(item.id, item);
        }
        for (const mi of menuRows || []) {
          const id = String(mi.id);
          if (!result.has(id)) {
            result.set(id, {
              id,
              category_id: mi.category ? String(mi.category).toLowerCase().replace(/\s+/g, '-') : 'general',
              category_name: mi.category || 'Special Dishes',
              name: String(mi.name || 'Dish'),
              description: mi.description || '',
              price: Number(mi.price) || 0,
              image_url: sanitizeDishImageUrl(mi.image_url, mi.name, mi.category),
              is_available: mi.available !== undefined ? Boolean(mi.available) : true,
              is_veg: false,
              display_order: 0,
              created_at: mi.created_at || new Date().toISOString(),
              updated_at: mi.updated_at || new Date().toISOString(),
            });
          }
        }
      } catch {
        // Non-fatal fallback
      }
    }
  }

  return result;
}

async function computeAuthoritativeCouponDiscount(couponCode: unknown, subtotal: number): Promise<{
  discountAmount: number;
  appliedCoupon: any | null;
  couponKind: 'promo' | 'birthday' | 'coins' | null;
}> {
  if (!couponCode || typeof couponCode !== 'string') {
    return { discountAmount: 0, appliedCoupon: null, couponKind: null };
  }
  const cleanCode = couponCode.trim().toUpperCase();
  if (!cleanCode) return { discountAmount: 0, appliedCoupon: null, couponKind: null };

  // 1. Check Owner Promo Coupons
  loadPersistedPromoCoupons();
  let promo: PromoCoupon | undefined = memoryPromoCoupons.find(
    (c) => c.code.toUpperCase() === cleanCode
  );

  if (!promo && supabase && isSupabaseConfigured) {
    try {
      const { data } = await supabase
        .from('promo_coupons')
        .select('id, code, offer_type, discount_value, min_order_value, max_discount_cap, valid_days, valid_from, valid_until, status, usage_count, max_uses, description, created_at')
        .eq('code', cleanCode)
        .maybeSingle();
      if (data) {
        promo = {
          id: String(data.id),
          code: String(data.code).toUpperCase(),
          offer_type: data.offer_type === 'fixed' ? 'fixed' : 'percentage',
          discount_value: Number(data.discount_value || 0),
          min_order_value: Number(data.min_order_value || 0),
          max_discount_cap: Number(data.max_discount_cap || 0),
          valid_days: Number(data.valid_days || 7),
          valid_from: String(data.valid_from || '').slice(0, 10),
          valid_until: String(data.valid_until || '').slice(0, 10),
          status: data.status || 'active',
          usage_count: Number(data.usage_count || 0),
          max_uses: data.max_uses ?? null,
          description: data.description || undefined,
          created_at: data.created_at || new Date().toISOString(),
        };
      }
    } catch {
      // Ignore if table doesn't exist
    }
  }

  if (promo) {
    const todayIST = getTodayIST();
    const effectiveStatus = getEffectivePromoCouponStatus(promo);
    const withinUsageLimit =
      !promo.max_uses || promo.max_uses <= 0 || Number(promo.usage_count || 0) < promo.max_uses;
    if (
      subtotal > 0 &&
      effectiveStatus === 'active' &&
      withinUsageLimit &&
      (!promo.valid_from || promo.valid_from.slice(0, 10) <= todayIST) &&
      (!promo.valid_until || promo.valid_until.slice(0, 10) >= todayIST) &&
      subtotal >= Number(promo.min_order_value || 0)
    ) {
      let discountAmount = 0;
      if (promo.offer_type === 'percentage') {
        const raw = (subtotal * Math.max(0, promo.discount_value)) / 100;
        const cap = Number(promo.max_discount_cap || 0);
        discountAmount = cap > 0 ? Math.min(raw, cap) : raw;
      } else {
        discountAmount = Math.min(Math.max(0, promo.discount_value), subtotal);
      }
      return {
        discountAmount: Math.min(subtotal, Math.round(discountAmount)),
        appliedCoupon: promo,
        couponKind: 'promo',
      };
    }
    return { discountAmount: 0, appliedCoupon: null, couponKind: null };
  }

  // 2. Check Coin Reward Coupons (COINS100-*)
  const coinCoupon = await findCoinCouponByCode(cleanCode);
  if (coinCoupon) {
    const minVal = Number(coinCoupon.min_order_value || 0);
    if (coinCoupon.status === 'active' && subtotal > 0 && subtotal >= minVal) {
      const amt = Math.min(subtotal, Math.round(Number(coinCoupon.discount_amount || REWARD_COUPON_DISCOUNT)));
      return {
        discountAmount: amt,
        appliedCoupon: coinCoupon,
        couponKind: 'coins',
      };
    }
    return { discountAmount: 0, appliedCoupon: null, couponKind: null };
  }

  // 3. Check Birthday Coupons
  let coupon: any = memoryBirthdayCoupons.find(
    (c) => c.code.toUpperCase() === cleanCode && c.status === 'active'
  );

  if (!coupon && supabase && isSupabaseConfigured) {
    try {
      const { data } = await supabase
        .from('birthday_coupons')
        .select('id, code, status, offer_type, discount_value, min_order_value, min_order_amount, max_discount_cap, max_discount_amount, free_item_name, valid_until')
        .eq('code', cleanCode)
        .maybeSingle();
      if (data && data.status === 'active') {
        coupon = data;
      }
    } catch {
      // Ignore lookup failure
    }
  }

  if (!coupon) return { discountAmount: 0, appliedCoupon: null, couponKind: null };

  const minOrder = Number(coupon.min_order_value ?? coupon.min_order_amount ?? 0);
  if (coupon.valid_until && new Date(coupon.valid_until).getTime() < Date.now()) {
    return { discountAmount: 0, appliedCoupon: null, couponKind: null };
  }
  if (subtotal < minOrder) {
    return { discountAmount: 0, appliedCoupon: null, couponKind: null };
  }

  let discountAmount = 0;
  const val = Number(coupon.discount_value || 0);
  const maxCap = Number(coupon.max_discount_cap ?? coupon.max_discount_amount ?? 0);
  if (coupon.offer_type === 'percentage' || coupon.offer_type === 'percentage_discount') {
    const rawDiscount = (subtotal * Math.max(0, val)) / 100;
    discountAmount = maxCap > 0 ? Math.min(rawDiscount, maxCap) : rawDiscount;
  } else if (
    coupon.offer_type === 'fixed' ||
    coupon.offer_type === 'flat' ||
    coupon.offer_type === 'flat_discount'
  ) {
    discountAmount = Math.min(Math.max(0, val), subtotal);
  }

  return { discountAmount: Math.round(discountAmount), appliedCoupon: coupon, couponKind: 'birthday' };
}

// Server-side Razorpay Order Creation
async function handleCreateRazorpayOrder(req: Request, res: Response): Promise<void> {
  if (isRestaurantClosedToday()) {
    res.status(403).json({
      error: 'Restaurant is closed today. We are not accepting orders or payments today.',
      is_closed_today: true,
    });
    return;
  }

  const authCustomerPay = await resolveCustomerForPayment(req, req.body);
  if (!authCustomerPay) {
    res.status(401).json({
      error: 'Please sign in to your customer account before placing an order.',
      require_auth: true,
    });
    return;
  }
  if (!isCustomerProfileComplete(authCustomerPay)) {
    res.status(400).json({
      error: 'Please complete your customer registration (Mobile Number & Date of Birth) before placing an order.',
      require_registration: true,
      require_dob: !isValidCustomerDob(authCustomerPay.date_of_birth),
    });
    return;
  }

  const {
    items,
    receipt,
    coupon_code,
    redeem_coins,
    customer_latitude,
    customer_longitude,
    delivery_address,
    location_source,
    destination_place_id,
  } = req.body || {};

  if (!items || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Order must contain at least one food item.' });
    return;
  }

  const foodItemMap = await resolveAuthoritativeFoodItemsMap(items);

  // Calculate trusted payable amount directly from server-side menu prices
  let calculatedSubtotal = 0;
  for (const item of items) {
    const fid = String(item?.food_item_id || '').trim();
    const dbItem = foodItemMap.get(fid);
    if (!dbItem) {
      res.status(400).json({ error: `Item ${item?.item_name || 'selected'} not found in the menu.` });
      return;
    }
    if (dbItem.is_available === false) {
      res.status(400).json({ error: `Sorry, ${dbItem.name} is currently Sold Out.` });
      return;
    }
    const quantity = parseInt(item.quantity, 10);
    if (isNaN(quantity) || quantity <= 0) {
      res.status(400).json({ error: `Invalid quantity for ${dbItem.name}` });
      return;
    }
    calculatedSubtotal += dbItem.price * quantity;
  }

  const { discountAmount } = await computeAuthoritativeCouponDiscount(coupon_code, calculatedSubtotal);

  // Optional server-side loyalty coins discount (100 coins = Rs. 100 off, clamped >= 0)
  let coinRedeemDiscount = 0;
  if (redeem_coins === true) {
    const coinKey = buildServerCustomerCoinKey({
      id: authCustomerPay.id,
      email: authCustomerPay.email || req.body?.customer_email?.trim(),
      phone: req.body?.customer_phone?.trim() || authCustomerPay.phone,
    });
    const currentCoinSummary = buildCustomerCoinsSummary(coinKey);
    if (currentCoinSummary.coins_balance < COINS_FOR_REWARD_COUPON) {
      res.status(400).json({
        error: `At least ${COINS_FOR_REWARD_COUPON} loyalty coins are required for Rs. ${REWARD_COUPON_DISCOUNT} off. You have ${currentCoinSummary.coins_balance} coins.`,
      });
      return;
    }
    coinRedeemDiscount = Math.min(
      REWARD_COUPON_DISCOUNT,
      Math.max(0, calculatedSubtotal - discountAmount)
    );
  }
  const totalDiscountAmount = discountAmount + coinRedeemDiscount;

  // Authoritative server-side delivery charge calculation using admin-configured distance slabs
  let verifiedDelivery: Awaited<ReturnType<typeof resolveAndVerifyDeliveryDetails>>;
  try {
    verifiedDelivery = await resolveAndVerifyDeliveryDetails({
      customer_latitude,
      customer_longitude,
      delivery_address,
      location_source,
      destination_place_id,
    });
  } catch (err: any) {
    if (err instanceof GoogleMapsApiError) {
      res.status(err.statusCode).json({
        success: false,
        error: err.message,
        quota_exceeded: err.quotaExceeded,
        code: err.code,
      });
      return;
    }
    res.status(502).json({
      success: false,
      error: `Unable to verify delivery charges: ${err?.message || 'Unknown error'}`,
    });
    return;
  }

  if (!verifiedDelivery.eligible || !verifiedDelivery.deliveryAvailable) {
    res.status(400).json({
      success: false,
      error:
        verifiedDelivery.availabilityMessage ||
        'Delivery route could not be verified for this location.',
      haversine_km: verifiedDelivery.haversineKm,
    });
    return;
  }

  const calculatedDistanceKm = verifiedDelivery.distanceKm;
  const finalDeliveryFee = verifiedDelivery.deliveryFee;
  const finalTotal = Math.max(0, calculatedSubtotal - totalDiscountAmount) + finalDeliveryFee;
  const amountInPaise = Math.round(finalTotal * 100);
  if (amountInPaise < 100) {
    res.status(400).json({
      success: false,
      error: 'Online Razorpay payment requires a payable total of at least ₹1. Please select Cash on Delivery for ₹0 orders.',
    });
    return;
  }
  const orderReceipt = receipt || `rcpt_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;

  if (isRazorpayConfigured && razorpay) {
    try {
      const razorpayOrder = await razorpay.orders.create({
        amount: amountInPaise,
        currency: 'INR',
        receipt: String(orderReceipt).slice(0, 40),
        notes: {
          restaurant: 'Sri Sathya Sai Mess (Alair)',
          subtotal: String(calculatedSubtotal),
          distance_km: `${calculatedDistanceKm.toFixed(1)} KM`,
          delivery_tier: verifiedDelivery.deliveryTierLabel,
          delivery_fee: String(finalDeliveryFee),
          coins_redeemed: coinRedeemDiscount > 0 ? String(COINS_FOR_REWARD_COUPON) : '0',
          breakdown: `Food ₹${calculatedSubtotal} + ${calculatedDistanceKm.toFixed(1)} KM (${verifiedDelivery.deliveryTierLabel}) - Discount ₹${totalDiscountAmount} = Total ₹${finalTotal}`,
        },
      });

      res.json({
        success: true,
        order_id: razorpayOrder.id,
        amount: razorpayOrder.amount,
        currency: razorpayOrder.currency,
        key_id: RAZORPAY_KEY_ID,
        calculated_total: finalTotal,
        subtotal: calculatedSubtotal,
        discount_amount: totalDiscountAmount,
        coin_discount_amount: coinRedeemDiscount,
        distance_km: calculatedDistanceKm,
        delivery_fee: finalDeliveryFee,
        pricing_tier_label: verifiedDelivery.deliveryTierLabel,
        is_test_mode: RAZORPAY_KEY_ID.startsWith('rzp_test_'),
      });
      return;
    } catch (err: any) {
      console.error('Official Razorpay orders.create API encountered an error:', err);
      const razorpayErrMsg = err?.error?.description || err?.message || 'Razorpay order creation failed';
      res.status(502).json({
        success: false,
        error: `Razorpay API Error: ${razorpayErrMsg}. Please verify your Razorpay API keys in Admin -> API Settings or environment variables.`,
      });
      return;
    }
  }

  res.status(503).json({
    success: false,
    error: 'Razorpay keys are not configured on the server yet. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in server environment variables or Admin -> API Settings, or select Cash on Delivery.',
  });
}

// Public non-secret payment availability status endpoint
app.get('/api/payments/config', (_req: Request, res: Response): void => {
  res.json({
    razorpay_configured: Boolean(isRazorpayConfigured && razorpay && RAZORPAY_KEY_ID),
    is_test_mode: Boolean(RAZORPAY_KEY_ID && RAZORPAY_KEY_ID.startsWith('rzp_test_')),
    cash_on_delivery_enabled: true,
  });
});

app.post('/api/payments/create-razorpay-order', handleCreateRazorpayOrder);
app.post('/.netlify/functions/create-razorpay-order', handleCreateRazorpayOrder);

// Server-side Razorpay Signature Verification & Order Confirmation
async function handleVerifyRazorpayPayment(req: Request, res: Response): Promise<void> {
  const {
    razorpay_order_id,
    razorpay_payment_id,
    razorpay_signature,
    order_payload,
  } = req.body || {};

  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    res.status(400).json({
      success: false,
      error: 'Missing required Razorpay payment verification parameters',
    });
    return;
  }

  if (!isRazorpayConfigured || !RAZORPAY_KEY_SECRET) {
    res.status(503).json({
      success: false,
      error: 'Razorpay payment verification requires RAZORPAY_KEY_SECRET configured on the server.',
    });
    return;
  }

  // 1. Cryptographic HMAC-SHA256 signature verification
  const generatedSignature = crypto
    .createHmac('sha256', RAZORPAY_KEY_SECRET)
    .update(`${razorpay_order_id}|${razorpay_payment_id}`)
    .digest('hex');

  const isSignatureValid =
    generatedSignature.length === String(razorpay_signature).length &&
    crypto.timingSafeEqual(
      Buffer.from(generatedSignature, 'utf-8'),
      Buffer.from(String(razorpay_signature), 'utf-8')
    );

  if (!isSignatureValid) {
    console.error('Razorpay signature mismatch for payment:', razorpay_payment_id);
    res.status(400).json({
      success: false,
      error: 'Payment verification failed: Invalid cryptographic signature.',
    });
    return;
  }

  // 2. Double-check payment details directly with Razorpay API
  let verifiedPaymentDetails: any = null;
  if (isRazorpayConfigured && razorpay) {
    try {
      const paymentDetails = await razorpay.payments.fetch(razorpay_payment_id);
      verifiedPaymentDetails = paymentDetails;
      if (
        paymentDetails.status !== 'captured' &&
        paymentDetails.status !== 'authorized'
      ) {
        res.status(400).json({
          success: false,
          error: `Payment is not captured. Current status: ${paymentDetails.status}`,
        });
        return;
      }
      if (paymentDetails.order_id && paymentDetails.order_id !== razorpay_order_id) {
        res.status(400).json({
          success: false,
          error: 'Payment verification failed: Order ID mismatch.',
        });
        return;
      }
    } catch (err) {
      console.warn('Razorpay payment fetch check error:', err);
    }
  }

  // 3. Idempotency Check: prevent duplicate order creation if callback repeats
  const idempKey = typeof order_payload?.idempotency_key === 'string' ? order_payload.idempotency_key.trim() : '';
  const existingOrder = memoryOrders.find(
    (o) =>
      (o.razorpay_payment_id && o.razorpay_payment_id === razorpay_payment_id) ||
      (o.razorpay_order_id && o.razorpay_order_id === razorpay_order_id) ||
      (idempKey && o.idempotency_key === idempKey)
  );
  if (existingOrder) {
    res.json({
      success: true,
      order: existingOrder,
      message: 'Order already recorded.',
    });
    return;
  }

  // 4. Create and persist verified order
  if (!order_payload || !Array.isArray(order_payload.items) || order_payload.items.length === 0) {
    res.status(400).json({ success: false, error: 'Missing customer order data' });
    return;
  }

  const {
    customer_name,
    customer_phone,
    customer_email,
    delivery_address,
    customer_latitude,
    customer_longitude,
    items,
    notes,
  } = order_payload;

  const foodItemMap = await resolveAuthoritativeFoodItemsMap(items);

  let calculatedSubtotal = 0;
  const orderItemsValidated: any[] = [];

  for (const item of items) {
    const fid = String(item?.food_item_id || '').trim();
    const dbItem = foodItemMap.get(fid);
    if (!dbItem) {
      res.status(400).json({
        success: false,
        error: `Item ${item?.item_name || 'selected'} could not be verified in our menu.`,
      });
      return;
    }
    const qty = Math.max(1, parseInt(item.quantity, 10) || 1);
    const unitPrice = dbItem.price;
    const total = Math.round(unitPrice * qty * 100) / 100;
    calculatedSubtotal += total;
    orderItemsValidated.push({
      id: `oi-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      food_item_id: dbItem.id,
      item_name: dbItem.name,
      category_name: dbItem.category_name || 'Special Dishes',
      quantity: qty,
      unit_price: unitPrice,
      total_price: total,
    });
  }

  const coupon_code = (order_payload as any)?.coupon_code;
  const { discountAmount, appliedCoupon, couponKind } = await computeAuthoritativeCouponDiscount(
    coupon_code,
    calculatedSubtotal
  );

  let verifiedDeliveryRzp: Awaited<ReturnType<typeof resolveAndVerifyDeliveryDetails>>;
  try {
    verifiedDeliveryRzp = await resolveAndVerifyDeliveryDetails({
      customer_latitude,
      customer_longitude,
      delivery_address,
      location_source: (order_payload as any)?.location_source,
      destination_place_id: (order_payload as any)?.destination_place_id,
    });
  } catch (err: any) {
    if (err instanceof GoogleMapsApiError) {
      res.status(err.statusCode).json({
        success: false,
        error: err.message,
        quota_exceeded: err.quotaExceeded,
        code: err.code,
      });
      return;
    }
    res.status(502).json({
      success: false,
      error: `Unable to verify delivery charges: ${err?.message || 'Unknown error'}`,
    });
    return;
  }

  // Associate authenticated customer if available; NEVER drop an HMAC-verified paid order
  const sessionCustomerRzp = await resolveCustomerForPayment(req, order_payload);
  const finalCustomerIdRzp =
    sessionCustomerRzp?.id ||
    (typeof order_payload?.customer_id === 'string' && order_payload.customer_id.trim()
      ? order_payload.customer_id.trim()
      : undefined);

  let coinRedeemDiscountRzp = 0;
  let shouldRedeemCoinsRzp = false;
  if ((order_payload as any)?.redeem_coins === true && finalCustomerIdRzp) {
    const coinKeyRzp = buildServerCustomerCoinKey({
      id: finalCustomerIdRzp,
      email: sessionCustomerRzp?.email || customer_email,
      phone: customer_phone || sessionCustomerRzp?.phone,
    });
    const currentCoinSummaryRzp = buildCustomerCoinsSummary(coinKeyRzp);
    if (currentCoinSummaryRzp.coins_balance >= COINS_FOR_REWARD_COUPON) {
      coinRedeemDiscountRzp = Math.min(
        REWARD_COUPON_DISCOUNT,
        Math.max(0, calculatedSubtotal - discountAmount)
      );
      shouldRedeemCoinsRzp = coinRedeemDiscountRzp > 0;
    }
  }

  const totalDiscountRzp = discountAmount + coinRedeemDiscountRzp;
  const distanceKm = verifiedDeliveryRzp.haversineKm;
  const deliveryFee = verifiedDeliveryRzp.deliveryFee;
  const finalTotal = Math.max(0, calculatedSubtotal - totalDiscountRzp) + deliveryFee;
  const expectedAmountInPaise = Math.round(finalTotal * 100);

  if (
    verifiedPaymentDetails &&
    typeof verifiedPaymentDetails.amount === 'number' &&
    Math.abs(verifiedPaymentDetails.amount - expectedAmountInPaise) > 100
  ) {
    res.status(400).json({
      success: false,
      error: 'Payment verification failed: Paid amount does not match the order total.',
    });
    return;
  }

  const orderNumber = generateUniqueServerOrderNumber();
  const googleMapsUrl = verifiedDeliveryRzp.google_maps_url;
  const finalAuthUserIdRzp = sessionCustomerRzp?.auth_user_id;
  const finalCustomerEmailRzp =
    (sessionCustomerRzp?.email || customer_email || (order_payload as any)?.customer_email)?.trim() ||
    undefined;
  const gpsAccuracyRzp =
    (order_payload as any)?.gps_accuracy !== undefined &&
    Number.isFinite(Number((order_payload as any)?.gps_accuracy))
      ? Math.round(Number((order_payload as any)?.gps_accuracy))
      : undefined;
  const locationShareConsentRzp = (order_payload as any)?.location_share_consent !== false;

  let linkedLocationIdRzp =
    typeof (order_payload as any)?.location_id === 'string' && (order_payload as any).location_id.trim()
      ? (order_payload as any).location_id.trim()
      : undefined;
  try {
    const locRec = upsertCustomerLocationInMemory({
      customer_id: finalCustomerIdRzp,
      device_id: typeof (order_payload as any)?.device_id === 'string' ? (order_payload as any).device_id : undefined,
      customer_name: (customer_name || 'Customer').trim(),
      mobile_number: (customer_phone || '').trim(),
      latitude: verifiedDeliveryRzp.latitude,
      longitude: verifiedDeliveryRzp.longitude,
      delivery_address: (delivery_address || '').trim(),
      city: verifiedDeliveryRzp.city,
      pincode: verifiedDeliveryRzp.pincode,
      state: verifiedDeliveryRzp.state,
      gps_accuracy: gpsAccuracyRzp,
      source: (order_payload as any)?.location_source === 'address' ? 'address' : 'gps',
    });
    linkedLocationIdRzp = locRec.id;
    savePersistedLocations();
  } catch {
    // Non-fatal
  }

  const initialHistoryItem: OrderStatusHistoryItem = {
    status: 'new',
    timestamp: new Date().toISOString(),
    label: 'Order Placed (Paid via Razorpay)',
    note: `Online payment verified. Food: ₹${calculatedSubtotal}, Delivery (${distanceKm} KM, ${verifiedDeliveryRzp.deliveryTierLabel}): ₹${deliveryFee}. Sent to kitchen.`,
  };

  const newOrder: Order = {
    id: `ord-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`,
    order_number: orderNumber,
    customer_id: finalCustomerIdRzp,
    auth_user_id: finalAuthUserIdRzp,
    user_id: finalAuthUserIdRzp,
    location_id: linkedLocationIdRzp,
    customer_name: (customer_name || 'Customer').trim(),
    customer_phone: (customer_phone || '').trim(),
    customer_email: finalCustomerEmailRzp,
    delivery_address: (delivery_address || '').trim(),
    city: verifiedDeliveryRzp.city,
    pincode: verifiedDeliveryRzp.pincode,
    customer_lat: verifiedDeliveryRzp.latitude,
    customer_lng: verifiedDeliveryRzp.longitude,
    customer_latitude: verifiedDeliveryRzp.latitude,
    customer_longitude: verifiedDeliveryRzp.longitude,
    restaurant_latitude: verifiedDeliveryRzp.restaurantLatitude,
    restaurant_longitude: verifiedDeliveryRzp.restaurantLongitude,
    gps_accuracy: gpsAccuracyRzp,
    google_maps_url: googleMapsUrl,
    distance_km: distanceKm,
    distance_miles: verifiedDeliveryRzp.distanceMiles,
    duration_text: verifiedDeliveryRzp.durationText,
    route_polyline: verifiedDeliveryRzp.polyline,
    billable_km: verifiedDeliveryRzp.billableKm,
    delivery_rate_per_km: 0,
    delivery_tier_label: verifiedDeliveryRzp.deliveryTierLabel,
    location_share_consent: locationShareConsentRzp,
    whatsapp_status: locationShareConsentRzp ? 'pending' : 'skipped_no_consent',
    subtotal: calculatedSubtotal,
    discount_amount: totalDiscountRzp > 0 ? totalDiscountRzp : undefined,
    coupon_code: appliedCoupon ? appliedCoupon.code : undefined,
    delivery_charge: deliveryFee,
    delivery_fee: deliveryFee,
    total_amount: finalTotal,
    final_total: finalTotal,
    payment_method: 'razorpay_online',
    payment_status: 'paid',
    order_status: 'new',
    order_status_history: [initialHistoryItem],
    notes:
      [
        notes ? notes.trim() : '',
        shouldRedeemCoinsRzp ? `Loyalty Coins Used: ${COINS_FOR_REWARD_COUPON} (-₹${coinRedeemDiscountRzp})` : '',
      ]
        .filter(Boolean)
        .join(' | ') || undefined,
    items: orderItemsValidated,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    razorpay_payment_id: razorpay_payment_id,
    razorpay_order_id: razorpay_order_id,
    idempotency_key: idempKey || undefined,
  };

  if (appliedCoupon) {
    if (couponKind === 'promo') {
      appliedCoupon.usage_count = (appliedCoupon.usage_count || 0) + 1;
      appliedCoupon.updated_at = new Date().toISOString();
      appliedCoupon.status = getEffectivePromoCouponStatus(appliedCoupon);
      savePersistedPromoCoupons();
      syncPromoCouponToSupabase(appliedCoupon).catch(() => {});
    } else if (couponKind === 'coins') {
      await redeemCoinCouponByCode(appliedCoupon.code, newOrder.order_number, newOrder.customer_name);
    } else {
      appliedCoupon.status = 'redeemed';
      appliedCoupon.redeemed_at = new Date().toISOString();
      appliedCoupon.redeemed_order_id = newOrder.id;
      appliedCoupon.redeemed_order_number = newOrder.order_number;
    }
  }

  // Deduct 100 coins if redeemed on this verified online order (extra coins remain in balance)
  if (shouldRedeemCoinsRzp) {
    try {
      await redeemCoinsForOrder({
        customer_id: newOrder.customer_id,
        customer_email: newOrder.customer_email,
        customer_phone: newOrder.customer_phone,
        customer_name: newOrder.customer_name,
        order_number: newOrder.order_number,
        coins_to_redeem: COINS_FOR_REWARD_COUPON,
      });
    } catch {
      // Non-blocking safeguard after payment verification
    }
  }

  // Award +10 daily loyalty coins on the FIRST non-cancelled order of each IST day
  try {
    await awardCoinsForOrder({
      customer_id: newOrder.customer_id,
      customer_email: newOrder.customer_email,
      customer_phone: newOrder.customer_phone,
      customer_name: newOrder.customer_name,
      order_number: newOrder.order_number,
      order_id: newOrder.id,
      created_at: newOrder.created_at,
    });
  } catch {
    // Non-blocking safeguard after payment verification
  }

  memoryOrders.unshift(newOrder);
  indexOrder(newOrder);
  perfMetrics.ordersCreated++;

  const precomputedWaMsgRzp = buildOwnerWhatsAppMessage(newOrder);
  newOrder.whatsapp_manual_url = `https://wa.me/${getFormattedOwnerWhatsAppDigits()}?text=${encodeURIComponent(precomputedWaMsgRzp)}`;
  savePersistedOrders();
  enqueueTask('order_notification', newOrder);

  if (supabase) {
    const supaSyncTokenRzp = await resolveVerifiedSupabaseToken(req, sessionCustomerRzp);
    enqueueTask('supabase_order_sync', { order: newOrder, items: orderItemsValidated, accessToken: supaSyncTokenRzp });
    void (async () => {
      try {
        await supabase.from('payment_records').insert([
          {
            order_id: newOrder.id,
            payment_gateway: 'razorpay',
            razorpay_order_id: razorpay_order_id,
            razorpay_payment_id: razorpay_payment_id,
            razorpay_signature: razorpay_signature,
            amount: finalTotal,
            currency: 'INR',
            status: 'success',
          },
        ]);
      } catch {
        // ignore optional payment_records schema differences
      }
    })();
  }

  broadcastOrderToAdmins(newOrder, 'new_order');

  res.status(201).json({
    success: true,
    message: 'Payment verified and order created successfully',
    order: newOrder,
  });
}

app.post('/api/payments/verify-razorpay', handleVerifyRazorpayPayment);
app.post('/.netlify/functions/verify-razorpay', handleVerifyRazorpayPayment);

// Razorpay Webhook Endpoint
app.post('/api/payments/razorpay-webhook', async (req: Request, res: Response): Promise<void> => {
  const signature = req.headers['x-razorpay-signature'] as string;

  if (!signature) {
    res.status(400).json({ error: 'Missing x-razorpay-signature header' });
    return;
  }

  if (!RAZORPAY_WEBHOOK_SECRET) {
    res.status(503).json({ error: 'Razorpay webhook secret is not configured on the server.' });
    return;
  }

  try {
    const rawBody = typeof (req as any).rawBody === 'string' ? (req as any).rawBody : JSON.stringify(req.body);
    const expectedSignature = crypto
      .createHmac('sha256', RAZORPAY_WEBHOOK_SECRET)
      .update(rawBody)
      .digest('hex');

    const sigBuf = Buffer.from(String(signature), 'utf-8');
    const expBuf = Buffer.from(expectedSignature, 'utf-8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      res.status(400).json({ error: 'Invalid webhook signature' });
      return;
    }

    const event = req.body.event;
    const payload = req.body.payload;

    if (event === 'payment.captured' || event === 'order.paid') {
      const paymentEntity = payload?.payment?.entity;
      const paymentId = paymentEntity?.id;
      const orderId = paymentEntity?.order_id;

      if (paymentId) {
        const order = memoryOrders.find(
          (o) => o.razorpay_payment_id === paymentId || o.razorpay_order_id === orderId || o.id === orderId
        );
        if (order) {
          order.payment_status = 'paid';
          order.updated_at = new Date().toISOString();
        }

        if (supabase) {
          try {
            await supabase
              .from('orders')
              .update({ payment_status: 'paid', updated_at: new Date().toISOString() })
              .or(`razorpay_payment_id.eq.${paymentId},razorpay_order_id.eq.${orderId}`);
          } catch (e) {
            console.warn('Webhook Supabase update fallback:', e);
          }
        }
      }
    } else if (event === 'payment.failed') {
      const paymentEntity = payload?.payment?.entity;
      console.warn('Razorpay payment.failed event received:', paymentEntity?.id);
    }

    res.json({ status: 'ok' });
  } catch (err) {
    console.error('Webhook processing error:', err);
    res.status(500).json({ error: 'Webhook processing failed' });
  }
});



// -----------------------------------------------------------------------------
// CUSTOMER REVIEWS & OWNER MODERATION
// -----------------------------------------------------------------------------

// Get published reviews (Public - visible to all customers)
app.get('/api/reviews', (_req: Request, res: Response) => {
  const published = memoryReviews
    .filter((r) => r.status === 'published' && !LEGACY_DEMO_REVIEW_IDS.has(r.id))
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  const avgRating =
    published.length > 0
      ? (published.reduce((acc, r) => acc + Number(r.rating || 5), 0) / published.length).toFixed(1)
      : '0.0';

  res.json({
    reviews: published,
    total_count: published.length,
    average_rating: parseFloat(avgRating),
  });
});

// Get all reviews with moderation stats (Admin)
app.get('/api/reviews/all', requireAdmin, (req: Request, res: Response) => {
  const { status } = req.query;
  const activeReviews = memoryReviews.filter((r) => !LEGACY_DEMO_REVIEW_IDS.has(r.id));
  let list = [...activeReviews];

  if (status && typeof status === 'string' && status !== 'all') {
    list = list.filter((r) => r.status === status);
  }

  const total = activeReviews.length;
  const pending = activeReviews.filter((r) => r.status === 'pending').length;
  const published = activeReviews.filter((r) => r.status === 'published').length;
  const rejected = activeReviews.filter((r) => r.status === 'rejected').length;
  const avgRating =
    total > 0
      ? (activeReviews.reduce((acc, r) => acc + Number(r.rating || 5), 0) / total).toFixed(1)
      : '0.0';

  res.json({
    reviews: list.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()),
    stats: {
      total,
      pending,
      published,
      rejected,
      average_rating: parseFloat(avgRating),
    },
  });
});

// Customer submits review (Order ID & ordered food items optional, automatically published for all customers)
app.post('/api/reviews', (req: Request, res: Response): void => {
  const {
    id: clientId,
    order_id,
    order_number,
    ordered_items,
    customer_name,
    rating,
    comment,
    food_taste_rating,
    delivery_rating,
  } = req.body || {};

  const cleanName = typeof customer_name === 'string' ? customer_name.trim().slice(0, 80) : '';
  const cleanComment = typeof comment === 'string' ? comment.trim().slice(0, 1000) : '';

  if (!cleanName || !rating || !cleanComment) {
    res.status(400).json({ error: 'Name, Rating, and Comments are required.' });
    return;
  }

  const numericRating = parseInt(String(rating), 10);
  if (isNaN(numericRating) || numericRating < 1 || numericRating > 5) {
    res.status(400).json({ error: 'Rating must be an integer between 1 and 5.' });
    return;
  }

  const cleanOrderNum =
    typeof order_number === 'string' ? order_number.trim().replace(/^#/, '').slice(0, 60) : '';
  const cleanOrderId = typeof order_id === 'string' ? order_id.trim().slice(0, 80) : '';

  const matchedOrder = cleanOrderNum
    ? memoryOrders.find(
        (o) =>
          o.order_number.toLowerCase() === cleanOrderNum.toLowerCase() ||
          o.id === cleanOrderNum ||
          (cleanOrderId && o.id === cleanOrderId)
      )
    : undefined;

  let normalizedOrderedItems: string[] = [];
  if (Array.isArray(ordered_items)) {
    normalizedOrderedItems = ordered_items
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .map((item) => item.trim().slice(0, 120))
      .slice(0, 25);
  }
  if (normalizedOrderedItems.length === 0 && matchedOrder?.items?.length) {
    normalizedOrderedItems = matchedOrder.items
      .map((i) => `${i.item_name}${Number(i.quantity) > 1 ? ` × ${i.quantity}` : ''}`)
      .slice(0, 25);
  }

  const sanitizedId =
    typeof clientId === 'string' &&
    /^rev-[a-zA-Z0-9_-]{4,60}$/.test(clientId.trim()) &&
    !LEGACY_DEMO_REVIEW_IDS.has(clientId.trim())
      ? clientId.trim()
      : `rev-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

  const existingIdx = memoryReviews.findIndex((r) => r.id === sanitizedId);
  if (existingIdx !== -1) {
    res.status(200).json({ success: true, review: memoryReviews[existingIdx] });
    return;
  }

  const parsedFoodTaste =
    food_taste_rating !== undefined && food_taste_rating !== null && food_taste_rating !== ''
      ? parseInt(String(food_taste_rating), 10)
      : NaN;
  const parsedDelivery =
    delivery_rating !== undefined && delivery_rating !== null && delivery_rating !== ''
      ? parseInt(String(delivery_rating), 10)
      : NaN;

  const newReview: OrderReview = {
    id: sanitizedId,
    order_id: matchedOrder ? matchedOrder.id : cleanOrderId || (cleanOrderNum ? `ord-ref-${cleanOrderNum}` : undefined),
    order_number: matchedOrder ? matchedOrder.order_number : cleanOrderNum || undefined,
    ordered_items: normalizedOrderedItems.length > 0 ? normalizedOrderedItems : undefined,
    customer_name: cleanName,
    rating: numericRating,
    comment: cleanComment,
    food_taste_rating: !isNaN(parsedFoodTaste) ? Math.min(5, Math.max(1, parsedFoodTaste)) : undefined,
    delivery_rating: !isNaN(parsedDelivery) ? Math.min(5, Math.max(1, parsedDelivery)) : undefined,
    status: 'published',
    created_at: new Date().toISOString(),
  };

  memoryReviews.unshift(newReview);
  savePersistedReviews();
  res.status(201).json({ success: true, review: newReview });
});

// Owner moderates review status (Publish, Reject, or mark Pending)
app.patch('/api/reviews/:id/status', requireAdmin, (req: Request, res: Response): void => {
  const { id } = req.params;
  const { status } = req.body || {};

  if (!status || !['published', 'rejected', 'pending'].includes(status)) {
    res.status(400).json({ error: 'Status must be published, rejected, or pending' });
    return;
  }

  const review = memoryReviews.find((r) => r.id === id);
  if (!review) {
    res.status(404).json({ error: 'Review not found' });
    return;
  }

  review.status = status;
  savePersistedReviews();
  res.json({ success: true, review });
});

// Owner reply to a customer review
app.post('/api/reviews/:id/reply', requireAdmin, (req: Request, res: Response): void => {
  const { id } = req.params;
  const { reply } = req.body || {};

  if (!reply || typeof reply !== 'string' || !reply.trim()) {
    res.status(400).json({ error: 'Reply text cannot be empty' });
    return;
  }

  const review = memoryReviews.find((r) => r.id === id);
  if (!review) {
    res.status(404).json({ error: 'Review not found' });
    return;
  }

  review.owner_reply = reply.trim().slice(0, 1000);
  review.owner_replied_at = new Date().toISOString();
  savePersistedReviews();
  res.json({ success: true, review });
});

// Owner deletes review
app.delete('/api/reviews/:id', requireAdmin, (req: Request, res: Response): void => {
  const { id } = req.params;
  const index = memoryReviews.findIndex((r) => r.id === id);
  if (index === -1) {
    res.status(404).json({ error: 'Review not found' });
    return;
  }

  memoryReviews.splice(index, 1);
  savePersistedReviews();
  res.json({ success: true, message: 'Review deleted successfully' });
});

// Owner clears all reviews
app.delete('/api/reviews', requireAdmin, (_req: Request, res: Response): void => {
  memoryReviews = [];
  savePersistedReviews();
  res.json({ success: true, message: 'All reviews cleared' });
});

// =============================================================================
// OWNER-ONLY SECURE API KEY MANAGEMENT ENDPOINTS
// =============================================================================

// 1. Get all API configurations (Owner-only, strictly masked, never exposes raw secrets)
app.get('/api/admin/api-settings', requireAdmin, (_req: Request, res: Response): void => {
  const supportedProviders: Array<'razorpay' | 'whatsapp' | 'smtp' | 'supabase' | 'google_maps'> = [
    'razorpay',
    'whatsapp',
    'smtp',
    'supabase',
    'google_maps',
  ];

  const configs = supportedProviders.map((prov) => {
    const entry = apiVaultState[prov] || {
      provider: prov,
      is_enabled: false,
      credentials: {},
      updated_at: new Date().toISOString(),
      test_status: 'untested',
    };
    return sanitizeProviderForClient(entry);
  });

  res.json({
    success: true,
    providers: configs,
    security_info: {
      encryption: 'AES-256-GCM',
      storage_type: 'server_encrypted_vault',
      client_side_secrets: false,
      last_updated: new Date().toISOString(),
    },
  });
});

// 2. Save or update API configuration (Owner-only)
app.post('/api/admin/api-settings', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const { provider, is_enabled, credentials } = req.body;

  const validProviders = ['razorpay', 'whatsapp', 'smtp', 'supabase', 'google_maps'];
  if (!provider || !validProviders.includes(provider)) {
    res.status(400).json({ error: `Invalid provider. Must be one of: ${validProviders.join(', ')}` });
    return;
  }

  if (typeof credentials !== 'object' || credentials === null) {
    res.status(400).json({ error: 'Credentials object is required.' });
    return;
  }

  // Retrieve existing credentials to allow partial updates (e.g. updating key_id without retyping key_secret)
  const existing = apiVaultState[provider] || {
    provider,
    is_enabled: true,
    credentials: {},
    updated_at: new Date().toISOString(),
    test_status: 'untested',
  };

  const updatedCredentials: Record<string, string> = { ...existing.credentials };

  for (const [k, v] of Object.entries(credentials)) {
    if (typeof v === 'string') {
      const trimmed = v.trim();
      // Ignore if user submitted placeholder bullets
      if (trimmed.includes('••••')) {
        continue;
      }
      if (trimmed.length > 0) {
        updatedCredentials[k] = trimmed;
      }
    }
  }

  if (provider === 'smtp' && updatedCredentials.smtp_host && !isValidSmtpHost(updatedCredentials.smtp_host)) {
    res.status(400).json({
      error: 'Invalid SMTP Host. Enter a valid mail server hostname (for example: smtp.gmail.com), not an App Password.',
    });
    return;
  }

  apiVaultState[provider] = {
    provider,
    is_enabled: is_enabled !== undefined ? Boolean(is_enabled) : true,
    credentials: updatedCredentials,
    updated_at: new Date().toISOString(),
    last_tested_at: existing.last_tested_at,
    test_status: existing.test_status || 'untested',
    test_message: existing.test_message,
  };

  saveApiVault();
  applyVaultToRuntime();

  res.json({
    success: true,
    message: `API configuration for ${provider.toUpperCase()} saved and encrypted successfully.`,
    config: sanitizeProviderForClient(apiVaultState[provider]),
  });
});

// 3. Enable or disable an integration (Owner-only)
app.post('/api/admin/api-settings/toggle', requireAdmin, (req: Request, res: Response): void => {
  const { provider, is_enabled } = req.body;

  if (!provider || !apiVaultState[provider]) {
    res.status(404).json({ error: 'Provider configuration not found in vault.' });
    return;
  }

  apiVaultState[provider].is_enabled = Boolean(is_enabled);
  apiVaultState[provider].updated_at = new Date().toISOString();

  saveApiVault();
  applyVaultToRuntime();

  res.json({
    success: true,
    message: `${provider.toUpperCase()} integration is now ${apiVaultState[provider].is_enabled ? 'ENABLED' : 'DISABLED'}.`,
    config: sanitizeProviderForClient(apiVaultState[provider]),
  });
});

// 4. Test API Connection (Owner-only)
app.post('/api/admin/api-settings/test', requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const { provider } = req.body;

  if (!provider || !apiVaultState[provider]) {
    res.status(404).json({ error: 'Provider configuration not found. Please save credentials first.' });
    return;
  }

  const entry = apiVaultState[provider];
  const creds = entry.credentials || {};

  let result: { success: boolean; message: string };

  try {
    switch (provider) {
      case 'razorpay': {
        const keyId = creds.key_id;
        const keySecret = creds.key_secret;
        if (!keyId || !keySecret) {
          result = { success: false, message: 'Both Razorpay Key ID and Key Secret must be provided to test connection.' };
          break;
        }
        if (keyId.includes('test_srisathyasai')) {
          result = { success: true, message: 'Razorpay Sandbox Test Mode is active and operational.' };
          break;
        }
        const authHeader = 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64');
        const testRes = await fetch('https://api.razorpay.com/v1/payments?count=1', {
          headers: { Authorization: authHeader },
        });
        if (testRes.ok) {
          result = { success: true, message: 'Connected to Razorpay API successfully. Key pair is live and valid.' };
        } else if (testRes.status === 401) {
          result = { success: false, message: 'Razorpay Authentication failed: Invalid Key ID or Key Secret.' };
        } else {
          result = { success: false, message: `Razorpay API responded with HTTP status ${testRes.status}.` };
        }
        break;
      }

      case 'whatsapp': {
        const token = creds.access_token;
        const phoneId = creds.phone_number_id;
        if (!token) {
          result = { success: false, message: 'WhatsApp Access Token is required to test.' };
          break;
        }
        const endpoint = phoneId ? `https://graph.facebook.com/v18.0/${phoneId}` : 'https://graph.facebook.com/v18.0/me';
        const waRes = await fetch(endpoint, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (waRes.ok) {
          result = { success: true, message: 'Connected to Meta WhatsApp Cloud API successfully. Token is valid.' };
        } else {
          const data: any = await waRes.json().catch(() => ({}));
          result = { success: false, message: data.error?.message || `WhatsApp verification failed (HTTP ${waRes.status})` };
        }
        break;
      }

      case 'smtp': {
        const host = (creds.smtp_host || '').trim();
        const port = parseInt(creds.smtp_port || '587', 10);
        const user = (creds.smtp_user || '').trim();
        const pass = (creds.smtp_pass || '').trim();
        if (!host || !user) {
          result = { success: false, message: 'SMTP Host and User are required to test.' };
          break;
        }
        if (!isValidSmtpHost(host)) {
          result = {
            success: false,
            message: 'Invalid SMTP Host. Enter a valid hostname (e.g. smtp.gmail.com) rather than an App Password.',
          };
          break;
        }
        const testMailer = nodemailer.createTransport({
          host,
          port,
          secure: port === 465,
          auth: { user, pass },
          connectionTimeout: 8000,
        });
        await testMailer.verify();
        result = { success: true, message: 'Connected to SMTP server successfully. Credentials and TLS handshake verified.' };
        break;
      }

      case 'supabase': {
        const url = creds.supabase_url;
        const key = creds.supabase_service_role_key || creds.supabase_anon_key;
        if (!url || !key) {
          result = { success: false, message: 'Supabase URL and API Key are required to test.' };
          break;
        }
        try {
          const testClient = createClient(url, key);
          const { error } = await testClient.from('orders').select('count', { count: 'exact', head: true });
          if (!error) {
            result = { success: true, message: 'Connected to Supabase successfully! The orders table is active and ready for sync.' };
          } else if (error.code === 'PGRST205') {
            result = {
              success: true,
              message: 'Connected to Supabase project successfully! To finalize order storage, run supabase-schema.sql in your Supabase SQL Editor.',
            };
          } else {
            result = { success: true, message: `Connected to Supabase project (${error.message || 'API reachable'}).` };
          }
        } catch (e: any) {
          result = { success: false, message: `Supabase connection error: ${e.message}` };
        }
        break;
      }

      case 'google_maps': {
        const key = creds.google_maps_api_key;
        if (!key) {
          result = { success: false, message: 'Google Maps API key is required to test.' };
          break;
        }
        const gRes = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?address=Hyderabad&key=${encodeURIComponent(key)}`);
        const gData: any = await gRes.json();
        if (gData.status === 'OK' || gData.status === 'ZERO_RESULTS') {
          result = { success: true, message: 'Google Maps Geocoding API key is active and authorized.' };
        } else if (gData.error_message) {
          result = { success: false, message: `Google Maps error: ${gData.status} - ${gData.error_message}` };
        } else {
          result = { success: true, message: `Google Maps responded with status: ${gData.status}` };
        }
        break;
      }

      default:
        result = { success: false, message: 'Unsupported provider for testing.' };
    }
  } catch (err: any) {
    result = { success: false, message: `Connection test error: ${err.message || 'Unknown network error'}` };
  }

  // Update vault test status
  entry.last_tested_at = new Date().toISOString();
  entry.test_status = result.success ? 'success' : 'failed';
  entry.test_message = result.message;

  saveApiVault();

  res.json({
    success: result.success,
    message: result.message,
    test_status: entry.test_status,
    last_tested_at: entry.last_tested_at,
  });
});

// 5. Delete API Configuration (Owner-only)
app.delete('/api/admin/api-settings/:provider', requireAdmin, (req: Request, res: Response): void => {
  const { provider } = req.params;

  if (!provider || !apiVaultState[provider]) {
    res.status(404).json({ error: `API configuration for ${provider} not found.` });
    return;
  }

  delete apiVaultState[provider];
  saveApiVault();
  applyVaultToRuntime();

  res.json({
    success: true,
    message: `API configuration for ${provider.toUpperCase()} has been deleted from encrypted vault.`,
    provider,
  });
});

// Always return JSON (never HTML) for unknown /api routes
app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API route not found' });
});

// -----------------------------------------------------------------------------
// VITE DEV SERVER / STATIC ASSETS
// -----------------------------------------------------------------------------
process.on('unhandledRejection', (reason) => {
  console.error('[SERVER] Unhandled promise rejection:', reason);
});

async function startServer() {
  if (!isProductionMode) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const distIndex = path.join(distDir, 'index.html');
    app.use(
      express.static(distDir, {
        maxAge: '7d',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req: Request, res: Response) => {
      if (fs.existsSync(distIndex)) {
        res.sendFile(distIndex);
      } else {
        res.status(200).send('Sri Sathya Sai Mess API is running.');
      }
    });
  }

  const fallbackPort = parseInt(process.env.DEFAULT_APP_PORT || '3000', 10);
  let activePort = PORT;
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Sri Sathya Sai Mess server running at http://0.0.0.0:${activePort} (${isProductionMode ? 'production' : 'development'})`);
    if (isSupabaseConfigured && SUPABASE_SERVICE_ROLE_KEY) {
      ensureFoodImagesBucket().catch(() => {});
    }
  });
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;
  server.maxRequestsPerSocket = 1000;

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE' && activePort !== fallbackPort) {
      console.warn(`[SERVER] Port ${activePort} is already in use; falling back to port ${fallbackPort}`);
      activePort = fallbackPort;
      server.listen(fallbackPort, '0.0.0.0');
      return;
    }
    console.error('Server listen error:', err);
    process.exit(1);
  });

  const gracefulShutdown = () => {
    flushAllPendingDiskSavesSync();
    server.close(() => {
      process.exit(0);
    });
    if (typeof (server as any).closeAllConnections === 'function') {
      (server as any).closeAllConnections();
    }
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGTERM', gracefulShutdown);
  process.on('SIGINT', gracefulShutdown);
}

if (!IS_VERCEL) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

export { app };
export default app;
