import { readonly, ref } from 'vue';
import fr from './fr';

export const languages = [
  { code: 'en', name: 'English' },
  { code: 'fr', name: 'Français' },
] as const;
export type Locale = typeof languages[number]['code'];

type MessageValue = string | number;
type Catalog = Readonly<Record<string, string>>;
const catalogs: Partial<Record<Locale, Catalog>> = { fr };
const storageKey = 'commonwealth-language';
const current = ref<Locale>('en');
export const locale = readonly(current);

function supportedLocale(value: string | null): Locale | undefined {
  const code = value?.toLowerCase().split('-')[0];
  return languages.find(language => language.code === code)?.code;
}

function applyLocale(value: Locale): void {
  current.value = value;
  if (typeof document !== 'undefined') {
    document.documentElement.lang = value;
    document.title = t('Commonwealth — A country of small decisions');
  }
}

export function initializeLocale(): void {
  let saved: Locale | undefined;
  try {
    saved = supportedLocale(localStorage.getItem(storageKey));
  } catch {
    // The browser may block access to local storage.
  }
  const preferences = typeof navigator === 'undefined' ? [] : navigator.languages ?? [navigator.language];
  applyLocale(saved ?? preferences.map(supportedLocale).find(Boolean) ?? 'en');
}

export function setLocale(value: string): void {
  const next = supportedLocale(value);
  if (!next) return;
  applyLocale(next);
  try {
    localStorage.setItem(storageKey, next);
  } catch {
    // The selection still applies to the current session.
  }
}

/** Use the English message as the fallback. Placeholders are numbered from 1. */
export function t(message: string, values: readonly MessageValue[]): string;
export function t(message: string, ...values: MessageValue[]): string;
export function t(message: string, ...args: (MessageValue | readonly MessageValue[])[]): string {
  const catalog = catalogs[locale.value];
  const translated = catalog && Object.hasOwn(catalog, message) ? catalog[message] : message;
  const values = args.flat();
  return values.length ? translated.replace(/\{(\d+)\}/g, (placeholder, index: string) => {
    return String(values[Number(index) - 1] ?? placeholder);
  }) : translated;
}
