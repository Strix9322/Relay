// A thin layer over the installed git executable for the Git panel: status, diffs, staging,
// commits, branches, sync and worktrees (separate working copies, one per task).
const { shell } = require('electron');
const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { fileSegments, ensureInside } = require('./workspace.cjs');

const github = require('./github-token.cjs');

function git(root, args, { timeout = 30000, ok = [0] } = {}) {
  return new Promise((resolve, reject) => {
    execFile('git', args, {
      cwd: root, timeout, maxBuffer: 8 * 1024 * 1024, windowsHide: true, encoding: 'utf8',
      env: { ...process.env, ...github.env(), GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GCM_INTERACTIVE: 'never', LC_ALL: 'C' },
    }, (error, stdout, stderr) => {
      const code = error ? (typeof error.code === 'number' ? error.code : -1) : 0;
      if (!error || ok.includes(code)) return resolve(github.redact(stdout));
      if (error.code === 'ENOENT') return reject(new Error('Git is not installed or not on PATH.'));
      reject(new Error(github.redact(stderr || error.message).trim().split('\n').slice(0, 6).join('\n')));
    });
  });
}

const branchName = (value) => {
  if (typeof value !== 'string' || !/^[\w][\w./-]{0,99}$/.test(value) || value.includes('..') || value.endsWith('/') || value.endsWith('.lock')) {
    throw new Error('Use a branch name such as feature/login.');
  }
  return value;
};
const relativePath = (value) => { fileSegments(value); return value; };

function parseStatus(output) {
  const parts = output.split('\0');
  const info = { branch: '', upstream: '', ahead: 0, behind: 0, files: [] };
  for (let index = 0; index < parts.length; index++) {
    const entry = parts[index];
    if (!entry) continue;
    if (entry.startsWith('## ')) {
      const head = entry.slice(3);
      const match = /^(?:No commits yet on |Initial commit on )?(.+?)(?:\.\.\.(\S+))?(?: \[(.+)\])?$/.exec(head);
      info.branch = match?.[1] ?? head;
      info.upstream = match?.[2] ?? '';
      for (const part of (match?.[3] ?? '').split(', ')) {
        const count = /^(ahead|behind) (\d+)$/.exec(part);
        if (count) info[count[1]] = Number(count[2]);
      }
      if (/^HEAD \(no branch\)/.test(head)) info.branch = 'HEAD (detached)';
      continue;
    }
    const x = entry[0];
    const y = entry[1];
    const file = entry.slice(3);
    if (x === 'R' || x === 'C') index++; // the next field is the original path
    info.files.push({ path: file, index: x === ' ' || x === '?' ? '' : x, worktree: y === ' ' ? '' : y === '?' ? 'U' : y, untracked: x === '?' });
  }
  return info;
}

