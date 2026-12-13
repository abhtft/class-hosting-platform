#!/usr/bin/env node
// Local media resources (MEDIA.md): put photos, videos, audio and PDFs in resources/, scan them into resources/catalog.json,
// and copy approved items into frontend/public/media/ (with EXIF/GPS stripped) + frontend/src/media.gen.json before dev and build.
//
//   npm run media                 scan resources/, update resources/catalog.json, and build public/media/ + media.gen.json
//   npm run media -- status       show counts, items needing review, missing files and warnings (read-only)
//   npm run media -- --dry-run    show what would change without writing anything
//   npm run media -- --prune      remove catalog entries whose files were deleted (asks first; --yes skips the prompt)
//   npm run media -- --build      only build public/media/ + media.gen.json from resources/catalog.json (used by predev/prebuild)
//
// Add --json for machine-readable output. This file belongs to the platform kit (refreshed with it).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

export const FOLDER = 'resources';
export const CATALOG_REL = 'resources/catalog.json';
export const PRIVATE_PREFIX = 'private/';
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const BIG_IMAGE_BYTES = 500 * 1024;
export const BIG_VIDEO_BYTES = 20 * 1024 * 1024;
export const MAX_FOLDER_BYTES = 50 * 1024 * 1024;

const UNSAFE_EXTS = new Set([
  'exe', 'dll', 'bat', 'cmd', 'sh', 'ps1', 'msi', 'com', 'scr', 'vbs', 'vbe',
  'html', 'htm', 'xhtml', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx',
  'zip', 'tar', 'gz', 'tgz', '7z', 'rar', 'php', 'py', 'rb', 'pl',
]);

const KNOWN_EXTS = {
  jpg: { kind: 'image', type: 'image/jpeg', ext: '.jpg' },
  jpeg: { kind: 'image', type: 'image/jpeg', ext: '.jpg' },
  png: { kind: 'image', type: 'image/png', ext: '.png' },
  gif: { kind: 'image', type: 'image/gif', ext: '.gif' },
  webp: { kind: 'image', type: 'image/webp', ext: '.webp' },
  svg: { kind: 'image', type: 'image/svg+xml', ext: '.svg' },
  mp4: { kind: 'video', type: 'video/mp4', ext: '.mp4' },
  m4v: { kind: 'video', type: 'video/mp4', ext: '.m4v' },
  mov: { kind: 'video', type: 'video/quicktime', ext: '.mov' },
  webm: { kind: 'video', type: 'video/webm', ext: '.webm' },
  mp3: { kind: 'audio', type: 'audio/mpeg', ext: '.mp3' },
  wav: { kind: 'audio', type: 'audio/wav', ext: '.wav' },
  ogg: { kind: 'audio', type: 'audio/ogg', ext: '.ogg' },
  m4a: { kind: 'audio', type: 'audio/mp4', ext: '.m4a' },
  pdf: { kind: 'doc', type: 'application/pdf', ext: '.pdf' },
};

export const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

const formatSize = (bytes) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

function skipLeadingComments(text) {
  let rest = text.trimStart();
  while (rest.startsWith('<!--')) {
    const end = rest.indexOf('-->', 4);
    if (end < 0) return rest;
    rest = rest.slice(end + 3).trimStart();
  }
  return rest;
}

/** Safety rules for SVG files in resources/ (same security checks as tools/icons.mjs). */
export function lintMediaSvg(text) {
  const errors = [];
  const body = String(text ?? '');
  if (!/^<svg[\s>]/i.test(skipLeadingComments(body.replace(/^\s*<\?xml[^>]*>/, '')))) {
    errors.push('must start with <svg ...> (no DOCTYPE, nothing before it)');
  }
  if (/<script|<foreignObject|<iframe|<embed|<object/i.test(body)) {
    errors.push('contains <script>, <foreignObject> or embedded content');
  }
  if (/\son[a-z]+\s*=/i.test(body)) errors.push('contains an event handler (onclick=, onload= ...)');
  if (/javascript:/i.test(body)) errors.push('contains "javascript:"');
  if (/<!DOCTYPE|<!ENTITY/i.test(body)) errors.push('contains a DOCTYPE or ENTITY');
  if (/<image[\s>]/i.test(body)) errors.push('embeds a picture (<image>)');
  for (const m of body.matchAll(/(?:xlink:)?href\s*=\s*["']([^"']*)["']/gi)) {
    if (!m[1].startsWith('#')) errors.push(`links outside the file (${m[1].slice(0, 60)})`);
  }
  if (/url\(\s*["']?(?!#)/i.test(body) || /@import/i.test(body)) {
    errors.push('loads something from outside (url(...) or @import)');
  }
  return { ok: errors.length === 0, errors };
}

function isDisguisedExecutableOrMarkup(buf) {
  if (buf.length >= 2 && buf[0] === 0x4d && buf[1] === 0x5a) return 'executable (MZ)';
  if (buf.length >= 4 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) return 'executable (ELF)';
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05) && (buf[3] === 0x04 || buf[3] === 0x06)) return 'archive (ZIP)';
  if (!buf.includes(0)) {
    const head = buf.subarray(0, 512).toString('utf8').trimStart().toLowerCase();
    if (head.startsWith('<!doctype html') || head.startsWith('<html') || head.startsWith('<script')) return 'HTML or script';
  }
  return null;
}

