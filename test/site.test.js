'use strict';
// 說明網站（docs/）的一致性檢查：四種語言同步、FAQ 與 JSON-LD 逐字一致、版本號、內部連結。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const DOCS = path.join(__dirname, '..', 'docs');
const BASE = 'https://ivantw829.github.io/claude-queue/';
const GUIDES = ['index.html', 'en/index.html', 'ja/index.html', 'zh-CN/index.html'];
const CHANGELOGS = ['changelog/index.html', 'en/changelog/index.html', 'ja/changelog/index.html', 'zh-CN/changelog/index.html'];
const PAGES = [...GUIDES, ...CHANGELOGS, '404.html'];
const read = (rel) => fs.readFileSync(path.join(DOCS, rel), 'utf8');
const { version } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));

const plain = (html) =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
const jsonLd = (html) =>
  [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap((m) => JSON.parse(m[1])['@graph'] || []);
const ids = (html) => [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);

test('the FAQ in the structured data matches the visible FAQ word for word', () => {
  for (const page of GUIDES) {
    const html = read(page);
    const visible = [...html.matchAll(/<summary>([\s\S]*?)<\/summary>\s*<div class="faq-body">([\s\S]*?)<\/div>/g)].map((m) => [plain(m[1]), plain(m[2])]);
    const faq = jsonLd(html).find((x) => x['@type'] === 'FAQPage');
    assert.ok(visible.length > 0, page);
    assert.deepEqual(faq.mainEntity.map((q) => [q.name, q.acceptedAnswer.text]), visible, page);
  }
});

test('every version number on the site is the manifest version', () => {
  for (const page of [...GUIDES, ...CHANGELOGS]) {
    const html = read(page);
    const tags = [...html.matchAll(/class="version-tag">v([\d.]+)</g)].map((m) => m[1]);
    assert.ok(tags.length > 0, `${page}: no version tag`);
    for (const v of tags) assert.equal(v, version, page);
    for (const x of jsonLd(html)) if (x.softwareVersion) assert.equal(x.softwareVersion, version, page);
  }
});

test('the languages have the same sections, navigation and number of items', () => {
  const shape = (html) => ({
    ids: ids(html),
    nav: [...html.match(/id="nav-links">([\s\S]*?)<\/ul>/)[1].matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/^(\.\.?\/)+/, '')),
    cards: (html.match(/<h3>/g) || []).length,
    rows: (html.match(/<tr>/g) || []).length,
    faq: (html.match(/<summary>/g) || []).length,
    footer: (html.slice(html.indexOf('class="footer-links"')).match(/<a /g) || []).length,
  });
  for (const group of [GUIDES, CHANGELOGS]) {
    const first = shape(read(group[0]));
    for (const page of group.slice(1)) assert.deepEqual(shape(read(page)), first, page);
  }
});

test('ids are unique, and internal links, images and anchors exist', () => {
  for (const page of PAGES) {
    const html = read(page);
    const own = ids(html);
    assert.equal(new Set(own).size, own.length, `${page}: duplicate id`);
    const refs = [...html.matchAll(/\s(?:href|src|value)="([^"]+)"/g)].map((m) => m[1]);
    for (const ref of refs) {
      let target;
      if (ref.startsWith(BASE)) target = ref.slice(BASE.length);
      else if (/^[a-z]+:/i.test(ref)) continue;
      else if (ref.startsWith('/claude-queue/')) target = ref.slice('/claude-queue/'.length);
      else target = path.posix.join(path.posix.dirname(page), ref);
      const [file, hash] = ref.startsWith('#') ? [page, ref.slice(1)] : target.split('#');
      const full = path.join(DOCS, file);
      assert.ok(fs.existsSync(full), `${page}: ${ref} does not exist`);
      if (!hash) continue;
      const html2 = fs.readFileSync(fs.statSync(full).isDirectory() ? path.join(full, 'index.html') : full, 'utf8');
      assert.ok(ids(html2).includes(hash), `${page}: ${ref} has no such anchor`);
    }
  }
});

test('images reserve their space and have an alt attribute', () => {
  for (const page of PAGES) {
    for (const [tag] of read(page).matchAll(/<img\b[^>]*>/g)) {
      assert.match(tag, /\salt="/, `${page}: ${tag}`);
      assert.match(tag, /\swidth="\d+"/, `${page}: ${tag}`);
      assert.match(tag, /\sheight="\d+"/, `${page}: ${tag}`);
    }
  }
});