function parseWorktrees(output) {
  const list = [];
  let current = null;
  for (const line of output.split(/\r?\n/)) {
    if (line.startsWith('worktree ')) { current = { path: path.normalize(line.slice(9)), branch: '', head: '', bare: false }; list.push(current); }
    else if (!current) continue;
    else if (line.startsWith('HEAD ')) current.head = line.slice(5, 12);
    else if (line.startsWith('branch ')) current.branch = line.slice(7).replace(/^refs\/heads\//, '');
    else if (line === 'bare') current.bare = true;
    else if (line === 'detached') current.branch = '(detached)';
  }
  return list;
}

function attachGit(contents, pagePath, getWorkspace) {
  const pageUrl = pathToFileURL(pagePath).href;
  const need = (event) => {
    if (event.senderFrame?.parent !== null || event.senderFrame.url !== pageUrl) throw new Error('Invalid request.');
    const workspace = getWorkspace();
    if (!workspace) throw new Error('Choose a workspace folder first.');
    return workspace;
  };
  // Saving, replacing and removing the GitHub token. The value only ever travels this way in; nothing reads it back.
  contents.ipc.handle('github:token', async (event, request) => {
    if (event.senderFrame?.parent !== null || event.senderFrame.url !== pageUrl) throw new Error('Invalid request.');
    if (typeof request?.set === 'string') await github.set(request.set);
    return { configured: github.configured() };
  });
  const handle = (name, work) => contents.ipc.handle(`git:${name}`, (event, ...args) => {
    const workspace = need(event);
    return work(workspace, ...args);
  });
  const changed = () => { if (!contents.isDestroyed()) contents.send('git:changed'); };
  const run = async (workspace, args, options) => {
    const output = await workspace.mutate(() => git(workspace.root, args, options));
    changed();
    return output;
  };
  const isRepo = (root) => git(root, ['rev-parse', '--is-inside-work-tree']).then((text) => text.trim() === 'true', () => false);

  handle('status', async (workspace) => {
    if (!await isRepo(workspace.root)) return { repo: false };
    const output = await git(workspace.root, ['status', '--porcelain=v1', '-b', '-z', '--untracked-files=all']);
    const status = parseStatus(output);
    const toplevel = (await git(workspace.root, ['rev-parse', '--show-toplevel'])).trim();
    // Git reports paths from the repository root; the panel works with paths inside the workspace folder.
    const subfolder = path.relative(toplevel, workspace.root).replaceAll('\\', '/');
    const inside = subfolder ? status.files.filter((file) => file.path.startsWith(subfolder + '/'))
      .map((file) => ({ ...file, path: file.path.slice(subfolder.length + 1) })) : status.files;
    return { repo: true, ...status, files: inside.slice(0, 1000), truncated: inside.length > 1000,
      outside: status.files.length - inside.length, subfolder };
  });
  handle('init', async (workspace) => { await run(workspace, ['init']); return true; });
  handle('diff', async (workspace, file, staged, untracked) => {
    relativePath(file);
    if (untracked) {
      const { content } = await workspace.read(file).catch(() => ({ content: null }));
      if (content === null) return { text: '(Binary, large or unreadable file.)' };
      return { text: content.split('\n').map((line) => '+' + line).join('\n') };
    }
    const args = ['diff', '--no-color', '--unified=3', ...(staged ? ['--cached'] : []), '--', file];
    return { text: (await git(workspace.root, args)).slice(0, 400000) };
  });
  handle('stage', (workspace, files) => run(workspace, ['add', '--', ...(Array.isArray(files) ? files.map(relativePath) : ['.'])]));
  handle('unstage', (workspace, files) => {
    const list = Array.isArray(files) ? files.map(relativePath) : ['.'];
    // Before the first commit there is no HEAD to restore from, so unstaging removes the index entry.
    return run(workspace, ['restore', '--staged', '--', ...list]).catch(() => run(workspace, ['rm', '--cached', '-r', '--', ...list]));
  });
  handle('discard', async (workspace, file, untracked) => {
    relativePath(file);
    if (untracked) {
      const target = path.join(workspace.root, ...file.split('/'));
      ensureInside(workspace.root, target);
      await shell.trashItem(target);
      changed();
      return;
    }
    await run(workspace, ['restore', '--source=HEAD', '--staged', '--worktree', '--', file]);
  });
  handle('commit', async (workspace, message, all) => {
    if (typeof message !== 'string' || !message.trim() || message.length > 5000) throw new Error('Write a commit message.');
    if (all) await run(workspace, ['add', '-A']);
    await run(workspace, ['commit', '-m', message.trim()]);
    return (await git(workspace.root, ['log', '-1', '--format=%h %s'])).trim();
  });
  handle('log', async (workspace, selected = '') => (await git(workspace.root, [
    'log', '-40', '--format=%h%x1f%an%x1f%ar%x1f%s', ...(selected ? ['--', ':(literal)' + relativePath(selected)] : []),
  ]).catch(() => ''))
    .split('\n').filter(Boolean).map((line) => { const [hash, author, when, subject] = line.split('\x1f'); return { hash, author, when, subject }; }));
  handle('branches', async (workspace) => {
    const output = await git(workspace.root, ['branch', '--format=%(HEAD)%(refname:short)']);
    return output.split('\n').filter(Boolean).map((line) => ({ name: line.slice(1).trim(), current: line[0] === '*' }));
  });
  handle('checkout', (workspace, name) => run(workspace, ['switch', branchName(name)]));
  handle('create-branch', (workspace, name) => run(workspace, ['switch', '-c', branchName(name)]));
  handle('fetch', (workspace) => run(workspace, ['fetch', '--prune'], { timeout: 60000 }));
  handle('pull', (workspace) => run(workspace, ['pull', '--ff-only'], { timeout: 60000 }));
  handle('push', async (workspace) => {
    const status = parseStatus(await git(workspace.root, ['status', '--porcelain=v1', '-b', '-z']));
    const args = status.upstream ? ['push'] : ['push', '--set-upstream', 'origin', status.branch];
    return run(workspace, args, { timeout: 60000 });
  });

  handle('worktrees', async (workspace) => {
    if (!await isRepo(workspace.root)) return [];
    const list = parseWorktrees(await git(workspace.root, ['worktree', 'list', '--porcelain']));
    return list.map((item) => ({ ...item, current: path.normalize(workspace.root).toLowerCase() === item.path.toLowerCase() }));
  });
  handle('worktree-add', async (workspace, name) => {
    const branch = branchName(name);
    const top = (await git(workspace.root, ['rev-parse', '--show-toplevel'])).trim();
    const folder = path.join(path.dirname(top), `${path.basename(top)}-${branch.replace(/[\\/]/g, '-')}`);
    await run(workspace, ['worktree', 'add', '-b', branch, folder]);
    return folder;
  });
  handle('worktree-remove', async (workspace, folder) => {
    const list = parseWorktrees(await git(workspace.root, ['worktree', 'list', '--porcelain']));
    const target = list.slice(1).find((item) => item.path.toLowerCase() === path.normalize(String(folder)).toLowerCase());
    if (!target) throw new Error('That is not a linked worktree.');
    await run(workspace, ['worktree', 'remove', target.path]);
  });
  // Opens a worktree of the current repository as the active workspace.
  handle('worktree-open', async (workspace, folder) => {
    const list = parseWorktrees(await git(workspace.root, ['worktree', 'list', '--porcelain']));
    const target = list.find((item) => item.path.toLowerCase() === path.normalize(String(folder)).toLowerCase());
    if (!target) throw new Error('That is not a worktree of this repository.');
    await fs.access(target.path);
    return getWorkspace.use(target.path);
  });
}

module.exports = { attachGit };
