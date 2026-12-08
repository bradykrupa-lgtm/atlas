// Bring bookmarks over from Chrome, Edge and Brave. Only personal profiles are offered:
// profiles signed in to a school or work Google/Microsoft account are left out.

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOTS = {
  chrome: { name: 'Chrome', dir: 'Google/Chrome' },
  edge: { name: 'Edge', dir: 'Microsoft Edge' },
  brave: { name: 'Brave', dir: 'BraveSoftware/Brave-Browser' },
};

function baseDir(browser) {
  const r = ROOTS[browser];
  if (!r) return null;
  const home = process.env.ATLAS_TEST_HOME || os.homedir();
  if (process.platform === 'darwin' || process.env.ATLAS_TEST_HOME) return path.join(home, 'Library/Application Support', r.dir);
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA || '', r.dir.replace('Google/Chrome', 'Google/Chrome/User Data'));
  return path.join(home, '.config', r.dir.toLowerCase().replace('google/chrome', 'google-chrome'));
}

function isPersonal(info) {
  const hd = info.hosted_domain;
  if (hd && hd !== 'NO_HOSTED_DOMAIN') return false;
  if (info.is_managed || info.enterprise_label) return false;
  return true;
}

function listProfiles(browser) {
  const dir = baseDir(browser);
  if (!dir || !fs.existsSync(dir)) return { installed: false, profiles: [] };
  let cache = {};
  try {
    cache = JSON.parse(fs.readFileSync(path.join(dir, 'Local State'), 'utf8')).profile?.info_cache || {};
  } catch {}
  const folders = Object.keys(cache).length
    ? Object.keys(cache)
    : fs.readdirSync(dir).filter((f) => f === 'Default' || /^Profile \d+$/.test(f));
  const profiles = folders
    .filter((f) => fs.existsSync(path.join(dir, f, 'Bookmarks')))
    .map((f) => {
      const info = cache[f] || {};
      return { folder: f, name: info.name || f, email: info.user_name || '', personal: isPersonal(info) };
    })
    .filter((p) => p.personal);
  return { installed: true, profiles };
}

function walk(node, folder, out) {
  if (!node) return;
  if (node.type === 'url' && /^https?:/.test(node.url)) out.push({ title: node.name || node.url, url: node.url, folder });
  for (const child of node.children || []) walk(child, node.type === 'folder' && node.name ? [...folder, node.name] : folder, out);
}

function readBookmarks(browser, folder) {
  const dir = baseDir(browser);
  const { profiles } = listProfiles(browser);
  if (!profiles.some((p) => p.folder === folder)) {
    throw Object.assign(new Error('That profile is not a personal profile, so Atlas will not import it.'), { status: 403 });
  }
  const json = JSON.parse(fs.readFileSync(path.join(dir, folder, 'Bookmarks'), 'utf8'));
  const out = [];
  for (const key of ['bookmark_bar', 'other', 'synced']) walk(json.roots?.[key], [], out);
  return out;
}

module.exports = { ROOTS, listProfiles, readBookmarks };
