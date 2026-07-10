const MAX_CANVAS_DIMENSION = 32767;
const MAX_CANVAS_AREA = 268_000_000;
const MIN_OUTPUT_SCALE = 0.1;

let stitchSession = null;
const generatedResources = new Map();

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== "offscreen") {
    return undefined;
  }

  handleMessage(message)
    .then((result) => sendResponse({ ok: true, ...result }))
    .catch((error) => sendResponse({ ok: false, error: error.message }));

  return true;
});

async function handleMessage(message) {
  switch (message.type) {
    case "BEGIN_STITCH":
      stitchSession = {
        target: message.targetRect,
        canvas: null,
        context: null,
        outputScale: null,
        nativeScale: null,
        downscaled: false,
        frameCount: 0
      };
      return {};

    case "ADD_STITCH_FRAME":
      await addFrame(message.frame);
      return {};

    case "FINISH_STITCH":
      return finishStitch();

    case "RESET_STITCH":
      stitchSession = null;
      return {};

    case "GET_DATA_URL":
      return { dataUrl: await getDataUrl(message.url) };

    case "REVOKE_URL_LATER":
      revokeUrlLater(message.url);
      return {};

    default:
      return {};
  }
}

async function addFrame(frame) {
  if (!stitchSession) {
    throw new Error("拼接会话尚未初始化");
  }

  const image = await loadImage(frame.dataUrl);

  if (!stitchSession.canvas) {
    initializeCanvas(image, frame);
  }

  drawFrame(image, frame);
  stitchSession.frameCount += 1;
}

function initializeCanvas(image, frame) {
  const target = stitchSession.target;
  const nativeScaleX = image.naturalWidth / frame.viewportWidth;
  const nativeScaleY = image.naturalHeight / frame.viewportHeight;
  const nativeScale = Math.min(nativeScaleX, nativeScaleY);

  const dimensionScale = Math.min(
    MAX_CANVAS_DIMENSION / target.width,
    MAX_CANVAS_DIMENSION / target.height
  );
  const areaScale = Math.sqrt(MAX_CANVAS_AREA / (target.width * target.height));
  const outputScale = Math.min(nativeScale, dimensionScale, areaScale);

  if (!Number.isFinite(outputScale) || outputScale < MIN_OUTPUT_SCALE) {
    throw new Error("页面过长，超过 canvas 可处理范围");
  }

  const canvasWidth = Math.max(1, Math.round(target.width * outputScale));
  const canvasHeight = Math.max(1, Math.round(target.height * outputScale));

  const canvas = document.createElement("canvas");
  canvas.width = canvasWidth;
  canvas.height = canvasHeight;

  const context = canvas.getContext("2d", { alpha: false });
  if (!context) {
    throw new Error("无法创建 canvas 绘图环境");
  }

  // 极少数像素舍入缝隙使用白色填充，避免生成透明线。
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvasWidth, canvasHeight);

  stitchSession.canvas = canvas;
  stitchSession.context = context;
  stitchSession.outputScale = outputScale;
  stitchSession.nativeScale = nativeScale;
  stitchSession.downscaled = outputScale < nativeScale * 0.99;
}

function drawFrame(image, frame) {
  const target = stitchSession.target;
  const targetRight = target.left + target.width;
  const targetBottom = target.top + target.height;
  const frameRight = frame.scrollX + frame.viewportWidth;
  const frameBottom = frame.scrollY + frame.viewportHeight;

  const intersectionLeft = Math.max(target.left, frame.scrollX);
  const intersectionTop = Math.max(target.top, frame.scrollY);
  const intersectionRight = Math.min(targetRight, frameRight);
  const intersectionBottom = Math.min(targetBottom, frameBottom);

  if (intersectionRight <= intersectionLeft || intersectionBottom <= intersectionTop) {
    return;
  }

  const sourceScaleX = image.naturalWidth / frame.viewportWidth;
  const sourceScaleY = image.naturalHeight / frame.viewportHeight;
  const outputScale = stitchSession.outputScale;

  const sourceX = (intersectionLeft - frame.scrollX) * sourceScaleX;
  const sourceY = (intersectionTop - frame.scrollY) * sourceScaleY;
  const sourceWidth = (intersectionRight - intersectionLeft) * sourceScaleX;
  const sourceHeight = (intersectionBottom - intersectionTop) * sourceScaleY;

  const destinationX = (intersectionLeft - target.left) * outputScale;
  const destinationY = (intersectionTop - target.top) * outputScale;
  const destinationWidth = (intersectionRight - intersectionLeft) * outputScale;
  const destinationHeight = (intersectionBottom - intersectionTop) * outputScale;

  stitchSession.context.drawImage(
    image,
    sourceX,
    sourceY,
    sourceWidth,
    sourceHeight,
    destinationX,
    destinationY,
    destinationWidth,
    destinationHeight
  );
}

async function finishStitch() {
  if (!stitchSession?.canvas || stitchSession.frameCount === 0) {
    throw new Error("没有可拼接的截图数据");
  }

  const currentSession = stitchSession;
  const blob = await canvasToBlob(currentSession.canvas);
  const url = URL.createObjectURL(blob);
  generatedResources.set(url, blob);

  stitchSession = null;

  return {
    url,
    width: currentSession.canvas.width,
    height: currentSession.canvas.height,
    downscaled: currentSession.downscaled
  };
}

function loadImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("读取某一屏截图失败"));
    image.src = dataUrl;
  });
}

function canvasToBlob(canvas) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error("canvas 无法生成 PNG，页面可能过长"));
        }
      }, "image/png");
    } catch (error) {
      reject(new Error(`生成 PNG 失败：${error.message}`));
    }
  });
}

async function getDataUrl(url) {
  const blob = generatedResources.get(url);
  if (!blob) {
    throw new Error("找不到待下载的 PNG 数据");
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("无法生成下载备用数据"));
    reader.readAsDataURL(blob);
  });
}

function revokeUrlLater(url) {
  if (!generatedResources.has(url)) {
    return;
  }

  window.setTimeout(() => {
    URL.revokeObjectURL(url);
    generatedResources.delete(url);
  }, 60_000);
}
