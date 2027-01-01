import { loadConfig, isApiRequest } from './_config.js';

const STATIC_PATHS = new Set(['/', '/index.html', '/styles.css', '/app.js']);

function textResponse(status, text) {
  return new Response(text, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function jsonResponse(status, data) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function runtimeConfigResponse(request, config) {
  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return textResponse(405, 'method not allowed');
  }
  const clientConfig = {
    basePath: config.basePath,
    apiPath: config.apiPath,
    token: '',
    tokenHeader: config.tokenHeader,
    tokenPrefix: config.tokenPrefix,
  };
  const json = JSON.stringify(clientConfig)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  const body = `window.KIDSAPP_CONFIG = ${json};\n`;
  return new Response(method === 'HEAD' ? null : body, {
    headers: {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

async function serveAsset(request, env, assetUrl) {
  const assetRequest = assetUrl.href === request.url
    ? request
    : new Request(assetUrl.toString(), request);
  const res = await env.ASSETS.fetch(assetRequest);
  const headers = new Headers(res.headers);
  headers.set('Cache-Control', 'no-store');
  return new Response(res.body, { status: res.status, headers });
}

async function proxy(request, env, config, url, isApi) {
  const backend = new URL(config.backendUrl);
  const backendBase = backend.pathname.replace(/\/+$/, '');
  const target = new URL(backendBase + config.basePath + url.pathname + url.search, backend.origin);

  const headers = new Headers();
  for (const name of ['accept', 'range', 'content-type']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (config.token) {
    headers.set(config.tokenHeader, config.tokenPrefix + config.token);
  } else {
    const authorization = request.headers.get('authorization');
    if (authorization) headers.set('authorization', authorization);
  }
  if (/(^|\.)ngrok(-free)?\.(dev|app|io)$/i.test(backend.hostname)) {
    headers.set('ngrok-skip-browser-warning', 'true');
  }

  let upstream;
  try {
    upstream = await fetch(target.toString(), {
      method: request.method,
      headers,
      redirect: 'manual',
    });
  } catch {
    return isApi
      ? jsonResponse(502, { error: '资源服务暂时不可用', backend: backend.origin })
      : textResponse(502, '资源服务暂时不可用');
  }

  const outHeaders = new Headers(upstream.headers);
  outHeaders.delete('connection');
  outHeaders.delete('keep-alive');
  outHeaders.delete('transfer-encoding');
  outHeaders.set('cache-control', 'no-store');
  const noBody = request.method.toUpperCase() === 'HEAD' || upstream.status === 204 || upstream.status === 304;
  return new Response(noBody ? null : upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: outHeaders,
  });
}

export async function onRequest(context) {
  const { request, env } = context;
  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return textResponse(405, 'method not allowed');
  }

  const url = new URL(request.url);
  const pathname = url.pathname;
  const config = loadConfig(env);

  if (pathname === '/runtime-config.js') {
    return runtimeConfigResponse(request, config);
  }
  if (STATIC_PATHS.has(pathname)) {
    const assetUrl = pathname === '/index.html' ? new URL('/', url) : url;
    return serveAsset(request, env, assetUrl);
  }
  if (isApiRequest(pathname, config)) {
    return proxy(request, env, config, url, true);
  }

  const accept = request.headers.get('accept') || '';
  const hasExtension = /\.[^/]+$/.test(pathname);
  if (accept.includes('text/html') && !hasExtension && pathname !== '/') {
    return serveAsset(request, env, new URL('/', url));
  }
  return proxy(request, env, config, url, false);
}
