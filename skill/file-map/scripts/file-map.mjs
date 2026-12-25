#!/usr/bin/env node
// file-map: lists your files by name so people and AI tools can find them without searching the disk.
// It reads names, sizes and dates only. It never opens, moves, changes, deletes or uploads your files.
//
//   node file-map.mjs init  [--out <folder>] [--area <folder>]...   set up a map folder (default: ~/file-map)
//   node file-map.mjs scan  [--out <folder>]                        rebuild the lists and numbers
//   node file-map.mjs check [--out <folder>]                        find paths in the notes that no longer exist
//   node file-map.mjs schedule   [--out <folder>] [--at 13:00] [--task-name <name>]
//   node file-map.mjs unschedule [--task-name <name>]
import fs from 'node:fs/promises';
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const SELF = fileURLToPath(import.meta.url);
const HOME = os.homedir();
const WIN = process.platform === 'win32';
const CONFIG = 'file-map.config.json';
const MAP = 'FILE MAP.md';
const START = '<!-- AUTO START -->';
const END = '<!-- AUTO END -->';

const DEFAULTS = {
  // Folders made by programs: counted, not listed. "*" matches anything.
  countOnly: ['node_modules', '.git', '.next', '.nuxt', '.venv*', 'venv', '__pycache__', '*Cache', '.gradle', '.idea', '.vs',
    'site-packages', 'WindowsApps', 'Program Files*', 'ProgramData', 'AppData', 'Recovery', 'DeliveryOptimization',
    'WUDownloadCache', 'WpSystem', 'Virtual Machines', '*.vmwarevm', '*.app', '*.photoslibrary', 'chrome*profile*', 'Tor Browser'],
  // Left out completely.
  skip: ['$RECYCLE.BIN', 'System Volume Information', '.Trash*', '.Spotlight-V100', '.fseventsd', 'lost+found',
    'desktop.ini', '.DS_Store', 'Thumbs.db', '~$*'],
  // Private files or folders: counted, but their names are never written down.
  hide: [],
  // Folders where only one part is worth listing. The rest is counted.
  listOnlyInside: { xwechat_files: '/msg/file/' },
};

const args = process.argv.slice(2);
const command = args[0] && !args[0].startsWith('--') ? args.shift() : 'scan';
const opt = { area: [] };
for (let i = 0; i < args.length; i++) {
  const key = args[i].replace(/^--/, '');
  if (!['out', 'area', 'at', 'task-name'].includes(key) || args[i + 1] === undefined) fail(`Unknown or incomplete option: ${args[i]}`);
  if (key === 'area') opt.area.push(args[++i]); else opt[key] = args[++i];
}
const nextToScript = existsSync(path.join(path.dirname(SELF), CONFIG)) ? path.dirname(SELF) : null;
const OUT = path.resolve(tilde(opt.out || nextToScript || path.join(HOME, 'file-map')));
const TASK = opt['task-name'] || 'File map refresh';

