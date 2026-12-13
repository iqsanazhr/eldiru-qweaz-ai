import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const rootDir = path.resolve(import.meta.dirname, '..');
const EldiruUtils = require(path.join(rootDir, 'lib', 'parser-utils.js'));
const EldiruAiClient = require(path.join(rootDir, 'lib', 'ai-client.js'));

const VOID_TAGS = new Set(['IMG', 'INPUT', 'BR', 'HR', 'META', 'LINK', 'BASE']);

function decodeHtmlEntities(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function escapeAttr(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeText(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

class MockTextNode {
  constructor(text, ownerDocument) {
    this.nodeType = 3;
    this._text = decodeHtmlEntities(text);
    this.parentElement = null;
    this.ownerDocument = ownerDocument;
  }
  get textContent() {
    return this._text;
  }
  set textContent(v) {
    this._text = String(v ?? '');
  }
  cloneNode() {
    return new MockTextNode(this._text, this.ownerDocument);
  }
  remove() {
    if (this.parentElement) {
      this.parentElement.childNodes = this.parentElement.childNodes.filter((n) => n !== this);
      this.parentElement = null;
    }
  }
}

class MockClassList {
  constructor(el) {
    this.el = el;
  }
  _tokens() {
    const raw = this.el.getAttribute('class') || '';
    return raw.trim() ? raw.trim().split(/\s+/) : [];
  }
  contains(cls) {
    return this._tokens().includes(cls);
  }
  add(cls) {
    const set = new Set(this._tokens());
    set.add(cls);
    this.el.setAttribute('class', Array.from(set).join(' '));
  }
  remove(cls) {
    const tokens = this._tokens().filter((c) => c !== cls);
    this.el.setAttribute('class', tokens.join(' '));
  }
}

class MockElement {
  constructor(tagName, attrs = {}, ownerDocument = null) {
    this.nodeType = 1;
    this.tagName = tagName.toUpperCase();
    this._attrs = new Map();
    for (const [k, v] of Object.entries(attrs)) {
      this._attrs.set(k.toLowerCase(), String(v));
    }
    this.childNodes = [];
    this.parentElement = null;
    this.ownerDocument = ownerDocument;
    this.classList = new MockClassList(this);

    // Live form state properties
    this.checked = this._attrs.has('checked');
    this.selected = this._attrs.has('selected');
    this.disabled = this._attrs.has('disabled');
    this._value = this._attrs.get('value') ?? '';
    this._dispatchedEvents = [];
  }

  dispatchEvent(evt) {
    this._dispatchedEvents.push(evt?.type || String(evt));
    return true;
  }

  get id() {
    return this._attrs.get('id') || '';
  }

  set id(v) {
    this._attrs.set('id', String(v));
  }

  get className() {
    return this._attrs.get('class') || '';
  }

  set className(v) {
    this._attrs.set('class', String(v));
  }

  get type() {
    return this._attrs.get('type') || '';
  }

  get value() {
    if (this.tagName === 'TEXTAREA') {
      return this._value || this.textContent;
    }
    return this._value;
  }

  set value(v) {
    this._value = String(v ?? '');
  }

  get children() {
    return this.childNodes.filter((n) => n.nodeType === 1);
  }

  appendChild(node) {
    if (node.parentElement) node.remove();
    node.parentElement = this;
    this.childNodes.push(node);
    return node;
  }

  replaceChild(newNode, oldNode) {
    const idx = this.childNodes.indexOf(oldNode);
    if (idx === -1) return oldNode;
    if (newNode.parentElement) newNode.remove();
    newNode.parentElement = this;
    oldNode.parentElement = null;
    this.childNodes[idx] = newNode;
    return oldNode;
  }

  remove() {
    if (this.parentElement) {
      this.parentElement.childNodes = this.parentElement.childNodes.filter((n) => n !== this);
      this.parentElement = null;
    }
  }

  getAttribute(name) {
    const key = String(name).toLowerCase();
    return this._attrs.has(key) ? this._attrs.get(key) : null;
  }

  setAttribute(name, val) {
    const key = String(name).toLowerCase();
    this._attrs.set(key, String(val));
    if (key === 'checked') this.checked = true;
    if (key === 'selected') this.selected = true;
    if (key === 'disabled') this.disabled = true;
    if (key === 'value') this._value = String(val);
  }

  removeAttribute(name) {
    const key = String(name).toLowerCase();
    this._attrs.delete(key);
    if (key === 'checked') this.checked = false;
    if (key === 'selected') this.selected = false;
    if (key === 'disabled') this.disabled = false;
  }

  hasAttribute(name) {
    return this._attrs.has(String(name).toLowerCase());
  }

  getAttributeNames() {
    return Array.from(this._attrs.keys());
  }

  get textContent() {
    return this.childNodes.map((c) => c.textContent).join('');
  }

  set textContent(v) {
    this.childNodes = [];
    if (v !== '' && v !== null && v !== undefined) {
      const txt = new MockTextNode(String(v), this.ownerDocument);
      txt.parentElement = this;
      this.childNodes.push(txt);
    }
    if (this.tagName === 'TEXTAREA') {
      this._value = String(v ?? '');
    }
  }

  get innerHTML() {
    return this.childNodes
      .map((c) => (c.nodeType === 3 ? escapeText(c._text) : c.outerHTML))
      .join('');
  }

  set innerHTML(html) {
    this.childNodes = [];
    const parsed = parseHtmlDocument(String(html ?? ''));
    const root = parsed.childNodes[0];
    if (root) {
      for (const child of root.childNodes) {
        child.parentElement = this;
        this.childNodes.push(child);
      }
    }
  }

  get outerHTML() {
    const tag = this.tagName.toLowerCase();
    const attrs = Array.from(this._attrs.entries())
      .map(([k, v]) => (v === '' && (k === 'checked' || k === 'disabled' || k === 'selected') ? k : `${k}="${escapeAttr(v)}"`))
      .join(' ');
    const open = attrs ? `<${tag} ${attrs}>` : `<${tag}>`;
    if (VOID_TAGS.has(this.tagName)) return open;
    return `${open}${this.innerHTML}</${tag}>`;
  }

  cloneNode(deep = false) {
    const attrsObj = {};
    for (const [k, v] of this._attrs.entries()) attrsObj[k] = v;
    const clone = new MockElement(this.tagName, attrsObj, this.ownerDocument);
    // Intentionally mirror browser cloneNode: live JS properties like .checked/.value are NOT copied from attribute-changed live state unless attributes match
    if (deep) {
      for (const child of this.childNodes) {
        clone.appendChild(child.cloneNode(true));
      }
    }
    return clone;
  }

  closest(selector) {
    let cur = this;
    while (cur && cur.nodeType === 1) {
      if (matchesSelectorList(cur, selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelectorAll(selector) {
    const results = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (matchesSelectorList(child, selector)) {
          results.push(child);
        }
        walk(child);
      }
    };
    walk(this);
    return results;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function matchesSimplePart(el, compound) {
  if (!el || el.nodeType !== 1) return false;
  if (compound === '*') return true;

  let rest = compound.trim();
  // Check :not([...])
  const notMatches = [];
  rest = rest.replace(/:not\(([^)]+)\)/g, (_, inner) => {
    notMatches.push(inner);
    return '';
  });

  // Check attribute selectors [...]
  const attrChecks = [];
  rest = rest.replace(/\[([^\]]+)\]/g, (_, inner) => {
    attrChecks.push(inner);
    return '';
  });

  // Check classes and ids and tag
  const tagMatch = rest.match(/^[a-zA-Z0-9_-]+/);
  if (tagMatch) {
    if (el.tagName !== tagMatch[0].toUpperCase()) return false;
    rest = rest.slice(tagMatch[0].length);
  }

  const tokens = rest.match(/[#.][a-zA-Z0-9_-]+/g) || [];
  for (const tok of tokens) {
    if (tok.startsWith('#')) {
      if (el.id !== tok.slice(1)) return false;
    } else if (tok.startsWith('.')) {
      if (!el.classList.contains(tok.slice(1))) return false;
    }
  }

  for (const attrExpr of attrChecks) {
    const subMatch = attrExpr.match(/^([a-zA-Z0-9_:-]+)\*="([^"]*)"$/);
    if (subMatch) {
      const val = el.getAttribute(subMatch[1]);
      if (val === null || !val.includes(subMatch[2])) return false;
      continue;
    }
    const endsMatch = attrExpr.match(/^([a-zA-Z0-9_:-]+)\$="([^"]*)"$/);
    if (endsMatch) {
      const val = el.getAttribute(endsMatch[1]);
      if (val === null || !val.endsWith(endsMatch[2])) return false;
      continue;
    }
    const eqMatch = attrExpr.match(/^([a-zA-Z0-9_:-]+)="([^"]*)"$/);
    if (eqMatch) {
      const val = el.getAttribute(eqMatch[1]);
      if (val !== eqMatch[2]) return false;
      continue;
    }
    if (!el.hasAttribute(attrExpr)) return false;
  }

  for (const notInner of notMatches) {
    if (matchesSimplePart(el, notInner)) return false;
  }

  return true;
}

function matchesComplexSelector(el, selector) {
  const normalized = selector.trim().replace(/\s*>\s*/g, ' > ');
  const parts = normalized.split(/\s+/);

  function matchFrom(node, idx) {
    if (!node || node.nodeType !== 1) return false;
    const part = parts[idx];
    if (!matchesSimplePart(node, part)) return false;
    if (idx === 0) return true;

    if (parts[idx - 1] === '>') {
      return matchFrom(node.parentElement, idx - 2);
    }

    let ancestor = node.parentElement;
    while (ancestor && ancestor.nodeType === 1) {
      if (matchFrom(ancestor, idx - 1)) return true;
      ancestor = ancestor.parentElement;
    }
    return false;
  }

  return matchFrom(el, parts.length - 1);
}

function matchesSelectorList(el, selectorList) {
  const selectors = selectorList.split(',').map((s) => s.trim()).filter(Boolean);
  return selectors.some((sel) => matchesComplexSelector(el, sel));
}

function parseHtmlDocument(html, title = '') {
  const doc = {
    title,
    childNodes: [],
    createElement(tag) {
      return new MockElement(tag, {}, doc);
    },
    querySelectorAll(sel) {
      const out = [];
      for (const root of doc.childNodes) {
        if (root.nodeType === 1) {
          if (matchesSelectorList(root, sel)) out.push(root);
          out.push(...root.querySelectorAll(sel));
        }
      }
      return out;
    },
    querySelector(sel) {
      return doc.querySelectorAll(sel)[0] || null;
    }
  };

  const root = new MockElement('div', { class: 'mock-doc-root' }, doc);
  doc.childNodes.push(root);

  const stack = [root];
  const tokenRe = /<!--[\s\S]*?-->|<\/([a-zA-Z0-9_-]+)\s*>|<([a-zA-Z0-9_-]+)([^>]*)>|([^<]+)/g;
  let match;
  while ((match = tokenRe.exec(html)) !== null) {
    const [, closeTag, openTag, attrStr, text] = match;
    const parent = stack[stack.length - 1];

    if (closeTag) {
      const upper = closeTag.toUpperCase();
      for (let i = stack.length - 1; i >= 1; i -= 1) {
        if (stack[i].tagName === upper) {
          stack.length = i;
          break;
        }
      }
    } else if (openTag) {
      const attrs = {};
      const attrRe = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
      let am;
      while ((am = attrRe.exec(attrStr || '')) !== null) {
        if (am[1] === '/') continue;
        attrs[am[1]] = am[2] ?? am[3] ?? am[4] ?? '';
      }
      const el = new MockElement(openTag, attrs, doc);
      parent.appendChild(el);
      const selfClosing = VOID_TAGS.has(el.tagName) || /\s*\/\s*$/.test(attrStr || '');
      if (!selfClosing) {
        if (el.tagName === 'SCRIPT') {
          // Consume raw script body until </script>
          const restIdx = html.indexOf('</script>', tokenRe.lastIndex);
          if (restIdx !== -1) {
            const body = html.slice(tokenRe.lastIndex, restIdx);
            if (body) el.appendChild(new MockTextNode(body, doc));
            tokenRe.lastIndex = restIdx + '</script>'.length;
          }
        } else {
          stack.push(el);
        }
      }
    } else if (text) {
      parent.appendChild(new MockTextNode(text, doc));
    }
  }

  return doc;
}

test('normalizePageNumber & buildCleanPageUrl handle page 0, hashes, and relative URLs', () => {
  assert.equal(EldiruUtils.normalizePageNumber('https://eldiru.unsoed.ac.id/mod/quiz/attempt.php?attempt=10&cmid=55', null), 0);
  assert.equal(EldiruUtils.normalizePageNumber('https://eldiru.unsoed.ac.id/mod/quiz/attempt.php?attempt=10&page=3', null), 3);
  assert.equal(EldiruUtils.normalizePageNumber('https://eldiru.unsoed.ac.id/mod/quiz/attempt.php?attempt=10&page=3', '0'), 0);

  assert.equal(
    EldiruUtils.buildCleanPageUrl('/mod/quiz/attempt.php?attempt=10&page=1#question-12-2', 'https://eldiru.unsoed.ac.id/mod/quiz/attempt.php?attempt=10'),
    'https://eldiru.unsoed.ac.id/mod/quiz/attempt.php?attempt=10&page=1'
  );
});

test('discoverQuizPages handles 1 question per page (5 questions -> 5 unique pages)', () => {
  const html = `
    <div class="page-header-headings"><h1>UTS Pemrograman Web</h1></div>
    <nav aria-label="breadcrumb"><ul><li><a href="/">Beranda</a></li><li><a href="/course/view.php?id=99">Pemrograman Web</a></li></ul></nav>
    <div class="qn_buttons">
      <span class="qnbutton thispage" data-quiz-page="0">1</span>
      <a class="qnbutton" href="/mod/quiz/attempt.php?attempt=123&cmid=45&page=1#q2" data-quiz-page="1">2</a>
      <a class="qnbutton" href="/mod/quiz/attempt.php?attempt=123&cmid=45&page=2#q3" data-quiz-page="2">3</a>
      <a class="qnbutton" href="/mod/quiz/attempt.php?attempt=123&cmid=45&page=3#q4" data-quiz-page="3">4</a>
      <a class="qnbutton" href="/mod/quiz/attempt.php?attempt=123&cmid=45&page=4#q5" data-quiz-page="4">5</a>
    </div>
    <div id="question-123-1" class="que multichoice"><div class="info"><span class="qno">1</span></div><div class="formulation"><div class="qtext">Apa kepanjangan HTML?</div></div></div>
  `;
  const url = 'https://eldiru.unsoed.ac.id/mod/quiz/attempt.php?attempt=123&cmid=45';
  const doc = parseHtmlDocument(html);
  const res = EldiruUtils.discoverQuizPages(doc, url);

  assert.equal(res.isQuizPage, true);
  assert.equal(res.mode, 'attempt');
  assert.equal(res.quizTitle, 'UTS Pemrograman Web');
  assert.equal(res.courseName, 'Pemrograman Web');
  assert.equal(res.totalNavQuestions, 5);
  assert.equal(res.currentPageQuestionCount, 1);
  assert.equal(res.estimatedPerPage, 1);
  assert.equal(res.isSequential, false);
  assert.equal(res.pages.length, 5);
  assert.equal(res.pages[0].isCurrent, true);
  assert.equal(res.pages[0].pageIndex, 0);
  assert.equal(res.pages[4].pageIndex, 4);
});

test('discoverQuizPages handles 10 questions per page (25 questions -> 3 unique pages without duplicates)', () => {
  const buttons = [];
  for (let i = 0; i < 25; i += 1) {
    const p = Math.floor(i / 10);
    if (p === 0) {
      buttons.push(`<a class="qnbutton ${i === 0 ? 'thispage' : ''}" href="/mod/quiz/attempt.php?attempt=77&cmid=88${p > 0 ? '&page=' + p : ''}#q${i + 1}" data-quiz-page="${p}">${i + 1}</a>`);
    } else {
      buttons.push(`<a class="qnbutton" href="/mod/quiz/attempt.php?attempt=77&cmid=88&page=${p}#q${i + 1}" data-quiz-page="${p}">${i + 1}</a>`);
    }
  }
  const html = `
    <h1>Kuis Basis Data</h1>
    <div class="qn_buttons">${buttons.join('')}</div>
    ${Array.from({ length: 10 }, (_, idx) => `<div id="q-${idx + 1}" class="que multichoice"><div class="info"><span class="qno">${idx + 1}</span></div></div>`).join('')}
  `;
  const url = 'https://eldiru.unsoed.ac.id/mod/quiz/attempt.php?attempt=77&cmid=88';
  const doc = parseHtmlDocument(html);
  const res = EldiruUtils.discoverQuizPages(doc, url);

  assert.equal(res.pages.length, 3);
  assert.deepEqual(res.pages.map((p) => p.pageIndex), [0, 1, 2]);
  assert.equal(res.totalNavQuestions, 25);
  assert.equal(res.currentPageQuestionCount, 10);
  assert.equal(res.estimatedPerPage, 10);
});

test('discoverQuizPages detects review.php showall=1 URL and sequential locked buttons', () => {
  const reviewHtml = `
    <h1>Review Quiz Jaringan</h1>
    <div class="qn_buttons">
      <a class="qnbutton thispage" href="/mod/quiz/review.php?attempt=50" data-quiz-page="0">1</a>
      <a class="qnbutton" href="/mod/quiz/review.php?attempt=50&page=1" data-quiz-page="1">2</a>
    </div>
    <div class="othernav"><a href="/mod/quiz/review.php?attempt=50&showall=1">Tampilkan semua soal dalam satu halaman</a></div>
  `;
  const reviewRes = EldiruUtils.discoverQuizPages(
    parseHtmlDocument(reviewHtml),
    'https://eldiru.unsoed.ac.id/mod/quiz/review.php?attempt=50'
  );
  assert.equal(reviewRes.mode, 'review');
  assert.equal(reviewRes.showAllUrl, 'https://eldiru.unsoed.ac.id/mod/quiz/review.php?attempt=50&showall=1');

  const seqHtml = `
    <h1>Quiz Sequential</h1>
    <div class="qn_buttons">
      <span class="qnbutton thispage" data-quiz-page="0">1</span>
      <span class="qnbutton blocked" data-quiz-page="1">2</span>
      <span class="qnbutton blocked" data-quiz-page="2">3</span>
    </div>
    <div class="que essay"><div class="info"><span class="qno">1</span></div></div>
  `;
  const seqRes = EldiruUtils.discoverQuizPages(
    parseHtmlDocument(seqHtml),
    'https://eldiru.unsoed.ac.id/mod/quiz/attempt.php?attempt=51'
  );
  assert.equal(seqRes.isSequential, true);
  assert.equal(seqRes.lockedQuestionCount, 2);
  assert.equal(seqRes.pages.length, 1);
});

test('sanitizeElementClone strips XSS/noise, preserves TeX scripts, and syncs live form state', () => {
  const html = `
    <div class="que multichoice" id="question-10-1">
      <div class="formulation">
        <span class="accesshide">Teks Soal</span>
        <div class="editquestion"><a href="/edit">Edit</a></div>
        <div class="qtext">
          <p onclick="alert(1)">Hitung nilai <script type="math/tex">x^2 + 1</script></p>
          <script>window.hacked = true;</script>
          <a href="javascript:alert(2)">Link Bahaya</a>
          <a href="/mod/resource/view.php?id=5">Lampiran</a>
        </div>
        <div class="ablock">
          <div class="answer">
            <div class="r0"><input type="radio" name="q1" id="optA"><label for="optA"><span class="answernumber">a. </span>Pilihan A</label></div>
            <div class="r1"><input type="radio" name="q1" id="optB"><label for="optB"><span class="answernumber">b. </span>Pilihan B</label></div>
          </div>
        </div>
      </div>
    </div>
  `;
  const doc = parseHtmlDocument(html);
  const que = doc.querySelector('.que');
  // Simulate live user click on option B (without checked attribute in HTML)
  const optB = doc.querySelector('#optB');
  optB.checked = true;

  const sanitized = EldiruUtils.sanitizeElementClone(que, 'https://eldiru.unsoed.ac.id/mod/quiz/attempt.php?attempt=10');
  const out = sanitized.innerHTML;

  assert.equal(out.includes('window.hacked'), false);
  assert.equal(out.includes('onclick'), false);
  assert.equal(out.includes('javascript:'), false);
  assert.equal(out.includes('editquestion'), false);
  assert.equal(out.includes('Teks Soal'), false);
  assert.equal(out.includes('\\(x^2 + 1\\)'), true);
  assert.equal(out.includes('https://eldiru.unsoed.ac.id/mod/resource/view.php?id=5'), true);

  const clonedOptB = sanitized.querySelector('#optB');
  assert.equal(clonedOptB.hasAttribute('checked'), true);
  assert.equal(clonedOptB.hasAttribute('disabled'), true);
});

test('extractQuestionsFromDocument & formatters extract multichoice, essay, and feedback accurately', () => {
  const html = `
    <div id="question-5-1" class="que multichoice">
      <div class="info"><span class="qno">1</span><span class="state">Selesai</span><span class="grade">Poin 1.00 dari 1.00</span></div>
      <div class="content">
        <div class="formulation">
          <div class="qtext"><p>Ibu kota Jawa Tengah adalah?</p></div>
          <div class="ablock">
            <div class="answer">
              <div class="r0 correct"><input type="radio" checked="checked"><label><span class="answernumber">a. </span>Semarang</label></div>
              <div class="r1"><input type="radio"><label><span class="answernumber">b. </span>Purwokerto</label></div>
            </div>
          </div>
        </div>
        <div class="outcome"><div class="feedback"><div class="rightanswer">Jawaban yang benar adalah: Semarang</div></div></div>
      </div>
    </div>
    <div id="question-5-2" class="que essay">
      <div class="info"><span class="qno">2</span></div>
      <div class="content">
        <div class="formulation">
          <div class="qtext"><p>Jelaskan normalisasi 3NF.</p></div>
          <div class="ablock"><textarea>Tidak ada ketergantungan transitif.</textarea></div>
        </div>
      </div>
    </div>
  `;
  const doc = parseHtmlDocument(html);
  const questions = EldiruUtils.extractQuestionsFromDocument(
    doc,
    'https://eldiru.unsoed.ac.id/mod/quiz/review.php?attempt=5',
    0
  );

  assert.equal(questions.length, 2);
  assert.equal(questions[0].qno, '1');
  assert.equal(questions[0].qtype, 'multichoice');
  assert.equal(questions[0].options.length, 2);
  assert.equal(questions[0].options[0].checked, true);
  assert.equal(questions[0].options[0].correctness, 'correct');
  assert.equal(questions[0].options[0].text, 'Semarang');
  assert.equal(questions[0].rightAnswerPlain, 'Jawaban yang benar adalah: Semarang');

  assert.equal(questions[1].qtype, 'essay');
  assert.equal(questions[1].options[0].text, 'Tidak ada ketergantungan transitif.');

  const scanData = {
    meta: { quizTitle: 'Kuis Uji Coba', courseName: 'Sistem Basis Data', mode: 'review' },
    questions,
    scannedAt: '2026-12-03'
  };

  const md = EldiruUtils.formatAsMarkdown(scanData);
  assert.equal(md.includes('# Kuis Uji Coba'), true);
  assert.equal(md.includes('- [x] **a.** Semarang *(Benar)*'), true);
  assert.equal(md.includes('INSTRUKSI UNTUK AI'), true);
  assert.equal(md.includes('"answers"'), true);

  const mdPlain = EldiruUtils.formatAsMarkdown(scanData, { includeInputPrompt: false });
  assert.equal(mdPlain.includes('INSTRUKSI UNTUK AI'), false);

  const txt = EldiruUtils.formatAsPlainText(scanData);
  assert.equal(txt.includes('[*] a. Semarang'), true);

  const standalone = EldiruUtils.formatAsStandaloneHtml(scanData);
  assert.equal(standalone.includes('<!DOCTYPE html>'), true);
  assert.equal(standalone.includes('Ibu kota Jawa Tengah adalah?'), true);
});

test('parseAnswerInput parses AI fenced JSON, raw JSON, array format, and text lines', () => {
  const aiResponse = `
Berikut penjelasan singkat untuk setiap soal:
1. Soal pertama jawabannya a.
2. Soal kedua jawabannya a dan c.

Rangkuman JSON:
\`\`\`json
{
  "answers": {
    "1": "a",
    "2": ["a", "c"],
    "3": "True",
    "4": "42",
    "5": { "Jakarta": "Indonesia" }
  }
}
\`\`\`
`;
  const res1 = EldiruUtils.parseAnswerInput(aiResponse);
  assert.equal(res1.ok, true);
  assert.equal(res1.formatDetected, 'JSON');
  assert.equal(res1.count, 5);
  assert.equal(res1.answers['1'], 'a');
  assert.deepEqual(res1.answers['2'], ['a', 'c']);
  assert.deepEqual(res1.answers['5'], { Jakarta: 'Indonesia' });

  const arrJson = JSON.stringify([
    { qno: 'Soal 1', answer: 'b' },
    { no: '2', jawaban: 'False' }
  ]);
  const res2 = EldiruUtils.parseAnswerInput(arrJson);
  assert.equal(res2.ok, true);
  assert.equal(res2.answers['1'], 'b');
  assert.equal(res2.answers['2'], 'False');

  const lineText = `
1. a
Soal 2: b
3) a, c
- **4:** Semarang
`;
  const res3 = EldiruUtils.parseAnswerInput(lineText);
  assert.equal(res3.ok, true);
  assert.equal(res3.formatDetected, 'Teks Baris');
  assert.equal(res3.answers['1'], 'a');
  assert.equal(res3.answers['2'], 'b');
  assert.deepEqual(res3.answers['3'], ['a', 'c']);
  assert.equal(res3.answers['4'], 'Semarang');

  const emptyRes = EldiruUtils.parseAnswerInput('   ');
  assert.equal(emptyRes.ok, false);
});

test('fillQuestionsOnDocument fills multichoice, checkbox, truefalse, shortanswer, essay, and match', () => {
  const html = `
    <div id="q1" class="que multichoice">
      <div class="info"><span class="qno">1</span></div>
      <div class="ablock"><div class="answer">
        <div class="r0"><input type="radio" id="q1a"><label><span class="answernumber">a. </span>Merah</label></div>
        <div class="r1"><input type="radio" id="q1b"><label><span class="answernumber">b. </span>Biru</label></div>
      </div></div>
    </div>
    <div id="q2" class="que multichoice">
      <div class="info"><span class="qno">2</span></div>
      <div class="ablock"><div class="answer">
        <div class="r0"><input type="radio" id="q2a"><label>Opsi Pertama</label></div>
        <div class="r1"><input type="radio" id="q2b"><label>Opsi Kedua</label></div>
      </div></div>
    </div>
    <div id="q3" class="que multichoice">
      <div class="info"><span class="qno">3</span></div>
      <div class="ablock"><div class="answer">
        <div class="r0"><input type="checkbox" id="q3a" checked="checked"><label><span class="answernumber">a. </span>Satu</label></div>
        <div class="r1"><input type="checkbox" id="q3b"><label><span class="answernumber">b. </span>Dua</label></div>
        <div class="r0"><input type="checkbox" id="q3c"><label><span class="answernumber">c. </span>Tiga</label></div>
      </div></div>
    </div>
    <div id="q4" class="que truefalse">
      <div class="info"><span class="qno">4</span></div>
      <div class="ablock"><div class="answer">
        <div class="r0"><input type="radio" id="q4_answertrue"><label>True</label></div>
        <div class="r1"><input type="radio" id="q4_answerfalse"><label>False</label></div>
      </div></div>
    </div>
    <div id="q5" class="que shortanswer">
      <div class="info"><span class="qno">5</span></div>
      <div class="ablock"><input type="text" id="q5_input" value=""></div>
    </div>
    <div id="q6" class="que essay">
      <div class="info"><span class="qno">6</span></div>
      <div class="ablock">
        <div class="editor_atto_content" contenteditable="true" id="q6_atto"></div>
        <textarea id="q6_textarea"></textarea>
      </div>
    </div>
    <div id="q7" class="que match">
      <div class="info"><span class="qno">7</span></div>
      <div class="ablock">
        <table class="answer">
          <tr><td class="text">Ibu kota Indonesia</td><td><select id="q7_s1"><option value="">Pilih...</option><option value="1">Jakarta</option><option value="2">Tokyo</option></select></td></tr>
          <tr><td class="text">Ibu kota Jepang</td><td><select id="q7_s2"><option value="">Pilih...</option><option value="1">Jakarta</option><option value="2">Tokyo</option></select></td></tr>
        </table>
      </div>
    </div>
  `;

  const doc = parseHtmlDocument(html);
  const res = EldiruUtils.fillQuestionsOnDocument(doc, {
    '1': 'b',
    '2': 'a', // no .answernumber fallback by index 0
    '3': ['b', 'c'],
    '4': 'Salah',
    '5': '42',
    '6': 'Baris pertama\nBaris kedua',
    '7': { 'Ibu kota Indonesia': 'Jakarta', 'Ibu kota Jepang': 'Tokyo' }
  });

  assert.deepEqual(res.filled, ['1', '2', '3', '4', '5', '6', '7']);
  assert.equal(res.failed.length, 0);

  assert.equal(doc.querySelector('#q1b').checked, true);
  assert.equal(doc.querySelector('#q1a').checked, false);
  assert.equal(doc.querySelector('#q2a').checked, true);
  assert.equal(doc.querySelector('#q3a').checked, false);
  assert.equal(doc.querySelector('#q3b').checked, true);
  assert.equal(doc.querySelector('#q3c').checked, true);
  assert.equal(doc.querySelector('#q4_answerfalse').checked, true);
  assert.equal(doc.querySelector('#q5_input').value, '42');
  assert.equal(doc.querySelector('#q6_textarea').value, 'Baris pertama\nBaris kedua');
  assert.equal(doc.querySelector('#q6_atto').innerHTML.includes('Baris pertama'), true);
  assert.equal(doc.querySelector('#q7_s1').value, '1');
  assert.equal(doc.querySelector('#q7_s2').value, '2');
  assert.equal(doc.querySelector('#q5_input')._dispatchedEvents.includes('change'), true);
});

test('detectNextNavigation distinguishes Next page from Finish attempt', () => {
  const normalPage = parseHtmlDocument(`
    <form id="responseform">
      <input type="hidden" name="nextpage" value="2">
      <input type="submit" name="next" value="Next page" class="mod_quiz-next-nav">
    </form>
  `);
  const navNormal = EldiruUtils.detectNextNavigation(normalPage);
  assert.equal(navNormal.canAdvance, true);
  assert.equal(navNormal.isLastPage, false);
  assert.equal(navNormal.nextPageIndex, 2);

  const lastPage = parseHtmlDocument(`
    <form id="responseform">
      <input type="hidden" name="nextpage" value="-1">
      <input type="submit" name="next" value="Finish attempt ..." class="mod_quiz-next-nav">
    </form>
  `);
  const navLast = EldiruUtils.detectNextNavigation(lastPage);
  assert.equal(navLast.canAdvance, false);
  assert.equal(navLast.isLastPage, true);
  assert.equal(navLast.nextPageIndex, null);
  assert.equal(navLast.nextButton, null);
});

test('formatAsMarkdown includes antislop essay humanize rules only when essay exists', () => {
  const withEssay = {
    meta: { quizTitle: 'Quiz Esai' },
    questions: [
      { qno: '1', qtype: 'essay', qtypeLabel: 'Esai', pageIndex: 0, questionTextPlain: 'Jelaskan konsep REST API.', options: [] }
    ]
  };
  const mdEssay = EldiruUtils.formatAsMarkdown(withEssay);
  assert.equal(mdEssay.includes('Aturan Penulisan Jawaban Esai'), true);
  assert.equal(mdEssay.includes('tanda hubung panjang (em dash)'), true);
  assert.equal(mdEssay.includes('kosakata klise AI'), true);

  const withoutEssay = {
    meta: { quizTitle: 'Quiz PG' },
    questions: [
      { qno: '1', qtype: 'multichoice', qtypeLabel: 'Pilihan Ganda', pageIndex: 0, questionTextPlain: 'Pilih satu.', options: [] }
    ]
  };
  const mdMcq = EldiruUtils.formatAsMarkdown(withoutEssay);
  assert.equal(mdMcq.includes('Aturan Penulisan Jawaban Esai'), false);
});

test('extract & fill support gapselect, ddwtos, multianswer, calculated with unit, ordering, coderunner, description, ddimageortext', () => {
  const html = `
    <div id="q-match" class="que match">
      <div class="info"><span class="qno">1</span></div>
      <div class="ablock"><table class="answer">
        <tr><td class="text">HTTP</td><td><select><option value="">Pilih...</option><option value="1">Protokol Web</option><option value="2">Basis Data</option></select></td></tr>
      </table></div>
    </div>
    <div id="q-gap" class="que gapselect">
      <div class="info"><span class="qno">2</span></div>
      <div class="formulation"><div class="qtext">Langit berwarna <select id="gap1"><option value="">Pilih...</option><option value="1">biru</option><option value="2">hijau</option></select> dan rumput <select id="gap2"><option value="">Pilih...</option><option value="1">biru</option><option value="2">hijau</option></select>.</div></div>
    </div>
    <div id="q-ddw" class="que ddwtos">
      <div class="info"><span class="qno">3</span></div>
      <div class="formulation">
        <div class="qtext">Ibu kota Indonesia adalah <span class="drop place1"></span>.</div>
        <input type="hidden" class="placeinput place1" name="q3_p1" value="">
        <div class="draghomes">
          <span class="draghome choice1">Bandung</span>
          <span class="draghome choice2">Jakarta</span>
        </div>
      </div>
    </div>
    <div id="q-cloze" class="que multianswer">
      <div class="info"><span class="qno">4</span></div>
      <div class="formulation"><div class="qtext">Nilai <span class="subquestion"><select id="clz1"><option value="">...</option><option value="1">sin</option><option value="2">cos</option></select></span> 90 derajat adalah <span class="subquestion"><input type="text" id="clz2" value=""></span>.</div></div>
    </div>
    <div id="q-calc" class="que calculated">
      <div class="info"><span class="qno">5</span></div>
      <div class="ablock"><div class="answer">
        <input type="text" id="calc_val" value="">
        <select name="q5_unit" id="calc_unit"><option value="">Pilih...</option><option value="cm">cm</option><option value="m">m</option></select>
      </div></div>
    </div>
    <div id="q-ord" class="que ordering">
      <div class="info"><span class="qno">6</span></div>
      <div class="formulation">
        <ul class="sortablelist" id="ord_list">
          <li data-answerid="11">Kedua</li>
          <li data-answerid="10">Pertama</li>
        </ul>
        <input type="hidden" name="q6_response_ordering" id="ord_seq" value="11,10">
      </div>
    </div>
    <div id="q-code" class="que coderunner">
      <div class="info"><span class="qno">7</span></div>
      <div class="formulation">
        <div class="qtext">Tulis fungsi kuadrat.</div>
        <div class="ablock"><textarea name="q7_answer" id="code_ta"></textarea></div>
      </div>
    </div>
    <div id="q-desc" class="que description">
      <div class="info"><span class="qno">i</span></div>
      <div class="formulation"><div class="qtext">Bacalah teks berikut dengan saksama.</div></div>
    </div>
    <div id="q-ddimg" class="que ddimageortext">
      <div class="info"><span class="qno">8</span></div>
      <div class="formulation"><div class="qtext">Letakkan label pada gambar.</div></div>
    </div>
  `;

  const doc = parseHtmlDocument(html);
  const extracted = EldiruUtils.extractQuestionsFromDocument(doc, 'https://eldiru.unsoed.ac.id/mod/quiz/attempt.php?attempt=9', 0);
  assert.equal(extracted.length, 9);

  assert.deepEqual(extracted[0].availableChoices, ['Protokol Web', 'Basis Data']);
  assert.equal(extracted[1].questionTextPlain.includes('[Slot 1]'), true);
  assert.equal(extracted[1].questionTextPlain.includes('[Slot 2]'), true);
  assert.deepEqual(extracted[2].availableChoices, ['Bandung', 'Jakarta']);
  assert.equal(extracted[2].questionTextPlain.includes('[Slot 1]'), true);
  assert.equal(extracted[3].questionTextPlain.includes('[Sub 1]'), true);
  assert.equal(extracted[3].questionTextPlain.includes('[Sub 2]'), true);
  assert.deepEqual(extracted[4].unitChoices, ['cm', 'm']);
  assert.equal(extracted[5].options.length, 2);
  assert.equal(extracted[6].qtype, 'coderunner');
  assert.equal(extracted[7].isNonGraded, true);
  assert.equal(extracted[8].isManualOnly, true);

  const md = EldiruUtils.formatAsMarkdown({ meta: { quizTitle: 'Semua Tipe' }, questions: extracted });
  assert.equal(md.includes('Pilihan jawaban tersedia:'), true);
  assert.equal(md.includes('Pilihan satuan:'), true);

  const fillRes = EldiruUtils.fillQuestionsOnDocument(doc, {
    '1': { HTTP: 'Protokol Web' },
    '2': ['biru', 'hijau'],
    '3': ['Jakarta'],
    '4': ['sin', '1'],
    '5': { value: '25', unit: 'cm' },
    '6': ['Pertama', 'Kedua'],
    '7': 'def sqr(x):\n    return x * x',
    'i': 'abaikan',
    '8': ['a']
  });

  assert.deepEqual(fillRes.filled, ['1', '2', '3', '4', '5', '6', '7']);
  assert.equal(fillRes.failed.length, 1);
  assert.equal(fillRes.failed[0].qno, '8');

  assert.equal(doc.querySelector('#gap1').value, '1');
  assert.equal(doc.querySelector('#gap2').value, '2');
  assert.equal(doc.querySelector('.placeinput').value, '2');
  assert.equal(doc.querySelector('#clz1').value, '1');
  assert.equal(doc.querySelector('#clz2').value, '1');
  assert.equal(doc.querySelector('#calc_val').value, '25');
  assert.equal(doc.querySelector('#calc_unit').value, 'cm');
  assert.equal(doc.querySelector('#ord_seq').value, '10,11');
  assert.equal(doc.querySelector('#code_ta').value.includes('return x * x'), true);
});

test('Extension manifest and referenced files exist and are valid', () => {
  const manifestPath = path.join(rootDir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.background.service_worker, 'background.js');
  assert.equal(manifest.action.default_popup, 'popup.html');
  assert.equal(manifest.permissions.includes('nativeMessaging'), true);

  const requiredFiles = [
    'background.js',
    'content.js',
    'gemini-web-bridge.js',
    'popup.html',
    'popup.css',
    'popup.js',
    'viewer.html',
    'viewer.css',
    'viewer.js',
    'lib/parser-utils.js',
    'lib/ai-client.js',
    'bridge/agy-bridge.mjs',
    'bridge/start-agy-bridge.cmd',
    'bridge/native-host.mjs',
    'bridge/native-host.cmd',
    'bridge/install-native-host.cmd',
    'icons/icon16.png',
    'icons/icon48.png',
    'icons/icon128.png',
    'icons/logo-eldiru.svg'
  ];

  for (const rel of requiredFiles) {
    const full = path.join(rootDir, rel);
    assert.equal(fs.existsSync(full), true, `Missing required file: ${rel}`);
    assert.ok(fs.statSync(full).size > 0, `Empty required file: ${rel}`);
  }
});

test('DOM element bindings in popup.js and viewer.js match HTML IDs', () => {
  const pairs = [
    { jsFile: 'popup.js', htmlFile: 'popup.html' },
    { jsFile: 'viewer.js', htmlFile: 'viewer.html' }
  ];

  for (const { jsFile, htmlFile } of pairs) {
    const js = fs.readFileSync(path.join(rootDir, jsFile), 'utf8');
    const html = fs.readFileSync(path.join(rootDir, htmlFile), 'utf8');

    const elsBlockMatch = js.match(/const\s+els\s*=\s*\{([\s\S]*?)\n\s*\};/);
    assert.ok(elsBlockMatch, `${jsFile}: missing const els = { ... }; block`);

    const elsBlock = elsBlockMatch[1];
    const definedProps = new Set();
    const getByIdCalls = [...elsBlock.matchAll(/([A-Za-z0-9_]+)\s*:\s*document\.getElementById\(\s*['"]([^'"]+)['"]\s*\)/g)];
    for (const m of getByIdCalls) {
      definedProps.add(m[1]);
      const idAttrPattern = new RegExp(`id\\s*=\\s*["']${m[2]}["']`);
      assert.ok(idAttrPattern.test(html), `${jsFile} binds #${m[2]}, missing in ${htmlFile}`);
    }

    const usedProps = [...js.matchAll(/\bels\.([A-Za-z0-9_]+)\b/g)].map((m) => m[1]);
    for (const prop of new Set(usedProps)) {
      assert.ok(definedProps.has(prop), `${jsFile} uses els.${prop} which is not registered in els`);
    }
  }
});

test('EldiruAiClient normalizes config, builds Gemini API payloads, and parses AGY outputs', () => {
  const normalized = EldiruAiClient.normalizeAiConfig({
    provider: 'gemini_api',
    geminiApiKey: '  AIzaTestKey123  ',
    geminiModel: 'models/gemini-2.5-pro',
    agyBridgeUrl: 'https://evil.example.com:9999',
    geminiWebUrl: 'http://phishing.example.com/app',
    agyTimeoutSec: 9999
  });

  assert.equal(normalized.provider, 'gemini_api');
  assert.equal(normalized.geminiApiKey, 'AIzaTestKey123');
  assert.equal(normalized.geminiModel, 'gemini-2.5-pro');
  assert.equal(normalized.agyBridgeUrl, 'http://127.0.0.1:48321');
  assert.equal(normalized.geminiWebUrl, 'https://gemini.google.com/app');
  assert.equal(normalized.geminiWebWindowMode, 'same_window_bg');
  assert.equal(normalized.geminiWebMinimizedPopup, false);
  assert.equal(normalized.geminiWebAutoClose, true);
  assert.equal(normalized.agyTimeoutSec, 600);

  const popupModeCfg = EldiruAiClient.normalizeAiConfig({ geminiWebWindowMode: 'minimized_popup' });
  assert.equal(popupModeCfg.geminiWebWindowMode, 'minimized_popup');
  assert.equal(popupModeCfg.geminiWebMinimizedPopup, true);
  assert.equal(popupModeCfg.geminiWebFocusTab, false);

  const legacyFocusCfg = EldiruAiClient.normalizeAiConfig({ geminiWebFocusTab: true });
  assert.equal(legacyFocusCfg.geminiWebWindowMode, 'focus_tab');
  assert.equal(legacyFocusCfg.geminiWebFocusTab, true);

  const validRoomCfg = EldiruAiClient.normalizeAiConfig({
    geminiWebUrl: 'https://gemini.google.com/app/88a91fc5e418cecd',
    agyBridgeUrl: 'http://localhost:48322/'
  });
  assert.equal(validRoomCfg.geminiWebUrl, 'https://gemini.google.com/app/88a91fc5e418cecd');
  assert.equal(validRoomCfg.agyBridgeUrl, 'http://localhost:48322');

  const sampleScan = {
    meta: { quizTitle: 'UTS Algoritma', mode: 'attempt' },
    questions: [
      {
        qno: '1',
        qtype: 'multichoice',
        qtypeLabel: 'Pilihan Ganda',
        pageIndex: 0,
        questionTextPlain: 'Lihat diagram berikut.',
        questionTextHtml: '<p>Diagram <img src="data:image/jpg;base64,AAAA"></p>',
        answerBlockHtml: '',
        options: [{ label: 'a', text: 'O(n)', checked: false, correctness: '' }]
      }
    ]
  };

  const prompt = EldiruAiClient.buildQuizSolvePrompt(sampleScan, EldiruUtils);
  assert.equal(prompt.includes('UTS Algoritma'), true);
  assert.equal(prompt.includes('"answers"'), true);
  assert.equal(prompt.includes('DILARANG KERAS'), true);

  const req = EldiruAiClient.buildGeminiApiRequest(prompt, normalized, sampleScan);
  assert.equal(req.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent');
  assert.equal(req.headers['x-goog-api-key'], 'AIzaTestKey123');
  assert.equal(req.body.generationConfig.responseMimeType, 'application/json');
  assert.equal(req.body.systemInstruction.parts[0].text.includes('JSON'), true);
  assert.equal(req.body.contents[0].parts.some((p) => p.inlineData?.mimeType === 'image/jpeg'), true);

  const pureJson = EldiruAiClient.formatPureJsonAnswers({ ok: true, count: 1, answers: { '1': 'a' } });
  assert.deepEqual(JSON.parse(pureJson), { answers: { '1': 'a' } });

  const extracted = EldiruAiClient.extractGeminiApiText({
    candidates: [
      {
        finishReason: 'STOP',
        content: {
          parts: [
            { text: 'internal thought', thought: true },
            { text: '```json\n{"answers":{"1":"a"}}\n```' }
          ]
        }
      }
    ]
  });
  assert.equal(extracted.text.includes('"answers"'), true);
  assert.equal(extracted.text.includes('internal thought'), false);

  const parsedModels = EldiruAiClient.parseGeminiModelsList({
    models: [
      { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/text-embedding-004', displayName: 'Embedding', supportedGenerationMethods: ['embedContent'] }
    ]
  });
  assert.deepEqual(parsedModels, [{ id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash' }]);

  const agyModels = EldiruAiClient.parseAgyModelsOutput(
    'Fetching available models...\ngemini-4-neon-high\tGemini 4 Neon (High)\ngemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)\n'
  );
  assert.equal(agyModels.length, 2);
  assert.equal(agyModels[0].id, 'gemini-4-neon-high');
  assert.equal(agyModels[1].name, 'Gemini 4 Hydrogen (Low)');

  const agyResp = EldiruAiClient.parseAgyJsonOutput(
    '{"conversation_id":"abc","status":"SUCCESS","response":"{\\"answers\\":{\\"1\\":\\"b\\"}}","duration_seconds":4.2}'
  );
  assert.equal(agyResp.text, '{"answers":{"1":"b"}}');
  assert.equal(agyResp.durationSeconds, 4.2);
});

function buildMinimalZip(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const { name, content } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const rawBuf = Buffer.from(content, 'utf8');
    const compBuf = zlib.deflateRawSync(rawBuf);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(8, 8); // deflate
    lh.writeUInt32LE(compBuf.length, 18);
    lh.writeUInt32LE(rawBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    localParts.push(lh, nameBuf, compBuf);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(compBuf.length, 20);
    cd.writeUInt32LE(rawBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    cdParts.push(cd, nameBuf);

    offset += lh.length + nameBuf.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

test('Course context injects notes, extracted PPTX/DOCX text, and PDF attachments properly', async () => {
  const pptxBuf = buildMinimalZip([
    { name: 'ppt/slides/slide2.xml', content: '<p:sld><a:p><a:t>Slide Dua &amp; Rumus</a:t></a:p></p:sld>' },
    { name: 'ppt/slides/slide1.xml', content: '<p:sld><a:p><a:t>Judul Materi Kuliah</a:t></a:p></p:sld>' },
    { name: 'ppt/notesSlides/notesSlide1.xml', content: '<p:notes><a:p><a:t>Catatan Dosen Slide 1</a:t></a:p></p:notes>' }
  ]);
  const extractedPptx = await EldiruAiClient.extractOfficeTextFromZip(pptxBuf, 'pptx');
  assert.equal(extractedPptx.includes('[Slide 1]\nJudul Materi Kuliah'), true);
  assert.equal(extractedPptx.includes('[Catatan Slide 1]\nCatatan Dosen Slide 1'), true);
  assert.equal(extractedPptx.includes('[Slide 2]\nSlide Dua & Rumus'), true);
  assert.equal(extractedPptx.indexOf('[Slide 1]') < extractedPptx.indexOf('[Slide 2]'), true);

  const imgOnlyPptx = buildMinimalZip([
    { name: 'ppt/slides/slide1.xml', content: '<p:sld><p:cSld></p:cSld></p:sld>' },
    { name: 'ppt/media/image1.png', content: 'FAKEPNGDATA123' }
  ]);
  assert.equal(await EldiruAiClient.extractOfficeTextFromZip(imgOnlyPptx, 'pptx'), '');
  const extractedImgs = await EldiruAiClient.extractPptxImagesFromZip(imgOnlyPptx);
  assert.equal(extractedImgs.length, 1);
  assert.equal(extractedImgs[0].mimeType, 'image/png');
  assert.equal(extractedImgs[0].name, 'image1.png');

  const utf16Text = Buffer.from('Materi Kriptografi Klasik', 'utf16le');
  const h1 = Buffer.alloc(8);
  h1.writeUInt16LE(0x0000, 0);
  h1.writeUInt16LE(0x0fa0, 2);
  h1.writeUInt32LE(utf16Text.length, 4);
  const fakePpt = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), h1, utf16Text]);
  assert.equal(EldiruAiClient.extractLegacyPptText(fakePpt).includes('Materi Kriptografi Klasik'), true);

  const ctx = EldiruAiClient.normalizeAiContext({
    enabled: true,
    text: 'Fokus pakai definisi dosen.',
    files: [
      {
        id: '1',
        name: 'Pertemuan1.pptx',
        mimeType: EldiruAiClient.BINARY_MIME_BY_EXT.pptx,
        size: 100,
        kind: 'binary',
        textContent: extractedPptx,
        base64Data: 'UEsDBAo='
      },
      { id: '2', name: 'Modul.pdf', mimeType: 'application/pdf', size: 200, kind: 'binary', base64Data: 'JVBERi0xLjQ=' }
    ]
  });

  const scan = {
    meta: { quizTitle: 'Kuis Materi' },
    questions: [
      { qno: '1', qtype: 'multichoice', qtypeLabel: 'Pilihan Ganda', pageIndex: 0, questionTextPlain: 'Apa judul materi?', options: [] }
    ]
  };

  // Gemini Web gets BOTH raw .pptx and .pdf as native file chips
  const webAtts = EldiruAiClient.getBinaryContextAttachments(ctx, 'gemini_web');
  assert.equal(webAtts.length, 2);
  assert.equal(webAtts[0].name, 'Pertemuan1.pptx');
  assert.equal(webAtts[1].name, 'Modul.pdf');

  // Gemini API gets only PDF in inlineData, and receives extracted .pptx text in prompt
  const apiAtts = EldiruAiClient.getBinaryContextAttachments(ctx, 'gemini_api');
  assert.equal(apiAtts.length, 1);
  assert.equal(apiAtts[0].mimeType, 'application/pdf');

  const promptWithCtx = EldiruAiClient.buildQuizSolvePrompt(scan, EldiruUtils, ctx, 'gemini_api');
  assert.equal(promptWithCtx.includes('KONTEKS / MATERI REFERENSI KULIAH'), true);
  assert.equal(promptWithCtx.includes('Fokus pakai definisi dosen.'), true);
  assert.equal(promptWithCtx.includes('Judul Materi Kuliah'), true);
  assert.equal(promptWithCtx.includes('Modul.pdf'), true);

  const req = EldiruAiClient.buildGeminiApiRequest(promptWithCtx, { geminiApiKey: 'AIzaTest', geminiModel: 'gemini-2.5-flash' }, scan, ctx);
  assert.equal(req.body.contents[0].parts.some((p) => p.inlineData?.mimeType === 'application/pdf'), true);
  assert.equal(req.body.contents[0].parts.some((p) => p.inlineData?.mimeType === EldiruAiClient.BINARY_MIME_BY_EXT.pptx), false);

  const disabledPrompt = EldiruAiClient.buildQuizSolvePrompt(scan, EldiruUtils, { ...ctx, enabled: false });
  assert.equal(disabledPrompt.includes('KONTEKS / MATERI REFERENSI KULIAH'), false);
});

test('Eldiru course material parser detects course info, extracts materials, and enforces safety guards', () => {
  // 1. Detect course from quiz page breadcrumb
  const quizHtml = `
    <html><body class="path-mod-quiz course-742">
      <nav aria-label="breadcrumb">
        <ol class="breadcrumb">
          <li class="breadcrumb-item"><a href="https://eldiru.unsoed.ac.id/my/">Dashboard</a></li>
          <li class="breadcrumb-item"><a href="https://eldiru.unsoed.ac.id/course/view.php?id=742">Sistem Basis Data A</a></li>
          <li class="breadcrumb-item">UAS</li>
        </ol>
      </nav>
    </body></html>
  `;
  const quizDoc = parseHtmlDocument(quizHtml);
  const cInfo = EldiruUtils.extractCourseInfo(quizDoc, 'https://eldiru.unsoed.ac.id/mod/quiz/attempt.php?attempt=99');
  assert.equal(cInfo.courseId, '742');
  assert.equal(cInfo.courseName, 'Sistem Basis Data A');
  assert.equal(cInfo.courseUrl, 'https://eldiru.unsoed.ac.id/course/view.php?id=742');

  // 2. Fallback course detection from body class when breadcrumb is missing
  const bodyOnlyDoc = parseHtmlDocument('<html><body class="format-topics course-818"><main></main></body></html>');
  const cInfo2 = EldiruUtils.extractCourseInfo(bodyOnlyDoc, 'https://eldiru.unsoed.ac.id/mod/quiz/attempt.php?attempt=12');
  assert.equal(cInfo2.courseId, '818');
  assert.equal(cInfo2.courseUrl, 'https://eldiru.unsoed.ac.id/course/view.php?id=818');

  // 3. Parse Moodle course sections & enforce Group Selection + Assignment/Quiz safety guards
  const courseHtml = `
    <html><body class="course-742">
      <div class="page-header-headings"><h1>Sistem Basis Data A</h1></div>
      <ul>
        <li id="section-1" class="section main">
          <h3 class="sectionname">Pertemuan 1 - Pengantar</h3>
          <ul>
            <li class="activity modtype_resource">
              <a class="aalink" href="https://eldiru.unsoed.ac.id/mod/resource/view.php?id=101">
                <img class="activityicon" src="/theme/image.php/boost/core/1/f/pdf" alt="PDF">
                <span class="instancename">Modul 01 Normalisasi<span class="accesshide"> File</span></span>
              </a>
            </li>
            <li class="activity modtype_resource">
              <a class="aalink" href="https://eldiru.unsoed.ac.id/mod/resource/view.php?id=102">
                <img class="activityicon" src="/theme/image.php/boost/core/1/f/powerpoint" alt="PPTX">
                <span class="instancename">Slide Indexing PostgreSQL<span class="accesshide"> File</span></span>
              </a>
            </li>
            <li class="activity modtype_choicegroup">
              <a class="aalink" href="https://eldiru.unsoed.ac.id/mod/choicegroup/view.php?id=103">
                <span class="instancename">Pemilihan Kelompok Proyek</span>
              </a>
            </li>
            <li class="activity modtype_assign">
              <a class="aalink" href="https://eldiru.unsoed.ac.id/mod/assign/view.php?id=104">
                <span class="instancename">Tugas 1 ERD</span>
              </a>
            </li>
            <li class="activity modtype_quiz">
              <a class="aalink" href="https://eldiru.unsoed.ac.id/mod/quiz/view.php?id=105">
                <span class="instancename">Kuis 1</span>
              </a>
            </li>
          </ul>
        </li>
        <li id="section-2" class="section main">
          <h3 class="sectionname">Pertemuan 2 - Praktikum</h3>
          <ul>
            <li class="activity modtype_folder">
              <a class="aalink" href="https://eldiru.unsoed.ac.id/mod/folder/view.php?id=201">
                <span class="instancename">Kumpulan Dataset &amp; Slide<span class="accesshide"> Folder</span></span>
              </a>
            </li>
            <li class="activity modtype_page">
              <a class="aalink" href="https://eldiru.unsoed.ac.id/mod/page/view.php?id=202">
                <span class="instancename">Ringkasan Query SQL<span class="accesshide"> Page</span></span>
              </a>
            </li>
          </ul>
        </li>
      </ul>
    </body></html>
  `;
  const courseDoc = parseHtmlDocument(courseHtml);
  const mats = EldiruUtils.extractCourseMaterialsFromDocument(
    courseDoc,
    'https://eldiru.unsoed.ac.id/course/view.php?id=742'
  );
  assert.equal(mats.courseId, '742');
  assert.equal(mats.courseName, 'Sistem Basis Data A');
  assert.equal(mats.sections.length, 2);
  assert.equal(mats.totalItems, 4);
  assert.equal(mats.sections[0].items[0].title, 'Modul 01 Normalisasi');
  assert.equal(mats.sections[0].items[0].badge, 'PDF');
  assert.equal(mats.sections[0].items[1].title, 'Slide Indexing PostgreSQL');
  assert.equal(mats.sections[0].items[1].badge, 'PPTX');
  assert.equal(mats.sections[1].items[0].kind, 'folder');
  assert.equal(mats.sections[1].items[0].badge, 'FLDR');
  assert.equal(mats.sections[1].items[1].kind, 'page');
  assert.equal(mats.sections[1].items[1].badge, 'PAGE');

  // Verify safety guard explicitly blocks forbidden activities
  assert.equal(EldiruUtils.isForbiddenEldiruActivity('https://eldiru.unsoed.ac.id/mod/choicegroup/view.php?id=10&action=delchoice'), true);
  assert.equal(EldiruUtils.isForbiddenEldiruActivity('https://eldiru.unsoed.ac.id/mod/assign/view.php?id=20'), true);
  assert.equal(EldiruUtils.isForbiddenEldiruActivity('https://eldiru.unsoed.ac.id/mod/resource/view.php?id=30'), false);

  // 4. Resource wrapper, folder files, page text & Content-Disposition filename helpers
  const resDoc = parseHtmlDocument(
    '<div id="region-main"><div class="resourceworkaround"><a href="/pluginfile.php/99/mod_resource/content/1/Bab_3.pdf">Bab_3.pdf</a></div></div>'
  );
  assert.equal(
    EldiruUtils.resolveResourcePluginfileUrlFromDocument(resDoc, 'https://eldiru.unsoed.ac.id/mod/resource/view.php?id=101'),
    'https://eldiru.unsoed.ac.id/pluginfile.php/99/mod_resource/content/1/Bab_3.pdf'
  );

  const folderDoc = parseHtmlDocument(
    '<div class="foldertree"><a href="/pluginfile.php/12/mod_folder/content/0/Slide_A.pptx">Slide_A.pptx</a><a href="/pluginfile.php/12/mod_folder/content/0/Catatan.pdf">Catatan.pdf</a></div>'
  );
  const fFiles = EldiruUtils.extractFolderFilesFromDocument(folderDoc, 'https://eldiru.unsoed.ac.id/mod/folder/view.php?id=201');
  assert.equal(fFiles.length, 2);
  assert.equal(fFiles[0].title, 'Slide_A.pptx');

  const pageDoc = parseHtmlDocument(
    '<html><body><div class="page-header-headings"><h1>Ringkasan Query SQL</h1></div><div id="region-main"><div class="generalbox"><p>SELECT mengambil data dari tabel.</p></div></div></body></html>'
  );
  const pageExtracted = EldiruUtils.extractPageTextFromDocument(pageDoc, 'https://eldiru.unsoed.ac.id/mod/page/view.php?id=202');
  assert.equal(pageExtracted.title, 'Ringkasan Query SQL');
  assert.equal(pageExtracted.text.includes('SELECT mengambil data dari tabel.'), true);

  assert.equal(
    EldiruUtils.parseContentDispositionFilename("inline; filename*=UTF-8''Pertemuan%205%20%28Final%29.pptx"),
    'Pertemuan 5 (Final).pptx'
  );
  assert.equal(
    EldiruUtils.parseContentDispositionFilename('attachment; filename="Modul_3NF.pdf"'),
    'Modul_3NF.pdf'
  );

  // 5. Activity navigation ("Jump to..." + "Previous activity: materi KIP UNSOED") fallback & safety guard
  const navQuizDoc = parseHtmlDocument(`
    <html><body class="course-999">
      <div class="activity-navigation">
        <a id="prev-activity-link" href="/mod/resource/view.php?id=554759">Previous activity: materi KIP UNSOED</a>
        <select id="jump-to-activity">
          <option value="">Jump to...</option>
          <option value="/mod/resource/view.php?id=554759">materi KIP UNSOED</option>
          <option value="/mod/page/view.php?id=554755">Panduan KKN 2027</option>
          <option value="/mod/choicegroup/view.php?id=554750">Pemilihan Kelompok KKN</option>
          <option value="/mod/assign/view.php?id=554761">Pengumpulan Laporan</option>
        </select>
      </div>
    </body></html>
  `);
  const navMats = EldiruUtils.extractActivityNavMaterials(
    navQuizDoc,
    'https://eldiru.unsoed.ac.id/mod/quiz/attempt.php?attempt=998931&cmid=554760'
  );
  assert.equal(navMats.length, 2);
  assert.equal(navMats[0].title, 'materi KIP UNSOED');
  assert.equal(navMats[0].kind, 'resource');
  assert.equal(navMats[1].title, 'Panduan KKN 2027');
  assert.equal(navMats[1].kind, 'page');

  // 6. AGY model grouping into families + ordered Reasoning Effort tiers
  const grouped = EldiruAiClient.groupAgyModelsByFamily([
    { id: 'gemini-4-neon-high', name: 'Gemini 4 Neon (High)' },
    { id: 'gemini-4-neon-low', name: 'Gemini 4 Neon (Low)' },
    { id: 'gemini-4-neon-xhigh', name: 'Gemini 4 Neon (XHigh)' },
    { id: 'gemini-4-neon-medium', name: 'Gemini 4 Neon (Medium)' },
    { id: 'claude-sonnet-5-5-medium', name: 'Claude Sonnet 5.5 (Medium)' },
    { id: 'claude-sonnet-5-5-low', name: 'Claude Sonnet 5.5 (Low)' },
    { id: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)' },
    { id: 'gemini-pro-orchestrator', name: 'Orchestrator (Carbon)' }
  ]);
  assert.equal(grouped.length, 3);
  assert.equal(grouped[0].familyName, 'Gemini 4 Neon');
  assert.equal(grouped[0].vendor, 'gemini');
  assert.equal(grouped[0].isEffortFamily, true);
  assert.deepEqual(
    grouped[0].tiers.map((t) => t.label),
    ['Low', 'Medium', 'High', 'XHigh']
  );
  assert.equal(grouped[1].vendor, 'claude');
  assert.equal(grouped[2].vendor, 'orchestrator');
  assert.equal(grouped[2].isEffortFamily, false);
});
