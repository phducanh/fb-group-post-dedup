'use strict';

// Khoá AI và token GitHub được mã hoá bằng Keychain (macOS) / DPAPI (Windows) qua safeStorage của Electron.
const SECRET_KEYS = ['auctionAiKey', 'auctionVilaoKey', 'auctionGhToken'];

/** Trả về cấu hình `secrets` cho createStorage, hoặc null nếu máy không hỗ trợ mã hoá. */
function createSecrets(safeStorage) {
  if (!safeStorage || !safeStorage.isEncryptionAvailable()) return null;
  return {
    keys: SECRET_KEYS,
    encrypt: (text) => safeStorage.encryptString(text).toString('base64'),
    decrypt: (data) => safeStorage.decryptString(Buffer.from(data, 'base64')),
  };
}

module.exports = { createSecrets, SECRET_KEYS };
