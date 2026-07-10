const OFFSCREEN_DOCUMENT_PATH = "offscreen.html";
const CAPTURE_INTERVAL_MS = 620;

let creatingOffscreenDocument = null;
let extensionState = createInitialState();
let activeCaptureTabId = null;
let selectionTabId = null;

function createInitialState() {
  return {
    busy: false,
    kind: "idle",
    status: "准备截图"
  };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message?.type) {
    case "GET_STATE":
      sendResponse({ state: extensionState });
      return false;

    case "START_FULL_CAPTURE":
      startFullCapture()
        .then(() => sendResponse({ ok: true }))
        .catch((error) => sendResponse({ ok: false, error: error.message }));
      return true;

    case "START_REGION_SELECTION":
      startRegionSelection()
        .then(() => sendResponse({ ok: true }))
        .catch((error) => sendResponse({ ok: false, error: error.message }));
      return true;

    case "REGION_SELECTED":
      handleSelectedRegion(message, sender);
      sendResponse({ ok: true });
      return false;

    case "REGION_SELECTION_CANCELLED":
      if (!sender.tab || selectionTabId === null || sender.tab.id === selectionTabId) {
        selectionTabId = null;
        activeCaptureTabId = null;
        updateState({ busy: false, kind: "idle", status: "已取消区域选择" });
      }
      sendResponse({ ok: true });
      return false;

    default:
      return false;
  }
});

async function startFullCapture() {
  assertNotBusy();
  const tab = await getActiveTab();
  validateTab(tab);

  activeCaptureTabId = tab.id;
  updateState({ busy: true, kind: "working", status: "正在准备页面..." });

  try {
    await ensureContentScript(tab.id);
  } catch (error) {
    activeCaptureTabId = null;
    updateState({ busy: false, kind: "error", status: `截图失败：${friendlyError(error)}` });
    throw new Error(friendlyError(error));
  }

  // 不等待任务结束，popup 即使关闭，后台仍会继续调用扩展 API 完成截图。
  capturePage(tab, null, null).catch(() => {});
}

async function startRegionSelection() {
  assertNotBusy();
  const tab = await getActiveTab();
  validateTab(tab);

  activeCaptureTabId = tab.id;
  selectionTabId = tab.id;
  updateState({
    busy: true,
    kind: "working",
    status: "请在网页中拖动选择区域，按 Esc 可取消"
  });

  try {
    await ensureContentScript(tab.id);
    const response = await chrome.tabs.sendMessage(tab.id, {
      type: "BEGIN_REGION_SELECTION"
    });
    assertContentResponse(response);
  } catch (error) {
    selectionTabId = null;
    activeCaptureTabId = null;
    updateState({ busy: false, kind: "error", status: `截图失败：${friendlyError(error)}` });
    throw new Error(friendlyError(error));
  }
}

function handleSelectedRegion(message, sender) {
  const tab = sender.tab;
  if (!tab?.id) {
    return;
  }

  if (activeCaptureTabId !== null && activeCaptureTabId !== tab.id) {
    updateState({ busy: false, kind: "error", status: "截图失败：另一个标签页正在截图" });
    return;
  }

  activeCaptureTabId = tab.id;
  selectionTabId = null;
  updateState({ busy: true, kind: "working", status: "正在准备区域截图..." });

  capturePage(tab, message.region, message.restorePosition).catch(() => {});
}