/** Detect file type from magic bytes (and extension for text/container formats). */
export function detectType(buffer, filename) {
  const ext = extname(filename).replace(/^\./, '').toLowerCase();
  if (UNSAFE_EXTS.has(ext)) return { ok: false, unsafe: true, reason: `unsafe file extension .${ext}` };

  const disguised = isDisguisedExecutableOrMarkup(buffer);
  if (disguised) return { ok: false, unsafe: true, reason: `file contains ${disguised}` };

  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ok: true, kind: 'image', type: 'image/jpeg', ext: '.jpg' };
  }
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 && buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a) {
    return { ok: true, kind: 'image', type: 'image/png', ext: '.png' };
  }
  if (buffer.length >= 6 && ['GIF87a', 'GIF89a'].includes(buffer.subarray(0, 6).toString('ascii'))) {
    return { ok: true, kind: 'image', type: 'image/gif', ext: '.gif' };
  }
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { ok: true, kind: 'image', type: 'image/webp', ext: '.webp' };
  }
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    return { ok: true, kind: 'doc', type: 'application/pdf', ext: '.pdf' };
  }
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WAVE') {
    return { ok: true, kind: 'audio', type: 'audio/wav', ext: '.wav' };
  }
  if (buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === 'OggS') {
    return { ok: true, kind: 'audio', type: 'audio/ogg', ext: '.ogg' };
  }
  if (buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === '\x1a\x45\xdf\xa3' && ext === 'webm') {
    return { ok: true, kind: 'video', type: 'video/webm', ext: '.webm' };
  }
  if (buffer.length >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buffer.subarray(8, 12).toString('ascii');
    if (brand === 'M4A ' || ext === 'm4a') return { ok: true, kind: 'audio', type: 'audio/mp4', ext: '.m4a' };
    if (brand === 'qt  ' || ext === 'mov') return { ok: true, kind: 'video', type: 'video/quicktime', ext: '.mov' };
    return { ok: true, kind: 'video', type: 'video/mp4', ext: ext === 'm4v' ? '.m4v' : '.mp4' };
  }
  if (buffer.length >= 3 && (buffer.subarray(0, 3).toString('ascii') === 'ID3' || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0)) && ext === 'mp3') {
    return { ok: true, kind: 'audio', type: 'audio/mpeg', ext: '.mp3' };
  }
  if (ext === 'svg' && !buffer.includes(0)) {
    const text = buffer.toString('utf8');
    const svgCheck = lintMediaSvg(text);
    if (!svgCheck.ok) return { ok: false, unsafe: true, svgUnsafe: true, reason: `unsafe SVG (${svgCheck.errors.join('; ')})` };
    return { ok: true, kind: 'image', type: 'image/svg+xml', ext: '.svg' };
  }
  if (KNOWN_EXTS[ext] && ['mp4', 'm4v', 'mov', 'webm', 'mp3', 'wav', 'ogg', 'm4a'].includes(ext)) {
    // Allow container formats whose header was unrecognized only if extension is known media, otherwise reject unknown
    return { ok: false, unsafe: true, reason: `file content does not match .${ext}` };
  }
  return { ok: false, unsafe: true, reason: `unknown or unsupported file type (${ext ? `.${ext}` : 'no extension'})` };
}

