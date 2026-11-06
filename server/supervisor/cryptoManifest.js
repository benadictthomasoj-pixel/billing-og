const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { getTrustedKeysDir } = require('../dataPath');

// Bundled Official Release Public Key directory
const BUNDLED_KEYS_DIR = path.join(__dirname, 'keys');

/**
 * Compare two semver strings: a > b -> 1, a < b -> -1, a == b -> 0.
 */
function compareSemver(a, b) {
  const parse = (v) => {
    const clean = String(v || '').replace(/^[^\d]*/, '').split('-')[0];
    return clean.split('.').map(n => parseInt(n, 10) || 0);
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    const na = pa[i] || 0;
    const nb = pb[i] || 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

/**
 * Generates an Ed25519 keypair for release signing (Used strictly in air-gapped release workflows)
 */
function generateSigningKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });
  return { publicKey, privateKey };
}

/**
 * Signs a manifest object using an Ed25519 private key.
 * Serializes keys deterministically to guarantee consistent canonical representation.
 */
function signManifest(manifestObj, privateKeyPem) {
  if (!manifestObj || typeof manifestObj !== 'object') {
    throw new Error('Invalid manifest object for signing');
  }
  // Create deterministic string representation by sorting top-level keys
  const sortedKeys = Object.keys(manifestObj).sort();
  const canonicalObj = {};
  for (const k of sortedKeys) {
    canonicalObj[k] = manifestObj[k];
  }
  const canonicalData = Buffer.from(JSON.stringify(canonicalObj), 'utf8');
  const signature = crypto.sign(null, canonicalData, privateKeyPem);
  return signature.toString('hex');
}

/**
 * Loads trusted public keys from the persistent trusted_keys directory.
 * If trusted_keys is empty, automatically provisions the official bundled release public key.
 */
function getTrustedPublicKeys() {
  const keysDir = getTrustedKeysDir();
  const keys = [];

  // 1. Read persistent trusted_keys directory
  if (fs.existsSync(keysDir)) {
    try {
      const files = fs.readdirSync(keysDir);
      for (const file of files) {
        if (file.endsWith('.pub') || file.endsWith('.pem') || file.endsWith('.key')) {
          const content = fs.readFileSync(path.join(keysDir, file), 'utf8').trim();
          if (content.includes('BEGIN PUBLIC KEY')) {
            keys.push(content);
          }
        }
      }
    } catch (e) {
      console.warn('[CryptoManifest] Notice reading trusted_keys directory:', e.message);
    }
  }

  // 2. Safe Provisioning: If trusted_keys is empty, provision official bundled public key
  if (keys.length === 0 && fs.existsSync(BUNDLED_KEYS_DIR)) {
    try {
      const bundledFiles = fs.readdirSync(BUNDLED_KEYS_DIR);
      for (const file of bundledFiles) {
        if (file.endsWith('.pub') || file.endsWith('.pem')) {
          const srcPath = path.join(BUNDLED_KEYS_DIR, file);
          const destPath = path.join(keysDir, file);
          const content = fs.readFileSync(srcPath, 'utf8').trim();
          if (content.includes('BEGIN PUBLIC KEY')) {
            try {
              if (!fs.existsSync(keysDir)) fs.mkdirSync(keysDir, { recursive: true });
              fs.copyFileSync(srcPath, destPath);
            } catch (_) {}
            keys.push(content);
          }
        }
      }
    } catch (e) {
      console.warn('[CryptoManifest] Notice provisioning bundled official keys:', e.message);
    }
  }

  return keys;
}

/**
 * Verifies an Ed25519 signature on a manifest object against trusted public keys.
 */
