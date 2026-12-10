const prefix = '/__commonwealth/';
const operations = new Set(['draft', 'dispatch', 'press']);
const maxBodyBytes = 64 * 1024;
const responseHeaders = { 'Cache-Control': 'no-store' };

const isRecord = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { ...responseHeaders, ...headers } });
}

async function requestBody(request) {
  const type = request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (type !== 'application/json' || !request.body) {
    throw new RequestError(415, 'Send the Clerk an application/json request.');
  }
  if (Number(request.headers.get('Content-Length')) > maxBodyBytes) {
    throw new RequestError(413, 'The Clerk request is too large.');
  }

  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let text = '';
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      bytes += chunk.value.byteLength;
      if (bytes > maxBodyBytes) throw new RequestError(413, 'The Clerk request is too large.');
      text += decoder.decode(chunk.value, { stream: true });
    }
    const body = JSON.parse(text + decoder.decode());
    if (!isRecord(body)) throw new Error('Expected a JSON object');
    return body;
  } catch (error) {
    void reader.cancel().catch(() => {});
    if (error instanceof RequestError) throw error;
    throw new RequestError(400, 'Send the Clerk a valid JSON object.');
  } finally {
    reader.releaseLock();
  }
}

function validate(operation, body) {
  if (operation === 'draft') {
    if (typeof body.draft !== 'string' || !body.draft.trim() || body.draft.length > 3000 || !isRecord(body.country)) {
      throw new RequestError(400, 'A draft of up to 3,000 characters and its country context are required.');
    }
    return;
  }
  if (!isRecord(body.subject) || !Array.isArray(body.observations) || !body.observations.length) {
    throw new RequestError(400, 'A subject and a settled observation are required.');
  }
  if (operation === 'dispatch' && !isRecord(body.country)) {
    throw new RequestError(400, 'Country context is required for a dispatch.');
  }
}

/**
 * Returns a handler for the shipped client, or undefined for unrelated routes.
 * authorize(headers) supplies a request-scoped { reply(operation, body, signal) }
 * only for a player whose session is authorized to run Clerk requests.
 */
export function createClerkBridge({ origin, authorize } = {}) {
  if (authorize && !origin) throw new Error('Configure the public origin before enabling the Clerk.');
  const allowedOrigin = origin && new URL(origin).origin;

  return async function clerk(request) {
    const path = new URL(request.url).pathname;
    if (!path.startsWith(prefix)) return undefined;

    const operation = path.slice(prefix.length);
    if (operation !== 'status' && !operations.has(operation)) return json({ error: 'Clerk route not found.' }, 404);
    const method = operation === 'status' ? 'GET' : 'POST';
    if (request.method !== method) return json({ error: 'Method not allowed.' }, 405, { Allow: method });
    if (method === 'POST' && authorize && request.headers.get('Origin') !== allowedOrigin) {
      return json({ error: 'Open the game to use the Clerk.' }, 403);
    }

    try {
      const session = await authorize?.(request.headers);
      if (session && typeof session.reply !== 'function') throw new Error('Invalid Clerk session.');
      if (operation === 'status') {
        return json({ status: session ? 'chatgpt' : authorize ? 'signed-out' : 'unavailable' });
      }
      if (!authorize) return json({ error: 'The Clerk is unavailable on this server.' }, 503);
      if (!session) return json({ error: 'Connect GPT with your Clerk access code.' }, 401);

      const body = await requestBody(request);
      validate(operation, body);
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(60_000)]);
      const reply = await session.reply(operation, body, signal);
      if (!isRecord(reply)) throw new Error('Clerk response must be a JSON object.');
      return json(reply);
    } catch (error) {
      if (error instanceof RequestError) return json({ error: error.message }, error.status);
      if (operation === 'status') return json({ status: 'unavailable' });
      return json({ error: 'The Clerk could not complete this request.' }, 502);
    }
  };
}