/** Read pixel width and height for PNG, JPEG, GIF, WebP and SVG in pure Node. */
export function imageDimensions(buffer, type) {
  try {
    if (type === 'image/png' && buffer.length >= 24 && buffer.subarray(12, 16).toString('ascii') === 'IHDR') {
      return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
    }
    if (type === 'image/gif' && buffer.length >= 10) {
      return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) };
    }
    if (type === 'image/jpeg' && buffer.length >= 4) {
      let pos = 2;
      while (pos < buffer.length) {
        if (buffer[pos] !== 0xff) break;
        while (pos < buffer.length && buffer[pos] === 0xff) pos++;
        if (pos >= buffer.length) break;
        const marker = buffer[pos++];
        if (marker === 0xd9 || marker === 0xda) break;
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
        if (pos + 2 > buffer.length) break;
        const len = buffer.readUInt16BE(pos);
        if (len < 2 || pos + len > buffer.length) break;
        if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
          if (len >= 7) return { width: buffer.readUInt16BE(pos + 5), height: buffer.readUInt16BE(pos + 3) };
          break;
        }
        pos += len;
      }
    }
    if (type === 'image/webp' && buffer.length >= 20) {
      let pos = 12;
      while (pos + 8 <= buffer.length) {
        const fourcc = buffer.subarray(pos, pos + 4).toString('ascii');
        const chunkLen = buffer.readUInt32LE(pos + 4);
        const payload = pos + 8;
        if (payload + chunkLen > buffer.length) break;
        if (fourcc === 'VP8 ' && chunkLen >= 10 && buffer[payload + 3] === 0x9d && buffer[payload + 4] === 0x01 && buffer[payload + 5] === 0x2a) {
          return { width: buffer.readUInt16LE(payload + 6) & 0x3fff, height: buffer.readUInt16LE(payload + 8) & 0x3fff };
        }
        if (fourcc === 'VP8L' && chunkLen >= 5 && buffer[payload] === 0x2f) {
          const b = buffer.readUInt32LE(payload + 1);
          return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
        }
        if (fourcc === 'VP8X' && chunkLen >= 10) {
          const w = 1 + (buffer[payload + 4] | (buffer[payload + 5] << 8) | (buffer[payload + 6] << 16));
          const h = 1 + (buffer[payload + 7] | (buffer[payload + 8] << 8) | (buffer[payload + 9] << 16));
          return { width: w, height: h };
        }
        pos = payload + chunkLen + (chunkLen & 1);
      }
    }
    if (type === 'image/svg+xml') {
      const text = buffer.toString('utf8');
      const svgTag = text.match(/<svg\b[^>]*>/i)?.[0] || '';
      const vb = svgTag.match(/\bviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i);
      if (vb) return { width: Math.round(Number(vb[1])), height: Math.round(Number(vb[2])) };
      const w = svgTag.match(/\bwidth\s*=\s*["']\s*([\d.]+)(?:px)?\s*["']/i);
      const h = svgTag.match(/\bheight\s*=\s*["']\s*([\d.]+)(?:px)?\s*["']/i);
      if (w && h) return { width: Math.round(Number(w[1])), height: Math.round(Number(h[1])) };
    }
  } catch { /* unreadable header */ }
  return { width: null, height: null };
}

function stripJpeg(buffer) {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return buffer;
  const out = [buffer.subarray(0, 2)];
  let pos = 2;
  while (pos < buffer.length) {
    if (buffer[pos] !== 0xff) { out.push(buffer.subarray(pos)); break; }
    while (pos + 1 < buffer.length && buffer[pos + 1] === 0xff) pos++;
    if (pos + 1 >= buffer.length) { out.push(buffer.subarray(pos)); break; }
    const marker = buffer[pos + 1];
    if (marker === 0xda || marker === 0xd9) { out.push(buffer.subarray(pos)); break; }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      out.push(buffer.subarray(pos, pos + 2));
      pos += 2;
      continue;
    }
    if (pos + 4 > buffer.length) { out.push(buffer.subarray(pos)); break; }
    const len = buffer.readUInt16BE(pos + 2);
    if (len < 2 || pos + 2 + len > buffer.length) { out.push(buffer.subarray(pos)); break; }
    const payload = buffer.subarray(pos + 4, pos + 2 + len);
    const keepIcc = marker === 0xe2 && payload.subarray(0, 12).toString('ascii') === 'ICC_PROFILE\0';
    const keepAdobe = marker === 0xee && payload.subarray(0, 5).toString('ascii') === 'Adobe';
    const drop = marker === 0xfe || (marker >= 0xe1 && marker <= 0xef && !keepIcc && !keepAdobe);
    if (!drop) out.push(buffer.subarray(pos, pos + 2 + len));
    pos += 2 + len;
  }
  return Buffer.concat(out);
}

function stripPng(buffer) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(sig)) return buffer;
  const dropTypes = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);
  const out = [sig];
  let pos = 8;
  while (pos + 12 <= buffer.length) {
    const len = buffer.readUInt32BE(pos);
    const type = buffer.subarray(pos + 4, pos + 8).toString('ascii');
    const end = pos + 12 + len;
    if (end > buffer.length) { out.push(buffer.subarray(pos)); break; }
    if (!dropTypes.has(type)) out.push(buffer.subarray(pos, end));
    pos = end;
    if (type === 'IEND') break;
  }
  return Buffer.concat(out);
}

