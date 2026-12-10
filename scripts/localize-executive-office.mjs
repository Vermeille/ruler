import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const [, , sourceArg, destinationArg] = process.argv;
if (!sourceArg || !destinationArg) throw new Error('Provide the recovered release and an empty output directory.');
const source = resolve(sourceArg);
const destination = resolve(destinationArg);
if (source === destination || destination.startsWith(source + '/')) {
  throw new Error('Write the localized build outside the recovered release.');
}

function replaceOnce(content, from, to) {
  const at = content.indexOf(from);
  if (at === -1 || content.indexOf(from, at + from.length) !== -1) {
    throw new Error(`The recovered release does not have exactly one expected match for ${from}`);
  }
  return content.slice(0, at) + to + content.slice(at + from.length);
}

const html = await readFile(resolve(source, 'narrative.html'), 'utf8');
const [, script] = html.match(/src="\/assets\/(narrative-[\w-]+\.js)"/) ?? [];
if (!script) throw new Error('Could not find the recovered Executive Office entry script.');
const assetPath = resolve(source, 'assets', script);
let bundle = await readFile(assetPath, 'utf8');
const i18nPath = resolve(source, 'i18n');
const names = (await readdir(i18nPath)).filter(name => name.endsWith('.mjs')).sort();
const modules = await Promise.all(names.map(async name => ({ name, content: await readFile(resolve(i18nPath, name), 'utf8') })));

// Hook the recovered Vue runtime's DOM operations. The VNodes and the game
// continue to use their original English data, including saved values and IDs.
const renderHooks = [
  ['GL={insert:(e,t,o)=>{t.insertBefore(e,o||null)}',
    'GL={insert:(e,t,o)=>{t.insertBefore(e,o||null);officeLocale.insert(e,t)}'],
  ['setText:(e,t)=>{e.nodeValue=t},setElementText:(e,t)=>{e.textContent=t}',
    'setText:(e,t)=>{officeLocale.setText(e,t)},setElementText:(e,t)=>{officeLocale.setElementText(e,t)}'],
  ['t.insertBefore(r.cloneNode(!0),o),!(r===i||!(r=r.nextSibling))',
    't.insertBefore(officeLocale.clone(r),o),!(r===i||!(r=r.nextSibling))'],
  ['a.removeChild(l)}t.insertBefore(a,o)}return[s?s.nextSibling',
    'a.removeChild(l)}officeLocale.staticContent(a);t.insertBefore(a,o)}return[s?s.nextSibling'],
  ['d5=(e,t,o,n,r,i)=>{const s=r==="svg";',
    'd5=(e,t,o,n,r,i)=>{n=officeLocale.attribute(e,t,n);const s=r==="svg";'],
  ['o!=null&&(e[t]=t==="innerHTML"?SM(o):o);return',
    'if(o!=null){if(t==="innerHTML"){e.innerHTML=SM(o);officeLocale.staticContent(e)}else officeLocale.setElementText(e,o)}return'],
  ['typeof et=="string")$.textContent=et;',
    'typeof et=="string")officeLocale.setElementText($,et);'],
  ['Wt.className=yn,Wt.textContent=Qt,$.append(Wt)',
    'Wt.className=yn,officeLocale.setElementText(Wt,Qt),$.append(Wt)'],
  ['w("div",Nse,[A(P)?',
    'w("div",Nse,[w("div",{class:"poc-language-field"},[w("label",{for:"poc-language"},"Language"),w("select",{id:"poc-language",value:officeLocale.language(),onChange:officeLocale.select},[w("option",{value:"en",lang:"en"},"English"),w("option",{value:"fr",lang:"fr"},"Français")])]),A(P)?'],
  ['A(f)==="signed-out"?(C(),R(Ce,{key:1},[b[151]||(b[151]=w("p",null,[be("Run "),w("code",null,"codex login"),be(" in a terminal to connect your ChatGPT account.")],-1)),w("button",{type:"button",onClick:b[3]||(b[3]=K=>A(o).refreshStatus())},"Refresh connection")],64)):A(f)==="unavailable"?',
    'A(f)==="signed-out"||A(f)==="chatgpt"?(C(),R(Ce,{key:1},[w("button",{type:"button",onClick:officeLocale.clerkSettings},A(f)==="chatgpt"?"Manage GPT connection":"Connect GPT")],64)):A(f)==="unavailable"?'],
  ['"The local ChatGPT bridge is unavailable."', '"GPT is unavailable on this server. You can still draft offline."'],
  ['"ChatGPT connected"', '"GPT connected"'],
  ['"ChatGPT sign-in needed"', '"Connect GPT"'],
  ['"Checking ChatGPT"', '"Checking GPT"'],
  ['"ChatGPT unavailable"', '"GPT unavailable"'],
  ['"Connect ChatGPT to ask questions about this report."', '"Connect GPT to ask questions about this report."'],
  ['"Prepared bills work here now. Connect ChatGPT to review a law in your own words."', '"Prepared bills work here now. Connect GPT to review a law in your own words."'],
];
for (const [from, to] of renderHooks) bundle = replaceOnce(bundle, from, to);

// Hash the entry and locale modules together so a rebuild cannot mix locales
// or render hooks from two releases. .js uses Nginx's default module MIME type.
const revision = createHash('sha256');
revision.update(bundle);
for (const { name, content } of modules) revision.update(name).update(content);
const version = revision.digest('hex').slice(0, 12);
bundle = `import * as officeLocale from "../i18n/${version}/runtime.js";\n${bundle}`;
const outputScript = script.replace(/\.js$/, `-${version}.js`);
const localizedHtml = replaceOnce(html, `/assets/${script}`, `/assets/${outputScript}`)
  .replace('</head>', '  <link rel="stylesheet" href="/i18n/menu.css">\n</head>');
await mkdir(destination, { recursive: true });
if ((await readdir(destination)).length) throw new Error('The output directory must be empty.');
await cp(source, destination, {
  recursive: true,
  filter: path => resolve(path) !== assetPath && resolve(path) !== resolve(source, 'server') && !path.endsWith('.mjs'),
});
const localeOutput = resolve(destination, 'i18n', version);
await mkdir(localeOutput, { recursive: true });
await Promise.all([
  writeFile(resolve(destination, 'assets', outputScript), bundle),
  writeFile(resolve(destination, 'narrative.html'), localizedHtml),
  writeFile(resolve(destination, 'index.html'), localizedHtml),
  ...modules.map(({ name, content }) => writeFile(
    resolve(localeOutput, name.replace(/\.mjs$/, '.js')),
    content.replace(/(\bfrom ['"]\.[^'"\n]+)\.mjs(['"])/g, '$1.js$2'),
  )),
]);
