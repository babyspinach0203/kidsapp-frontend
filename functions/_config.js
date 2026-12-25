const DEFAULTS = {
  backendUrl: 'http://127.0.0.1:8000',
  apiPath: '/api',
  tokenHeader: 'Authorization',
  tokenPrefix: 'Bearer ',
};

function envString(env, name, fallback) {
  const value = env && env[name];
  return value === undefined || value === null ? fallback : String(value);
}

export function loadConfig(env = {}) {
  let basePath = envString(env, 'REQUEST_BASE', '').trim().replace(/\/+$/, '');
  if (basePath && !/^https?:\/\//i.test(basePath) && !basePath.startsWith('/')) {
    basePath = '/' + basePath;
  }

  const rawApiPath = envString(env, 'API_PATH', DEFAULTS.apiPath).trim() || DEFAULTS.apiPath;
  const apiPath = '/' + rawApiPath.replace(/^\/+|\/+$/g, '');

  return {
    backendUrl: envString(env, 'BACKEND_URL', DEFAULTS.backendUrl).trim() || DEFAULTS.backendUrl,
    basePath,
    apiPath,
    token: envString(env, 'API_TOKEN', '').trim(),
    tokenHeader: envString(env, 'API_TOKEN_HEADER', DEFAULTS.tokenHeader).trim() || DEFAULTS.tokenHeader,
    tokenPrefix: envString(env, 'API_TOKEN_PREFIX', DEFAULTS.tokenPrefix),
  };
}

export function relativePath(pathname, config) {
  const localBase = /^https?:\/\//i.test(config.basePath) ? '' : config.basePath;
  if (localBase && (pathname === localBase || pathname.startsWith(localBase + '/'))) {
    return pathname.slice(localBase.length) || '/';
  }
  return pathname;
}

export function isApiRequest(pathname, config) {
  const rel = relativePath(pathname, config);
  return rel === config.apiPath || rel.startsWith(config.apiPath + '/');
}