function stripWebp(buffer) {
  if (buffer.length < 12 || buffer.subarray(0, 4).toString('ascii') !== 'RIFF' || buffer.subarray(8, 12).toString('ascii') !== 'WEBP') return buffer;
  const chunks = [];
  let pos = 12;
  while (pos + 8 <= buffer.length) {
    const fourcc = buffer.subarray(pos, pos + 4).toString('ascii');
    const chunkLen = buffer.readUInt32LE(pos + 4);
    const padded = chunkLen + (chunkLen & 1);
    const end = pos + 8 + padded;
    if (pos + 8 + chunkLen > buffer.length) return buffer;
    if (fourcc !== 'EXIF' && fourcc !== 'XMP ') {
      const slice = Buffer.from(buffer.subarray(pos, Math.min(end, buffer.length)));
      if (fourcc === 'VP8X' && chunkLen >= 1) slice[8] &= ~(0x08 | 0x04); // clear EXIF & XMP flags
      if (slice.length < 8 + padded) chunks.push(Buffer.concat([slice, Buffer.alloc(1)]));
      else chunks.push(slice);
    }
    pos = end;
  }
  const body = Buffer.concat(chunks);
  const head = Buffer.alloc(12);
  head.write('RIFF', 0, 'ascii');
  head.writeUInt32LE(4 + body.length, 4);
  head.write('WEBP', 8, 'ascii');
  return Buffer.concat([head, body]);
}

/** Strip EXIF, XMP, IPTC, GPS and text metadata from JPEG, PNG and WebP copies before publishing. */
export function stripImageMetadata(buffer, type) {
  if (type === 'image/jpeg') return stripJpeg(buffer);
  if (type === 'image/png') return stripPng(buffer);
  if (type === 'image/webp') return stripWebp(buffer);
  return buffer;
}

function defaultSchema() {
  return JSON.parse(readFileSync(join(here, 'media', 'catalog.schema.json'), 'utf8'));
}

function checkValue(value, schema, at, errors) {
  if (!schema || typeof schema !== 'object') return;
  const types = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : null;
  if (types) {
    const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value === 'number' && Number.isInteger(value) ? 'integer' : typeof value;
    const matches = types.includes(actual) || (types.includes('number') && actual === 'integer');
    if (!matches) { errors.push(`${at} must be ${types.join(' or ')}`); return; }
  }
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${at} must be one of: ${schema.enum.map((v) => JSON.stringify(v)).join(', ')}`);
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) errors.push(`${at} must not be empty`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) errors.push(`${at} (${JSON.stringify(value)}) does not match ${schema.pattern}`);
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${at} must be at least ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${at} must be at most ${schema.maximum}`);
  }
  if (Array.isArray(value) && schema.items) {
    value.forEach((el, idx) => checkValue(el, schema.items, `${at}[${idx}]`, errors));
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const req of schema.required ?? []) {
      if (!(req in value)) errors.push(`${at} is missing "${req}"`);
    }
    for (const [k, v] of Object.entries(value)) {
      if (schema.properties?.[k]) checkValue(v, schema.properties[k], `${at}.${k}`, errors);
      else if (schema.additionalProperties === false) errors.push(`${at} has unknown field "${k}"`);
    }
  }
}

/** Validate a parsed catalog object against tools/media/catalog.schema.json. Returns array of error strings. */
export function validateCatalog(catalog, schema = defaultSchema()) {
  const errors = [];
  checkValue(catalog, schema, 'catalog', errors);
  if (Array.isArray(catalog?.items)) {
    const seenIds = new Set();
    const seenFiles = new Set();
    for (const item of catalog.items) {
      if (!item || typeof item !== 'object') continue;
      if (typeof item.id === 'string') {
        if (seenIds.has(item.id)) errors.push(`duplicate catalog id "${item.id}"`);
        seenIds.add(item.id);
      }
      if (typeof item.file === 'string') {
        if (item.file.startsWith('/') || item.file.split('/').includes('..') || item.file.startsWith(PRIVATE_PREFIX)) {
          errors.push(`catalog item "${item.id}" has invalid file path "${item.file}"`);
        }
        if (seenFiles.has(item.file)) errors.push(`duplicate catalog file "${item.file}"`);
        seenFiles.add(item.file);
      }
    }
  }
  return errors;
}

function walkResources(dir, relBase = '') {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.')) continue;
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    if (rel === PRIVATE_PREFIX.slice(0, -1) && entry.isDirectory()) continue;
    if (!relBase && entry.isFile() && (entry.name === 'catalog.json' || entry.name === 'README.md')) continue;
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkResources(abs, rel));
    else if (entry.isFile()) out.push({ abs, rel });
  }
  return out;
}

