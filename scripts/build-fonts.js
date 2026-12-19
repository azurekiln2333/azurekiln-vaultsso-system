'use strict';

// Generates self-hosted fonts under public/assets/fonts plus public/assets/vaultsso-fonts.css.
//
// Inter and Manrope are copied verbatim from @fontsource-variable.
// Material Symbols Outlined is reduced to the icons this repository actually renders.
// The upstream font maps English ligature names (e.g. "person") to glyphs through
// GSUB LigatureSubst, and it also maps every icon to a Private Use Area codepoint.
// Handing the ASCII ligature names to HarfBuzz lets its layout closure walk the whole
// ligature table and pull all ~3500 icons back in (3.98 MB). So we:
//   1. parse the upstream TTF cmap + GSUB LigatureSubst tables,
//   2. keep only the ligature rules whose names appear in the repository,
//   3. rebuild a minimal GSUB (one 'rlig' feature, one type-4 lookup),
//   4. subset to the matching PUA codepoints plus the ASCII ligature alphabet.
// The result keeps the original family name, ligatures and the variable weight axis.

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const subsetFont = require('subset-font');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'public/assets/fonts');
const cssOutput = path.join(root, 'public/assets/vaultsso-fonts.css');

const FONT_SOURCES = [
  ['inter', 'inter-latin-wght-normal.woff2', 'Inter', '100 900'],
  ['manrope', 'manrope-latin-wght-normal.woff2', 'Manrope', '200 800']
];

const MATERIAL_SOURCE = 'material-symbols-outlined-latin-full-normal.woff2';
const MATERIAL_FAMILY = 'Material Symbols Outlined';
const MATERIAL_WEIGHT = '100 700';

// Every Material Symbols ligature name referenced by views/, public/js/, public/css/
// and the browser font test (including dynamic runtime strings such as
// "published_with_changes" and "desktop_windows"). Keep this list in sync when adding icons.
const MATERIAL_ICONS = [
  'account_circle', 'account_tree', 'add', 'admin_panel_settings', 'apps', 'arrow_back',
  'badge', 'block', 'casino', 'check_circle', 'chevron_left', 'chevron_right', 'close',
  'content_copy', 'dashboard', 'delete', 'desktop_windows', 'devices', 'download', 'edit',
  'enhanced_encryption', 'error', 'expand_less', 'expand_more', 'filter_alt_off', 'grid_view',
  'group', 'help_outline', 'history', 'how_to_reg', 'hub', 'image_search', 'inbox', 'info',
  'key', 'lan', 'language', 'left_panel_close', 'left_panel_open', 'link', 'link_off', 'lock',
  'login', 'logout', 'mail', 'mark_email_read', 'mark_email_unread', 'menu_book',
  'open_in_new', 'outgoing_mail', 'password', 'person', 'person_off', 'person_search',
  'phone_iphone', 'phonelink_erase', 'phonelink_lock', 'pin', 'progress_activity',
  'published_with_changes', 'refresh', 'restart_alt', 'robot_2', 'save', 'search', 'send',
  'shield', 'shield_lock', 'smartphone', 'support_agent', 'sync', 'toc', 'upload',
  'upload_file', 'verified_user', 'view_list', 'vpn_key', 'warning'
];

function sourceDir(name) {
  return path.dirname(require.resolve(`@fontsource-variable/${name}/package.json`));
}

function readTableDirectory(buffer) {
  const numTables = buffer.readUInt16BE(4);
  const tables = [];
  for (let i = 0; i < numTables; i++) {
    const offset = 12 + i * 16;
    tables.push({
      tag: buffer.toString('ascii', offset, offset + 4),
      checksum: buffer.readUInt32BE(offset + 4),
      offset: buffer.readUInt32BE(offset + 8),
      length: buffer.readUInt32BE(offset + 12)
    });
  }
  return tables;
}

