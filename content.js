(() => {
  if (globalThis.__EDGE_LONG_SCREENSHOT_CONTENT_LOADED__) {
    return;
  }
  globalThis.__EDGE_LONG_SCREENSHOT_CONTENT_LOADED__ = true;

  let captureSession = null;
  let cancelCurrentSelection = null;

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    handleMessage(message)
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));

    return true;
  });

  async function handleMessage(message) {
    switch (message?.type) {
      case "BEGIN_REGION_SELECTION":
        beginRegionSelection();
        return {};

      case "PREPARE_CAPTURE":
        return prepareCapture(message.restorePosition);

      case "SET_CAPTURE_POSITION":
        return setCapturePosition(message);

      case "RESTORE_CAPTURE":
        await restoreCapture();
        return {};

      default:
        return {};
    }
  }

  function getPageHeight() {
    const body = document.body;
    const html = document.documentElement;

    return Math.max(
      body?.scrollHeight || 0,
      body?.offsetHeight || 0,
      html.scrollHeight,
      html.offsetHeight,
      html.clientHeight
    );
  }

  function getPageWidth() {
    const body = document.body;
    const html = document.documentElement;

    return Math.max(
      body?.scrollWidth || 0,
      body?.offsetWidth || 0,
      html.scrollWidth,
      html.offsetWidth,
      html.clientWidth
    );
  }

  function getMetrics() {
    return {
      scrollX: window.scrollX,
      scrollY: window.scrollY,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      pageWidth: getPageWidth(),
      pageHeight: getPageHeight(),
      devicePixelRatio: window.devicePixelRatio || 1
    };
  }

  function beginRegionSelection() {
    if (cancelCurrentSelection) {
      cancelCurrentSelection(false);
    }

    const originalPosition = {
      x: window.scrollX,
      y: window.scrollY
    };

    const host = document.createElement("div");
    host.id = "edge-long-screenshot-selection-host";
    Object.assign(host.style, {
      position: "fixed",
      inset: "0",
      zIndex: "2147483647",
      pointerEvents: "auto"
    });

    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        * { box-sizing: border-box; }
        .overlay {
          position: fixed;
          inset: 0;
          overflow: hidden;
          cursor: crosshair;
          background: rgba(12, 24, 38, 0.22);
          user-select: none;
          touch-action: none;
          font-family: "Segoe UI", "Microsoft YaHei", sans-serif;
        }
        .toolbar {
          position: fixed;
          top: 16px;
          left: 50%;
          transform: translateX(-50%);
          display: flex;
          align-items: center;
          gap: 12px;
          max-width: calc(100vw - 32px);
          border-radius: 10px;
          padding: 10px 12px;
          color: #fff;
          background: rgba(19, 33, 48, 0.94);
          box-shadow: 0 8px 26px rgba(0, 0, 0, 0.24);
          font-size: 13px;
          line-height: 1.4;
          pointer-events: none;
        }
        .cancel {
          flex: 0 0 auto;
          border: 1px solid rgba(255, 255, 255, 0.55);
          border-radius: 7px;
          padding: 5px 9px;
          color: #fff;
          background: transparent;
          cursor: pointer;
          pointer-events: auto;
        }
        .selection {
          position: fixed;
          display: none;
          border: 2px solid #4da3ff;
          background: rgba(77, 163, 255, 0.14);
          box-shadow: 0 0 0 99999px rgba(0, 0, 0, 0.28);
          pointer-events: none;
        }
        .size-label {
          position: absolute;
          left: 0;
          top: 100%;
          margin-top: 6px;
          border-radius: 5px;
          padding: 4px 7px;
          color: #fff;
          background: rgba(15, 28, 42, 0.92);
          font-size: 12px;
          white-space: nowrap;
        }
      </style>
      <div class="overlay">
        <div class="toolbar">
          <span>拖动选择区域；靠近顶部或底部会自动滚动。可先滚轮定位，按 Esc 取消。</span>
          <button class="cancel" type="button">取消</button>
        </div>
        <div class="selection">
          <span class="size-label"></span>
        </div>
      </div>
    `;

    const overlay = shadow.querySelector(".overlay");
    const selectionBox = shadow.querySelector(".selection");
    const sizeLabel = shadow.querySelector(".size-label");
    const cancelButton = shadow.querySelector(".cancel");

    document.documentElement.appendChild(host);

    let dragging = false;
    let pointerId = null;
    let startPoint = null;
    let currentPoint = null;
    let lastClientX = 0;
    let lastClientY = 0;
    let autoScrollFrame = null;
    let finished = false;

    function currentDocumentPoint() {
      return {
        x: lastClientX + window.scrollX,
        y: lastClientY + window.scrollY
      };
    }

    function normalizeRegion() {
      const pageWidth = getPageWidth();
      const pageHeight = getPageHeight();
      const left = Math.max(0, Math.min(startPoint.x, currentPoint.x));
      const top = Math.max(0, Math.min(startPoint.y, currentPoint.y));
      const right = Math.min(pageWidth, Math.max(startPoint.x, currentPoint.x));
      const bottom = Math.min(pageHeight, Math.max(startPoint.y, currentPoint.y));

      return {
        left,
        top,
        width: Math.max(0, right - left),
        height: Math.max(0, bottom - top)
      };
    }

    function renderSelection() {
      if (!dragging || !startPoint || !currentPoint) {
        return;
      }

      const region = normalizeRegion();
      const screenLeft = region.left - window.scrollX;
      const screenTop = region.top - window.scrollY;

      selectionBox.style.display = "block";
      selectionBox.style.left = `${screenLeft}px`;
      selectionBox.style.top = `${screenTop}px`;
      selectionBox.style.width = `${region.width}px`;
      selectionBox.style.height = `${region.height}px`;
      sizeLabel.textContent = `${Math.round(region.width)} × ${Math.round(region.height)} CSS 像素`;
    }

    function autoScrollLoop() {
      if (!dragging) {
        autoScrollFrame = null;
        return;
      }

      const edge = 55;
      const maxSpeed = 24;
      let deltaY = 0;

      if (lastClientY < edge) {
        deltaY = -maxSpeed * (1 - lastClientY / edge);
      } else if (lastClientY > window.innerHeight - edge) {
        deltaY = maxSpeed * (1 - (window.innerHeight - lastClientY) / edge);
      }

      if (Math.abs(deltaY) > 0.5) {
        window.scrollBy(0, deltaY);
        currentPoint = currentDocumentPoint();
        renderSelection();
      }

      autoScrollFrame = requestAnimationFrame(autoScrollLoop);
    }

    function cleanup(restorePosition) {
      if (finished) {
        return;
      }
      finished = true;
      dragging = false;

      if (autoScrollFrame !== null) {
        cancelAnimationFrame(autoScrollFrame);
      }

      document.removeEventListener("keydown", onKeyDown, true);
      host.remove();
      cancelCurrentSelection = null;

      if (restorePosition) {
        window.scrollTo(originalPosition.x, originalPosition.y);
      }
    }

    function cancelSelection(shouldNotify = true) {
      cleanup(true);
      if (shouldNotify) {
        chrome.runtime.sendMessage({ type: "REGION_SELECTION_CANCELLED" }).catch(() => {});
      }
    }

    cancelCurrentSelection = cancelSelection;

    function onPointerDown(event) {
      if (event.button !== 0 || finished) {
        return;
      }

      dragging = true;
      pointerId = event.pointerId;
      lastClientX = event.clientX;
      lastClientY = event.clientY;
      startPoint = currentDocumentPoint();
      currentPoint = { ...startPoint };
      overlay.setPointerCapture(pointerId);
      renderSelection();

      if (autoScrollFrame === null) {
        autoScrollFrame = requestAnimationFrame(autoScrollLoop);
      }
    }

    function onPointerMove(event) {
      if (!dragging || event.pointerId !== pointerId) {
        return;
      }

      lastClientX = event.clientX;
      lastClientY = event.clientY;
      currentPoint = currentDocumentPoint();
      renderSelection();
    }

    function onPointerUp(event) {
      if (!dragging || event.pointerId !== pointerId) {
        return;
      }

      lastClientX = event.clientX;
      lastClientY = event.clientY;
      currentPoint = currentDocumentPoint();
      const region = normalizeRegion();

      if (region.width < 8 || region.height < 8) {
        dragging = false;
        selectionBox.style.display = "none";
        startPoint = null;
        currentPoint = null;
        return;
      }

      cleanup(false);
      chrome.runtime.sendMessage({
        type: "REGION_SELECTED",
        region,
        restorePosition: originalPosition
      }).catch(() => {
        window.scrollTo(originalPosition.x, originalPosition.y);
      });
    }

    function onWheel(event) {
      event.preventDefault();
      window.scrollBy(0, event.deltaY);

      if (dragging) {
        currentPoint = currentDocumentPoint();
        renderSelection();
      }
    }

    function onKeyDown(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        cancelSelection(true);
      }
    }

    overlay.addEventListener("pointerdown", onPointerDown);
    overlay.addEventListener("pointermove", onPointerMove);
    overlay.addEventListener("pointerup", onPointerUp);
    overlay.addEventListener("pointercancel", onPointerUp);
    overlay.addEventListener("wheel", onWheel, { passive: false });
    cancelButton.addEventListener("pointerdown", (event) => {
      event.stopPropagation();
    });
    cancelButton.addEventListener("click", (event) => {
      event.stopPropagation();
      cancelSelection(true);
    });
    document.addEventListener("keydown", onKeyDown, true);
  }

  function collectFixedElements() {
    const result = [];
    const elements = document.querySelectorAll("body *");

    for (const element of elements) {
      const computedStyle = getComputedStyle(element);
      if (computedStyle.position !== "fixed" || computedStyle.display === "none") {
        continue;
      }

      result.push({
        element,
        visibilityValue: element.style.getPropertyValue("visibility"),
        visibilityPriority: element.style.getPropertyPriority("visibility")
      });
    }

    return result;
  }

  function setFixedElementsHidden(hidden) {
    if (!captureSession) {
      return;
    }

    for (const item of captureSession.fixedElements) {
      if (!item.element.isConnected) {
        continue;
      }

      if (hidden) {
        item.element.style.setProperty("visibility", "hidden", "important");
      } else if (item.visibilityValue) {
        item.element.style.setProperty(
          "visibility",
          item.visibilityValue,
          item.visibilityPriority
        );
      } else {
        item.element.style.removeProperty("visibility");
      }
    }
  }

  async function prepareCapture(restorePosition) {
    if (captureSession) {
      await restoreCapture();
    }

    const originalPosition = restorePosition || {
      x: window.scrollX,
      y: window.scrollY
    };

    const styleElement = document.createElement("style");
    styleElement.id = "edge-long-screenshot-capture-style";
    styleElement.textContent = `
      html.edge-long-screenshot-capturing {
        scroll-behavior: auto !important;
        scrollbar-width: none !important;
      }
      html.edge-long-screenshot-capturing::-webkit-scrollbar,
      html.edge-long-screenshot-capturing body::-webkit-scrollbar {
        width: 0 !important;
        height: 0 !important;
        display: none !important;
      }
      html.edge-long-screenshot-capturing *,
      html.edge-long-screenshot-capturing *::before,
      html.edge-long-screenshot-capturing *::after {
        animation-play-state: paused !important;
        caret-color: transparent !important;
      }
    `;

    document.documentElement.appendChild(styleElement);
    document.documentElement.classList.add("edge-long-screenshot-capturing");

    captureSession = {
      originalPosition,
      styleElement,
      fixedElements: collectFixedElements()
    };

    await waitForPageToSettle(80);
    return getMetrics();
  }

  async function setCapturePosition({ x, y, hideFixed }) {
    if (!captureSession) {
      throw new Error("截图会话尚未初始化");
    }

    setFixedElementsHidden(Boolean(hideFixed));
    window.scrollTo(x, y);
    await waitForPageToSettle(260);
    return getMetrics();
  }

  async function restoreCapture() {
    if (!captureSession) {
      return;
    }

    const session = captureSession;
    captureSession = null;

    for (const item of session.fixedElements) {
      if (!item.element.isConnected) {
        continue;
      }

      if (item.visibilityValue) {
        item.element.style.setProperty(
          "visibility",
          item.visibilityValue,
          item.visibilityPriority
        );
      } else {
        item.element.style.removeProperty("visibility");
      }
    }

    session.styleElement.remove();
    document.documentElement.classList.remove("edge-long-screenshot-capturing");
    window.scrollTo(session.originalPosition.x, session.originalPosition.y);
    await waitForPageToSettle(80);
  }

  function waitForPageToSettle(extraDelay) {
    return new Promise((resolve) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          window.setTimeout(resolve, extraDelay);
        });
      });
    });
  }
})();
