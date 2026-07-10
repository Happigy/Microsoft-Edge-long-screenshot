# 网页长截图（Edge / Chrome 扩展）

一个使用 **Manifest V3** 和原生 JavaScript 开发的网页长截图扩展。

扩展可以自动滚动当前网页，逐屏截取可视区域，再使用 Canvas 拼接成一张 PNG 长图。保存前会打开浏览器的“另存为”窗口，由用户选择文件名和保存位置。

> 目标浏览器：最新版 Microsoft Edge，同时尽量兼容最新版 Google Chrome。

## 功能特点

- 截取当前网页从顶部到底部的完整长截图。
- 在网页中框选一个纵向区域，只截取选中的区域。
- 区域选择时支持靠近视口上下边缘自动滚动。
- 使用浏览器扩展 API 逐屏截取当前可视区域。
- 使用 Canvas 自动裁剪并拼接多张截图。
- 正确处理页面高度不是视口高度整数倍的情况。
- 截图完成或失败后恢复原始滚动位置。
- 从第二屏开始临时隐藏普通 `position: fixed` 元素，减少固定顶栏重复。
- 保存前显示“另存为”窗口，让用户选择保存路径。
- 截图期间禁用按钮，并在 popup 中显示当前进度。
- 不使用 React、Vue 或第三方库。

## 效果流程

```text
点击扩展图标
    ↓
选择完整页面截图或区域截图
    ↓
自动滚动并逐屏截图
    ↓
Canvas 裁剪、拼接
    ↓
弹出“另存为”窗口
    ↓
用户选择路径并保存 PNG
```

默认建议文件名：

```text
fullpage-screenshot-时间戳.png
```

## 在 Microsoft Edge 中安装

### 加载本地源码

1. 下载或克隆本项目。
2. 解压项目，确认所选文件夹中直接包含 `manifest.json`。
3. 在 Edge 地址栏打开：

   ```text
   edge://extensions/
   ```

4. 开启页面中的“开发人员模式”。
5. 点击“加载解压缩的扩展”。
6. 选择本项目的 `edge-long-screenshot-extension` 文件夹。
7. 建议点击工具栏的扩展按钮，将“网页长截图”固定到工具栏。

### 如果修改代码后的重新加载

1. 打开 `edge://extensions/`。
2. 找到“网页长截图”。
3. 点击“重新加载”。
4. 刷新用于测试的网页。

已经注入旧版 `content.js` 的页面通常也需要刷新。

## 在 Chrome 中安装

安装步骤与 Edge 基本相同，只需打开：

```text
chrome://extensions/
```

然后开启“开发者模式”，点击“加载已解压的扩展程序”。


## 使用方法

### 截取完整页面

1. 打开普通的 `http://` 或 `https://` 网页。
2. 点击扩展图标。
3. 点击“截取当前页面长截图”。
4. 截图期间保持目标标签页处于当前活动状态。
5. 拼接完成后，在“另存为”窗口中选择文件名和保存位置。
6. 点击保存，得到 PNG 长截图。

### 选择区域进行长截图

1. 点击扩展图标。
2. 点击“选择区域进行长截图”。
3. 回到网页，按住鼠标左键拖动选择区域。
4. 鼠标靠近视口顶部或底部时，页面会自动滚动。
5. 松开鼠标后开始截图。
6. 在“另存为”窗口中选择保存位置。

区域选择过程中可以按 `Esc`，或者点击网页上的“取消”按钮退出。


## 项目结构

```text
edge-long-screenshot-extension/
├─ manifest.json       # Manifest V3 配置、权限和扩展入口
├─ popup.html          # 点击扩展图标后显示的操作面板
├─ popup.js            # popup 按钮、状态更新和消息发送
├─ styles.css          # popup 页面样式
├─ content.js          # 页面滚动、区域选择、尺寸读取和现场恢复
├─ service_worker.js   # 控制截图流程、调用浏览器 API 和发起下载
├─ offscreen.html      # 隐藏的 Canvas 页面
├─ offscreen.js        # 裁剪、拼接截图并生成最终 PNG
└─ README.md           # 项目说明
```

## 工作原理

1. `popup.js` 向扩展的 Service Worker 发送截图请求。
2. `service_worker.js` 使用 `chrome.scripting` 将 `content.js` 注入当前页面。
3. `content.js` 记录页面原始滚动位置，并返回页面高度、视口大小等信息。
4. Service Worker 控制页面每次滚动一个视口高度。
5. 每次滚动稳定后，调用 `chrome.tabs.captureVisibleTab()` 截取当前可视区域。
6. 截图及其实际滚动坐标被发送到隐藏的 `offscreen.html` 页面。
7. `offscreen.js` 根据目标区域与每一屏的交集进行裁剪，再绘制到 Canvas。
8. Canvas 生成 PNG Blob，Service Worker 使用 `chrome.downloads.download()` 发起下载。
9. 下载参数设置为 `saveAs: true`，因此浏览器会显示“另存为”窗口。
10. 无论截图成功还是失败，扩展都会尝试恢复页面原来的滚动位置和样式。

## 权限说明

`manifest.json` 只申请以下权限：

| 权限 | 用途 |
|---|---|
| `activeTab` | 用户主动点击扩展后，临时访问当前活动标签页 |
| `scripting` | 动态注入 `content.js`，控制滚动和区域选择 |
| `downloads` | 下载拼接完成的 PNG，并显示“另存为”窗口 |
| `offscreen` | 创建隐藏 DOM 页面，使用 Canvas 拼接图片 |

扩展没有申请 `<all_urls>`，也没有申请读取浏览历史、书签、Cookie 或网页请求等无关权限。




## 保存路径功能

保存窗口由浏览器原生的 Downloads API 打开，核心代码位于 `service_worker.js`：

