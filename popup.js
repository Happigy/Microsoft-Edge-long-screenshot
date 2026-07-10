const fullPageButton = document.getElementById("fullPageButton");
const regionButton = document.getElementById("regionButton");
const statusPanel = document.querySelector(".status-panel");
const statusText = document.getElementById("statusText");

function renderState(state) {
  const safeState = state || {};
  statusText.textContent = safeState.status || "准备截图";
  statusPanel.dataset.kind = safeState.kind || "idle";

  const disabled = Boolean(safeState.busy);
  fullPageButton.disabled = disabled;
  regionButton.disabled = disabled;
}

async function loadCurrentState() {
  try {
    const response = await chrome.runtime.sendMessage({ type: "GET_STATE" });
    if (response?.state) {
      renderState(response.state);
    }
  } catch (error) {
    renderState({
      busy: false,
      kind: "error",
      status: `无法读取扩展状态：${error.message}`
    });
  }
}

async function startCapture(type) {
  renderState({
    busy: true,
    kind: "working",
    status: type === "START_FULL_CAPTURE" ? "正在准备完整页面截图..." : "正在打开区域选择..."
  });

  try {
    const response = await chrome.runtime.sendMessage({ type });
    if (!response?.ok) {
      throw new Error(response?.error || "启动截图失败");
    }

    // 区域选择需要用户回到网页操作，因此主动关闭 popup。
    if (type === "START_REGION_SELECTION") {
      window.setTimeout(() => window.close(), 180);
    }
  } catch (error) {
    renderState({
      busy: false,
      kind: "error",
      status: `截图失败：${error.message}`
    });
  }
}

fullPageButton.addEventListener("click", () => {
  startCapture("START_FULL_CAPTURE");
});

regionButton.addEventListener("click", () => {
  startCapture("START_REGION_SELECTION");
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "STATE_UPDATE") {
    renderState(message.state);
  }
});

loadCurrentState();