function parseCmap(buffer, table) {
  const base = table.offset;
  const subtables = [];
  for (let i = 0; i < buffer.readUInt16BE(base + 2); i++) {
    const record = base + 4 + i * 8;
    subtables.push({ offset: base + buffer.readUInt32BE(record + 4) });
  }
  const cpToGid = new Map();
  const gidToCp = new Map();
  const add = (cp, gid) => {
    if (!gid) return;
    if (!cpToGid.has(cp)) cpToGid.set(cp, gid);
    if (!gidToCp.has(gid)) gidToCp.set(gid, cp);
  };
  for (const subtable of subtables) {
    const format = buffer.readUInt16BE(subtable.offset);
    if (format === 4) {
      const segX2 = buffer.readUInt16BE(subtable.offset + 6);
      const endOff = subtable.offset + 14;
      const startOff = endOff + segX2 + 2;
      const deltaOff = startOff + segX2;
      const rangeOff = deltaOff + segX2;
      for (let s = 0; s < segX2 / 2; s++) {
        const end = buffer.readUInt16BE(endOff + s * 2);
        const start = buffer.readUInt16BE(startOff + s * 2);
        const delta = buffer.readInt16BE(deltaOff + s * 2);
        const rangeOffset = buffer.readUInt16BE(rangeOff + s * 2);
        for (let cp = start; cp <= end && cp !== 0xffff; cp++) {
          let gid;
          if (rangeOffset === 0) gid = (cp + delta) & 0xffff;
          else {
            const index = rangeOff + s * 2 + rangeOffset + (cp - start) * 2;
            gid = buffer.readUInt16BE(index);
            if (gid) gid = (gid + delta) & 0xffff;
          }
          add(cp, gid);
        }
      }
    } else if (format === 12) {
      const groups = buffer.readUInt32BE(subtable.offset + 12);
      for (let g = 0; g < groups; g++) {
        const record = subtable.offset + 16 + g * 12;
        const start = buffer.readUInt32BE(record);
        const end = buffer.readUInt32BE(record + 4);
        const startGid = buffer.readUInt32BE(record + 8);
        for (let cp = start; cp <= end; cp++) add(cp, startGid + (cp - start));
      }
    }
  }
  return { cpToGid, gidToCp };
}

function parseLigatures(buffer, gsubTable, gidToCp) {
  const gsub = buffer.subarray(gsubTable.offset, gsubTable.offset + gsubTable.length);
  const u16 = offset => gsub.readUInt16BE(offset);
  const u32 = offset => gsub.readUInt32BE(offset);
  if (u16(0) !== 1) throw new Error('Unsupported GSUB major version in Material Symbols font');
  const named = new Map();
  const lookupList = u16(8);
  for (let i = 0; i < u16(lookupList); i++) {
    const lookupOff = lookupList + u16(lookupList + 2 + i * 2);
    const lookupType = u16(lookupOff);
    const subTableCount = u16(lookupOff + 4);
    for (let s = 0; s < subTableCount; s++) {
      let realType = lookupType;
      let subOff = lookupOff + u16(lookupOff + 6 + s * 2);
      if (realType === 7) { realType = u16(subOff + 2); subOff += u32(subOff + 4); }
      if (realType !== 4) continue;
      if (u16(subOff) !== 1) throw new Error('Unsupported LigatureSubst format in Material Symbols font');
      const coverageOff = subOff + u16(subOff + 2);
      const ligatureSetCount = u16(subOff + 4);
      const coverage = [];
      const coverageFormat = u16(coverageOff);
      if (coverageFormat === 1) {
        for (let k = 0; k < u16(coverageOff + 2); k++) coverage.push(u16(coverageOff + 4 + k * 2));
      } else if (coverageFormat === 2) {
        for (let k = 0; k < u16(coverageOff + 2); k++) {
          const range = coverageOff + 4 + k * 6;
          for (let gid = u16(range); gid <= u16(range + 2); gid++) coverage.push(gid);
        }
      } else throw new Error(`Unsupported coverage format ${coverageFormat} in Material Symbols font`);
      for (let k = 0; k < ligatureSetCount; k++) {
        const first = coverage[k];
        const setOff = subOff + u16(subOff + 6 + k * 2);
        const ligatureCount = u16(setOff);
        for (let l = 0; l < ligatureCount; l++) {
          const ligOff = setOff + u16(setOff + 2 + l * 2);
          const glyph = u16(ligOff);
          const componentCount = u16(ligOff + 2);
          const components = [first];
          for (let c = 1; c < componentCount; c++) components.push(u16(ligOff + 4 + (c - 1) * 2));
          const chars = components.map(gid => {
            const cp = gidToCp.get(gid);
            return cp === undefined ? null : String.fromCodePoint(cp);
          });
          if (chars.includes(null)) continue;
          const key = chars.join('').toLowerCase();
          if (!named.has(key)) named.set(key, { components, glyph });
        }
      }
    }
  }
  return named;
}

