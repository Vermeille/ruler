import { clerkPrompt } from './prompts.mjs';

const endpoint = 'https://api.openai.com/v1/responses';
const maxOutputTokens = 6000;

function parseReply(response) {
  if (response?.status !== 'completed' || !Array.isArray(response.output)) {
    throw new Error('The model did not complete its reply.');
  }
  const content = response.output.flatMap(item =>
    item?.type === 'message' && Array.isArray(item.content) ? item.content : []);
  if (content.some(part => part?.type === 'refusal')) throw new Error('The model declined this request.');

  const text = content
    .filter(part => part?.type === 'output_text' && typeof part.text === 'string')
    .map(part => part.text)
    .join('');
  let result;
  try {
    result = JSON.parse(text);
  } catch {
    throw new Error('The model did not return valid JSON.');
  }
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new Error('The model reply must be a JSON object.');
  }
  return result;
}

export function createOpenAIReply({ apiKey, model, fetchImpl = fetch }) {
  const key = apiKey?.trim();
  const selectedModel = model?.trim();
  if (!key || /\s/.test(key) || !selectedModel) throw new Error('Configure an OpenAI API key and a Clerk model.');

  return async function reply(operation, body, signal) {
    const { instructions, schema } = clerkPrompt(operation, body);
    const format = schema
      ? { type: 'json_schema', name: `executive_office_${operation}`, strict: true, schema }
      : { type: 'json_object' };

    let response;
    try {
      response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: selectedModel,
          instructions: schema ? instructions : `${instructions}\nReturn a single JSON object.`,
          input: JSON.stringify(body),
          text: { format },
          max_output_tokens: maxOutputTokens,
          store: false,
        }),
        redirect: 'error',
        signal,
      });
    } catch {
      throw new Error(signal?.aborted ? 'The model request was cancelled.' : 'The model service could not be reached.');
    }
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      throw new Error('The model service rejected the request.');
    }

    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error('The model service returned an invalid response.');
    }
    return parseReply(result);
  };
}