function fail(message) { console.error(message); process.exit(1); }
function tilde(p) { return p === '~' || /^~[\\/]/.test(p) ? path.join(HOME, p.slice(1)) : p; }
const norm = (p) => { const r = path.resolve(p); return WIN || process.platform === 'darwin' ? r.toLowerCase() : r; };
// One folder can have two addresses (links, or /var and /private/var on a Mac), so compare the real one.
const real = (p) => { try { return norm(realpathSync.native(p)); } catch { return norm(p); } };
const matcher = (list) => {
  const res = (list || []).map((g) => new RegExp('^' + g.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$', 'i'));
  return (name) => res.some((r) => r.test(name));
};
const size = (b) => (b >= 2 ** 30 ? (b / 2 ** 30).toFixed(1) + ' GB' : b >= 2 ** 20 ? (b / 2 ** 20).toFixed(1) + ' MB' : Math.ceil(b / 1024) + ' KB');
const day = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const num = (n) => n.toLocaleString('en');
// File names are other people's text: keep each one on its own line and out of the Markdown layout.
const clean = (s) => s.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ');
const cell = (s) => clean(s).replace(/\|/g, '/').replace(/[`<>]/g, ' ');
const listName = (s) => s.replace(/[\\/:*?"<>|]/g, '-').trim();

async function save(file, text) {
  const tmp = file + '.tmp';
  await fs.writeFile(tmp, text);
  await fs.rename(tmp, file); // never leaves a half-written map behind
}

async function defaultAreas() {
  const areas = [];
  for (const n of ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Videos', 'Movies', 'Music', 'Projects', 'projects', 'code', 'dev', 'work']) {
    if (existsSync(path.join(HOME, n)) && !areas.some((a) => norm(a.path) === norm(path.join(HOME, n)))) areas.push({ name: n, path: path.join(HOME, n) });
  }
  for (const e of await fs.readdir(HOME, { withFileTypes: true })) {
    if (e.isDirectory() && /^(OneDrive|Dropbox|Google Drive|iCloudDrive)/i.test(e.name)) areas.push({ name: e.name, path: path.join(HOME, e.name) });
  }
  if (WIN) {
    const system = (process.env.SystemDrive || 'C:')[0].toUpperCase();
    for (const c of 'DEFGHIJKLMNOPQRSTUVWXYZ') if (c !== system && existsSync(`${c}:\\`)) areas.push({ name: `Drive ${c}`, path: `${c}:\\` });
  }
  return areas;
}

async function loadConfig() {
  let raw;
  try { raw = await fs.readFile(path.join(OUT, CONFIG), 'utf8'); } catch { fail(`No map in ${OUT}. Run "init" first, or pass --out <folder>.`); }
  try { return { ...DEFAULTS, ...JSON.parse(raw.replace(/^\uFEFF/, '')) }; } catch (e) { fail(`${CONFIG} is not valid JSON: ${e.message}`); }
}

async function walk(root, cfg, otherRoots) {
  const files = [], counted = new Map(), unreadable = [];
  const realRoot = real(root);
  let hidden = 0;
  const isCount = matcher(cfg.countOnly), isSkip = matcher(cfg.skip), isHidden = matcher(cfg.hide);
  const partial = Object.entries(cfg.listOnlyInside || {});
  const queue = [{ dir: root, rel: '', group: null, secret: false }];
  const add = (key, bytes) => { const x = counted.get(key) || { n: 0, bytes: 0 }; x.n++; x.bytes += bytes; counted.set(key, x); };

  async function visit({ dir, rel, group, secret }) {
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { if (!secret) unreadable.push(rel || '(the whole folder)'); return; }
    const plain = [];
    for (const e of entries) {
      if (e.isSymbolicLink() || isSkip(e.name)) continue;
      const full = path.join(dir, e.name), r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) {
        if (otherRoots.has(norm(path.join(realRoot, r)))) continue; // listed as its own area
        queue.push({ dir: full, rel: r, group: group || (isCount(e.name) ? r : null), secret: secret || isHidden(e.name) });
      } else if (e.isFile()) plain.push([full, r, secret || isHidden(e.name)]);
    }
    for (let i = 0; i < plain.length; i += 200) {
      await Promise.all(plain.slice(i, i + 200).map(async ([full, r, priv]) => {
        let s;
        if (priv) { hidden++; return; }
        try { s = await fs.lstat(full); } catch { unreadable.push(r); return; }
        const part = partial.find(([top, inside]) => (r.startsWith(top + '/') || r.includes('/' + top + '/')) && !r.includes(inside));
        const key = group || (part ? `${part[0]} (program data)` : null);
        if (key) add(key, s.size); else files.push({ r, bytes: s.size, t: s.mtimeMs });
      }));
    }
  }
  // A fixed number of workers keeps the computer responsive on very large disks.
  let busy = 0;
  await new Promise((done, bad) => {
    const next = () => {
      if (!queue.length && !busy) return done();
      while (queue.length && busy < 32) { busy++; visit(queue.pop()).then(() => { busy--; next(); }, bad); }
    };
    next();
  });
  files.sort((a, b) => a.r.localeCompare(b.r, 'en', { numeric: true }));
  return { files, counted, unreadable, hidden };
}

async function scan() {
  const t0 = Date.now(), cfg = await loadConfig(), today = day(t0);
  if (!Array.isArray(cfg.areas) || !cfg.areas.length) fail(`${CONFIG} has no areas.`);
  const areas = cfg.areas.map((a) => ({ name: listName(a.name), path: path.resolve(tilde(a.path)) }));
  if (new Set(areas.map((a) => a.name.toLowerCase())).size !== areas.length) fail('Two areas have the same name. Give each its own name.');
  const lists = path.join(OUT, 'lists');
  await fs.mkdir(lists, { recursive: true });

  let table = '| List | Location | Files listed | Size | Counted only | Hidden |\n|---|---|--:|--:|--:|--:|\n';
  let listed = 0, program = 0, unreadable = 0;
  const biggest = [], missing = [];
  await Promise.all(areas.map(async (a) => {
    const listFile = path.join(lists, a.name + '.md');
    a.link = `[${cell(a.name)}](<lists/${a.name}.md>)`;
    if (!existsSync(a.path)) { // for example a USB drive that is not plugged in: keep its last list
      missing.push(a);
      a.row = `| ${existsSync(listFile) ? a.link : cell(a.name)} | \`${a.path}\` | not connected; list is from an earlier scan | | | |\n`;
      return;
    }
    const others = new Set([OUT, ...areas.filter((b) => b !== a).map((b) => b.path)].map(real));
    const { files, counted, unreadable: bad, hidden } = await walk(a.path, cfg, others);
    const total = files.reduce((x, f) => x + f.bytes, 0), n = [...counted.values()].reduce((x, c) => x + c.n, 0);
    listed += files.length; program += n; unreadable += bad.length;
    a.row = `| ${a.link} | \`${a.path}\` | ${num(files.length)} | ${size(total)} | ${num(n)} | ${num(hidden)} |\n`;
    for (const f of files) biggest.push({ bytes: f.bytes, p: path.join(a.path, f.r) });

    const groups = new Map();
    for (const f of files) {
      const p = f.r.split('/'), k = p.length > 2 ? `${p[0]}/${p[1]}` : p.length > 1 ? p[0] : '(loose files)';
      const g = groups.get(k) || { n: 0, bytes: 0, t: 0 };
      g.n++; g.bytes += f.bytes; g.t = Math.max(g.t, f.t); groups.set(k, g);
    }
    let out = `# ${a.name}\n\nLocation: \`${a.path}\`  \nScanned: ${today}. Search this file for part of a name; do not read it whole.\n\n## Folders\n\n| Folder | Files | Size | Newest file |\n|---|--:|--:|---|\n`;
    for (const [k, g] of groups) out += `| ${cell(k)} | ${g.n} | ${size(g.bytes)} | ${day(g.t)} |\n`;
    if (counted.size) out += '\n## Counted only (made by programs)\n\n' + [...counted].sort((x, y) => y[1].bytes - x[1].bytes).map(([k, c]) => `- ${cell(k)}: ${num(c.n)} files, ${size(c.bytes)}\n`).join('');
    if (bad.length) out += '\n## Could not be read\n\n' + bad.map((b) => `- ${cell(b)}\n`).join('');
    out += '\n## Every file (path | size | last changed)\n\n~~~~~~text\n' + files.map((f) => `${clean(f.r)} | ${size(f.bytes)} | ${day(f.t)}\n`).join('') + '~~~~~~\n';
    await save(listFile, out);
  }));
  for (const a of areas) table += a.row;

  biggest.sort((a, b) => b.bytes - a.bytes);
  const auto = `\nLast scanned: **${today}**. ${num(listed)} files listed by name; ${num(program)} program files counted only.\n\n${table}\n### 15 biggest files\n\n${biggest.slice(0, 15).map((f) => `- ${size(f.bytes)}: \`${clean(f.p).replace(/`/g, "'")}\``).join('\n')}\n`;
  const mapFile = path.join(OUT, MAP);
  const map = existsSync(mapFile) ? await fs.readFile(mapFile, 'utf8') : template();
  const i = map.indexOf(START), j = map.indexOf(END, i);
  // Only the part between the markers is replaced, so written notes are never lost.
  await save(mapFile, i >= 0 && j > i ? map.slice(0, i + START.length) + auto + map.slice(j) : `${map.trimEnd()}\n\n## Numbers\n\n${START}${auto}${END}\n`);
  console.log(`Done in ${((Date.now() - t0) / 1000).toFixed(1)} s: ${num(listed)} files listed, ${num(program)} counted, ${unreadable} unreadable.`);
  if (missing.length) console.log('Not connected: ' + missing.map((a) => a.path).join(', '));
  console.log(`Map: ${mapFile}`);
}