/** Scan resources/ (outside private/). Returns { files, unsafe, totalBytes, warnings }. */
export function scanResources(root) {
  const base = join(root, FOLDER);
  const files = [];
  const unsafe = [];
  const warnings = [];
  let totalBytes = 0;
  for (const entry of walkResources(base)) {
    const buf = readFileSync(entry.abs);
    const bytes = statSync(entry.abs).size;
    totalBytes += bytes;
    const detected = detectType(buf, entry.rel);
    if (!detected.ok) {
      unsafe.push({ file: entry.rel, abs: entry.abs, bytes, reason: detected.reason, svgUnsafe: Boolean(detected.svgUnsafe) });
      continue;
    }
    const dims = detected.kind === 'image' ? imageDimensions(buf, detected.type) : { width: null, height: null };
    files.push({
      file: entry.rel,
      abs: entry.abs,
      kind: detected.kind,
      type: detected.type,
      ext: detected.ext,
      bytes,
      width: dims.width,
      height: dims.height,
      sha256: sha256(buf),
    });
  }
  if (totalBytes > MAX_FOLDER_BYTES) {
    warnings.push(`${FOLDER}/ is ${formatSize(totalBytes)} (over ${formatSize(MAX_FOLDER_BYTES)}): project sync skips big folders and repos slow down.`);
  }
  return { files, unsafe, totalBytes, warnings };
}

export function slugify(filePath, usedIds) {
  const stem = filePath.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');
  const base = stem.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'media';
  let candidate = base;
  let n = 2;
  while (usedIds.has(candidate)) {
    const suffix = `-${n++}`;
    candidate = `${base.slice(0, 80 - suffix.length)}${suffix}`;
  }
  usedIds.add(candidate);
  return candidate;
}

function makeEntry(disk, id) {
  return {
    id,
    file: disk.file,
    kind: disk.kind,
    title: '',
    description: '',
    alt: '',
    decorative: false,
    use_when: '',
    use_on: [],
    keywords: [],
    people: '',
    consent: '',
    source: '',
    credit: '',
    licence: '',
    publish: true,
    status: 'new',
    width: disk.width,
    height: disk.height,
    bytes: disk.bytes,
    type: disk.type,
    sha256: disk.sha256,
    origin: null,
  };
}

function updateTechnicalFields(entry, disk) {
  const changed = entry.file !== disk.file || entry.sha256 !== disk.sha256 || entry.bytes !== disk.bytes
    || entry.type !== disk.type || entry.kind !== disk.kind || (entry.width ?? null) !== disk.width || (entry.height ?? null) !== disk.height;
  return {
    changed,
    item: {
      ...entry,
      file: disk.file,
      kind: disk.kind,
      type: disk.type,
      bytes: disk.bytes,
      width: disk.width,
      height: disk.height,
      sha256: disk.sha256,
    },
  };
}

/**
 * Reconcile existing catalog entries with files found on disk.
 * Matching order: (1) exact path + sha256, (2) sha256 (detects renames/moves), (3) path (detects in-place edits).
 * Never deletes missing entries automatically (reported in `missing`; removed only by `--prune`).
 */
export function reconcileCatalog(existingCatalog, diskFiles) {
  const existing = Array.isArray(existingCatalog?.items) ? existingCatalog.items.map((x) => ({ ...x })) : [];
  const usedIds = new Set(existing.map((x) => x.id).filter(Boolean));
  const matchedDisk = new Set();
  const matchedCat = new Set();
  const renamed = [];
  const updated = [];
  const unchanged = [];
  const added = [];
  const nextItems = [];

  // Pass 1: exact (file, sha256)
  for (let ci = 0; ci < existing.length; ci++) {
    const entry = existing[ci];
    const di = diskFiles.findIndex((d, idx) => !matchedDisk.has(idx) && d.file === entry.file && d.sha256 === entry.sha256);
    if (di >= 0) {
      matchedDisk.add(di);
      matchedCat.add(ci);
      const { item, changed } = updateTechnicalFields(entry, diskFiles[di]);
      nextItems.push(item);
      if (changed) updated.push(item); else unchanged.push(item);
    }
  }

  // Pass 2: match by sha256 (file renamed or moved)
  for (let ci = 0; ci < existing.length; ci++) {
    if (matchedCat.has(ci)) continue;
    const entry = existing[ci];
    const di = diskFiles.findIndex((d, idx) => !matchedDisk.has(idx) && d.sha256 === entry.sha256);
    if (di >= 0) {
      matchedDisk.add(di);
      matchedCat.add(ci);
      const from = entry.file;
      const { item } = updateTechnicalFields(entry, diskFiles[di]);
      nextItems.push(item);
      renamed.push({ id: item.id, from, to: item.file });
    }
  }

  // Pass 3: match by path (file replaced in-place)
  for (let ci = 0; ci < existing.length; ci++) {
    if (matchedCat.has(ci)) continue;
    const entry = existing[ci];
    const di = diskFiles.findIndex((d, idx) => !matchedDisk.has(idx) && d.file === entry.file);
    if (di >= 0) {
      matchedDisk.add(di);
      matchedCat.add(ci);
      const { item } = updateTechnicalFields(entry, diskFiles[di]);
      nextItems.push(item);
      updated.push(item);
    }
  }

  // Remaining unmatched catalog entries: missing on disk (kept until --prune)
  const missing = [];
  for (let ci = 0; ci < existing.length; ci++) {
    if (matchedCat.has(ci)) continue;
    nextItems.push(existing[ci]);
    missing.push(existing[ci]);
  }

  // Remaining unmatched disk files: new entries
  for (let di = 0; di < diskFiles.length; di++) {
    if (matchedDisk.has(di)) continue;
    const disk = diskFiles[di];
    const item = makeEntry(disk, slugify(disk.file, usedIds));
    nextItems.push(item);
    added.push(item);
  }

  // Detect duplicate hashes across disk files
  const byHash = new Map();
  for (const d of diskFiles) {
    if (!byHash.has(d.sha256)) byHash.set(d.sha256, []);
    byHash.get(d.sha256).push(d.file);
  }
  const duplicates = [...byHash.entries()].filter(([, list]) => list.length > 1).map(([hash, files]) => ({ sha256: hash, files }));

  nextItems.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return {
    catalog: { version: 1, items: nextItems },
    added,
    renamed,
    updated,
    missing,
    duplicates,
    unchanged,
  };
}

