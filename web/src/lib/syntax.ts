// @ts-nocheck -- ported unchanged from the original page; covered by the checks in the browser.
/* ---------- syntax colours (VS Code Dark+) ----------
   A small line-by-line tokenizer, enough for reading diffs: comments, strings, numbers,
   keywords, function calls, types, JSON/YAML keys, CSS properties, HTML/Vue tags and attributes.
   What is still open at the end of a line (a block comment, a multi-line string, a tag spanning
   several lines, the <script>/<style> part of a .vue file) is kept in a small state object, one
   per side of the diff. Each hunk starts fresh, with a guess for JSDoc lines cut off at the top. */
export type HlState = Record<string, any>
export interface Painter { start(lines?: string[]): HlState | null; line(t: string, st: HlState | null): string }
export interface Hunk { header: string; oldN: number; newN: number; lines: [string, string][] }

export const escHtml = (s: string) => s.replace(/[&<>"]/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;'} as Record<string, string>)[c]);
const SYNTAX = ((): ((path: string) => Painter | null) => {
  const W = s => new Set(s.split(/\s+/).filter(Boolean));
  const CTRL = W('if else for while do switch case default break continue return throw try catch finally await yield goto elif except raise when match loop guard then fi esac done unless until rescue ensure import export from as');
  const cLike = (kw, extra = {}) => ({line:['//'], block:['/*', '*/'], quotes:'"\'', types:true, kw:W(kw), consts:W('true false null nil nullptr NULL this self super'), ...extra});
  const L: Record<string, any> = {
    js:{line:['//'], block:['/*', '*/'], quotes:'"\'', multi:'`', regex:true, vars:true, types:true,
        kw:W('var let const function class extends new delete typeof instanceof in of void import export from as async get set static enum interface type implements private public protected readonly declare namespace module keyof infer abstract satisfies is debugger with'),
        consts:W('true false null undefined NaN Infinity this super')},
    json:{json:true, line:['//'], block:['/*', '*/'], quotes:'"', consts:W('true false null')},
    css:{css:true, line:[], block:['/*', '*/'], quotes:'"\''},
    scss:{css:true, line:['//'], block:['/*', '*/'], quotes:'"\''},
    py:{line:['#'], quotes:'"\'', triple:true, deco:true, types:true,
        kw:W('def class lambda import from as with pass global nonlocal assert del in is not and or async print'), consts:W('True False None self cls')},
    sh:{line:['#'], quotes:'"\'', dollar:true, kw:W('in function local export declare readonly unset source alias echo cd exit set'), consts:W('true false')},
    yaml:{line:['#'], quotes:'"\'', yaml:true, consts:W('true false null yes no on off')},
    toml:{line:['#'], quotes:'"\'', toml:true, consts:W('true false')},
    go:cLike('package import func var const type struct interface map chan go defer select range fallthrough'),
    java:cLike('class interface enum extends implements new public private protected static final abstract native synchronized transient volatile import package void instanceof throws var record sealed permits using namespace readonly override virtual async event delegate'),
    c:cLike('auto char const double enum extern float inline int long register short signed sizeof static struct typedef union unsigned void volatile class namespace template typename public private protected virtual override using new delete operator friend bool include define ifdef ifndef endif pragma'),
    rs:cLike('fn let mut pub use mod struct enum impl trait where as crate move ref dyn unsafe extern type const static in async'),
    kt:cLike('fun val var class object interface data sealed open override private public internal protected companion import package is in as by init typealias suspend'),
    swift:cLike('func let var class struct enum protocol extension import init deinit static public private internal fileprivate open in as is inout where some any override mutating'),
    php:cLike('function class public private protected static new echo namespace use extends implements array fn require include', {line:['//', '#'], dollar:true}),
    rb:{line:['#'], quotes:'"\'', types:true, kw:W('def class module end do begin yield require attr_accessor include extend lambda proc in and or not'), consts:W('true false nil self')},
    sql:{line:['--'], block:['/*', '*/'], quotes:'\'"', nocase:true,
         kw:W('select from where and or not insert into values update set delete create table alter drop index view join left right inner outer on as group by order having limit offset union all distinct case when then else end is null like in exists primary key foreign references default begin commit rollback with returning asc desc')},
    md:{md:true}, markup:{markup:true}, vue:{vue:true},
  };
  const EXT: Record<string, string> = {js:'js', jsx:'js', mjs:'js', cjs:'js', ts:'js', tsx:'js', mts:'js', cts:'js', json:'json', jsonc:'json', json5:'json',
    css:'css', scss:'scss', less:'scss', sass:'scss', styl:'scss', py:'py', sh:'sh', bash:'sh', zsh:'sh', env:'sh', yml:'yaml', yaml:'yaml', toml:'toml', ini:'toml',
    md:'md', markdown:'md', go:'go', java:'java', cs:'java', c:'c', h:'c', cc:'c', cpp:'c', hpp:'c', m:'c', rs:'rs', kt:'kt', kts:'kt',
    swift:'swift', php:'php', rb:'rb', sql:'sql', html:'vue', htm:'vue', xml:'markup', svg:'markup', vue:'vue', svelte:'vue'};
  const NAMES: Record<string, string> = {dockerfile:'sh', makefile:'sh', '.gitignore':'sh', '.npmrc':'sh', '.editorconfig':'toml', '.env':'sh'};
  const ID = /[\p{L}_$][\p{L}\p{N}_$]*/uy, NUM = /(?:0[xX][\da-fA-F_]+|0[bB][01_]+|(?:\d[\d_]*(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?)[a-zA-Z%]*/y;
  const span = (cls, s) => cls ? `<span class="hl-${cls}">${escHtml(s)}</span>` : escHtml(s);
  const nextChar = (t, j) => { while (t[j] === ' ' || t[j] === '\t') j++; return t[j] || ''; };

  // HTML / XML / Vue template: comments, tags, attributes and their values. st.tag: inside <tag ...>.
  function markup(t, st) {
    let h = '', i = 0;
    if (st.open) { const e = t.indexOf(st.open.end); if (e < 0) return span('com', t); h += span('com', t.slice(0, e + 3)); i = e + 3; st.open = null; }
    while (i < t.length) {
      if (st.tag) {
        const c = t[i];
        if (c === '>' || t.startsWith('/>', i)) { const s = c === '>' ? '>' : '/>'; h += span('punc', s); i += s.length; st.tag = false; continue; }
        if (c === '"' || c === "'") { let j = t.indexOf(c, i + 1); j = j < 0 ? t.length : j + 1; h += span('str', t.slice(i, j)); i = j; continue; }
        const m = /[^\s=>"'/]+/y; m.lastIndex = i; const a = m.exec(t);
        if (a) { h += span('attr', a[0]); i += a[0].length; continue; }
        h += escHtml(c); i++; continue;
      }
      if (t.startsWith('<!--', i)) { const e = t.indexOf('-->', i + 4); if (e < 0) { st.open = {end:'-->'}; return h + span('com', t.slice(i)); } h += span('com', t.slice(i, e + 3)); i = e + 3; continue; }
      const tag = /<\/?([A-Za-z][\w:.-]*)/y; tag.lastIndex = i; const m = tag.exec(t);
      if (m) { h += span('punc', m[0].slice(0, m[0].length - m[1].length)) + span('tag', m[1]); i += m[0].length; st.tag = true; continue; }
      const text = /[^<]+/y; text.lastIndex = i; const x = text.exec(t);
      if (x) { h += escHtml(x[0]); i += x[0].length; } else { h += escHtml(t[i]); i++; }
    }
    return h;
  }
  function markdown(t, st) {
    if (/^\s*(```|~~~)/.test(t)) { st.fence = !st.fence; return span('punc', t); }
    if (st.fence) return span('str', t);
    if (/^\s{0,3}#{1,6}\s/.test(t)) return span('h', t);
    let h = '', rest = t;
    const lead = /^(\s*(?:[-*+]|\d+[.)]|>)\s+)/.exec(rest);
    if (lead) { h += span('ctl', lead[1]); rest = rest.slice(lead[1].length); }
    return h + escHtml(rest).replace(/`[^`]+`/g, s => `<span class="hl-str">${s}</span>`)
      .replace(/\*\*[^*]+\*\*/g, s => `<span class="hl-b">${s}</span>`)
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (s, a, b) => `[<span class="hl-var">${a}</span>](<span class="hl-str">${b}</span>)`);
  }
  // Everything else: one pass over the line with the language's comment / string rules.
  function code(t, st, lang) {
    let h = '', i = 0, prev = '';
    const n = t.length;
    if (st.open) {
      const e = t.indexOf(st.open.end);
      if (e < 0) return span(st.open.cls, t);
      h += span(st.open.cls, t.slice(0, e + st.open.end.length)); i = e + st.open.end.length; st.open = null; prev = 'v';
    } else if (lang.block?.[0] === '/*' && /^\s*\*(?:\s|\/|$)/.test(t)) {
      // A " * ..." line of a doc comment whose opening /** is above this hunk.
      const e = t.indexOf('*/');
      if (e < 0) return span('com', t);
      h += span('com', t.slice(0, e + 2)); i = e + 2;
    }
    // CSS: inside a rule's braces, "prop: value;" colours the property and the value. Text before
    // a "{" on the line, or a line ending in "," (selector list), is a selector. st.depth counts braces.
    const selAhead = from => t.slice(from).includes('{') || /,\s*$/.test(t);
    let decl = lang.css && (st.depth || 0) > 0 && !selAhead(0);
    let afterColon = false;
    while (i < n) {
      const c = t[i];
      if (c === ' ' || c === '\t') { let j = i; while (t[j] === ' ' || t[j] === '\t') j++; h += t.slice(i, j); i = j; continue; }
      if (lang.line?.some(m => t.startsWith(m, i)) && !(c === '#' && lang.dollar && i > 0 && !/\s/.test(t[i - 1]))) { h += span('com', t.slice(i)); break; }
      if (lang.block && t.startsWith(lang.block[0], i)) {
        const e = t.indexOf(lang.block[1], i + 2);
        if (e < 0) { st.open = {end:lang.block[1], cls:'com'}; h += span('com', t.slice(i)); break; }
        h += span('com', t.slice(i, e + 2)); i = e + 2; continue;
      }
      if (lang.triple && (t.startsWith('"""', i) || t.startsWith("'''", i))) {
        const q = t.slice(i, i + 3), e = t.indexOf(q, i + 3);
        if (e < 0) { st.open = {end:q, cls:'str'}; h += span('str', t.slice(i)); break; }
        h += span('str', t.slice(i, e + 3)); i = e + 3; prev = 'v'; continue;
      }
      if (lang.quotes?.includes(c) || lang.multi === c) {
        let j = i + 1;
        while (j < n && t[j] !== c) j += t[j] === '\\' ? 2 : 1;
        if (j >= n && lang.multi === c) { st.open = {end:c, cls:'str'}; h += span('str', t.slice(i)); break; }
        const end = Math.min(j + 1, n);
        const key = (lang.json || lang.yaml) && nextChar(t, end) === ':';
        h += span(key ? 'key' : 'str', t.slice(i, end)); i = end; prev = 'v'; continue;
      }
      if (lang.regex && c === '/' && prev !== 'v') {
        let j = i + 1, inClass = false;
        while (j < n) { const d = t[j]; if (d === '\\') { j += 2; continue; } if (d === '[') inClass = true; else if (d === ']') inClass = false; else if (d === '/' && !inClass) break; j++; }
        if (j < n && j > i + 1) { j++; while (/[a-z]/.test(t[j] || '')) j++; h += span('re', t.slice(i, j)); i = j; prev = 'v'; continue; }
      }
      if (lang.dollar && c === '$') {
        const m = /\$(?:\{[^}]*\}|[\w@#?*!$-]+)/y; m.lastIndex = i; const v = m.exec(t);
        if (v) { h += span('var', v[0]); i += v[0].length; prev = 'v'; continue; }
      }
      if (lang.css) {
        if (c === '#' && !decl) { const m = /#[\w-]+/y; m.lastIndex = i; const v = m.exec(t); if (v) { h += span('sel', v[0]); i += v[0].length; continue; } }
        if (c === '#' && decl) { const m = /#[\da-fA-F]{3,8}\b/y; m.lastIndex = i; const v = m.exec(t); if (v) { h += span('str', v[0]); i += v[0].length; continue; } }
        if (c === '@') { const m = /@[\w-]+/y; m.lastIndex = i; const v = m.exec(t); h += span('ctl', v[0]); i += v[0].length; continue; }
        if (c === '.' && !decl && /[\w-]/.test(t[i + 1] || '')) { const m = /\.[\w-]+/y; m.lastIndex = i; const v = m.exec(t); h += span('sel', v[0]); i += v[0].length; continue; }
        if (c === ':' && decl && !afterColon) { afterColon = true; h += ':'; i++; continue; }
        if (c === '!' && t.startsWith('!important', i)) { h += span('kw', '!important'); i += 10; continue; }
        if (c === '{') { st.depth = (st.depth || 0) + 1; decl = true; afterColon = false; h += '{'; i++; continue; }
        if (c === '}') { st.depth = Math.max(0, (st.depth || 0) - 1); decl = st.depth > 0 && !selAhead(i + 1); afterColon = false; h += '}'; i++; continue; }
        if (c === ';') { afterColon = false; h += ';'; i++; continue; }
      }
      if (/\d/.test(c) || (c === '.' && /\d/.test(t[i + 1] || ''))) {
        NUM.lastIndex = i; const m = NUM.exec(t);
        if (m) { h += span('num', m[0]); i += m[0].length; prev = 'v'; continue; }
      }
      let word = '';
      if (lang.css) { const r = /-?[A-Za-z_][\w-]*/y; r.lastIndex = i; word = r.exec(t)?.[0] || ''; }
      else { ID.lastIndex = i; word = ID.exec(t)?.[0] || ''; }
      if (word) {
        const w = lang.nocase ? word.toLowerCase() : word;
        const after = nextChar(t, i + word.length);
        let cls = '';
        if (lang.css) cls = !decl ? (/^[a-z]+$/.test(word) ? 'tag' : 'sel') : !afterColon ? 'key' : after === '(' ? 'fn' : 'str';
        else if ((lang.yaml && after === ':' && /^\s*(?:-\s+)?$/.test(t.slice(0, i))) || (lang.toml && after === '=' && /^\s*$/.test(t.slice(0, i)))) cls = 'key';
        else if (lang.kw && CTRL.has(w)) cls = 'ctl';
        else if (lang.kw?.has(w)) cls = 'kw';
        else if (lang.consts?.has(w)) cls = 'kw';
        else if (lang.deco && t[i - 1] === '@') cls = 'fn';
        else if (after === '(' && !lang.json && !lang.yaml) cls = 'fn';
        else if (lang.types && /^[A-Z][a-z0-9]/.test(word)) cls = 'type';
        else if (lang.vars) cls = 'var';
        h += span(cls, word); i += word.length;
        prev = cls === 'ctl' || cls === 'kw' && !lang.consts?.has(w) ? 'k' : 'v';
        continue;
      }
      h += escHtml(c); i++;
      prev = /[)\]}]/.test(c) ? 'v' : 'o';
    }
    return h;
  }
  // Which part of an .html / .vue file a hunk starts in. The first <script>/<style> tag in the
  // hunk decides: a closing tag means the hunk started inside that block, an opening tag means
  // it started in markup. With neither, the hunk sits wholly in one part: guess from its lines.
  const EMBED_TAG = /^\s*<(\/?)(script|style)\b/i;
  const CSS_LINE = /^\s*(?:@[\w-]+|[.#:*\[>a-zA-Z][^;=`'"(]*\{|[^;=`'"]*\{[\w-]+:[^;{}]+(?:;[\w-]+:[^;{}]+)*;?\}\s*$|[a-z-]+\s*:\s*[^;=(){}]+;\s*$)/;
  const JS_LINE = /\b(?:const|let|var|function|return|if|else|for|while|await|async|new|this|typeof|import|export)\b|=>|^\s*\/\/|[;)]\s*$/;
  function embedStart(lines) {
    for (const t of lines) {
      const m = EMBED_TAG.exec(t);
      if (m) return m[1] ? (m[2].toLowerCase() === 'script' ? 'js' : 'scss') : 'markup';
    }
    let mk = 0, css = 0, js = 0;
    for (const t of lines) {
      if (!t.trim()) continue;
      if (/^\s*<[A-Za-z!\/]/.test(t)) mk++;
      else if (CSS_LINE.test(t)) css++;
      else if (JS_LINE.test(t)) js++;
    }
    return mk >= css && mk >= js ? 'markup' : css > js ? 'scss' : 'js';
  }
  // .html / .vue / .svelte: markup outside, <script> is JS, <style> is CSS. Without a hint at
  // the top of a hunk, a line starting with "<" is markup, anything else is taken as script.
  function vue(t, st) {
    const open = /^\s*<(script|style)\b/.exec(t), close = /^\s*<\/(script|style)>/.test(t);
    if (open || close) { const h = markup(t, st); st.tag = false; st.sub = close || new RegExp('</' + open[1] + '>').test(t) ? 'markup' : open[1] === 'script' ? 'js' : 'scss'; return h; }
    if (/^\s*<\/?template\b/.test(t)) { st.sub = 'markup'; return markup(t, st); }
    const sub = st.sub || (st.tag || /^\s*</.test(t) ? 'markup' : 'js');
    return sub === 'markup' ? markup(t, st) : code(t, st, L[sub]);
  }
  return path => {
    const name = (path || '').split('/').at(-1).toLowerCase();
    const key = NAMES[name] || EXT[name.includes('.') ? name.split('.').at(-1) : ''] || (name.startsWith('.env') ? 'sh' : '');
    const lang = L[key];
    if (!lang) return null;
    const fn = lang.md ? markdown : lang.markup ? markup : lang.vue ? vue : (t, st) => code(t, st, lang);
    // start(lines): fresh state for a hunk; `lines` (that side's text) lets embedded-language
    // files work out whether the hunk begins inside <script> or <style>.
    // Very long lines (minified files) are shown as plain text.
    return {start:(lines?: string[]) => lang.vue && lines ? {sub:embedStart(lines)} : {},
            line:(t, st) => t.length > 2000 ? escHtml(t) : fn(t, st)};
  };
})();
// Highlighter for one diff, or plain escaping when the language is unknown / the diff is huge.
export function painter(path: string, lines: number): Painter {
  const H = lines > 30000 ? null : SYNTAX(path);
  return {start:(lines?: string[]) => H ? H.start(lines) : null, line:(t: string, st: HlState | null) => H ? H.line(t, st) : escHtml(t)};
}
// Highlighter states for a hunk's old and new side, each seeded from that side's own lines.
export function sideStates(h: Hunk, P: Painter): [HlState | null, HlState | null] {
  return [P.start(h.lines.filter(l => l[0] !== '+').map(l => l[1])),
          P.start(h.lines.filter(l => l[0] !== '-').map(l => l[1]))];
}