function template() {
  return `# File map of this computer

What is where, and which copy to use.

**How to use it (people and AI tools):** find the project below and go straight to its folder. To find one file, search the lists in \`lists/\` for part of its name. Do not read a whole list; they are long.

**Refresh:** run \`node "${path.join(OUT, 'file-map.mjs')}" scan\`. It updates the lists and the numbers at the bottom, and keeps the written notes.

## Projects

| Project | Use this folder | What is inside | Start with |
|---|---|---|---|

## Which copy is the right one

| Project | Use | Older copies |
|---|---|---|

## Private: do not open, copy or share unless asked

- Passwords and keys: \`.env\` files, key files, \`.ssh\`
- The lists show the names of your files, so do not publish this folder

## Numbers

${START}
${END}
`;
}

async function init() {
  if (existsSync(path.join(OUT, CONFIG))) fail(`There is already a map in ${OUT}. Edit ${CONFIG} there to change it, then run "scan".`);
  const areas = opt.area.length
    ? opt.area.map((p) => { const full = path.resolve(tilde(p)); if (!existsSync(full)) fail(`Folder not found: ${full}`); return { name: path.basename(full) || full, path: full }; })
    : await defaultAreas();
  if (!areas.length) fail('No folders found. Name at least one with --area <folder>.');
  const seen = new Map();
  for (const a of areas) { const k = a.name.toLowerCase(), c = (seen.get(k) || 0) + 1; seen.set(k, c); if (c > 1) a.name += ` ${c}`; }
  await fs.mkdir(OUT, { recursive: true });
  await save(path.join(OUT, CONFIG), JSON.stringify({ areas, ...DEFAULTS }, null, 2) + '\n');
  // The map keeps its own copy of this script, so it goes on working if the skill is removed.
  const copy = path.join(OUT, 'file-map.mjs');
  if (norm(copy) !== norm(SELF)) await fs.copyFile(SELF, copy);
  if (WIN) await fs.writeFile(path.join(OUT, 'Update file map.bat'), '@echo off\r\ncd /d "%~dp0"\r\nnode file-map.mjs scan\r\npause\r\n');
  console.log(`Set up in ${OUT}\nAreas:\n${areas.map((a) => `  ${a.name}: ${a.path}`).join('\n')}\nNext: review ${CONFIG}, then run "scan".`);
}