function readJson(file, fallback = null) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; }
}

function canPublishItem(item, under18) {
  if (!item || item.status !== 'ready' || item.publish !== true) return false;
  if (item.people === 'children' && item.consent !== 'yes') return false;
  if (under18 && item.people !== 'none' && item.consent !== 'yes') return false;
  if (item.kind === 'image' && !item.decorative && !String(item.alt ?? '').trim()) return false;
  return true;
}

/** Copy approved ready+publish items to frontend/public/media/ (EXIF stripped) and write frontend/src/media.gen.json. */
export function buildMedia(root, { dryRun = false } = {}) {
  const config = readJson(join(root, 'platform.json'), {});
  const frontend = config.frontend || 'frontend';
  const frontendDir = join(root, frontend);
  const catalogPath = join(root, CATALOG_REL);
  const catalog = readJson(catalogPath, { version: 1, items: [] });
  const site = readJson(join(frontendDir, 'src', 'site.json'), {});
  const under18 = Boolean(site?.audience?.under18);
  const publicMediaDir = join(frontendDir, 'public', 'media');
  const genPath = join(frontendDir, 'src', 'media.gen.json');

  const items = Array.isArray(catalog?.items) ? catalog.items : [];
  const generated = {};
  const wantedFiles = new Set();
  const copied = [];
  const skipped = [];

  for (const item of items) {
    if (!canPublishItem(item, under18)) continue;
    const srcAbs = join(root, FOLDER, ...String(item.file).split('/'));
    if (!existsSync(srcAbs)) {
      skipped.push({ id: item.id, reason: `missing file ${FOLDER}/${item.file}` });
      continue;
    }
    const raw = readFileSync(srcAbs);
    const detected = detectType(raw, item.file);
    if (!detected.ok) {
      skipped.push({ id: item.id, reason: detected.reason });
      continue;
    }
    const outName = `${item.id}${detected.ext}`;
    wantedFiles.add(outName);
    const cleaned = stripImageMetadata(raw, detected.type);
    const outAbs = join(publicMediaDir, outName);
    if (!dryRun) {
      mkdirSync(publicMediaDir, { recursive: true });
      const prev = existsSync(outAbs) ? readFileSync(outAbs) : null;
      if (!prev || !prev.equals(cleaned)) writeFileSync(outAbs, cleaned);
    }
    copied.push({ id: item.id, src: `/media/${outName}`, bytes: cleaned.length });
    generated[item.id] = {
      src: `/media/${outName}`,
      alt: item.decorative ? '' : String(item.alt ?? ''),
      width: item.width ?? null,
      height: item.height ?? null,
      kind: item.kind,
      title: String(item.title ?? ''),
      ...(item.decorative ? { decorative: true } : {}),
    };
  }

  const removed = [];
  if (existsSync(publicMediaDir)) {
    for (const name of readdirSync(publicMediaDir)) {
      if (!wantedFiles.has(name)) {
        removed.push(name);
        if (!dryRun) rmSync(join(publicMediaDir, name), { force: true });
      }
    }
  }

  if (!dryRun && existsSync(join(frontendDir, 'src'))) {
    const nextJson = `${JSON.stringify(generated, null, 2)}\n`;
    const prevJson = existsSync(genPath) ? readFileSync(genPath, 'utf8') : null;
    if (prevJson !== nextJson) writeFileSync(genPath, nextJson);
  }

  return { copied, skipped, removed, count: Object.keys(generated).length, generated };
}

