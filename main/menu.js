// The Mac menu bar, which is also where every keyboard shortcut lives.

const { Menu } = require('electron');
const { START } = require('./tabs');

function buildMenu({ app, tabs, send, openUrl, newWindow, checkUpdates, savePage }) {
  const t = () => tabs();
  const page = (route) => () => openUrl(`atlas://app/#/${route}`);
  const selectTab = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({
    label: `Tab ${n}`,
    accelerator: `CmdOrCtrl+${n}`,
    visible: false,
    acceleratorWorksWhenHidden: true,
    click: () => t()?.select(n),
  }));

  return Menu.buildFromTemplate([
    {
      label: 'Atlas',
      submenu: [
        { role: 'about', label: 'About Atlas' },
        { label: 'Check for Updates…', click: () => checkUpdates?.() },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: page('settings') },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide', label: 'Hide Atlas' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit', label: 'Quit Atlas' },
      ],
    },
    {
      label: 'File',
      submenu: [
        { label: 'New Tab', accelerator: 'CmdOrCtrl+T', click: () => (t() ? (t().create(START), send('focus-address')) : newWindow()) },
        { label: 'New Window', accelerator: 'CmdOrCtrl+N', click: newWindow },
        { label: 'Reopen Closed Tab', accelerator: 'CmdOrCtrl+Shift+T', click: () => t()?.reopen() },
        { label: 'Open Location…', accelerator: 'CmdOrCtrl+L', click: () => send('focus-address') },
        { type: 'separator' },
        { label: 'Save Page As…', accelerator: 'CmdOrCtrl+S', click: () => savePage?.() },
        { label: 'Downloads', accelerator: 'Alt+CmdOrCtrl+L', click: page('downloads') },
        { type: 'separator' },
        { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: () => t()?.close(t().activeId) },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'pasteAndMatchStyle' },
        { role: 'selectAll' },
        { type: 'separator' },
        { label: 'Find…', accelerator: 'CmdOrCtrl+F', click: () => send('find:show') },
        { label: 'Find Next', accelerator: 'CmdOrCtrl+G', click: () => send('find:next', { forward: true }) },
        { label: 'Find Previous', accelerator: 'CmdOrCtrl+Shift+G', click: () => send('find:next', { forward: false }) },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Show Atlas Panel', accelerator: 'CmdOrCtrl+.', click: () => send('panel', { toggle: true }) },
        { label: 'Ask Atlas', accelerator: 'CmdOrCtrl+K', click: () => send('panel', { open: true, view: 'chat' }) },
        { label: 'Screen Assistant (this page)', accelerator: 'Alt+Space', click: () => send('panel', { open: true, view: 'chat', usePage: true }) },
        { type: 'separator' },
        { label: 'Reload Page', accelerator: 'CmdOrCtrl+R', click: () => t()?.reload() },
        { label: 'Hard Reload', accelerator: 'CmdOrCtrl+Shift+R', click: () => t()?.reload(true) },
        { type: 'separator' },
        { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: () => t()?.zoom(0) },
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: () => t()?.zoom(1) },
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+Plus', visible: false, acceleratorWorksWhenHidden: true, click: () => t()?.zoom(1) },
        { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: () => t()?.zoom(-1) },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { label: 'Developer Tools', accelerator: 'Alt+CmdOrCtrl+I', click: () => t()?.active?.wc.toggleDevTools() },
      ],
    },
    {
      label: 'History',
      submenu: [
        { label: 'Back', accelerator: 'CmdOrCtrl+[', click: () => t()?.back() },
        { label: 'Forward', accelerator: 'CmdOrCtrl+]', click: () => t()?.forward() },
        { label: 'Home', accelerator: 'CmdOrCtrl+Shift+H', click: () => t()?.navigate(START) },
        { type: 'separator' },
        { label: 'Show All History', accelerator: 'CmdOrCtrl+Y', click: page('history') },
      ],
    },
    {
      label: 'Bookmarks',
      submenu: [
        { label: 'Bookmark This Page', accelerator: 'CmdOrCtrl+D', click: () => send('bookmark:toggle') },
        { label: 'Show All Bookmarks', accelerator: 'Alt+CmdOrCtrl+B', click: page('bookmarks') },
        { label: 'Import from Chrome, Edge or Brave…', click: page('bookmarks') },
      ],
    },
    {
      label: 'Assistant',
      submenu: [
        { label: 'Today', click: () => send('panel', { open: true, view: 'today' }) },
        { label: 'School Schedule', click: () => send('panel', { open: true, view: 'school' }) },
        { label: 'To-dos', click: () => send('panel', { open: true, view: 'todos' }) },
        { type: 'separator' },
        { label: 'Scouting Report', click: page('report') },
        { label: 'Goals', click: page('goals') },
        { label: 'Ratings', click: page('ratings') },
        { label: 'Log', click: page('log') },
        { label: 'Memory', click: page('memory') },
        { type: 'separator' },
        { label: 'Programs For You', click: page('pfy') },
        { label: 'Set Up School Schedule', click: page('school') },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        { type: 'separator' },
        { label: 'Next Tab', accelerator: 'Ctrl+Tab', click: () => t()?.cycle(1) },
        { label: 'Previous Tab', accelerator: 'Ctrl+Shift+Tab', click: () => t()?.cycle(-1) },
        { label: 'Next Tab', accelerator: 'Alt+CmdOrCtrl+Right', visible: false, acceleratorWorksWhenHidden: true, click: () => t()?.cycle(1) },
        { label: 'Previous Tab', accelerator: 'Alt+CmdOrCtrl+Left', visible: false, acceleratorWorksWhenHidden: true, click: () => t()?.cycle(-1) },
        ...selectTab,
        { type: 'separator' },
        { role: 'front' },
      ],
    },
  ]);
}

module.exports = { buildMenu };
