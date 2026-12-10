import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const prefix = '/__commonwealth/';
const sessionSeconds = 4 * 60 * 60;
const maxSessions = 256;
const digest = value => createHash('sha256').update(value).digest();
const copy = {
  en: {
    title: 'GPT connection', back: 'Back to Executive Office', label: 'Private access code',
    prompt: 'Enter the access code provided by the game operator. The Clerk sends your drafts and relevant game records to OpenAI using the operator’s API project.',
    invalid: 'That access code is incorrect.', connect: 'Connect GPT', disconnect: 'Disconnect GPT', connected: 'GPT is connected for this browser.',
    busy: 'There are too many active sessions. Try again later.',
  },
  fr: {
    title: 'Connexion à GPT', back: 'Retour au Bureau du gouvernement', label: 'Code d’accès privé',
    prompt: 'Saisissez le code d’accès fourni par la personne qui héberge le jeu. Le greffier transmet vos projets de loi et les relevés utiles à OpenAI via le projet API de cette personne.',
    invalid: 'Ce code d’accès est incorrect.', connect: 'Connecter GPT', disconnect: 'Déconnecter GPT', connected: 'GPT est connecté dans ce navigateur.',
    busy: 'Il y a trop de sessions actives. Réessayez plus tard.',
  },
};

function page(language, connected, message = '', status = 200) {
  const words = copy[language];
  const feedback = message ? `<p role="alert">${words[message]}</p>` : '';
  const action = connected ? `${words.connected}</p><form method="post" action="${prefix}disconnect"><button>${words.disconnect}</button></form>` :
    `${words.prompt}</p><form method="post" action="${prefix}connect?lang=${language}"><label for="code">${words.label}</label><input id="code" name="code" type="password" required maxlength="512" autocomplete="current-password"><button>${words.connect}</button></form>`;
  return new Response(`<!doctype html><html lang="${language}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${words.title} · Commonwealth</title><style>
    body{color:#e6dfc9;background:#15211f;font:1rem system-ui,sans-serif;line-height:1.55;margin:0;padding:2rem 1rem}
    main{max-width:34rem;margin:5vh auto;padding:1.5rem;background:#1e2d29;border:1px solid #49534a;border-radius:.5rem}h1{font:2rem Georgia,serif}
    a{color:#ead59b}form{display:grid;gap:.7rem;margin:1.5rem 0}input,button{box-sizing:border-box;font:inherit;padding:.55rem .7rem;border-radius:.25rem}
    input{border:1px solid #66746b;background:#141e1c;color:#fff}button{background:#e8d39b;color:#15211f;border:0;cursor:pointer}[role=alert]{color:#ffbfa8}
  </style><main><h1>${words.title}</h1>${feedback}<p>${action}<a href="/">${words.back}</a></main></html>`, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    },
  });
}

async function readCode(request) {
  const mediaType = request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (!request.body || mediaType !== 'application/x-www-form-urlencoded') return undefined;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let data = '';
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      bytes += chunk.value.byteLength;
      if (bytes > 2048) {
        void reader.cancel().catch(() => {});
        return undefined;
      }
      data += decoder.decode(chunk.value, { stream: true });
    }
    return new URLSearchParams(data + decoder.decode()).get('code') ?? undefined;
  } finally {
    reader.releaseLock();
  }
}

export function createClerkAccess({ origin, accessCode, reply, now = Date.now }) {
  const site = new URL(origin);
  if (site.protocol !== 'https:' && !(site.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(site.hostname))) {
    throw new Error('Clerk access requires HTTPS or localhost.');
  }
  if (typeof accessCode !== 'string' || accessCode.length < 24 || typeof reply !== 'function') {
    throw new Error('Configure a private Clerk access code of at least 24 characters and an API connection.');
  }

  const secure = site.protocol === 'https:';
  const cookie = (secure ? '__Secure-' : '') + 'commonwealth-clerk';
  const expected = digest(accessCode);
  const sessions = new Map();
  let activeRequests = 0;

  function cookieHeader(value, age) {
    return `${cookie}=${value}; Path=${prefix}; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? '; Secure' : ''}`;
  }

  function sessionId(headers) {
    const raw = headers.get('Cookie') ?? '';
    return raw.split(';').map(part => part.trim()).find(part => part.startsWith(cookie + '='))?.slice(cookie.length + 1);
  }

  function authorize(headers) {
    const id = sessionId(headers);
    const session = sessions.get(id);
    if (!session || session.expiry <= now()) {
      sessions.delete(id);
      return undefined;
    }
    return {
      async reply(operation, body, signal) {
        if (session.pending >= 2 || activeRequests >= 8) throw new Error('The Clerk is busy.');
        session.pending++;
        activeRequests++;
        try { return await reply(operation, body, signal); }
        finally { session.pending--; activeRequests--; }
      },
    };
  }

  async function handle(request) {
    const url = new URL(request.url);
    const connect = url.pathname === prefix + 'connect';
    const disconnect = url.pathname === prefix + 'disconnect';
    if (!connect && !disconnect) return undefined;
    const language = url.searchParams.get('lang') === 'fr' ? 'fr' : 'en';
    if (connect && request.method === 'GET') return page(language, Boolean(authorize(request.headers)));
    if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
    if (request.headers.get('Origin') !== site.origin) return new Response('Use the game to connect GPT.', { status: 403 });

    const old = sessionId(request.headers);
    if (disconnect) {
      sessions.delete(old);
      return new Response(null, { status: 303, headers: { Location: '/', 'Set-Cookie': cookieHeader('', 0), 'Cache-Control': 'no-store' } });
    }

    const code = await readCode(request);
    if (!code || !timingSafeEqual(digest(code), expected)) return page(language, false, 'invalid', 403);
    for (const [id, session] of sessions) if (session.expiry <= now()) sessions.delete(id);
    sessions.delete(old);
    if (sessions.size >= maxSessions) return page(language, false, 'busy', 503);

    const id = randomBytes(32).toString('base64url');
    sessions.set(id, { expiry: now() + sessionSeconds * 1000, pending: 0 });
    return new Response(null, { status: 303, headers: { Location: '/', 'Set-Cookie': cookieHeader(id, sessionSeconds), 'Cache-Control': 'no-store' } });
  }

  return { authorize, handle };
}
