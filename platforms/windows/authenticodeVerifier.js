/**
 * Retail POS - Windows PE Authenticode Certificate Table Inspector
 *
 * Inspects a Windows Portable Executable (PE/PE32+) binary to determine:
 * 1. Valid MZ DOS header and PE signature.
 * 2. Architecture (32-bit PE32 vs 64-bit PE32+).
 * 3. Presence and size of IMAGE_DIRECTORY_ENTRY_SECURITY (Data Directory entry 4).
 *
 * Does not require external Windows binaries, signtool, or PowerShell.
 */

const fs = require('fs');

function inspectPeCertificateTable(exePath) {
  if (!fs.existsSync(exePath)) {
    return {
      exists: false,
      isPe: false,
      is64Bit: false,
      hasAuthenticodeSignature: false,
      certTableVa: 0,
      certTableSize: 0,
      summary: 'File does not exist on disk.'
    };
  }

  const fd = fs.openSync(exePath, 'r');
  const dosBuf = Buffer.alloc(1024);
  fs.readSync(fd, dosBuf, 0, 1024, 0);

  // Verify MZ DOS stub
  if (dosBuf.toString('ascii', 0, 2) !== 'MZ') {
    fs.closeSync(fd);
    return {
      exists: true,
      isPe: false,
      is64Bit: false,
      hasAuthenticodeSignature: false,
      certTableVa: 0,
      certTableSize: 0,
      summary: 'File is not a DOS/PE executable (missing MZ magic).'
    };
  }

  // e_lfanew at offset 0x3C points to the PE signature
  const peOffset = dosBuf.readUInt32LE(0x3C);
  const peBuf = Buffer.alloc(256);
  fs.readSync(fd, peBuf, 0, 256, peOffset);
  fs.closeSync(fd);

  // Verify PE\0\0 signature
  if (peBuf.toString('ascii', 0, 4) !== 'PE\0\0') {
    return {
      exists: true,
      isPe: false,
      is64Bit: false,
      hasAuthenticodeSignature: false,
      certTableVa: 0,
      certTableSize: 0,
      summary: 'File lacks valid PE signature.'
    };
  }

  // Magic at Optional Header offset 24 (0x18)
  // 0x10B = PE32 (32-bit), 0x20B = PE32+ (64-bit)
  const magic = peBuf.readUInt16LE(24);
  const is64Bit = magic === 0x20B;

  // Data Directory entry 4: IMAGE_DIRECTORY_ENTRY_SECURITY
  // In PE32+: Optional Header is 24 bytes, standard fields 112 bytes, then Data Directory array
  // Entry 4 offset = 24 + 112 + (4 * 8) = 168
  const secDirOffset = is64Bit ? (24 + 112 + 4 * 8) : (24 + 96 + 4 * 8);
  const certTableVa = peBuf.readUInt32LE(secDirOffset);
  const certTableSize = peBuf.readUInt32LE(secDirOffset + 4);

  const hasAuthenticode = certTableVa > 0 && certTableSize > 0;

  let summary = '';
  if (!hasAuthenticode) {
    summary = 'UNSIGNED: Executable has no Authenticode signature table (certTableSize = 0). Smart App Control on Windows 11 will flag or block this binary unless signed with a trusted certificate.';
  } else {
    summary = `SIGNED: Executable contains an Authenticode signature table (VirtualAddress: 0x${certTableVa.toString(16)}, Size: ${certTableSize} bytes).`;
  }

  return {
    exists: true,
    isPe: true,
    is64Bit,
    hasAuthenticodeSignature: hasAuthenticode,
    certTableVa,
    certTableSize,
    summary
  };
}

module.exports = { inspectPeCertificateTable };

