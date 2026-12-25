// Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../skill/file-map/scripts/file-map.mjs', import.meta.url));
const run = (...a) => { const r = spawnSync(process.execPath, a, { encoding: 'utf8' }); return { code: r.status, text: r.stdout + r.stderr }; };

function setup(files, config) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "file map it's "));
  const root = path.join(dir, 'My Files'), out = path.join(dir, 'the map');
  for (const [name, text] of Object.entries(files)) {
    const p = path.join(root, name);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
  }
  const r = run(SCRIPT, 'init', '--out', out, '--area', root);
  assert.equal(r.code, 0, r.text);
  const cfgFile = path.join(out, 'file-map.config.json');
  if (config) { const c = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); config(c, { root, dir }); fs.writeFileSync(cfgFile, JSON.stringify(c)); }
  const read = (f) => fs.readFileSync(path.join(out, f), 'utf8');
  return { dir, root, out, read, list: () => read('lists/My Files.md'), map: () => read('FILE MAP.md'),
    scan: () => run(path.join(out, 'file-map.mjs'), 'scan'), cmd: (...a) => run(path.join(out, 'file-map.mjs'), ...a), end: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('lists files by name and counts program folders', () => {
  const t = setup({ 'work/plan 2027.docx': 'x', 'app/index.js': 'x', 'app/node_modules/a/b.js': 'x', 'app/node_modules/c.js': 'x', '荔枝.txt': 'x' });
  const r = t.scan();
  assert.equal(r.code, 0, r.text);
  assert.match(t.list(), /^work\/plan 2027\.docx \| 1 KB \| \d{4}-\d\d-\d\d$/m);
  assert.match(t.list(), /^荔枝\.txt \|/m);
  assert.doesNotMatch(t.list(), /b\.js/);
  assert.match(t.list(), /app\/node_modules: 2 files/);
  assert.match(t.map(), /3 files listed by name; 2 program files counted only/);
  t.end();
});

test('keeps written notes and existing map text on every scan', () => {
  const t = setup({ 'a.txt': 'x' });
  t.scan();
  const f = path.join(t.out, 'FILE MAP.md');
  fs.writeFileSync(f, t.map().replace('|---|---|---|---|\n', () => '|---|---|---|---|\n| Shop | $& $1 folder | site | README |\n'));
  t.scan();
  assert.ok(t.map().includes('| Shop | $& $1 folder | site | README |'));
  assert.equal(t.map().split('<!-- AUTO START -->').length, 2);
  fs.writeFileSync(f, '# My own page\n\nkeep me\n');
  t.scan(); t.scan();
  assert.ok(t.map().startsWith('# My own page\n\nkeep me\n'));
  assert.equal(t.map().split('<!-- AUTO START -->').length, 2);
  t.end();
});

test('never writes down hidden names', () => {
  const t = setup({ 'Medical/result.pdf': 'x', 'keys/main.kdbx': 'x', 'ok.txt': 'x' }, (c) => { c.hide = ['Medical', '*.kdbx']; });
  t.scan();
  assert.doesNotMatch(t.list() + t.map(), /result\.pdf|main\.kdbx|Medical/);
  assert.match(t.map(), /\| 1 \| 1 KB \| 0 \| 2 \|/);
  t.end();
});

test('does not list overlapping areas or the map itself twice', () => {
  const t = setup({ 'a.txt': 'x', 'sub/b.txt': 'x' }, (c, { root }) => { c.areas.push({ name: 'Sub', path: path.join(root, 'sub') }); });
  t.scan();
  assert.doesNotMatch(t.list(), /b\.txt/);
  assert.match(t.read('lists/Sub.md'), /^b\.txt/m);
  t.end();
  const u = setup({ 'a.txt': 'x' }, (c, { dir }) => { c.areas = [{ name: 'My Files', path: dir }]; });
  u.scan(); u.scan();
  assert.doesNotMatch(u.list(), /FILE MAP\.md/);
  u.end();
});

test('keeps the last list when a drive is not connected', () => {
  const t = setup({ 'a.txt': 'x' });
  t.scan();
  fs.renameSync(t.root, t.root + ' gone');
  const r = t.scan();
  assert.equal(r.code, 0, r.text);
  assert.match(t.map(), /not connected/);
  assert.match(t.list(), /^a\.txt/m);
  t.end();
});

test('leaves the scanned files exactly as they were', () => {
  const t = setup({ 'a.txt': 'hello', 'b/c.txt': 'there' });
  const snap = () => ['a.txt', 'b/c.txt'].map((f) => { const p = path.join(t.root, f); return fs.readFileSync(p, 'utf8') + fs.statSync(p).mtimeMs; }).join() + fs.readdirSync(t.root);
  const before = snap();
  t.scan();
  assert.equal(snap(), before);
  t.end();
});

test('check finds paths that no longer exist', () => {
  const t = setup({ 'a.txt': 'x' });
  t.scan();
  const f = path.join(t.out, 'FILE MAP.md'), gone = path.join(t.root, 'nope');
  assert.equal(t.cmd('check').code, 0, t.cmd('check').text);
  fs.writeFileSync(f, t.map().replace('## Private', `\`${t.root}\` \`${gone}\`\n\n## Private`));
  const r = t.cmd('check');
  assert.equal(r.code, 1);
  assert.match(r.text, /1 not found/);
  assert.ok(r.text.includes(gone));
  t.end();
});

test('refuses to overwrite a map and explains mistakes', () => {
  const t = setup({ 'a.txt': 'x' });
  assert.match(run(SCRIPT, 'init', '--out', t.out).text, /already a map/);
  assert.match(run(SCRIPT, 'scan', '--out', path.join(t.dir, 'other')).text, /Run "init" first/);
  assert.match(run(SCRIPT, 'delete').text, /Unknown command/);
  assert.match(t.cmd('schedule', '--at', '25:00').text, /HH:MM/);
  fs.writeFileSync(path.join(t.out, 'file-map.config.json'), '{ nope');
  assert.match(t.scan().text, /not valid JSON/);
  t.end();
});

test('a file name cannot break out of the list', { skip: process.platform === 'win32' && 'Windows does not allow these names' }, () => {
  const t = setup({ 'bad\n# Heading.txt': 'x', '~~~.txt': 'x' });
  t.scan();
  assert.doesNotMatch(t.list(), /^# Heading/m);
  t.end();
});

test('prints a crontab line', { skip: process.platform === 'win32' && 'Windows uses Task Scheduler' }, () => {
  const t = setup({ 'a.txt': 'x' });
  assert.match(t.cmd('schedule', '--at', '07:05').text, /^5 7 \* \* \* '/m);
  t.end();
});

test('recognises its own folder when reached through a linked folder', () => {
  const t = setup({ 'a.txt': 'x' }, (c, { dir }) => { c.areas = [{ name: 'My Files', path: dir }]; });
  const link = t.dir + ' link';
  fs.symlinkSync(t.dir, link, 'junction');
  const r = run(path.join(t.out, 'file-map.mjs'), 'scan', '--out', path.join(link, 'the map'));
  assert.equal(r.code, 0, r.text);
  assert.match(t.list(), /^My Files\/a\.txt/m);
  assert.doesNotMatch(t.list(), /the map/);
  fs.unlinkSync(link);
  t.end();
});
