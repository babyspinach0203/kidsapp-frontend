const RUNTIME_CONFIG = window.KIDSAPP_CONFIG || {};

const CONFIG = {
  basePath: String(RUNTIME_CONFIG.basePath || '').replace(/\/+$/, ''),
};

const els = {
  frame: document.getElementById('pageFrame'),
  loading: document.getElementById('frameLoading'),
  error: document.getElementById('errorPanel'),
  backBtn: document.getElementById('backBtn'),
  retryBtn: document.getElementById('retryBtn'),
};

const state = {
  view: 'home',
  subjectId: null,
  pageUrl: '',
  nonce: 0,
};

function parseRoute() {
  const hash = location.hash.replace(/^#\/?/, '');
  if (hash.startsWith('subject/')) {
    let id = hash.slice('subject/'.length).split(/[?#]/)[0];
    try {
      id = decodeURIComponent(id);
    } catch {
      // keep raw value
    }
    if (id) return { view: 'subject', id };
  }
  return { view: 'home' };
}

function pageUrlFor(route) {
  if (route.view === 'subject') {
    return `${CONFIG.basePath}/${encodeURIComponent(route.id)}/index.html`;
  }
  return `${CONFIG.basePath}/home/index.html`;
}

function withNonce(url) {
  return `${url}${url.includes('?') ? '&' : '?'}_t=${state.nonce}`;
}

function failedDocument(doc) {
  try {
    const text = (doc.body && doc.body.textContent) || '';
    return doc.contentType === 'text/plain' && /资源服务暂时不可用|method not allowed|not found/.test(text);
  } catch {
    return false;
  }
}

function bindFrameLinks() {
  let doc;
  try {
    doc = els.frame.contentDocument;
  } catch {
    return;
  }
  if (!doc) return;
  if (doc.title) document.title = `${doc.title} · 快乐学习`;
  doc.addEventListener('click', (event) => {
    const target = event.target;
    const link = target && target.closest ? target.closest('a[href^="kids://"]') : null;
    if (!link) return;
    event.preventDefault();
    let parsed;
    try {
      parsed = new URL(link.getAttribute('href'));
    } catch {
      return;
    }
    const id = parsed.searchParams.get('id');
    if (id) location.hash = '#/subject/' + encodeURIComponent(id);
  });
}

els.frame.addEventListener('load', () => {
  if (!state.pageUrl) return;
  const src = els.frame.getAttribute('src') || '';
  if (!src.startsWith(state.pageUrl)) return;
  const doc = els.frame.contentDocument;
  if (doc && failedDocument(doc)) {
    els.loading.hidden = true;
    els.error.hidden = false;
    return;
  }
  els.loading.hidden = true;
  els.error.hidden = true;
  bindFrameLinks();
});

function handleRoute() {
  const route = parseRoute();
  state.view = route.view;
  state.subjectId = route.view === 'subject' ? route.id : null;
  state.nonce = Date.now();
  state.pageUrl = pageUrlFor(route);
  els.backBtn.hidden = route.view !== 'subject';
  els.error.hidden = true;
  els.loading.hidden = false;
  document.title = '快乐学习 · 动态资源课堂';
  els.frame.src = withNonce(state.pageUrl);
}

els.backBtn.addEventListener('click', () => {
  location.hash = '#/';
});

els.retryBtn.addEventListener('click', () => {
  state.nonce = Date.now();
  els.error.hidden = true;
  els.loading.hidden = false;
  els.frame.src = withNonce(state.pageUrl);
});

window.addEventListener('hashchange', handleRoute);
handleRoute();