async function capturePage(tab, requestedRegion, restorePosition) {
  let prepared = false;
  let stitchStarted = false;
  let downloaded = false;

  try {
    validateTab(tab);
    await ensureOffscreenDocument();
    await sendToOffscreen({ type: "RESET_STITCH" });

    const prepareResponse = await chrome.tabs.sendMessage(tab.id, {
      type: "PREPARE_CAPTURE",
      restorePosition
    });
    assertContentResponse(prepareResponse);
    prepared = true;

    const metrics = prepareResponse;
    const targetRect = requestedRegion
      ? normalizeRegion(requestedRegion, metrics)
      : {
          left: 0,
          top: 0,
          width: metrics.viewportWidth,
          height: metrics.pageHeight
        };

    if (targetRect.width < 1 || targetRect.height < 1) {
      throw new Error("所选区域为空");
    }

    await sendToOffscreen({
      type: "BEGIN_STITCH",
      targetRect
    });
    stitchStarted = true;

    const scrollPositions = buildScrollPositions(targetRect, metrics);
    const captureX = clamp(
      targetRect.left,
      0,
      Math.max(0, metrics.pageWidth - metrics.viewportWidth)
    );

    let lastCaptureTime = 0;

    for (let index = 0; index < scrollPositions.length; index += 1) {
      await assertTargetTabIsActive(tab.id);

      updateState({
        busy: true,
        kind: "working",
        status: `正在滚动并截图...（${index + 1}/${scrollPositions.length}）`
      });

      const positionResponse = await chrome.tabs.sendMessage(tab.id, {
        type: "SET_CAPTURE_POSITION",
        x: captureX,
        y: scrollPositions[index],
        hideFixed: index > 0
      });
      assertContentResponse(positionResponse);

      const elapsed = Date.now() - lastCaptureTime;
      if (elapsed < CAPTURE_INTERVAL_MS) {
        await delay(CAPTURE_INTERVAL_MS - elapsed);
      }

      const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
        format: "png"
      });
      lastCaptureTime = Date.now();

      await sendToOffscreen({
        type: "ADD_STITCH_FRAME",
        frame: {
          dataUrl,
          scrollX: positionResponse.scrollX,
          scrollY: positionResponse.scrollY,
          viewportWidth: positionResponse.viewportWidth,
          viewportHeight: positionResponse.viewportHeight
        }
      });
    }

    updateState({ busy: true, kind: "working", status: "正在拼接图片..." });
    const result = await sendToOffscreen({ type: "FINISH_STITCH" });

    updateState({ busy: true, kind: "working", status: "截图完成，正在下载" });
    const filename = `fullpage-screenshot-${Date.now()}.png`;
    try {
      await chrome.downloads.download({
        url: result.url,
        filename,
        saveAs: true
      });
    } catch (_blobUrlError) {
      // 个别 Chromium 环境不接受其他扩展上下文创建的 blob URL，退回 data URL。
      const fallback = await sendToOffscreen({
        type: "GET_DATA_URL",
        url: result.url
      });
      await chrome.downloads.download({
        url: fallback.dataUrl,
        filename,
        saveAs: true
      });
    }
    downloaded = true;

    await sendToOffscreen({
      type: "REVOKE_URL_LATER",
      url: result.url
    });

    updateState({
      busy: false,
      kind: "success",
      status: result.downscaled
        ? "截图完成，图片因页面过长已自动缩小并开始下载"
        : "截图完成，PNG 已开始下载"
    });
  } catch (error) {
    const message = friendlyError(error);
    updateState({ busy: false, kind: "error", status: `截图失败：${message}` });

    if (stitchStarted && !downloaded) {
      sendToOffscreen({ type: "RESET_STITCH" }).catch(() => {});
    }

    throw error;
  } finally {
    if (prepared) {
      try {
        await chrome.tabs.sendMessage(tab.id, { type: "RESTORE_CAPTURE" });
      } catch (_error) {
        // 页面被关闭或跳转时无法恢复，只能忽略。
      }
    }

    activeCaptureTabId = null;
    selectionTabId = null;
  }
}

function normalizeRegion(region, metrics) {
  const left = clamp(Number(region.left) || 0, 0, metrics.pageWidth);
  const top = clamp(Number(region.top) || 0, 0, metrics.pageHeight);
  const right = clamp(left + (Number(region.width) || 0), left, metrics.pageWidth);
  const bottom = clamp(top + (Number(region.height) || 0), top, metrics.pageHeight);

  const width = Math.min(right - left, metrics.viewportWidth);

  return {
    left,
    top,
    width,
    height: bottom - top
  };
}

