/* The editor's Help > Tutorial page, made from the README: the part of it
between <!-- tutorial:start --> and <!-- tutorial:end --> (the comments can
say more after their names), turned into a page of its own. The README is
the one place the tutorial is written: the Node version's server makes the
page from it when it's asked for, and tools/build-static.mjs writes it into
the web version. test/tutorial.test.js checks its links and pictures.

Only the Markdown the README uses is understood: headings, paragraphs,
lists (numbered or not, one inside another), block quotes, fenced code,
tables, and **bold**, *italic*, `code`, links and pictures in a line.
HTML comments are left out, and so are the "Picture to come" notes that
stand in for pictures not taken yet. What's between <!-- readme-only -->
and <!-- /readme-only --> is left out too, and what's in a
<!-- tutorial-only ... --> comment (hidden in the README) is put in. A link to a part of the README that
isn't in the tutorial goes to the README on GitHub. */

export const REPO_URL = "https://github.com/CrazyRobMiles/thingmaker_web";
const START = /<!--\s*tutorial:start\b/;
const END = /<!--\s*tutorial:end\b/;

/** The README's tutorial part, as Markdown, as the page has it. */
export function tutorialMarkdown(readme) {
  const start = readme.search(START);
  const end = readme.search(END);
  if (start < 0 || end < start) throw new Error("the README has no <!-- tutorial:start --> ... <!-- tutorial:end -->");
  return readme.slice(readme.indexOf("-->", start) + 3, end)
    .replace(/<!--\s*readme-only\s*-->[\s\S]*?<!--\s*\/readme-only\s*-->/g, "")
    .replace(/<!--\s*tutorial-only\b([\s\S]*?)-->/g, "$1");
}

/** A heading's anchor, as GitHub makes it. */
export function slug(text) {
  return text.toLowerCase().replace(/<[^>]*>/g, "").replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");
}

/** Every heading's anchor in some Markdown. */
export function anchors(markdown) {
  const out = new Set();
  let fenced = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    const m = !fenced && /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (m) out.add(slug(plain(m[1])));
  }
  return out;
}

/** The links and pictures in some Markdown: [{image, target}]. */
export function references(markdown) {
  const out = [];
  for (const m of withoutComments(markdown).matchAll(/(!?)\[[^\]]*\]\(([^)\s]+)\)/g)) out.push({ image: m[1] === "!", target: m[2] });
  return out;
}

const escape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const plain = (s) => s.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*`]/g, "");
const withoutComments = (s) => s.replace(/<!--[\s\S]*?-->/g, "");

/** One line's Markdown as HTML. `link(target, image)` gives a link's or picture's address. */
function inline(text, link) {
  const codes = [];
  let s = escape(text).replace(/`([^`]+)`/g, (_, c) => `\u0000${codes.push(`<code>${c}</code>`) - 1}\u0000`);
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => `<img src="${escape(link(src, true))}" alt="${alt}">`);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, href) => {
    const to = link(href, false);
    const away = /^https?:/.test(to) ? ` target="_blank" rel="noopener"` : "";
    return `<a href="${escape(to)}"${away}>${t}</a>`;
  });
  s = s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*\w])\*(?!\s)(.+?)\*(?!\w)/g, "$1<em>$2</em>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[Number(i)]);
}

const LIST_ITEM = /^(\s*)([-*+]|\d+\.)\s+(.*)$/;
const indentOf = (line) => /^\s*/.exec(line)[0].length;

/** Markdown blocks as HTML. */
function blocks(lines, link) {
  const html = [];
  let i = 0;
  const isBlank = (l) => l.trim() === "";
  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) { i++; continue; }
    let m;
    if ((m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line))) {
      const level = m[1].length;
      html.push(`<h${level} id="${slug(plain(m[2]))}">${inline(m[2], link)}</h${level}>`);
      i++;
    } else if (/^\s*```/.test(line)) {
      const body = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) body.push(lines[i]);
      i++;
      html.push(`<pre><code>${escape(body.join("\n"))}</code></pre>`);
    } else if (/^\s*>/.test(line)) {
      const body = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) body.push(lines[i].replace(/^\s*>\s?/, ""));
      if (!/^\s*🖼️?\s*\*Picture to come/u.test(body.join(" "))) html.push(`<blockquote>${blocks(body, link)}</blockquote>`);
    } else if (/^\s*\|/.test(line)) {
      const rows = [];
      for (; i < lines.length && /^\s*\|/.test(lines[i]); i++) rows.push(lines[i].trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
      const [head, , ...body] = rows;
      html.push(`<table><thead><tr>${head.map((c) => `<th>${inline(c, link)}</th>`).join("")}</tr></thead><tbody>` +
        body.map((r) => `<tr>${r.map((c) => `<td>${inline(c, link)}</td>`).join("")}</tr>`).join("") + "</tbody></table>");
    } else if (LIST_ITEM.test(line)) {
      const start = i;
      const base = indentOf(line);
      // The list runs on through its items' lines and anything indented under them, blank lines and all.
      for (i++; i < lines.length; i++) {
        if (isBlank(lines[i])) {
          let j = i;
          while (j < lines.length && isBlank(lines[j])) j++;
          if (j < lines.length && (indentOf(lines[j]) > base || (indentOf(lines[j]) === base && LIST_ITEM.test(lines[j])))) { i = j - 1; continue; }
          break;
        }
        if (indentOf(lines[i]) < base || (indentOf(lines[i]) === base && !LIST_ITEM.test(lines[i]))) break;
      }
      html.push(list(lines.slice(start, i), base, link));
    } else {
      const body = [];
      for (; i < lines.length && !isBlank(lines[i]) && !/^(#{1,6}\s|\s*```|\s*>|\s*\|)/.test(lines[i]) && !LIST_ITEM.test(lines[i]); i++) {
        body.push(lines[i].trim());
      }
      if (!body.length) { body.push(lines[i].trim()); i++; }
      html.push(`<p>${inline(body.join(" "), link)}</p>`);
    }
  }
  return html.join("\n");
}