function coverageTable(glyphs) {
  const sorted = [...glyphs].sort((a, b) => a - b);
  const buffer = Buffer.alloc(4 + sorted.length * 2);
  buffer.writeUInt16BE(1, 0);
  buffer.writeUInt16BE(sorted.length, 2);
  sorted.forEach((glyph, index) => buffer.writeUInt16BE(glyph, 4 + index * 2));
  return buffer;
}

function buildScriptList(featureCount) {
  // Minimal ScriptList: 1 ScriptRecord ('DFLT') -> Script with default LangSys referencing features [0..featureCount-1].
  const langSys = Buffer.alloc(6 + featureCount * 2);
  langSys.writeUInt16BE(0, 0); // lookupOrderOffset (NULL)
  langSys.writeUInt16BE(0xffff, 2); // requiredFeatureIndex (none)
  langSys.writeUInt16BE(featureCount, 4);
  for (let i = 0; i < featureCount; i++) langSys.writeUInt16BE(i, 6 + i * 2);

  const scriptTable = Buffer.alloc(4);
  scriptTable.writeUInt16BE(4, 0); // defaultLangSysOffset
  scriptTable.writeUInt16BE(0, 2); // langSysCount

  const scriptListHeader = Buffer.alloc(8);
  scriptListHeader.writeUInt16BE(1, 0); // scriptCount
  scriptListHeader.write('DFLT', 2, 'ascii');
  scriptListHeader.writeUInt16BE(8, 6); // scriptOffset

  return Buffer.concat([scriptListHeader, scriptTable, langSys]);
}

function buildGsub(ligatures) {
  const groups = new Map();
  for (const ligature of ligatures) {
    const first = ligature.components[0];
    if (!groups.has(first)) groups.set(first, []);
    groups.get(first).push(ligature);
  }
  const firstGlyphs = [...groups.keys()].sort((a, b) => a - b);
  const coverage = coverageTable(firstGlyphs);

  const ligatureSets = firstGlyphs.map(first => {
    // OpenType LigatureSubst requires longer ligatures before shorter prefixes
    // (e.g. link_off before link, shield_lock before shield, upload_file before upload).
    const ordered = groups.get(first).slice().sort((a, b) => b.components.length - a.components.length);
    const tables = ordered.map(ligature => {
      const out = Buffer.alloc(4 + (ligature.components.length - 1) * 2);
      out.writeUInt16BE(ligature.glyph, 0);
      out.writeUInt16BE(ligature.components.length, 2);
      ligature.components.slice(1).forEach((component, index) => out.writeUInt16BE(component, 4 + index * 2));
      return out;
    });
    const header = Buffer.alloc(2 + tables.length * 2);
    header.writeUInt16BE(tables.length, 0);
    let offset = header.length;
    tables.forEach((table, index) => {
      header.writeUInt16BE(offset, 2 + index * 2);
      offset += table.length;
    });
    return Buffer.concat([header, ...tables]);
  });

  const subHeaderLength = 6 + ligatureSets.length * 2;
  const subHeader = Buffer.alloc(subHeaderLength);
  subHeader.writeUInt16BE(1, 0);
  subHeader.writeUInt16BE(subHeaderLength, 2);
  subHeader.writeUInt16BE(ligatureSets.length, 4);
  let offset = subHeaderLength + coverage.length;
  ligatureSets.forEach((set, index) => {
    subHeader.writeUInt16BE(offset, 6 + index * 2);
    offset += set.length;
  });
  const subtable = Buffer.concat([subHeader, coverage, ...ligatureSets]);

  // One type-4 lookup with a single LigatureSubst subtable.
  const lookup = Buffer.alloc(8);
  lookup.writeUInt16BE(4, 0);
  lookup.writeUInt16BE(0, 2);
  lookup.writeUInt16BE(1, 4);
  lookup.writeUInt16BE(8, 6);
  const lookupList = Buffer.alloc(4);
  lookupList.writeUInt16BE(1, 0);
  lookupList.writeUInt16BE(4, 2);
  const lookupListWithBody = Buffer.concat([lookupList, lookup, subtable]);

  // Expose both 'liga' and 'rlig' pointing at lookup 0 so CSS font-feature-settings: 'liga'
  // and default required-ligature shaping both resolve every icon name.
  const feature = Buffer.alloc(6);
  feature.writeUInt16BE(0, 0);
  feature.writeUInt16BE(1, 2);
  feature.writeUInt16BE(0, 4);
  const featureListHeader = Buffer.alloc(2 + 2 * 6);
  featureListHeader.writeUInt16BE(2, 0);
  featureListHeader.write('liga', 2, 'ascii');
  featureListHeader.writeUInt16BE(featureListHeader.length, 6);
  featureListHeader.write('rlig', 8, 'ascii');
  featureListHeader.writeUInt16BE(featureListHeader.length, 12);
  const featureListWithBody = Buffer.concat([featureListHeader, feature]);

  const scriptList = buildScriptList(2);
  const header = Buffer.alloc(10);
  header.writeUInt16BE(1, 0);
  header.writeUInt16BE(0, 2);
  header.writeUInt16BE(10, 4);
  header.writeUInt16BE(10 + scriptList.length, 6);
  header.writeUInt16BE(10 + scriptList.length + featureListWithBody.length, 8);
  return Buffer.concat([header, scriptList, featureListWithBody, lookupListWithBody]);
}

