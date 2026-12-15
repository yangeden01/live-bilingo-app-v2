import { toSimplified, ChineseVariant } from './chineseConverter';

/**
 * 介面跟著「繁／簡」設定一起換（BLG-06）。
 *
 * 介面文字散在幾十個元件裡，逐一包 convertChinese 容易漏，所以在畫面這一層統一處理：
 * 選簡體時，把畫面上所有中文文字節點與 placeholder／title／aria-label 轉成簡體，並記下原文；
 * 之後 React 重畫時寫回繁體，MutationObserver 會再轉一次。切回繁體時把原文還回去。
 *
 * 不轉：輸入框裡使用者正在打的字（input／textarea 的 value 不是文字節點）、script／style，
 * 以及標了 data-keep-chinese 的區塊。
 */

const CJK = /[㐀-鿿豈-﫿]/;
const ATTRS = ['placeholder', 'title', 'aria-label'] as const;
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'NOSCRIPT']);

// 不用 WeakRef（舊版 WebView 沒有）；切回繁體時走一遍畫面還原，離開畫面的節點交給垃圾回收
let textOriginals = new WeakMap<Text, string>();
let attrOriginals = new WeakMap<Element, Map<string, string>>();
let originalLang: string | null = null;

let observer: MutationObserver | null = null;
let current: ChineseVariant = 'traditional';

function isSkipped(node: Node): boolean {
  for (let el: Node | null = node.nodeType === Node.ELEMENT_NODE ? node : node.parentNode; el; el = el.parentNode) {
    if (el.nodeType !== Node.ELEMENT_NODE) continue;
    const e = el as Element;
    if (SKIP_TAGS.has(e.tagName) || e.hasAttribute('data-keep-chinese')) return true;
  }
  return false;
}

function convertTextNode(node: Text): void {
  const value = node.nodeValue ?? '';
  if (!CJK.test(value) || isSkipped(node)) return;
  const simplified = toSimplified(value);
  if (simplified === value) return;
  textOriginals.set(node, value);
  node.nodeValue = simplified;
}

function convertAttributes(el: Element): void {
  if (isSkipped(el)) return;
  for (const name of ATTRS) {
    const value = el.getAttribute(name);
    if (!value || !CJK.test(value)) continue;
    const simplified = toSimplified(value);
    if (simplified === value) continue;
    let saved = attrOriginals.get(el);
    if (!saved) {
      saved = new Map();
      attrOriginals.set(el, saved);
    }
    saved.set(name, value);
    el.setAttribute(name, simplified);
  }
}

function convertTree(root: Node): void {
  if (root.nodeType === Node.TEXT_NODE) {
    convertTextNode(root as Text);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
  if (root.nodeType === Node.ELEMENT_NODE) {
    if (isSkipped(root)) return;
    convertAttributes(root as Element);
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) convertTextNode(n as Text);
    else convertAttributes(n as Element);
  }
}

function restoreAll(): void {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) {
      const original = textOriginals.get(n as Text);
      if (original !== undefined && n.nodeValue === toSimplified(original)) n.nodeValue = original;
    } else {
      const el = n as Element;
      attrOriginals.get(el)?.forEach((original, name) => {
        if (el.getAttribute(name) === toSimplified(original)) el.setAttribute(name, original);
      });
    }
  }
  textOriginals = new WeakMap();
  attrOriginals = new WeakMap();
}

/** 依設定開關全介面簡體；重複呼叫同一個值不會做事。 */
export function applyUiChineseVariant(variant: ChineseVariant): void {
  if (typeof document === 'undefined' || variant === current) return;
  current = variant;

  if (variant === 'simplified') {
    convertTree(document.body);
    observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'characterData') convertTextNode(m.target as Text);
        else if (m.type === 'attributes') convertAttributes(m.target as Element);
        else m.addedNodes.forEach(convertTree);
      }
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: [...ATTRS],
    });
    originalLang = document.documentElement.getAttribute('lang');
    document.documentElement.lang = 'zh-CN';
  } else {
    observer?.disconnect();
    observer = null;
    restoreAll();
    if (originalLang) document.documentElement.lang = originalLang;
    else document.documentElement.removeAttribute('lang');
  }
}
