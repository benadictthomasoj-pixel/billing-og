# Retail POS - Cryptographic Signing & Key Rotation Runbook

## Overview

Retail POS utilizes the **Ed25519** digital signature algorithm (Edwards-curve Digital Signature Algorithm) to verify software update manifests before any code is extracted, staged, or executed.

### Core Security Rules

1. **Air-Gapped Private Keys**: Private signing keys must NEVER be committed to Git, bundled with client software, uploaded to servers, or stored on internet-connected production POS terminals.
2. **Deterministic Canonical Manifests**: Manifest signing sorts top-level JSON keys alphabetically before signing to ensure canonical byte representations across platforms.
3. **Fail-Closed Verification**: If `<userData>/trusted_keys/` contains no valid public keys and the bundled official release key is missing, all update verification fails closed with `CONFIG_ERROR` / `SECURITY_ERROR`.
4. **Independent Public Key Distribution**: Public keys must be provisioned through secure application packaging or direct administrator enrollment—never trusted from an untrusted update payload itself.

---

## Key Locations

| Component | Path | Description |
| :--- | :--- | :--- |
| **Bundled Official Key** | `server/supervisor/keys/official_release_2026.pub` | Official public release key bundled with the application. |
| **Persistent User Keys** | `<userData>/trusted_keys/*.pub` | Trusted public keys recognized on the local machine (`~/Library/Application Support/...`). |
| **Air-Gapped Private Key** | Secure Offline Vault / HSM | Held exclusively by authorized release engineers. |

---

## 1. Generating a New Release Keypair

To generate a new pair of Ed25519 keys for release signing:

```bash
node scripts/signRelease.js --generate-keypair ./release_keys/
```

This outputs:
- `ed25519_release.pub`: Public key in PEM format (`BEGIN PUBLIC KEY`).
- `ed25519_release.key`: Private key in PEM format (`BEGIN PRIVATE KEY`).

### Action:
1. Immediately move `ed25519_release.key` to an offline encrypted flash drive or Hardware Security Module (HSM).
2. Delete the private key from any development machine.
3. Place `ed25519_release.pub` into `server/supervisor/keys/official_release_YYYY.pub`.

---

## 2. Signing a Release Manifest

Before publishing a release, create `manifest.json` referencing the release artifact and migrations, then run:

```bash
node scripts/signRelease.js ./dist/manifest.json /path/to/offline/ed25519_release.key
```

This creates:
- `./dist/manifest.json.sig` (Detached hex-encoded Ed25519 signature).

Upload both `manifest.json`, `manifest.json.sig`, and the artifact package (e.g. `retail-pos-runtime-v2.0.0-darwin-arm64.tar.gz`) to the release tag on GitHub.

---

## 3. Key Rotation Procedure

When rotating release keys (e.g. annual key rotation or in the event of private key deprecation):

### Dual-Key Overlap Window
1. **Generate New Keypair**: Create `release_2027.pub` and `release_2027.key`.
2. **Add New Public Key to Bundled Directory**: Add `server/supervisor/keys/official_release_2027.pub`.
3. **Publish Transition Update**: The current release update deploys `official_release_2027.pub` into `<userData>/trusted_keys/`. Both `official_release_2026.pub` and `official_release_2027.pub` will now be recognized.
4. **Begin Signing with New Key**: Future releases are signed with `release_2027.key`.
5. **Retire Old Key**: After the migration period, older public keys can be unlinked from `trusted_keys/`.

---

## 4. Troubleshooting Missing Key Configuration

If an update is attempted and logs state:
```
CONFIG_ERROR: No trusted release signing keys configured in trusted_keys/. Updates cannot be verified.
```

### Remediation:
1. Ensure the official public key exists at `<userData>/trusted_keys/official_release_2026.pub`.
2. If missing, copy `server/supervisor/keys/official_release_2026.pub` into `<userData>/trusted_keys/`.
3. Re-run update check.