function checksum(buffer) {
  const padded = buffer.length % 4 === 0 ? buffer : Buffer.concat([buffer, Buffer.alloc(4 - buffer.length % 4)]);
  let sum = 0;
  for (let i = 0; i < padded.length; i += 4) sum = (sum + padded.readUInt32BE(i)) >>> 0;
  return sum;
}

function assembleSfnt(tables) {
  const sorted = [...tables].sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
  const numTables = sorted.length;
  let searchRange = 1;
  let entrySelector = 0;
  while (searchRange * 2 <= numTables) { searchRange *= 2; entrySelector += 1; }
  searchRange *= 16;
  const rangeShift = numTables * 16 - searchRange;

  const header = Buffer.alloc(12);
  header.writeUInt32BE(0x00010000, 0);
  header.writeUInt16BE(numTables, 4);
  header.writeUInt16BE(searchRange, 6);
  header.writeUInt16BE(entrySelector, 8);
  header.writeUInt16BE(rangeShift, 10);

  const directory = Buffer.alloc(numTables * 16);
  let dataOffset = 12 + numTables * 16;
  const bodies = [];
  sorted.forEach((table, index) => {
    const padding = (4 - (dataOffset % 4)) % 4;
    if (padding) { bodies.push(Buffer.alloc(padding)); dataOffset += padding; }
    const row = index * 16;
    directory.write(table.tag, row, 4, 'ascii');
    directory.writeUInt32BE(checksum(table.data), row + 4);
    directory.writeUInt32BE(dataOffset, row + 8);
    directory.writeUInt32BE(table.data.length, row + 12);
    bodies.push(table.data);
    dataOffset += table.data.length;
  });
  return Buffer.concat([header, directory, ...bodies]);
}

