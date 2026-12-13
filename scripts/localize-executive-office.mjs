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
  ['if(Qe.value)throw xn;if($n=', 'if(Qe.value)throw xn;if(st?.questionKind==="choice"&&st.question){an=cp(Z,officeLocale.askForEffects(re,st.question,officeLocale.language()==="fr"))}else if($n='],
  ['sn=st=>ese(Z,re,st,ae,Qe.value?"offline":"clerk")',
    'sn=st=>ese(Z,re,Qe.value?st:officeLocale.reconcileDraft(st),ae,Qe.value?"offline":"clerk")'],
  ['!Qe.value&&an.question&&($n=', '!Qe.value&&an.question&&an.proposal.questionKind!=="choice"&&($n='],
  ['an=Nj(re,an,sn(xn))', 'try{an=Nj(re,an,sn(xn))}catch(validation){if(!an)an=cp(Z,officeLocale.askForEffects(re,xn?.question,officeLocale.language()==="fr"))}'],
  ['const r=new Set;for(const a of t.actions){const l=wy(a);',
    'const available=new Set(n),claim=key=>{if(!available.has(key))return false;n.delete(key);return true};const r=new Set;for(const a of t.actions){const l=wy(a);'],
  ['&&n.delete(`action:${h.index}`)', '&&claim(`action:${h.index}`)'],
  ['&&n.delete(h.kind)', '&&claim(h.kind)'],
  ['Jt&&(l0(Z.game,tt,Jt.proposal,', 'Jt&&!Jt.proposal.recordOnly&&(l0(Z.game,tt,Jt.proposal,'],
  ['detail:`Signed in ${ie(f)}. The law register contains the original draft and the complete enacted terms.`',
    'detail:s.recordOnly?"The wording enters the law register. This signature applies no simulation effects.":`Signed in ${ie(f)}. The law register contains the original draft and the complete enacted terms.`'],
  ['const s0=3e3;', 'const s0=Infinity;'],
  ['const BO="/__commonwealth/",wv=3e3;', 'const BO="/__commonwealth/";'],
  ['if(!re.trim()||re.length>wv){te.value="Write a law under 3,000 characters for the clerk to read.";return}', 'if(!re.trim())return;'],
  ['Se(Jt.length<=wv?Jt:tt.title)', 'Se(Jt)'],
  ['tt=re.draft.slice(0,wv)', 'tt=re.draft'],
  ['maxlength:"3000",placeholder:A(g)', 'placeholder:A(g)'],
  ['if(!Array.isArray(o)||o.length>40)throw new Error("Review up to 40 clauses in one draft.");', 'if(!Array.isArray(o))throw new Error("Invalid draft clauses.");'],
  ['if(!Array.isArray(t.actions)||t.actions.length>20)throw new Error("A law may describe up to 20 measures.");', 'if(!Array.isArray(t.actions))throw new Error("Invalid draft actions.");'],
  ['ke.value&&A(l)?(C(),R("div",hle', 'ke.value&&A(c)?.proposal?.recordOnly?(C(),R("blockquote",{key:"written-law",translate:"no"},I(A(a)),1)):G("",!0),ke.value&&A(l)?(C(),R("div",hle'],
  ['R("blockquote",lie,I(e.law.original),1)', 'R("blockquote",{...lie,translate:"no"},I(e.law.original),1)'],
  // Filing the exact wording uses the same preview, signature, register and save path.
  ['function ST(e,t,o=e.model.tick){const n=',
    'function ST(e,t,o=e.model.tick){if(officeLocale.isWrittenLaw(t))return {...t,title:lp(t.title,100,"The law’s title")};const n='],
  ['function IT(e,t,o=e.model.tick,n){const r=',
    'function IT(e,t,o=e.model.tick,n){if(t.recordOnly)return ["The wording enters the law register. This signature applies no simulation effects."];const r='],
  ['j2(e,i,r,s);const d=s.actions.length?',
    'if(!s.recordOnly)j2(e,i,r,s);const d=s.actions.length?'],
  ['function Ste(e,t){for(let n=',
    'function Ste(e,t){if(e.proposal?.recordOnly)return;for(let n='],
  ['w("button",{class:"poc-ink-button",type:"submit",disabled:!st.value',
    'w("button",{class:"poc-link-button",type:"button",disabled:!A(a).trim()||!!A(h)||A(n).ended,onClick:()=>A(o).prepareDraft(officeLocale.writtenLaw(A(a)),A(l),A(a))},"Review wording only",8,dle),w("button",{class:"poc-ink-button",type:"submit",disabled:!st.value'],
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
  ['let s=Bt(e).replace(Bt(a0(o)),"");if(/^[[{]/u.test(s))return;const a=up(s);',
    'let s=Bt(officeDraftWording.fiscalWording(e)).replace(Bt(a0(o)),"");if(/^[[{]/u.test(s))return;const a=up(s);'],
  ['function i6(e,t,o){var u,p,f,h;const n=Bt(t);',
    'function i6(e,t,o){var u,p,f,h;const n=Bt(officeDraftWording.fiscalWording(t));'],
  ['m.status==="pending"&&up(Bt(m.source)).some(g=>g.reversion)',
    'm.status==="pending"&&up(Bt(officeDraftWording.fiscalWording(m.source))).some(g=>g.reversion)'],
  ['function O1(e,t,o){const n=Bt(t),r=o.filter(h=>h.type==="conditionalTax");',
    'function O1(e,t,o){const n=Bt(officeDraftWording.conditionalTaxWording(t,o)),r=o.filter(h=>h.type==="conditionalTax");'],
];
for (const [from, to] of renderHooks) bundle = replaceOnce(bundle, from, to);

// Hash the entry and locale modules together so a rebuild cannot mix locales
// or render hooks from two releases. .js uses Nginx's default module MIME type.
const revision = createHash('sha256');
revision.update(bundle);
for (const { name, content } of modules) revision.update(name).update(content);
const version = revision.digest('hex').slice(0, 12);
bundle = `import * as officeLocale from "../i18n/${version}/runtime.js";\nimport * as officeDraftWording from "../i18n/${version}/draft-wording.js";\n${bundle}`;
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