async function check() {
  let map;
  try { map = (await fs.readFile(path.join(OUT, MAP), 'utf8')).split(START)[0]; } catch { fail(`No ${MAP} in ${OUT}.`); }
  const paths = [...new Set([...map.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]).filter((p) => /^(~[\\/]|\/|[A-Za-z]:[\\/])/.test(p) && !p.includes('*')))];
  const gone = paths.filter((p) => !existsSync(tilde(p)));
  console.log(`${paths.length} full paths in the notes, ${gone.length} not found.${gone.map((p) => '\n  ' + p).join('')}`);
  if (gone.length) process.exitCode = 1;
}

function powershell(script) {
  const encoded = Buffer.from(`$ProgressPreference='SilentlyContinue'; $ErrorActionPreference='Stop'; try { ${script} } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`, 'utf16le').toString('base64');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { encoding: 'utf8' });
  if (r.status !== 0) fail((r.stderr || r.error?.message || 'PowerShell failed').trim());
  return r.stdout.trim();
}
const q = (s) => `'${s.replace(/['\u2018\u2019]/g, '$&$&')}'`;

async function schedule() {
  const at = opt.at || '13:00';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(at)) fail('Give the time as HH:MM, for example 13:00.');
  await loadConfig();
  const script = path.join(OUT, 'file-map.mjs');
  if (!existsSync(script)) fail(`${script} is missing.`);
  if (!WIN) {
    const [h, m] = at.split(':').map(Number), sh = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
    console.log(`Add this line with "crontab -e":\n\n${m} ${h} * * * ${sh(process.execPath)} ${sh(script)} scan\n`);
    if (process.platform === 'darwin') console.log('macOS may also ask you to give cron access to your files: System Settings > Privacy & Security > Full Disk Access.');
    return;
  }
  // conhost --headless runs it without a window popping up.
  console.log(powershell(`
    if (Get-ScheduledTask -TaskName ${q(TASK)} -ErrorAction SilentlyContinue) { throw 'A task with this name already exists. Remove it first or use --task-name.' }
    $a = New-ScheduledTaskAction -Execute "$env:WINDIR\\System32\\conhost.exe" -Argument ${q(`--headless "${process.execPath}" "${script}" scan`)} -WorkingDirectory ${q(OUT)}
    $t = New-ScheduledTaskTrigger -Daily -At ${q(at)}
    $s = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -MultipleInstances IgnoreNew
    $p = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
    $null = Register-ScheduledTask -TaskName ${q(TASK)} -Action $a -Trigger $t -Settings $s -Principal $p -Description 'Refreshes the file map once a day. Reads file names, sizes and dates only.'
    'Daily refresh set for ${at}. Task name: ' + ${q(TASK)}`));
}

function unschedule() {
  if (!WIN) { console.log('Run "crontab -e" and delete the line that ends with: file-map.mjs\' scan'); return; }
  console.log(powershell(`Unregister-ScheduledTask -TaskName ${q(TASK)} -Confirm:$false; 'Daily refresh removed: ' + ${q(TASK)}`));
}

const commands = { init, scan, check, schedule, unschedule };
if (!Object.hasOwn(commands, command)) fail(`Unknown command: ${command}. Use ${Object.keys(commands).join(', ')}.`);
await commands[command]();
