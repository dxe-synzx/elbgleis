// Türsteher der privaten Web-App auf Cloudflare Pages: liegt im Paket als _worker.js und läuft vor jeder Datei.
// ZUGANGSCODES (Secret) enthält "Name Code", getrennt durch Komma oder Zeile. Einen Eintrag löschen und neu bereitstellen sperrt die Person aus.
const OPEN = new Set(['/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png']);
const SAFE = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'x-frame-options': 'DENY', 'x-robots-tag': 'noindex' };

const page = (wrong) => `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Elbgleis</title>
<link rel="icon" href="/icon.svg"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><link rel="manifest" href="/manifest.webmanifest">
<style>body{margin:0;min-height:100dvh;display:grid;place-items:center;background:#0f1113;color:#fff;font:1.05rem/1.5 system-ui,sans-serif}form{width:min(20rem,calc(100vw - 3rem))}h1{font-size:2.2rem;margin:0}label{display:block;margin:1.2rem 0 .4rem}input,button{box-sizing:border-box;width:100%;font:inherit;padding:.8rem 1rem;border-radius:.9rem;border:1px solid #8a8d91}input{background:#1b1d20;color:#fff}button{margin-top:.8rem;background:#ffd21f;color:#14130c;border:0;font-weight:700}:focus-visible{outline:3px solid #ffd21f;outline-offset:3px}[role=alert]{color:#ffb4ab}</style></head>
<body><form method="post" action="/anmelden"><h1>Elbgleis</h1><p>Private Fassung. Bitte gib deinen Zugangscode ein.</p><label for="code">Zugangscode</label><input id="code" name="code" type="password" autocomplete="current-password" autocapitalize="none" required autofocus>${wrong ? '<p role="alert">Dieser Code stimmt nicht.</p>' : ''}<button>Anmelden</button></form></body></html>`;

export default {
  async fetch(request, env) {
    // Kurze Codes gelten nie: Es gibt keine Bremse gegen Durchprobieren.
    const codes = (env.ZUGANGSCODES ?? '').split(/[\n,]/).map((l) => l.trim().split(/\s+/).pop()).filter((c) => /^[\w-]{20,}$/.test(c));
    const { pathname } = new URL(request.url);
    const deny = (wrong) => new Response(page(wrong), { status: 401, headers: { ...SAFE, 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
    if (pathname === '/anmelden') {
      if (request.method !== 'POST') return new Response(null, { status: 303, headers: { location: '/' } });
      const code = String((await request.formData().catch(() => new FormData())).get('code') ?? '').trim();
      if (!codes.includes(code)) return deny(true);
      return new Response(null, { status: 303, headers: { location: '/', 'cache-control': 'no-store', 'set-cookie': `zugang=${code}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax` } });
    }
    const code = /(?:^|;\s*)zugang=([^;]*)/.exec(request.headers.get('cookie') ?? '')?.[1];
    if (!OPEN.has(pathname) && !codes.includes(code)) return deny(false);
    const res = await env.ASSETS.fetch(request), headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(SAFE)) headers.set(k, v);
    if (!OPEN.has(pathname)) headers.set('cache-control', pathname.startsWith('/assets/') ? 'private, max-age=31536000, immutable' : 'private, no-cache');
    return new Response(res.body, { status: res.status, headers });
  },
};