function buildScrollPositions(targetRect, metrics) {
  const positions = [];
  const viewportHeight = metrics.viewportHeight;
  const maxScrollY = Math.max(0, metrics.pageHeight - viewportHeight);
  const targetBottom = targetRect.top + targetRect.height;

  let desiredY = targetRect.top;
  let safetyCounter = 0;

  while (safetyCounter < 10000) {
    const actualY = clamp(desiredY, 0, maxScrollY);

    if (positions.length === 0 || Math.abs(positions[positions.length - 1] - actualY) > 0.5) {
      positions.push(actualY);
    }

    if (actualY + viewportHeight >= targetBottom - 0.5 || actualY >= maxScrollY) {
      break;
    }

    desiredY += viewportHeight;
    safetyCounter += 1;
  }

  if (safetyCounter >= 10000) {
    throw new Error("页面高度异常，已停止截图");
  }

  return positions;
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) {
    throw new Error("找不到当前标签页");
  }
  return tab;
}

function validateTab(tab) {
  if (!tab?.id || !tab.url) {
    throw new Error("无法访问当前标签页");
  }

  let url;
  try {
    url = new URL(tab.url);
  } catch (_error) {
    throw new Error("当前页面地址无效");
  }

  if (!/^https?:$/.test(url.protocol)) {
    throw new Error("仅支持普通 http/https 网页，不支持 edge://、chrome://、扩展页或 PDF 查看器");
  }
}

function assertNotBusy() {
  if (extensionState.busy || activeCaptureTabId !== null) {
    throw new Error("已有截图任务正在进行，请稍后再试");
  }
}

async function ensureContentScript(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content.js"]
  });
}

async function assertTargetTabIsActive(tabId) {
  const tab = await chrome.tabs.get(tabId);
  if (!tab.active) {
    throw new Error("截图期间请保持目标标签页为当前活动标签页");
  }
}

function assertContentResponse(response) {
  if (!response?.ok) {
    throw new Error(response?.error || "网页脚本没有响应");
  }
}

async function ensureOffscreenDocument() {
  const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_DOCUMENT_PATH);

  if (chrome.runtime.getContexts) {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [offscreenUrl]
    });

    if (contexts.length > 0) {
      return;
    }
  }

  if (!creatingOffscreenDocument) {
    creatingOffscreenDocument = chrome.offscreen.createDocument({
      url: OFFSCREEN_DOCUMENT_PATH,
      reasons: ["BLOBS"],
      justification: "使用隐藏的 canvas 拼接多张网页截图，并生成可下载的 PNG Blob。"
    }).finally(() => {
      creatingOffscreenDocument = null;
    });
  }

  try {
    await creatingOffscreenDocument;
  } catch (error) {
    // 多个调用并发时，另一个调用可能已经创建成功。
    if (!String(error.message).includes("single offscreen document")) {
      throw error;
    }
  }
}

async function sendToOffscreen(message) {
  const response = await chrome.runtime.sendMessage({
    target: "offscreen",
    ...message
  });

  if (!response?.ok) {
    throw new Error(response?.error || "隐藏拼接页面没有响应");
  }

  return response;
}

function updateState(nextState) {
  extensionState = {
    ...extensionState,
    ...nextState
  };

  chrome.runtime.sendMessage({
    type: "STATE_UPDATE",
    state: extensionState
  }).catch(() => {
    // popup 未打开时没有接收方，这是正常情况。
  });
}

function friendlyError(error) {
  const rawMessage = error?.message || String(error);

  if (rawMessage.includes("Cannot access contents of url")) {
    return "浏览器不允许扩展访问此页面";
  }
  if (rawMessage.includes("The extensions gallery cannot be scripted")) {
    return "浏览器扩展商店页面不允许注入脚本";
  }
  if (rawMessage.includes("No tab with id")) {
    return "目标标签页已关闭";
  }
  if (rawMessage.includes("active tab")) {
    return "截图期间目标标签页不再处于活动状态";
  }

  return rawMessage;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
