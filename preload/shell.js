// Bridge for the browser frame (tabs, toolbar, Atlas panel).
const { contextBridge, ipcRenderer } = require('electron');

const INVOKE = new Set([
  'api', 'tab:new', 'tab:close', 'tab:activate', 'tab:move', 'tab:navigate', 'tab:back', 'tab:forward',
  'tab:reload', 'tab:stop', 'tab:state', 'tab:menu', 'layout', 'find', 'find:stop', 'panel', 'open',
  'summary:retry', 'shield:menu', 'bookmark:toggle', 'bookmark:is', 'show-file', 'downloads:menu', 'downloads:state',
]);
const EVENTS = new Set([
  'tabs', 'summary', 'blocked', 'found', 'focus-address', 'find:show', 'find:next', 'panel', 'changed',
  'toast', 'ask', 'bookmark:toggle', 'update', 'downloads',
]);

contextBridge.exposeInMainWorld('shell', {
  invoke: (channel, ...args) => (INVOKE.has(channel) ? ipcRenderer.invoke(channel, ...args) : Promise.reject(new Error('blocked'))),
  on: (channel, fn) => {
    if (!EVENTS.has(channel)) return;
    ipcRenderer.on(channel, (e, payload) => fn(payload));
  },
  platform: process.platform,
});
