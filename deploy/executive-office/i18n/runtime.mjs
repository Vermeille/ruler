import desk, { patterns as deskPatterns } from './fr-desk.mjs';
import atlas, { patterns as atlasPatterns } from './fr-atlas.mjs';
import policy, { patterns as policyPatterns } from './fr-policy.mjs';

const languageKey = 'commonwealth-language';
const options = new Set(['en', 'fr']);
const catalogs = {
  fr: {
    messages: { ...desk, ...atlas, ...policy, Language: 'Langue' },
    patterns: [...deskPatterns, ...atlasPatterns, ...policyPatterns],
  },
};
const textSources = new WeakMap();
const attributeSources = new WeakMap();
const implicitOptionValues = new WeakSet();
const visibleAttributes = new Set(['aria-label', 'aria-description', 'title', 'placeholder', 'alt', 'label']);
const verbatim = 'script, style, pre, code, textarea, input, [contenteditable="true"], [translate="no"]';
const months = {
  Jan: 'janv.', Feb: 'févr.', Mar: 'mars', Apr: 'avr.', May: 'mai', Jun: 'juin',
  Jul: 'juil.', Aug: 'août', Sep: 'sept.', Oct: 'oct.', Nov: 'nov.', Dec: 'déc.',
  January: 'janvier', February: 'février', March: 'mars', April: 'avril', June: 'juin',
  July: 'juillet', August: 'août', September: 'septembre', October: 'octobre', November: 'novembre', December: 'décembre', Sept: 'sept.',
};

function preferredLanguage() {
  try {
    const saved = localStorage.getItem(languageKey);
    if (options.has(saved)) return saved;
  } catch {
    // The preference still works when storage is disabled.
  }
  return (navigator.languages ?? [navigator.language]).map(value => value.toLowerCase().split('-')[0]).find(value => options.has(value)) ?? 'en';
}

let current = preferredLanguage();
const originalTitle = document.title;
updateDocument();

function formatReading(message) {
  const date = message.match(/^(\d{1,2} )?([A-Z][a-z]+)\.? (\d{4})$/);
  if (date && Object.hasOwn(months, date[2])) return `${date[1] ?? ''}${months[date[2]]} ${date[3]}`;

  const reading = message.match(/^([+−\-<>≈]*)(₡)?[ \u00a0]?(\d+(?:,\d{3})*(?:\.\d+)?)(?:[ \u00a0]?(%|kg|t|ha|mm|m³|°C|h|km|km²|pp|[kmb]))?$/);
  if (!reading) return message;
  const [, sign, currency, number, unit] = reading;
  const value = number.replaceAll(',', '\u202f').replace('.', ',');
  return `${sign}${value}${unit ? '\u00a0' + unit : ''}${currency ? '\u00a0₡' : ''}`;
}

function translate(source) {
  const catalog = catalogs[current];
  if (!catalog || !source) return source;
  const message = source.trim();
  if (!message) return source;
  let translated = Object.hasOwn(catalog.messages, message) ? catalog.messages[message] : undefined;
  if (translated === undefined) {
    const pattern = catalog.patterns.find(([match]) => match.test(message));
    translated = pattern ? translatePattern(message, ...pattern) : formatReading(message);
  }
  const start = source.length - source.trimStart().length;
  return source.slice(0, start) + translated + source.slice(start + message.length);
}

function translatePattern(message, match, replacement) {
  if (typeof replacement === 'function') return message.replace(match, replacement);
  return message.replace(match, (...captures) => replacement.replace(/\$(\d+)/g, (token, index) => {
    const value = captures[Number(index)];
    return typeof value === 'string' ? formatReading(value) : token;
  }));
}

function updateDocument() {
  document.documentElement.lang = current;
  document.title = translate(originalTitle);
}

function writeText(node, source, owner) {
  textSources.set(node, source);
  // A native option without a value submits its label. Keep that value in English.
  if (owner?.tagName === 'OPTION' && (!owner.hasAttribute('value') || implicitOptionValues.has(owner))) {
    owner.value = source.replace(/[\t\n\f\r ]+/g, ' ').trim();
    implicitOptionValues.add(owner);
  }
  const shown = owner?.closest(verbatim) ? source : translate(source);
  if (node.nodeValue !== shown) node.nodeValue = shown;
}

export function insert(node, owner) {
  if (node.nodeType === Node.ELEMENT_NODE && node.matches('[translate="no"]')) staticNode(node, node);
  if (node.nodeType === Node.TEXT_NODE) writeText(node, textSources.get(node) ?? node.nodeValue, owner.nodeType === Node.ELEMENT_NODE ? owner : undefined);
}

export function setText(node, value) {
  writeText(node, value == null ? '' : String(value), node.parentElement);
}

export function setElementText(element, value) {
  const source = value == null ? '' : String(value);
  element.textContent = source;
  if (element.firstChild) writeText(element.firstChild, source, element);
}

export function attribute(element, attributeName, value) {
  const name = /^[.^]/.test(attributeName) ? attributeName.slice(1) : attributeName;
  if (name === 'value' && element.tagName === 'OPTION') implicitOptionValues.delete(element);
  if (!visibleAttributes.has(name)) return value;
  let attributes = attributeSources.get(element);
  if (typeof value !== 'string') {
    attributes?.delete(name);
    return value;
  }
  if (!attributes) attributeSources.set(element, attributes = new Map());
  attributes.set(name, value);
  return translate(value);
}

function staticNode(node, original) {
  if (node.nodeType === Node.TEXT_NODE) {
    writeText(node, textSources.get(original) ?? original.nodeValue, node.parentElement);
  } else if (node.nodeType === Node.ELEMENT_NODE) {
    if (implicitOptionValues.has(original)) implicitOptionValues.add(node);
    const knownAttributes = attributeSources.get(original);
    for (const { name, value } of Array.from(original.attributes)) {
      if (visibleAttributes.has(name)) node.setAttribute(name, attribute(node, name, knownAttributes?.get(name) ?? value));
    }
  }
  for (let index = 0; index < node.childNodes.length; index += 1) {
    staticNode(node.childNodes[index], original.childNodes[index]);
  }
}

export function staticContent(container) {
  for (const child of container.childNodes) staticNode(child, child);
}

export function clone(original) {
  const node = original.cloneNode(true);
  staticNode(node, original);
  return node;
}

export function language() {
  return current;
}

export function clerkSettings() {
  location.assign(`/__commonwealth/connect?lang=${current}`);
}

export function select(event) {
  const selected = event.target.value;
  if (selected === current || !options.has(selected)) return;
  current = selected;
  try { localStorage.setItem(languageKey, current); } catch { /* Apply for this session. */ }
  updateDocument();
  const app = document.getElementById('app');
  const tree = document.createTreeWalker(app, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let node = tree.nextNode(); node; node = tree.nextNode()) {
    if (textSources.has(node)) writeText(node, textSources.get(node), node.parentElement);
    for (const [name, source] of attributeSources.get(node) ?? []) node.setAttribute(name, translate(source));
  }
}

export { writtenLaw, isWrittenLaw } from './written-law.mjs';
export { reconcileDraft, askForEffects } from './draft-reply.mjs';
