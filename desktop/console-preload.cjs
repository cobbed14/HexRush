'use strict';

// 预加载脚本：双端控制台外壳页（由桌面端本地服务以 /__console.html 托管）。
// 只暴露固定 IPC 通道的最小能力：读取配置、导航到白名单页面、刷新/后退、退出管理员登录、返回游戏、关闭窗口。
// 不开放任何 Node 文件或任意 URL 能力；后端地址与页面路径全部由主进程校验。
const { contextBridge, ipcRenderer } = require('electron');

const bridge = Object.freeze({
  config: () => ipcRenderer.invoke('hexrush:console:config'),
  navigate: (pageId) => ipcRenderer.invoke('hexrush:console:navigate', String(pageId || '')),
  reload: () => ipcRenderer.invoke('hexrush:console:reload'),
  back: () => ipcRenderer.invoke('hexrush:console:back'),
  logout: () => ipcRenderer.invoke('hexrush:admin:logout'),
  backToGame: () => ipcRenderer.invoke('hexrush:console:back-to-game'),
  close: () => ipcRenderer.invoke('hexrush:console:close'),
  onAdminChanged: (cb) => {
    if (typeof cb !== 'function') return;
    ipcRenderer.on('hexrush:admin:changed', (_event, status) => {
      try { cb(status); } catch (e) { /* 页面回调异常不影响主进程 */ }
    });
  },
});

contextBridge.exposeInMainWorld('hexrushConsole', bridge);
