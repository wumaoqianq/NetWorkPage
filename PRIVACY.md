# 隐私政策 / Privacy Policy

**生效日期 / Effective Date:** 2026-11-30  
**适用产品 / Product:** 网站工作台 · 快速收藏（Website Workspace Browser Extension）  
**开源仓库 / Repository:** https://github.com/wumaoqianq/NetWorkPage

---

## 中文说明

### 1. 开发者不收集任何用户数据
「网站工作台 · 快速收藏」是一款开源、面向**用户自托管部署**个人网站工作台的浏览器伴侣扩展。  
本扩展的作者与发布者**不运营任何数据收集服务器，不会收集、接收、存储、统计、出售或向第三方共享任何用户的个人数据**。

### 2. 扩展如何处理数据（仅限用户本地与用户自选服务器）
本扩展仅在用户主动触发操作时处理以下信息，且**全部仅保存在用户本机浏览器或发送至用户自行配置并明确授权的工作台服务器**：

- **认证信息（设备配对令牌）**：用户使用自己工作台生成的一次性配对码完成绑定后，扩展仅在本机 `chrome.storage` 中保存该自建服务器的地址与独立设备 Bearer 凭据，用于向用户自己的服务器提交收藏。本扩展**不读取、不收集浏览器 Cookie 或网站登录密码**。
- **网站内容（仅用户主动收藏时）**：当用户主动点击扩展图标或快捷键保存当前页面时，扩展读取当前活动标签页的网址、标题、页面简介 `<meta>`、网站图标（favicon）以及用户可选开启的当前可见区域预览图，并仅发送至用户自行连接的工作台服务器。
- **书签导入（可选权限）**：仅在用户主动打开书签导入页面并明确授予 `bookmarks` 权限后，在本地读取和预览浏览器书签，经用户确认后导入至用户自己的工作台服务器。

### 3. 本扩展绝不会做的事
- 不在后台监控浏览记录、点击行为、键盘输入或浏览历史；
- 不向任何广告、统计、遥测或第三方服务发送数据；
- 不加载或执行任何远程代码（严格遵守 Manifest V3 本地打包与 `script-src 'self'` 策略）。

### 4. 数据控制与删除
用户随时可以在扩展「设置」页断开本地连接、清空本机待同步队列，或在自己部署的工作台网页中随时撤销设备凭据并删除已保存的数据。

### 5. 联系方式
如对本隐私政策或开源代码有任何疑问，请通过 GitHub Issues 联系：  
https://github.com/wumaoqianq/NetWorkPage/issues

---

## English Version

### 1. No Developer Data Collection
**Website Workspace Browser Extension** (`网站工作台 · 快速收藏`) is an open-source companion extension designed for **self-hosted** personal workspace deployments.  
The developer/publisher does **not** operate any telemetry or data collection backend and does **not** collect, receive, store, analyze, sell, or share any user data with any third party.

### 2. How the Extension Handles Data (Local & User-Chosen Server Only)
Data is processed strictly upon explicit user action and stays either locally inside the user's browser or is transmitted **solely** to the self-hosted server origin explicitly configured and authorized by the user:

- **Authentication Information (Device Pairing Token):** After the user pairs the extension with their own workspace server using a short-lived pairing code, the extension stores the server origin and an independent device bearer token locally in browser storage. The extension never reads browser cookies or website passwords.
- **Website Content (On User Capture Only):** Only when the user clicks the extension toolbar icon or invokes the capture shortcut does the extension read the active tab's URL, title, meta description, favicon, and optional visible-tab preview screenshot, sending them exclusively to the user's own connected workspace server.
- **Bookmarks (Optional Permission):** Only requested when the user explicitly opens the Bookmark Import page and grants the optional `bookmarks` permission, allowing local preview and user-confirmed import into their own workspace server.

### 3. What We Never Do
- No background browsing history tracking, keystroke logging, or activity monitoring.
- No analytics, advertising SDKs, or third-party data transfers.
- No remote code execution (strictly self-contained Manifest V3 package with `script-src 'self'`).

### 4. User Control & Data Deletion
Users may disconnect the extension, clear local pending queues in the extension Options page, or revoke device credentials and delete stored items directly on their own workspace server at any time.

### 5. Contact
For privacy questions or security reports, please open an issue at:  
https://github.com/wumaoqianq/NetWorkPage/issues