/** Return a read-only summary of resources/ and resources/catalog.json. */
export function statusSummary(root) {
  const catalogPath = join(root, CATALOG_REL);
  const rawCatalog = existsSync(catalogPath) ? readJson(catalogPath, null) : { version: 1, items: [] };
  const schemaErrors = rawCatalog ? validateCatalog(rawCatalog) : [`${CATALOG_REL} is not valid JSON`];
  const items = Array.isArray(rawCatalog?.items) ? rawCatalog.items : [];
  const scan = scanResources(root);
  const diskByPath = new Set(scan.files.map((f) => f.file));
  const catalogByPath = new Set(items.map((i) => i.file));

  const counts = { total: items.length, new: 0, needs_review: 0, ready: 0, published: 0, unpublished: 0 };
  const missing = [];
  const needsConsent = [];
  for (const item of items) {
    if (item.status in counts) counts[item.status]++;
    if (item.publish) counts.published++; else counts.unpublished++;
    if (!diskByPath.has(item.file)) missing.push(item.file);
    if (item.people === 'children' && item.consent !== 'yes' && item.publish) needsConsent.push(item.id);
  }
  const unscanned = scan.files.filter((f) => !catalogByPath.has(f.file)).map((f) => f.file);

  return {
    exists: existsSync(join(root, FOLDER)),
    counts,
    missing,
    unscanned,
    unsafe: scan.unsafe,
    needsConsent,
    schemaErrors,
    totalBytes: scan.totalBytes,
    warnings: scan.warnings,
  };
}

/** Remove catalog entries whose files are missing on disk. */
export function pruneCatalog(root, { dryRun = false } = {}) {
  const catalogPath = join(root, CATALOG_REL);
  const catalog = readJson(catalogPath, { version: 1, items: [] });
  const items = Array.isArray(catalog?.items) ? catalog.items : [];
  const kept = [];
  const removed = [];
  for (const item of items) {
    const abs = join(root, FOLDER, ...String(item.file || '').split('/'));
    if (existsSync(abs)) kept.push(item);
    else removed.push(item);
  }
  if (!dryRun && removed.length) {
    writeFileSync(catalogPath, `${JSON.stringify({ version: 1, items: kept }, null, 2)}\n`);
  }
  return { removed, keptCount: kept.length };
}

async function confirmPrune(count) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise((done) => rl.question(`Remove ${count} missing entry(s) from ${CATALOG_REL}? [y/N] `, (a) => { rl.close(); done(a.trim().toLowerCase()); }));
  return answer === 'y' || answer === 'yes';
}

function printStatus(summary) {
  const { counts } = summary;
  console.log(`Media (${FOLDER}/): ${counts.total} in catalog (${counts.ready} ready, ${counts.needs_review} needs review, ${counts.new} new; ${counts.unpublished} unpublished), ${formatSize(summary.totalBytes)} on disk.`);
  if (summary.unscanned.length) console.log(`  + ${summary.unscanned.length} new file(s) not in catalog yet: ${summary.unscanned.join(', ')} (run: npm run media)`);
  if (summary.missing.length) console.log(`  ? ${summary.missing.length} missing file(s): ${summary.missing.join(', ')} (restore or run: npm run media -- --prune)`);
  if (summary.needsConsent.length) console.log(`  ✖ Children in photo without consent: ${summary.needsConsent.join(', ')}`);
  for (const u of summary.unsafe) console.log(`  ✖ Unsafe/unknown file ${FOLDER}/${u.file}: ${u.reason}`);
  for (const e of summary.schemaErrors) console.log(`  ✖ ${e}`);
  for (const w of summary.warnings) console.log(`  ⚠ ${w}`);
}