async function buildMaterialSubset() {
  const sourceFile = path.join(sourceDir('material-symbols-outlined'), 'files', MATERIAL_SOURCE);
  const source = fs.readFileSync(sourceFile);
  const ttf = await subsetFont(source, '', { targetFormat: 'truetype', keepAllGlyphs: true });
  const tables = readTableDirectory(ttf);
  const byTag = new Map(tables.map(table => [table.tag, table]));
  const { cpToGid, gidToCp } = parseCmap(ttf, byTag.get('cmap'));
  const named = parseLigatures(ttf, byTag.get('GSUB'), gidToCp);

  const missing = MATERIAL_ICONS.filter(name => !named.has(name));
  if (missing.length) throw new Error(`Material Symbols ligatures missing from ${MATERIAL_SOURCE}: ${missing.join(', ')}`);
  const retained = MATERIAL_ICONS.map(name => named.get(name));
  const targetCodepoints = retained.map(ligature => gidToCp.get(ligature.glyph)).filter(cp => cp !== undefined);
  if (targetCodepoints.length !== retained.length) throw new Error('Material Symbols ligature target glyphs are not mapped in cmap');
  const asciiAlphabet = [...new Set(MATERIAL_ICONS.join(''))].filter(ch => cpToGid.has(ch.codePointAt(0)));

  const patchedGsub = buildGsub(retained);
  const patched = assembleSfnt(tables.map(table => table.tag === 'GSUB'
    ? { tag: 'GSUB', data: patchedGsub }
    : { tag: table.tag, data: ttf.subarray(table.offset, table.offset + table.length) }));

  const text = String.fromCodePoint(...targetCodepoints) + asciiAlphabet.join('');
  const subset = await subsetFont(patched, text, { targetFormat: 'woff2' });

  // Round-trip verification: ensure every requested ligature survives subsetting cleanly.
  const verifyTtf = await subsetFont(subset, '', { targetFormat: 'truetype', keepAllGlyphs: true });
  const verifyTables = readTableDirectory(verifyTtf);
  const verifyByTag = new Map(verifyTables.map(table => [table.tag, table]));
  const { gidToCp: verifyGidToCp } = parseCmap(verifyTtf, verifyByTag.get('cmap'));
  const verifyNamed = parseLigatures(verifyTtf, verifyByTag.get('GSUB'), verifyGidToCp);
  const dropped = MATERIAL_ICONS.filter(name => !verifyNamed.has(name));
  if (dropped.length) throw new Error(`Subsetted Material Symbols font dropped ligatures: ${dropped.join(', ')}`);
  return subset;
}

async function main() {
  fs.mkdirSync(output, { recursive: true });
  const faces = [];
  for (const [name, filename, family, weight] of FONT_SOURCES) {
    const source = sourceDir(name);
    const font = fs.readFileSync(path.join(source, 'files', filename));
    fs.writeFileSync(path.join(output, `${name}.woff2`), font);
    fs.copyFileSync(path.join(source, 'LICENSE'), path.join(output, `${name}-LICENSE.txt`));
    faces.push({ name, family, weight, bytes: font });
  }
  const materialSource = sourceDir('material-symbols-outlined');
  fs.copyFileSync(path.join(materialSource, 'LICENSE'), path.join(output, 'material-symbols-outlined-LICENSE.txt'));
  const materialFont = await buildMaterialSubset();
  fs.writeFileSync(path.join(output, 'material-symbols-outlined.woff2'), materialFont);
  faces.push({ name: 'material-symbols-outlined', family: MATERIAL_FAMILY, weight: MATERIAL_WEIGHT, bytes: materialFont });

  let css = '/* Generated by scripts/build-fonts.js; licenses are included in fonts/. */\n';
  for (const face of faces) {
    // Content hash version keeps long-lived immutable font caching safe when a build changes the file.
    const version = createHash('sha256').update(face.bytes).digest('hex').slice(0, 12);
    css += `@font-face { font-family: '${face.family}'; font-style: normal; font-weight: ${face.weight}; font-display: swap; src: url('./fonts/${face.name}.woff2?v=${version}') format('woff2'); }\n`;
  }
  css += `.material-symbols-outlined { font-family: '${MATERIAL_FAMILY}'; font-weight: normal; font-style: normal; font-size: 24px; line-height: 1; letter-spacing: normal; text-transform: none; display: inline-block; white-space: nowrap; word-wrap: normal; direction: ltr; font-feature-settings: 'liga'; -webkit-font-smoothing: antialiased; }\n`;
  fs.writeFileSync(cssOutput, css);
  console.log(`Local font assets generated (Material Symbols subset: ${materialFont.length} bytes)`);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