/** A list's lines (its items at indent `base`) as HTML. */
function list(lines, base, link) {
  const ordered = /^\d+\./.test(LIST_ITEM.exec(lines[0])[2]);
  const items = [];
  for (const line of lines) {
    const m = LIST_ITEM.exec(line);
    if (m && m[1].length === base) items.push([m[3]]);
    else items[items.length - 1].push(line);
  }
  const html = items.map(([first, ...rest]) => {
    // Lines carried on from the item's own, then whatever's indented under it.
    const own = [first];
    let k = 0;
    while (k < rest.length && rest[k].trim() !== "" && !LIST_ITEM.test(rest[k])) own.push(rest[k++].trim());
    const under = rest.slice(k);
    const inner = under.length ? blocks(dedent(under), link) : "";
    return `<li>${inline(own.join(" "), link)}${inner ? `\n${inner}` : ""}</li>`;
  });
  return `<${ordered ? "ol" : "ul"}>\n${html.join("\n")}\n</${ordered ? "ol" : "ul"}>`;
}

function dedent(lines) {
  const by = Math.min(...lines.filter((l) => l.trim()).map(indentOf));
  return lines.map((l) => l.slice(Math.min(by, indentOf(l))));
}

/** The tutorial page, from the README's text. {version} goes in its title. */
export function tutorialPage(readme, { version = "" } = {}) {
  const markdown = tutorialMarkdown(readme);
  const here = anchors(markdown);
  const link = (target, image) => {
    if (image) return target.replace(/^\//, "");
    if (target.startsWith("#")) return here.has(target.slice(1)) ? target : `${REPO_URL}${target}`;
    if (/^[a-z]+:/i.test(target)) return target;
    return `${REPO_URL}/blob/main/${target.replace(/^\//, "")}`;
  };
  const body = blocks(withoutComments(markdown).split(/\r?\n/), link);
  const contents = [...body.matchAll(/<h2 id="([^"]+)">(.*?)<\/h2>/g)]
    .map(([, id, text]) => `<li><a href="#${id}">${text.replace(/<[^>]*>/g, "")}</a></li>`).join("\n");
  const title = `thingmaker${version ? ` ${version}` : ""}: tutorial`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<link rel="icon" href="favicon.svg">
<style>
:root { --bg: #f4f5f7; --panel: #fff; --text: #1f2430; --muted: #5d6577; --accent: #2f6fd6; --line: #d9dde5; }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 16px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif; }
header { background: var(--panel); border-bottom: 1px solid var(--line); padding: 14px 24px; }
header h1 { margin: 0; font-size: 20px; }
header p { margin: 2px 0 0; color: var(--muted); font-size: 14px; }
.wrap { display: flex; gap: 28px; max-width: 1180px; margin: 0 auto; padding: 24px; align-items: flex-start; }
nav { position: sticky; top: 16px; flex: 0 0 230px; background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 12px 16px; font-size: 14px; }
nav h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); margin: 0 0 6px; }
nav ol { margin: 0; padding-left: 18px; }
nav li { margin: 4px 0; }
main { flex: 1; min-width: 0; background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 8px 32px 32px; }
main h2 { margin-top: 36px; padding-top: 12px; border-top: 1px solid var(--line); font-size: 24px; }
main h2:first-child { border-top: none; margin-top: 16px; }
main h3 { margin-top: 26px; font-size: 18px; }
a { color: var(--accent); }
img { display: block; max-width: 100%; height: auto; margin: 12px 0; border: 1px solid var(--line); border-radius: 6px; }
code { background: #eef0f4; border-radius: 4px; padding: 1px 4px; font-size: 90%; }
pre { background: #eef0f4; border-radius: 6px; padding: 10px 14px; overflow-x: auto; }
pre code { background: none; padding: 0; }
blockquote { margin: 12px 0; padding: 4px 16px; border-left: 4px solid var(--line); color: var(--muted); }
table { border-collapse: collapse; margin: 12px 0; }
th, td { border: 1px solid var(--line); padding: 4px 10px; text-align: left; vertical-align: top; }
li { margin: 3px 0; }
@media (max-width: 800px) { .wrap { display: block; } nav { position: static; margin-bottom: 16px; } }
</style>
</head>
<body>
<header><h1>${escape(title)}</h1><p>From a small box to a picture to a hinged cyberdeck. There's more in the <a href="${REPO_URL}#readme" target="_blank" rel="noopener">README on GitHub</a>.</p></header>
<div class="wrap">
<nav><h2>Contents</h2><ol>
${contents}
</ol></nav>
<main>
${body}
</main>
</div>
</body>
</html>
`;
}
