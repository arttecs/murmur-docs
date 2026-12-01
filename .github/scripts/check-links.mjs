import { readFileSync, readdirSync } from 'node:fs';
import { posix } from 'node:path';

const root = new URL('../../', import.meta.url);
const support = new Set(['documentation.md', 'readme.md', 'contributions.md', 'license.md']);
const changelog = 'https://murmur.arttecs.com/docs/changelog/';
const files = new Map(readdirSync(root, { withFileTypes: true })
  .filter((item) => item.isFile() && item.name.endsWith('.md'))
  .map(({ name }) => [name, readFileSync(new URL(name, root), 'utf8')]));
const errors = [];
for (const file of support) {
  if (!files.has(file)) errors.push(`${file}: required at the repository root`);
}

function markdownLines(source) {
  let fence;
  return source.split(/\r?\n/).map((line) => {
    const marker = /^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker?.[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = undefined;
      return '';
    }
    if (marker) {
      fence = marker[1];
      return '';
    }
    return line;
  });
}

function anchors(source) {
  const used = new Set();
  const lines = markdownLines(source);
  for (const [index, line] of lines.entries()) {
    const atx = /^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    const heading = atx?.[1] ?? (/^ {0,3}(?:=+|-+)\s*$/.test(line) ? lines[index - 1]?.trim() : undefined);
    if (!heading) continue;
    const plain = heading.replace(/!?\[([^\]]*)\](?:\([^)]*\)|\[[^\]]*\])/g, '$1');
    const base = plain.split(/(\x60+.+?\x60+)/g)
      .map((part, position) => position % 2 ? part.replace(/^\x60+|\x60+$/g, '') : part
        .replace(/<[^>]*>/g, '')
        .replace(/\*\*|__|~~|(?<!\w)_(?=\S)|(?<=\S)_(?!\w)/g, ''))
      .join('').toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}_ -]/gu, '')
      .replaceAll(' ', '-');
    let id = base;
    for (let suffix = 1; used.has(id); suffix++) id = `${base}-${suffix}`;
    used.add(id);
  }
  return used;
}

const headings = new Map([...files].map(([file, source]) => [file, anchors(source)]));

function checkTarget(file, line, destination) {
  if (/^(?:[a-z][\w+.-]*:|\/)/i.test(destination)) return;
  try {
    const path = destination.split(/[?#]/, 1)[0];
    const target = path ? posix.normalize(decodeURIComponent(path)) : file;
    const hash = destination.indexOf('#');
    const fragment = hash === -1 ? '' : decodeURIComponent(destination.slice(hash + 1));
    if (!headings.has(target) || (fragment && !headings.get(target).has(fragment))) {
      errors.push(`${file}:${line}: unresolved Markdown link ${destination}`);
    }
  } catch {
    errors.push(`${file}:${line}: invalid Markdown link ${destination}`);
  }
}

for (const [file, source] of files) {
  for (const [index, line] of markdownLines(source).entries()) {
    const prose = line.replace(/(\x60+)(.+?)\1/g, 'code');
    const definition = /^ {0,3}\[[^\]]+\]:\s*(?:<([^>]+)>|([^\s]+))/.exec(prose);
    if (definition) checkTarget(file, index + 1, definition[1] ?? definition[2]);
    for (const match of prose.matchAll(/(?<!\\)\]\(\s*(?:<([^>]+)>|([^\s()]+(?:\([^()]*\)[^\s()]*)*))(?=\s|\))/g)) {
      checkTarget(file, index + 1, match[1] ?? match[2]);
    }
  }
}

const listed = new Set();
let group;
let groupPages = 0;
let hasChangelog = false;
const navigation = files.get('documentation.md') ?? '';
for (const [index, line] of navigation.split(/\r?\n/).entries()) {
  const context = `documentation.md:${index + 1}`;
  if (!line.trim() || line.startsWith('# ')) continue;
  const section = /^- ## (.+)$/.exec(line);
  if (section) {
    if (group && !groupPages) errors.push(`${context}: group "${group}" is empty`);
    group = section[1];
    groupPages = 0;
    continue;
  }
  const item = /^ {4}- \[[^\]]+\]\(([^)]+)\)$/.exec(line);
  if (!group || !item) {
    errors.push(`${context}: expected a group or a nested topic link`);
    continue;
  }
  groupPages++;
  const url = item[1];
  if (url === changelog && !hasChangelog) {
    hasChangelog = true;
    continue;
  }
  const file = /^\.\/([a-z\d]+(?:-[a-z\d]+)*\.md)$/.exec(url)?.[1];
  if (!file || !files.has(file) || support.has(file) || listed.has(file)) {
    errors.push(`${context}: invalid or duplicate topic ${url}`);
    continue;
  }
  listed.add(file);
}
if (!groupPages) errors.push('documentation.md: the last group is empty');
if (!hasChangelog) errors.push('documentation.md: missing the published changelog');
if (!listed.has('introduction.md')) errors.push('documentation.md: missing the introduction');
if (files.has('changelog.md')) errors.push('changelog.md: the package owns the changelog');
for (const file of files.keys()) {
  if (!support.has(file) && !listed.has(file)) errors.push(`${file}: missing from documentation.md`);
}

const markup = /[\x60*\[\]<>]|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])|https?:\/\//u;
for (const file of listed) {
  if (file === 'next.md') errors.push('next.md: the site reserves this name for unreleased documentation');
  const [title = '', gap, lead = '', after = ''] = files.get(file).split(/\r?\n/);
  if (!/^# \S/.test(title) || markup.test(title.slice(2)) || gap !== '' || !/^[\p{L}\p{N}]/u.test(lead)
    || /^\d+[.)] /.test(lead) || markup.test(lead) || after !== '') {
    errors.push(`${file}:1: expected a plain H1, a blank line, and a plain-text lead sentence on one line`);
  } else if (lead.length < 110 || lead.length > 155) {
    errors.push(`${file}:3: the lead sentence has ${lead.length} characters, outside 110 to 155`);
  }
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`Navigation, topic leads and relative links passed for ${listed.size} topics and the published changelog.`);
}
