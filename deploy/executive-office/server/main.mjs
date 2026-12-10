import { fileURLToPath } from 'node:url';
import { createClerkAccess } from './access.mjs';
import { createExecutiveOfficeServer } from './http.mjs';
import { createOpenAIReply } from './model.mjs';

const origin = process.env.CLERK_ORIGIN || 'https://game.vermeille.fr';
const siteDirectory = process.env.SITE_DIR || fileURLToPath(new URL('../site/', import.meta.url));
const apiKey = process.env.OPENAI_API_KEY?.trim();
const accessCode = process.env.CLERK_ACCESS_CODE;
let access;

if (apiKey && !/\s/.test(apiKey) && accessCode?.length >= 24) {
  access = createClerkAccess({
    origin,
    accessCode,
    reply: createOpenAIReply({ apiKey, model: process.env.OPENAI_MODEL?.trim() || 'gpt-5.4-mini' }),
  });
} else if (apiKey || accessCode) {
  console.warn('Clerk offline: configure OPENAI_API_KEY and a private CLERK_ACCESS_CODE of at least 24 characters.');
}

const server = createExecutiveOfficeServer({ siteDirectory, origin, access });
const port = Number(process.env.PORT ?? 80);
server.listen(port, '0.0.0.0', () => console.log(`Executive Office listening on port ${server.address().port}.`));
