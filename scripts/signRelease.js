#!/usr/bin/env node
/**
 * Retail POS - Cryptographic Release Manifest Signer
 *
 * Usage:
 *   node scripts/signRelease.js <path/to/manifest.json> <path/to/ed25519_private.key>
 *
 * Generates:
 *   <path/to/manifest.json>.sig (Detached Ed25519 Hex Signature)
 */

const fs = require('fs');
const path = require('path');
const { signManifest, generateSigningKeyPair } = require('../server/supervisor/cryptoManifest');

function printUsage() {
  console.log(`
Usage:
  node scripts/signRelease.js <manifest.json> <private_key.pem>
  node scripts/signRelease.js --generate-keypair <output_dir>

Commands:
  --generate-keypair <output_dir>   Generates a new Ed25519 keypair for offline release signing.
  <manifest.json> <private_key.pem> Signs the specified manifest and writes <manifest.json>.sig.
  `);
}

function main() {
  const args = process.argv.slice(2);

  if (args.length === 0 || args.includes('-h') || args.includes('--help')) {
    printUsage();
    process.exit(0);
  }

  if (args[0] === '--generate-keypair') {
    const outDir = args[1] || '.';
    if (!fs.existsSync(outDir)) {
      fs.mkdirSync(outDir, { recursive: true });
    }
    const { publicKey, privateKey } = generateSigningKeyPair();
    const pubPath = path.join(outDir, 'ed25519_release.pub');
    const privPath = path.join(outDir, 'ed25519_release.key');

    fs.writeFileSync(pubPath, publicKey, 'utf8');
    fs.writeFileSync(privPath, privateKey, 'utf8');

    console.log(`✅ Ed25519 Keypair generated:`);
    console.log(`   Public Key:  ${pubPath} (Embed in trusted_keys/)`);
    console.log(`   Private Key: ${privPath} (Keep strictly air-gapped/offline!)`);
    process.exit(0);
  }

  if (args.length < 2) {
    console.error('Error: Both manifest.json and private_key.pem are required.');
    printUsage();
    process.exit(1);
  }

  const manifestPath = path.resolve(args[0]);
  const privateKeyPath = path.resolve(args[1]);

  if (!fs.existsSync(manifestPath)) {
    console.error(`Error: Manifest file not found at ${manifestPath}`);
    process.exit(1);
  }

  if (!fs.existsSync(privateKeyPath)) {
    console.error(`Error: Private key file not found at ${privateKeyPath}`);
    process.exit(1);
  }

  const manifestObj = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const privateKeyPem = fs.readFileSync(privateKeyPath, 'utf8');

  const signatureHex = signManifest(manifestObj, privateKeyPem);
  const sigOutputPath = `${manifestPath.replace(/\.json$/, '')}.sig`;

  fs.writeFileSync(sigOutputPath, signatureHex, 'utf8');

  console.log(`✅ Release manifest signed successfully:`);
  console.log(`   Manifest:  ${manifestPath}`);
  console.log(`   Signature: ${sigOutputPath}`);
}

main();

