// content.js - 页面 DOM 翻译脚本

(() => {
  if (window.__translatorInjected) return;
  window.__translatorInjected = true;

  const originalTexts = new Map();
  // 翻译缓存：原文 -> 译文（跨页面生命周期持久化）
  const translationCache = new Map();

  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'EMBED',
    'SVG', 'CODE', 'PRE', 'KBD', 'SAMP', 'VAR', 'TEXTAREA', 'INPUT'
  ]);

  function hasChinese(str) {
    return /[\u4e00-\u9fff]/.test(str);
  }

  function shouldTranslate(text) {
    const trimmed = text.trim();
    if (!trimmed) return false;
    if (trimmed.length < 2) return false;
    if (/^[\d\s\W]+$/.test(trimmed)) return false;
    if (hasChinese(trimmed)) return false;
    return true;
  }

  function collectTextNodes(root) {
    const nodes = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.parentElement) return NodeFilter.FILTER_REJECT;
        if (SKIP_TAGS.has(node.parentElement.tagName)) return NodeFilter.FILTER_REJECT;
        if (node.parentElement.isContentEditable) return NodeFilter.FILTER_REJECT;
        if (shouldTranslate(node.nodeValue)) return NodeFilter.FILTER_ACCEPT;
        return NodeFilter.FILTER_REJECT;
      }
    });
    while (walker.nextNode()) nodes.push(walker.currentNode);
    return nodes;
  }

  // 分块发送文本，避免超时
  const CHUNK_SIZE = 30;

  // 仅翻译缓存未命中的文本
  async function fetchTranslations(texts, sendProgress) {
    const results = new Array(texts.length);
    const uncachedIndices = [];
    const uncachedTexts = [];

    // 先查缓存
    texts.forEach((text, i) => {
      if (translationCache.has(text)) {
        results[i] = translationCache.get(text);
      } else {
        uncachedIndices.push(i);
        uncachedTexts.push(text);
      }
    });

    const cachedCount = texts.length - uncachedTexts.length;
    if (cachedCount > 0) {
      sendProgress(`缓存命中 ${cachedCount} / ${texts.length} 条`);
    }

    // 无未命中，直接返回
    if (uncachedTexts.length === 0) return results;

    // 分块请求 API（仅未命中部分）
    const apiResults = [];
    for (let i = 0; i < uncachedTexts.length; i += CHUNK_SIZE) {
      const chunk = uncachedTexts.slice(i, i + CHUNK_SIZE);
      const done = cachedCount + Math.min(i + CHUNK_SIZE, uncachedTexts.length);
      sendProgress(`正在翻译 ${done} / ${texts.length} ...`);

      const response = await chrome.runtime.sendMessage({
        action: 'translateBatch',
        texts: chunk
      });

      if (!response || !response.success) {
        // 失败，剩余部分保留原文
        for (let k = i; k < uncachedTexts.length; k++) apiResults.push(uncachedTexts[k]);
        break;
      }
      apiResults.push(...response.results);
    }

    // 合并结果并写入缓存
    uncachedIndices.forEach((origIdx, k) => {
      results[origIdx] = apiResults[k];
      if (apiResults[k] && apiResults[k] !== uncachedTexts[k]) {
        translationCache.set(uncachedTexts[k], apiResults[k]);
      }
    });

    return results;
  }

  async function translatePage(sendProgress, forceRefresh = false) {
    if (forceRefresh) {
      // 清除缓存，强制重新翻译
      translationCache.clear();
    }

    const textNodes = collectTextNodes(document.body);
    if (textNodes.length === 0) {
      return { success: true, message: '没有需要翻译的内容' };
    }

    const texts = textNodes.map(n => n.nodeValue);
    const allResults = await fetchTranslations(texts, sendProgress);

    // 替换文本节点
    let translatedCount = 0;
    textNodes.forEach((node, i) => {
      if (allResults[i] && allResults[i] !== texts[i]) {
        originalTexts.set(node, node.nodeValue);
        node.nodeValue = allResults[i];
        translatedCount++;
      }
    });

    // 翻译页面标题（也走缓存）
    if (document.title && !hasChinese(document.title)) {
      if (translationCache.has(document.title)) {
        document.title = translationCache.get(document.title);
      } else {
        const titleRes = await chrome.runtime.sendMessage({
          action: 'translateBatch',
          texts: [document.title]
        });
        if (titleRes?.success && titleRes.results[0]) {
          translationCache.set(document.title, titleRes.results[0]);
          document.title = titleRes.results[0];
        }
      }
    }

    return {
      success: true,
      count: translatedCount,
      total: textNodes.length,
      cacheSize: translationCache.size
    };
  }

  function restorePage() {
    for (const [node, text] of originalTexts.entries()) {
      node.nodeValue = text;
    }
    originalTexts.clear();
    return { success: true };
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'translate') {
      const forceRefresh = !!message.forceRefresh;
      translatePage((progressMsg) => {
        try { chrome.runtime.sendMessage({ type: 'progress', msg: progressMsg }); } catch(_) {}
      }, forceRefresh).then(res => sendResponse(res))
        .catch(err => sendResponse({ success: false, error: err.message }));
      return true;
    }
    if (message.action === 'restore') {
      sendResponse(restorePage());
    }
  });
})();
