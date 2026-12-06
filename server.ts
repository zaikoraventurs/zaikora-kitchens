import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';

dotenv.config();

const SERVER_FILE = import.meta?.url ? fileURLToPath(import.meta.url) : '';
const SERVER_DIR = SERVER_FILE ? path.dirname(SERVER_FILE) : process.cwd();

if (process.env.NODE_ENV !== 'production') {
  const localEnvCandidates = [
    path.resolve(SERVER_DIR, '.env'),
    path.resolve(process.cwd(), '.env'),
  ];
  for (const envPath of localEnvCandidates) {
    if (fs.existsSync(envPath)) {
      try {
        const parsedEnv = dotenv.parse(fs.readFileSync(envPath, 'utf8'));
        for (const key of ['ADMIN_LOCK_KEY_1', 'ADMIN_LOCK_KEY_2'] as const) {
          const val = parsedEnv[key]?.trim();
          if (val) {
            process.env[key] = val;
          }
        }
      } catch {
        // Ignore unreadable local .env override
      }
      break;
    }
  }
}

function resolveServerPort(): number {
  for (let i = 0; i < process.argv.length; i++) {
    const arg = process.argv[i];
    if (arg === '--port' && i + 1 < process.argv.length) {
      const parsed = Number(process.argv[i + 1]);
      if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) return parsed;
    } else if (arg.startsWith('--port=')) {
      const parsed = Number(arg.slice('--port='.length));
      if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) return parsed;
    }
  }
  const envPort = Number(process.env.PORT);
  if (process.env.NODE_ENV !== 'production') {
    // Cloud Run sets PORT=8080 for nginx reverse proxy; dev backend must bind port 3000 unless overridden.
    if (!Number.isInteger(envPort) || envPort <= 0 || envPort === 8080) {
      return 3000;
    }
    return envPort;
  }
  return Number.isInteger(envPort) && envPort > 0 ? envPort : 3000;
}

const PORT = resolveServerPort();

let apiAppPromise: Promise<express.Express> | null = null;
function getApiApp(): Promise<express.Express> {
  if (!apiAppPromise) {
    apiAppPromise = import('./serverApp.ts').then((mod) => mod.createApiApp());
    apiAppPromise.catch((err) => {
      console.error('Failed to initialize ZAIKORA KITCHENS API app:', err);
    });
  }
  return apiAppPromise;
}

let vitePromise: Promise<import('vite').ViteDevServer> | null = null;
function getViteServer(): Promise<import('vite').ViteDevServer> {
  if (!vitePromise) {
    const viteModuleName = 'vite';
    vitePromise = (import(viteModuleName) as Promise<typeof import('vite')>).then(
      ({ createServer: createViteServer }) =>
        createViteServer({
          server: { middlewareMode: true, allowedHosts: true as const, hmr: false, ws: false },
          appType: 'spa',
        })
    );
    vitePromise.catch((err) => {
      console.error('Failed to initialize Vite dev middleware:', err);
    });
  }
  return vitePromise;
}

function startServer(): void {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const isProd = process.env.NODE_ENV === 'production';

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', brand: 'ZAIKORA KITCHENS' });
  });

  app.use((req, res, next) => {
    const isApiRequest =
      req.url === '/api' ||
      req.url.startsWith('/api/') ||
      req.url.startsWith('/api?') ||
      req.url.startsWith('/.netlify/functions/api');

    if (isApiRequest) {
      getApiApp()
        .then((apiApp) => apiApp(req, res, next))
        .catch(next);
      return;
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    if (isProd) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    const scriptSrc = isProd
      ? "script-src 'self' 'unsafe-inline' https://checkout.razorpay.com https://*.razorpay.com https://apis.google.com https://www.google.com https://www.gstatic.com"
      : "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://checkout.razorpay.com https://*.razorpay.com https://apis.google.com https://www.google.com https://www.gstatic.com";
    const connectSrc = isProd
      ? "connect-src 'self' blob: https://*.googleapis.com https://firebasestorage.googleapis.com https://*.firebasestorage.app https://*.firebaseio.com wss://*.firebaseio.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://api.razorpay.com https://lumberjack.razorpay.com https://checkout.razorpay.com https://*.razorpay.com https://www.google.com https://www.gstatic.com"
      : "connect-src 'self' blob: ws: wss: https://*.googleapis.com https://firebasestorage.googleapis.com https://*.firebasestorage.app https://*.firebaseio.com wss://*.firebaseio.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://api.razorpay.com https://lumberjack.razorpay.com https://checkout.razorpay.com https://*.razorpay.com https://www.google.com https://www.gstatic.com";

    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        scriptSrc,
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' data: https://fonts.gstatic.com",
        "img-src 'self' data: blob: https:",
        "media-src 'self' data: blob: https://*.googleapis.com https://firebasestorage.googleapis.com https://*.firebasestorage.app https:",
        connectSrc,
        "frame-src 'self' blob: https://api.razorpay.com https://checkout.razorpay.com https://*.razorpay.com https://*.firebaseapp.com https://www.google.com https://recaptcha.google.com",
        "object-src 'none'",
        "base-uri 'self'",
      ].join('; ')
    );

    next();
  });

  if (!isProd) {
    app.use(['/src/assets/images', '/assets'], (req, res, next) => {
      if (req.method === 'GET' || req.method === 'HEAD') {
        res.setHeader('Cache-Control', 'public, max-age=86400');
      }
      next();
    });
    app.use((req, res, next) => {
      getViteServer()
        .then((vite) => vite.middlewares(req, res, next))
        .catch(next);
    });
  } else {
    const distDir = path.resolve(SERVER_DIR, 'dist');
    const setAssetCacheHeaders = (res: express.Response, filePath: string) => {
      if (filePath.endsWith('index.html')) {
        res.setHeader('Cache-Control', 'no-cache');
        return;
      }
      const normalized = filePath.replace(/\\/g, '/');
      if (normalized.includes('/src/assets/') || normalized.includes('/assets/')) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }
    };
    app.use(
      express.static(distDir, {
        setHeaders: setAssetCacheHeaders,
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`ZAIKORA KITCHENS server running on port ${PORT}`);
    setImmediate(() => {
      void getApiApp();
      if (!isProd) {
        void getViteServer();
      }
    });
  });
  httpServer.on('error', (err) => {
    console.error(`ZAIKORA KITCHENS server failed to bind port ${PORT}:`, err);
    process.exit(1);
  });
}

startServer();