```javascript
await chrome.downloads.download({
  url: result.url,
  filename: `fullpage-screenshot-${Date.now()}.png`,
  saveAs: true
});
```

其中：

- `url`：最终 PNG 对应的 Blob URL 或备用 Data URL。
- `filename`：显示在保存窗口中的建议文件名。
- `saveAs: true`：要求浏览器显示“另存为”窗口。

用户仍然可以在保存窗口中修改文件名和选择其他文件夹。

## 开发与调试

### 查看 popup 日志

1. 打开扩展 popup。
2. 在 popup 内右键。
3. 选择“检查”。
4. 在开发者工具的 Console 中查看日志和错误。

### 查看 Service Worker 日志

1. 打开 `edge://extensions/`。
2. 找到本扩展。
3. 点击“Service Worker”旁边的检查链接。
4. 在 Console 中查看后台错误。

### 检查 content script

1. 打开正在测试的普通网页。
2. 按 `F12` 打开开发者工具。
3. 在 Sources 或 Console 中检查注入脚本。

## 已知限制

### 浏览器受保护页面

不支持以下页面：

- `edge://` 页面
- `chrome://` 页面
- Edge 或 Chrome 扩展商店页面
- 浏览器内置 PDF 查看器
- 其他禁止扩展注入脚本的受保护页面

### 截图时必须保持标签页活动

`captureVisibleTab()` 截取的是浏览器窗口中当前可见的活动标签页。截图期间切换标签页，扩展会停止任务，避免把其他页面错误地截入长图。

### 只支持纵向长截图

当前版本不会横向滚动并拼接超宽网页。完整页面截图使用当前视口宽度；区域模式选择的宽度也不能超过一个视口。

### 固定和粘性元素

扩展会在第一屏之后临时隐藏普通 `position: fixed` 元素，但以下情况仍可能重复或错位：

- `position: sticky` 元素
- JavaScript 动态创建的悬浮层
- iframe 内部的固定元素
- Canvas 绘制的固定内容
- 结构特别复杂的网站导航栏

### 无限滚动与懒加载

扩展以截图开始时测得的页面高度为准。截图过程中动态新增的无限滚动内容不会无限继续截取。建议先手动浏览页面，让需要的图片和内容加载完成后再截图。

### 嵌套滚动容器

当前实现滚动的是网页主窗口 `window`。如果主要内容位于独立的 `overflow: auto` 或 `overflow: scroll` 容器中，扩展不会自动滚动该容器。

### Canvas 尺寸与内存

浏览器和设备会限制 Canvas 的最大尺寸与可用内存。项目会在页面过长时尝试缩小最终图片，但极端超长页面仍可能失败。

### “另存为”窗口

- 文件选择窗口由 Edge 或 Chrome 控制，扩展不能指定任意绝对路径。
- `filename` 只是建议文件名，用户可以自行修改。
- 如果用户取消保存，文件不会被写入磁盘。
- 企业策略、浏览器下载设置或系统权限可能影响保存窗口和下载行为。

## 隐私说明

- 所有截图处理均在用户本地浏览器中完成。
- 项目不包含网络上传代码。
- 项目不收集浏览历史、Cookie、表单内容或个人信息。
- 扩展只有在用户主动点击时才临时访问当前标签页。

截图本身可能包含网页中的私人信息，请在分享图片前自行检查。

## 常见问题

### 为什么点击扩展后提示无法访问页面？

请确认当前页面是普通的 `http://` 或 `https://` 网页。浏览器内部页面、扩展商店和内置 PDF 查看器不支持脚本注入。

### 为什么截图中仍然出现重复顶栏？

顶栏可能使用了 `position: sticky`、iframe、Canvas，或者由 JavaScript 在滚动时重新创建。当前版本只能对普通固定元素进行基础处理。

### 为什么截图中有图片没有加载？

页面可能使用懒加载。请先手动滚动网页，让图片加载完成，再返回页面顶部开始截图。

### 为什么没有自动保存到原来的下载文件夹？

当前版本刻意启用了 `saveAs: true`，每次都会先显示“另存为”窗口，让用户自己选择保存位置。

### 为什么修改代码后功能没有变化？

请在扩展管理页面重新加载扩展，并刷新测试网页。

## 贡献

欢迎提交 Issue 和 Pull Request。

提交代码前建议：

1. 保持原生 JavaScript 实现，不引入不必要的框架和依赖。
2. 保持代码结构清晰，并为关键逻辑添加简洁注释。
3. 分别在最新版 Edge 和 Chrome 中测试。
4. 测试完整页面、非整屏高度页面、固定顶栏页面和区域截图。
5. 不增加与功能无关的敏感权限。

## 后续计划

- 改进 `position: sticky` 元素的处理。
- 支持调整 PNG 输出质量或图片尺寸。
- 支持更友好的文件命名规则。
- 改进懒加载页面的等待策略。
- 探索嵌套滚动容器截图。

## 开源许可证

发布到 GitHub 前，建议在仓库根目录添加一个 `LICENSE` 文件。

个人或教学项目常用 MIT License，但应根据你的实际开源需求选择合适的许可证。仓库没有许可证时，其他人通常不能默认获得复制、修改和分发代码的许可。

## 参考文档

- [Chrome Downloads API](https://developer.chrome.com/docs/extensions/reference/api/downloads)
- [Chrome Tabs API](https://developer.chrome.com/docs/extensions/reference/api/tabs)
- [Chrome Scripting API](https://developer.chrome.com/docs/extensions/reference/api/scripting)
- [Chrome Offscreen API](https://developer.chrome.com/docs/extensions/reference/api/offscreen)
- [Microsoft Edge 扩展文档](https://learn.microsoft.com/microsoft-edge/extensions/)