export async function main(argv = process.argv.slice(2)) {
  const option = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
  const root = resolve(option('--root', resolve(here, '..')));
  const asJson = argv.includes('--json');
  const dryRun = argv.includes('--dry-run');
  const cmd = argv[0] === 'status' ? 'status' : argv.includes('--build') ? 'build' : argv.includes('--prune') ? 'prune' : 'sync';

  if (cmd === 'status') {
    const summary = statusSummary(root);
    if (asJson) console.log(JSON.stringify(summary, null, 2));
    else printStatus(summary);
    return summary.schemaErrors.length || summary.unsafe.length ? 1 : 0;
  }

  if (cmd === 'build') {
    const built = buildMedia(root, { dryRun });
    if (asJson) console.log(JSON.stringify(built, null, 2));
    else if (built.skipped.length) for (const s of built.skipped) console.warn(`⚠ Media ${s.id} skipped: ${s.reason}`);
    return 0;
  }

  if (cmd === 'prune') {
    const preview = pruneCatalog(root, { dryRun: true });
    if (!preview.removed.length) {
      if (asJson) console.log(JSON.stringify({ removed: [], keptCount: preview.keptCount }, null, 2));
      else console.log('Nothing to prune: every catalog entry exists on disk.');
      return 0;
    }
    if (dryRun) {
      if (asJson) console.log(JSON.stringify({ dryRun: true, removed: preview.removed.map((r) => r.id), keptCount: preview.keptCount }, null, 2));
      else console.log(`Would remove ${preview.removed.length} missing entry(s): ${preview.removed.map((r) => r.id).join(', ')}`);
      return 0;
    }
    const yes = argv.includes('--yes');
    if (!yes) {
      if (!process.stdin.isTTY) {
        const msg = `Pass --yes with --prune to remove ${preview.removed.length} missing entry(s) without a prompt: ${preview.removed.map((r) => r.id).join(', ')}`;
        if (asJson) console.log(JSON.stringify({ error: msg, pending: preview.removed.map((r) => r.id) }, null, 2));
        else console.error(`✖ ${msg}`);
        return 1;
      }
      if (!(await confirmPrune(preview.removed.length))) {
        console.log('Cancelled: nothing removed.');
        return 0;
      }
    }
    const pruned = pruneCatalog(root, { dryRun: false });
    const built = buildMedia(root, { dryRun: false });
    if (asJson) console.log(JSON.stringify({ removed: pruned.removed.map((r) => r.id), keptCount: pruned.keptCount, built: built.count }, null, 2));
    else console.log(`✔ Removed ${pruned.removed.length} missing entry(s): ${pruned.removed.map((r) => r.id).join(', ')}`);
    return 0;
  }

  // default: scan + reconcile + write catalog.json + build
  const catalogPath = join(root, CATALOG_REL);
  let existing = { version: 1, items: [] };
  if (existsSync(catalogPath)) {
    const parsed = readJson(catalogPath, null);
    if (!parsed) {
      const msg = `${CATALOG_REL} is not valid JSON. Fix the syntax before running npm run media.`;
      if (asJson) console.log(JSON.stringify({ error: msg }, null, 2));
      else console.error(`✖ ${msg}`);
      return 1;
    }
    existing = parsed;
  }

  const scan = scanResources(root);
  const rec = reconcileCatalog(existing, scan.files);
  if (!dryRun && existsSync(join(root, FOLDER))) {
    const nextText = `${JSON.stringify(rec.catalog, null, 2)}\n`;
    const prevText = existsSync(catalogPath) ? readFileSync(catalogPath, 'utf8') : null;
    if (prevText !== nextText) writeFileSync(catalogPath, nextText);
  }
  const built = buildMedia(root, { dryRun });

  if (asJson) {
    console.log(JSON.stringify({
      dryRun,
      total: rec.catalog.items.length,
      added: rec.added.map((a) => ({ id: a.id, file: a.file })),
      renamed: rec.renamed,
      updated: rec.updated.map((u) => ({ id: u.id, file: u.file })),
      missing: rec.missing.map((m) => ({ id: m.id, file: m.file })),
      duplicates: rec.duplicates,
      unsafe: scan.unsafe,
      warnings: scan.warnings,
      built: built.count,
    }, null, 2));
  } else {
    console.log(`Media (${FOLDER}/): ${rec.catalog.items.length} catalog item(s), ${built.count} published to ${relative(root, join(root, 'frontend', 'public', 'media')).split(sep).join('/') || 'frontend/public/media'}.`);
    for (const a of rec.added) console.log(`  + new      ${a.id} (${a.file}, ${formatSize(a.bytes)}${a.width ? `, ${a.width}x${a.height}` : ''})`);
    for (const r of rec.renamed) console.log(`  ~ renamed  ${r.id}: ${r.from} -> ${r.to}`);
    for (const u of rec.updated) console.log(`  ~ updated  ${u.id} (${u.file})`);
    for (const m of rec.missing) console.log(`  ? missing  ${m.id} (${m.file}) -- kept until npm run media -- --prune`);
    for (const d of rec.duplicates) console.warn(`  ⚠ Duplicate file content (same sha256): ${d.files.join(', ')}`);
    for (const u of scan.unsafe) console.error(`  ✖ Refused ${FOLDER}/${u.file}: ${u.reason}`);
    for (const w of scan.warnings) console.warn(`  ⚠ ${w}`);
    if (dryRun) console.log('Dry run: nothing was written.');
  }
  return scan.unsafe.length ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => { process.exitCode = code; }).catch((err) => { console.error(err.message); process.exitCode = 1; });
}
