// background.js - 处理翻译 API 请求

// 简单语言检测（基于字符集）
function detectLang(text) {
  // 日文假名
  if (/[\u3040-\u309f\u30a0-\u30ff]/.test(text)) return 'ja';
  // 韩文
  if (/[\uac00-\ud7af\u1100-\u11ff]/.test(text)) return 'ko';
  // 俄文（西里尔字母）
  if (/[\u0400-\u04ff]/.test(text)) return 'ru';
  // 阿拉伯文
  if (/[\u0600-\u06ff]/.test(text)) return 'ar';
  // 法文特征
  if (/[àâçéèêëîïôûùüÿœæ]/i.test(text)) return 'fr';
  // 德文特征
  if (/[äöüß]/i.test(text)) return 'de';
  // 西班牙文特征
  if (/[ñ¿¡]/i.test(text)) return 'es';
  // 葡萄牙文特征
  if (/[ãõ]/i.test(text)) return 'pt';
  // 默认英文
  return 'en';
}

// ========== MyMemory API（国内可用）==========
async function translateWithMyMemory(text) {
  const srcLang = detectLang(text);
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${srcLang}|zh-CN&de=translator@example.com`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`MyMemory API 错误: ${res.status}`);
  const data = await res.json();
  if (data.responseStatus === 200) {
    return data.responseData.translatedText;
  }
  throw new Error(data.responseDetails || '翻译失败');
}

// ========== Google Translate API（备用）==========
async function translateWithGoogle(text) {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t&q=${encodeURIComponent(text)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Google API 错误: ${res.status}`);
  const data = await res.json();
  return data[0].map(item => item[0]).join('');
}

// ========== 主翻译函数 ==========
async function translateText(text) {
  // 优先 MyMemory（国内可用），失败回退 Google
  try {
    return await translateWithMyMemory(text);
  } catch (e1) {
    console.warn('MyMemory 失败，尝试 Google:', e1.message);
    try {
      return await translateWithGoogle(text);
    } catch (e2) {
      throw new Error(`两个翻译 API 均失败: ${e1.message} / ${e2.message}`);
    }
  }
}

// 批量翻译：按字符上限分组，减少请求数
async function batchTranslate(texts) {
  const SEP = ' ||| ';
  const MAX_CHARS = 500; // MyMemory 单次请求最大字符数（保守值）
  const results = new Array(texts.length);
  let i = 0;

  while (i < texts.length) {
    // 将多条文本合并成一批，不超过字符上限
    let batch = [];
    let totalLen = 0;
    let j = i;
    while (j < texts.length) {
      const t = texts[j];
      if (totalLen + t.length + SEP.length > MAX_CHARS && batch.length > 0) break;
      batch.push(t);
      totalLen += t.length + SEP.length;
      j++;
    }

    const combined = batch.join(SEP);
    try {
      const translated = await translateText(combined);
      const parts = translated.split('|||').map(s => s.trim());
      for (let k = 0; k < batch.length; k++) {
        results[i + k] = parts[k] || batch[k];
      }
    } catch (e) {
      // 整批失败，逐条重试
      for (let k = 0; k < batch.length; k++) {
        try {
          results[i + k] = await translateText(batch[k]);
        } catch (_) {
          results[i + k] = batch[k]; // 最终失败保留原文
        }
      }
    }

    i = j;
    // 避免触发限流
    await new Promise(r => setTimeout(r, 200));
  }

  return results;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'translateBatch') {
    batchTranslate(message.texts)
      .then(results => sendResponse({ success: true, results }))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true; // 保持异步响应通道
  }
});
