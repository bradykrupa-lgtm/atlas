// Keeps API keys and Google tokens encrypted with the macOS Keychain (Electron safeStorage).
const { safeStorage } = require('electron');

function canEncrypt() {
  try {
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
}

function seal(value) {
  if (!value) return '';
  if (canEncrypt()) return `enc:${safeStorage.encryptString(String(value)).toString('base64')}`;
  return `plain:${value}`;
}

function open(value) {
  if (!value) return '';
  if (value.startsWith('enc:')) {
    try {
      return safeStorage.decryptString(Buffer.from(value.slice(4), 'base64'));
    } catch {
      return '';
    }
  }
  if (value.startsWith('plain:')) return value.slice(6);
  return value;
}

module.exports = { seal, open };
