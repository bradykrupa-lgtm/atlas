// Small line icons used across Atlas (16px grid, 1.6 stroke). Original drawings.
(() => {
  const P = {
    back: '<path d="M10 3 5 8l5 5"/>',
    forward: '<path d="m6 3 5 5-5 5"/>',
    reload: '<path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5V5.5h-3"/>',
    stop: '<path d="m4 4 8 8M12 4l-8 8"/>',
    close: '<path d="m4.5 4.5 7 7M11.5 4.5l-7 7"/>',
    plus: '<path d="M8 3v10M3 8h10"/>',
    star: '<path d="m8 2 1.8 3.7 4 .6-2.9 2.8.7 4L8 11.2l-3.6 1.9.7-4-2.9-2.8 4-.6z"/>',
    shield: '<path d="M8 1.8 3 3.6v3.7c0 3.1 2.1 5.4 5 6.4 2.9-1 5-3.3 5-6.4V3.6z"/>',
    download: '<path d="M8 2.5v8m-3.2-3.2L8 10.5l3.2-3.2M3 13.5h10"/>',
    atlas: '<path d="M3.5 13 8 3l4.5 10M5.4 9.2h5.2"/>',
    today: '<rect x="2.5" y="3.5" width="11" height="10" rx="1.5"/><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3"/>',
    chat: '<path d="M3 3.5h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H7l-3 2.5v-2.5H3a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1Z"/>',
    school: '<circle cx="8" cy="8.5" r="5.5"/><path d="M8 5.5v3l2 1.5"/>',
    todos: '<rect x="2.5" y="2.5" width="11" height="11" rx="2"/><path d="m5.2 8.2 2 2 3.6-4"/>',
    report: '<path d="M2.5 13.5h11M4.5 11V7.5M8 11V4M11.5 11V9"/>',
    goals: '<path d="M4 14V2.5m0 0h7.5L10 5l1.5 2.5H4"/>',
    ratings: '<path d="M3 4.5h10M3 8h10M3 11.5h10"/><circle cx="6" cy="4.5" r="1.3"/><circle cx="10.5" cy="8" r="1.3"/><circle cx="5" cy="11.5" r="1.3"/>',
    log: '<path d="M4 2.5h7.5a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4zM4 2.5a1.5 1.5 0 0 0-1.5 1.5v8A1.5 1.5 0 0 0 4 13.5M6.5 6h4M6.5 8.5h4"/>',
    memory: '<path d="M8 2.5c-2.8 0-4.5 1.9-4.5 4.3 0 1.5.7 2.6 1.6 3.3V12.5h5.8V10.1c.9-.7 1.6-1.8 1.6-3.3C12.5 4.4 10.8 2.5 8 2.5ZM6 14.5h4"/>',
    pfy: '<rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1.2"/><rect x="9" y="2.5" width="4.5" height="4.5" rx="1.2"/><rect x="2.5" y="9" width="4.5" height="4.5" rx="1.2"/><rect x="9" y="9" width="4.5" height="4.5" rx="1.2"/>',
    bookmarks: '<path d="M4.5 2.5h7v11L8 11l-3.5 2.5z"/>',
    history: '<path d="M2.8 8a5.2 5.2 0 1 0 1.5-3.7M2.5 2.5v3h3M8 5.2V8l2 1.3"/>',
    settings: '<circle cx="8" cy="8" r="2"/><path d="M8 1.8v1.7M8 12.5v1.7M1.8 8h1.7M12.5 8h1.7M3.6 3.6l1.2 1.2M11.2 11.2l1.2 1.2M3.6 12.4l1.2-1.2M11.2 4.8l1.2-1.2"/>',
    search: '<circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3"/>',
    send: '<path d="M8 13V3.5M4 7.5l4-4 4 4"/>',
    page: '<path d="M4 1.8h5.5L12.5 5v9.2H4z"/><path d="M9.5 1.8V5h3M6 8h4.5M6 10.5h4.5"/>',
    quiz: '<circle cx="8" cy="8" r="6"/><path d="M6.3 6.3a1.8 1.8 0 1 1 2.5 1.7c-.5.2-.8.7-.8 1.2v.3M8 11.6v.1"/>',
    reply: '<path d="M6.5 4 3 7.5 6.5 11M3 7.5h6.5a3.5 3.5 0 0 1 3.5 3.5v1"/>',
    list: '<path d="M6 4h7.5M6 8h7.5M6 12h7.5M2.5 4h.1M2.5 8h.1M2.5 12h.1"/>',
    next: '<path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5"/>',
    lock: '<rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>',
    info: '<circle cx="8" cy="8" r="5.8"/><path d="M8 7.3v3.5M8 5.2v.1"/>',
    mail: '<rect x="2" y="3.5" width="12" height="9" rx="1.5"/><path d="m2.5 4.5 5.5 4 5.5-4"/>',
    calendar: '<rect x="2.5" y="3.5" width="11" height="10" rx="1.5"/><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3"/>',
    refresh: '<path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5V5.5h-3"/>',
    trash: '<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 9h5.8l.6-9"/>',
    folder: '<path d="M2 4.5V12a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1H7.5L6 3.5H3a1 1 0 0 0-1 1Z"/>',
    external: '<path d="M9 2.5h4.5V7M13.5 2.5 7.5 8.5M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3"/>',
  };
  const icon = (name, cls = '') => `<svg class="i ${cls}" viewBox="0 0 16 16" aria-hidden="true">${P[name] || ''}</svg>`;
  window.icon = icon;
  // Fill any <i data-icon="name"></i> placeholder in the static HTML.
  const fill = (root = document) => root.querySelectorAll('[data-icon]').forEach((el) => {
    if (!el.firstElementChild) el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon));
  });
  window.fillIcons = fill;
  if (document.readyState !== 'loading') fill();
  else document.addEventListener('DOMContentLoaded', () => fill());
})();
