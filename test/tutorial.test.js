// Help > Tutorial (lib/tutorial.js): the README's tutorial part, made into a
// page. Changing the README changes the page; these check it still works.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { anchors, references, slug, tutorialMarkdown, tutorialPage } from "../lib/tutorial.js";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const README = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");

test("the README has a tutorial part, and the page is made from it", () => {
  const page = tutorialPage(README, { version: "9.9" });
  assert.match(page, /<title>thingmaker 9\.9: tutorial<\/title>/);
  assert.match(page, /<h2 id="start-here-thingmaker-in-your-browser">/);
  assert.match(page, /<h2 id="your-first-thing-a-small-box">/);
  assert.doesNotMatch(page, /<h2 id="your-thingmaker-folder">/, "it stops at tutorial:end");
  assert.doesNotMatch(page, /Picture to come|<!--/);
});

test("every link in the tutorial goes to a heading in it or in the README", () => {
  const inReadme = anchors(README);
  for (const { image, target } of references(tutorialMarkdown(README))) {
    if (!image && target.startsWith("#")) assert.ok(inReadme.has(target.slice(1)), `no heading for ${target}`);
  }
});

test("every picture in the tutorial is in docs/images", () => {
  for (const { image, target } of references(tutorialMarkdown(README))) {
    if (!image || /^https?:/.test(target)) continue;
    assert.ok(fs.existsSync(path.join(ROOT, target.replace(/^\//, ""))), `${target} is missing`);
  }
});

test("headings get GitHub's anchors", () => {
  assert.equal(slug("Building: the files, filaments and colours"), "building-the-files-filaments-and-colours");
  assert.equal(slug("A cyberdeck: two cases and a hinge"), "a-cyberdeck-two-cases-and-a-hinge");
});

test("the Markdown the README uses", () => {
  const readme = [
    "<!-- tutorial:start -->",
    "## One",
    "Some **bold**, *italic* and `code <x>`,",
    "carried on. A [link](#one), [away](#elsewhere) and ![pic](/docs/images/a.png).",
    "",
    "1. First, with",
    "   more of it.",
    "   - inner a;",
    "   - inner b.",
    "2. Second.",
    "",
    "> 🖼️ *Picture to come: something.*",
    "<!-- ![hidden](docs/images/b.png) -->",
    "",
    "<!-- readme-only -->",
    "Only in the README.",
    "<!-- /readme-only -->",
    "<!-- tutorial-only",
    "Only in the page.",
    "-->",
    "",
    "| A | B |",
    "| --- | --- |",
    "| 1 | 2 |",
    "<!-- tutorial:end -->",
  ].join("\n");
  const page = tutorialPage(readme);
  assert.match(page, /<p>Some <strong>bold<\/strong>, <em>italic<\/em> and <code>code &lt;x&gt;<\/code>, carried on\./);
  assert.match(page, /<a href="#one">link<\/a>/);
  assert.match(page, /<a href="https:\/\/github\.com\/[^"]+#elsewhere" target="_blank" rel="noopener">away<\/a>/);
  assert.match(page, /<img src="docs\/images\/a\.png" alt="pic">/);
  assert.match(page, /<ol>\n<li>First, with more of it\.\n<ul>\n<li>inner a;<\/li>\n<li>inner b\.<\/li>\n<\/ul><\/li>\n<li>Second\.<\/li>\n<\/ol>/);
  assert.doesNotMatch(page, /Picture to come|hidden|Only in the README/);
  assert.match(page, /<p>Only in the page\.<\/p>/);
  assert.match(page, /<th>A<\/th><th>B<\/th><\/tr><\/thead><tbody><tr><td>1<\/td><td>2<\/td>/);
});