function verifyManifestSignature(manifestObj, signatureHex, customPublicKey = null) {
  if (!manifestObj || !signatureHex) return false;

  const sortedKeys = Object.keys(manifestObj).sort();
  const canonicalObj = {};
  for (const k of sortedKeys) {
    canonicalObj[k] = manifestObj[k];
  }
  const canonicalData = Buffer.from(JSON.stringify(canonicalObj), 'utf8');

  let sigBuffer = null;
  try {
    sigBuffer = Buffer.from(signatureHex, 'hex');
  } catch (e) {
    return false;
  }

  const publicKeys = customPublicKey ? [customPublicKey] : getTrustedPublicKeys();
  if (publicKeys.length === 0) {
    console.error('[CryptoManifest] Security Error: No trusted release signing keys configured in trusted_keys/. Updates cannot be verified.');
    return false;
  }

  for (const pubKey of publicKeys) {
    try {
      const isValid = crypto.verify(null, canonicalData, pubKey, sigBuffer);
      if (isValid) return true;
    } catch (e) {
      // Continue to next key
    }
  }
  return false;
}

/**
 * Computes and verifies the SHA-256 digest of an artifact file.
 */
function verifyArtifactDigest(filePath, expectedSha256) {
  if (!fs.existsSync(filePath)) return false;
  if (!expectedSha256 || typeof expectedSha256 !== 'string') return false;

  try {
    const fileBuffer = fs.readFileSync(filePath);
    const computed = crypto.createHash('sha256').update(fileBuffer).digest('hex');
    return computed.toLowerCase() === expectedSha256.trim().toLowerCase();
  } catch (err) {
    console.error('[CryptoManifest] Error computing artifact hash:', err.message);
    return false;
  }
}

/**
 * Validates that an archive extraction path does not escape the destination root (Zip-Slip prevention).
 */
function validateSafePath(entryPath, destinationRoot) {
  const resolvedRoot = path.resolve(destinationRoot);
  const resolvedTarget = path.resolve(destinationRoot, entryPath);

  if (!resolvedTarget.startsWith(resolvedRoot + path.sep) && resolvedTarget !== resolvedRoot) {
    throw new Error(`Security Violation: Path traversal detected in archive entry "${entryPath}"`);
  }
  return resolvedTarget;
}

/**
 * Validates manifest structure, compatibility, and anti-rollback requirements.
 */
function validateManifest(manifest, currentVersion = '1.0.0', options = {}) {
  const allowRollback = options.allowRollback || false;

  if (!manifest || typeof manifest !== 'object') {
    throw new Error('Manifest is missing or not a JSON object');
  }

  // Required top-level fields
  const requiredFields = ['manifest_version', 'version', 'release_channel', 'artifact', 'compatibility'];
  for (const field of requiredFields) {
    if (!manifest[field]) {
      throw new Error(`Manifest is missing required field: ${field}`);
    }
  }

  // Artifact verification
  const art = manifest.artifact;
  if (!art.filename || !art.size_bytes || !art.sha256) {
    throw new Error('Manifest artifact definition is missing filename, size_bytes, or sha256');
  }

  // Platform and architecture compatibility
  const compat = manifest.compatibility;
  const currentPlatform = process.platform;
  const currentArch = os.arch();

  if (Array.isArray(compat.platform) && !compat.platform.includes(currentPlatform)) {
    throw new Error(`Incompatible platform: release supports [${compat.platform.join(', ')}], current OS is ${currentPlatform}`);
  }

  if (Array.isArray(compat.arch) && !compat.arch.includes(currentArch)) {
    throw new Error(`Incompatible architecture: release supports [${compat.arch.join(', ')}], current CPU is ${currentArch}`);
  }

  // Anti-rollback check: target version must be newer unless explicit rollback authorization is present
  if (!allowRollback && compareSemver(manifest.version, currentVersion) <= 0) {
    throw new Error(`Anti-rollback protection: Target version (${manifest.version}) is not newer than current (${currentVersion}).`);
  }

  return {
    valid: true,
    version: manifest.version,
    artifactFilename: art.filename,
    expectedSha256: art.sha256
  };
}

module.exports = {
  BUNDLED_KEYS_DIR,
  compareSemver,
  generateSigningKeyPair,
  signManifest,
  verifyManifestSignature,
  verifyArtifactDigest,
  validateSafePath,
  validateManifest,
  getTrustedPublicKeys
};

