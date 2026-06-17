const translateBtn = document.getElementById('translateBtn');
const restoreBtn = document.getElementById('restoreBtn');
const cacheBtn = document.getElementById('cacheBtn');
const forceBtn = document.getElementById('forceBtn');
const afterRestore = document.getElementById('afterRestore');
const status = document.getElementById('status');

function setStatus(msg, type = '') {
  status.textContent = msg;
  status.className = 'status' + (type ? ' ' + type : '');
}

// 隐藏所有操作按钮
function hideAllBtns() {
  translateBtn.style.display = 'none';
  restoreBtn.style.display = 'none';
  afterRestore.style.display = 'none';
}

// 显示指定按钮
function showBtns(...btns) {
  hideAllBtns();
  btns.forEach(btn => {
    if (btn === afterRestore) {
      afterRestore.style.display = 'flex';
      cacheBtn.disabled = false;
      forceBtn.disabled = false;
    } else {
      btn.style.display = 'block';
      btn.disabled = false;
    }
  });
}

// 通用翻译函数
async function doTranslate(forceRefresh = false) {
  cacheBtn.disabled = true;
  forceBtn.disabled = true;
  translateBtn.disabled = true;
  setStatus(forceRefresh ? '正在重新翻译（调接口）...' : '正在翻译中，请稍候...');

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  if (!tab || !tab.id) {
    setStatus('无法获取当前标签页', 'error');
    showBtns(translateBtn);
    return;
  }

  // 监听翻译进度
  const progressListener = (msg) => {
    if (msg && msg.type === 'progress') setStatus(msg.msg);
  };
  chrome.runtime.onMessage.addListener(progressListener);

  // 注入 content script
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content.js']
    });
  } catch (e) {
    setStatus('无法在此页面注入脚本（系统页面）', 'error');
    chrome.runtime.onMessage.removeListener(progressListener);
    showBtns(translateBtn);
    return;
  }

  // 发送翻译指令
  chrome.tabs.sendMessage(tab.id, { action: 'translate', forceRefresh }, (response) => {
    chrome.runtime.onMessage.removeListener(progressListener);

    if (chrome.runtime.lastError) {
      setStatus('通信失败：' + chrome.runtime.lastError.message, 'error');
      showBtns(translateBtn);
      return;
    }

    if (response && response.success) {
      const cacheInfo = response.cacheSize > 0 ? `（缓存 ${response.cacheSize} 条）` : '';
      const msg = response.count
        ? `翻译完成！已翻译 ${response.count} 处内容 ${cacheInfo}`
        : '没有需要翻译的内容';
      setStatus(msg, 'success');
      // 翻译完成后：显示恢复按钮
      showBtns(restoreBtn);
    } else {
      setStatus('翻译失败：' + (response?.error || '未知错误'), 'error');
      showBtns(translateBtn);
    }
  });
}

// 首次翻译（使用缓存）
translateBtn.addEventListener('click', () => doTranslate(false));

// 缓存快速翻译
cacheBtn.addEventListener('click', () => doTranslate(false));

// 重新翻译（调接口）
forceBtn.addEventListener('click', () => doTranslate(true));

// 恢复原文
restoreBtn.addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return;

  chrome.tabs.sendMessage(tab.id, { action: 'restore' }, (response) => {
    if (response && response.success) {
      setStatus('已恢复原文，请选择翻译方式 ⬆️', 'success');
      // 恢复后同时显示两个翻译选项
      showBtns(afterRestore);
    }
  });
});
