import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const CONFIG_FILE = process.env.KIDSAPP_CONFIG || path.join(__dirname, 'config.json');
const PORT = Number(process.env.PORT || process.env.FRONTEND_PORT || 5173);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

let configCache = { mtimeMs: -1, config: {} };

function readConfigFile() {
  try {
    const stat = fs.statSync(CONFIG_FILE);
    if (stat.mtimeMs !== configCache.mtimeMs) {
      const parsed = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8') || '{}');
      configCache = {
        mtimeMs: stat.mtimeMs,
        config: parsed && typeof parsed === 'object' ? parsed : {},
      };
    }
    return configCache.config;
  } catch {
    configCache = { mtimeMs: -1, config: {} };
    return {};
  }
}

function loadConfig() {
  const file = readConfigFile();
  const pick = (envName, key, fallback) => {
    if (process.env[envName] !== undefined) return process.env[envName];
    return typeof file[key] === 'string' ? file[key] : fallback;
  };

  let basePath = pick('REQUEST_BASE', 'basePath', '').trim().replace(/\/+$/, '');
  if (basePath && !/^https?:\/\//i.test(basePath) && !basePath.startsWith('/')) {
    basePath = '/' + basePath;
  }

  const rawApiPath = pick('API_PATH', 'apiPath', '/api').trim() || '/api';
  const apiPath = '/' + rawApiPath.replace(/^\/+|\/+$/g, '');

  return {
    backendUrl: pick('BACKEND_URL', 'backendUrl', 'http://127.0.0.1:8000').trim() || 'http://127.0.0.1:8000',
    basePath,
    apiPath,
    token: pick('API_TOKEN', 'token', '').trim(),
    tokenHeader: pick('API_TOKEN_HEADER', 'tokenHeader', 'Authorization').trim() || 'Authorization',
    tokenPrefix: pick('API_TOKEN_PREFIX', 'tokenPrefix', 'Bearer '),
  };
}

function sendText(res, status, text, extra = {}) {
  const body = Buffer.from(text, 'utf8');
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    ...extra,
  });
  res.end(body);
}

function sendRuntimeConfig(req, res, config) {
  const clientConfig = {
    basePath: config.basePath,
    apiPath: config.apiPath,
    token: config.token,
    tokenHeader: config.tokenHeader,
    tokenPrefix: config.tokenPrefix,
  };
  const json = JSON.stringify(clientConfig).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const body = Buffer.from(`window.KIDSAPP_CONFIG = ${json};\n`, 'utf8');
  res.writeHead(200, {
    'Content-Type': 'text/javascript; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}

function proxy(req, res, reqPath, config, isApi) {
  const backend = new URL(config.backendUrl);
  const backendBase = backend.pathname.replace(/\/+$/, '');
  const headers = {};
  for (const name of ['accept', 'range', 'content-type']) {
    if (req.headers[name]) headers[name] = req.headers[name];
  }
  if (config.token) {
    headers[config.tokenHeader.toLowerCase()] = config.tokenPrefix + config.token;
  } else if (req.headers.authorization) {
    headers.authorization = req.headers.authorization;
  }
  if (/(^|\.)ngrok(-free)?\.(dev|app|io)$/i.test(backend.hostname)) {
    headers['ngrok-skip-browser-warning'] = 'true';
  }
  const transport = backend.protocol === 'https:' ? https : http;
  const upstream = transport.request(
    {
      hostname: backend.hostname,
      port: backend.port || (backend.protocol === 'https:' ? 443 : 80),
      path: backendBase + reqPath,
      method: req.method,
      headers,
    },
    (upRes) => {
      const outHeaders = { ...upRes.headers };
      delete outHeaders.connection;
      delete outHeaders['keep-alive'];
      delete outHeaders['transfer-encoding'];
      outHeaders['cache-control'] = 'no-store';
      res.writeHead(upRes.statusCode || 502, outHeaders);
      upRes.pipe(res);
    }
  );
  upstream.setTimeout(20000, () => upstream.destroy(new Error('backend timeout')));
  upstream.on('error', () => {
    if (!res.headersSent) {
      if (isApi) {
        const body = JSON.stringify({ error: '资源服务暂时不可用', backend: backend.origin });
        res.writeHead(502, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': Buffer.byteLength(body),
          'Cache-Control': 'no-store',
        });
        res.end(body);
      } else {
        sendText(res, 502, '资源服务暂时不可用');
      }
    } else {
      res.end();
    }
  });
  if (req.method === 'GET' || req.method === 'HEAD') {
    upstream.end();
  } else {
    req.pipe(upstream);
  }
}

function serveStatic(req, res, pathname) {
  let rel;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    sendText(res, 400, 'bad request');
    return;
  }
  if (rel === '/' || rel === '') rel = '/index.html';
  const filePath = path.join(PUBLIC_DIR, path.normalize(rel));
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
    sendText(res, 403, 'forbidden');
    return;
  }
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      sendText(res, 404, 'not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': 'no-store',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = fs.createReadStream(filePath);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  });
}

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendText(res, 405, 'method not allowed');
    return;
  }
  const url = new URL(req.url, 'http://localhost');
  const config = loadConfig();
  let pathname = url.pathname;

  const localBase = /^https?:\/\//i.test(config.basePath) ? '' : config.basePath;
  const relPath = localBase && (pathname === localBase || pathname.startsWith(localBase + '/'))
    ? (pathname.slice(localBase.length) || '/')
    : pathname;
  const reqPath = pathname + url.search;
  const isApi = relPath === config.apiPath || relPath.startsWith(config.apiPath + '/');

  if (pathname === '/runtime-config.js') {
    sendRuntimeConfig(req, res, config);
    return;
  }
  if (isApi) {
    proxy(req, res, reqPath, config, true);
    return;
  }
  if (
    req.headers.accept &&
    req.headers.accept.includes('text/html') &&
    !path.extname(pathname) &&
    pathname !== '/'
  ) {
    // SPA hash routes never hit the server, but keep unknown page paths simple.
    serveStatic(req, res, '/index.html');
    return;
  }
  const knownStatic = ['/', '/index.html', '/styles.css', '/app.js'];
  if (knownStatic.includes(pathname)) {
    serveStatic(req, res, pathname);
    return;
  }
  proxy(req, res, reqPath, config, false);
});

server.listen(PORT, '0.0.0.0', () => {
  const config = loadConfig();
  console.log(
    `kidsapp-frontend listening on http://localhost:${PORT} ` +
    `(backend=${config.backendUrl}, basePath=${config.basePath || '/'}, apiPath=${config.apiPath}, token=${config.token ? 'configured' : 'none'})`
  );
});
