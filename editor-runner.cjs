const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const processes = require('./processes.cjs');
let pythonDiagnostics;

const windows = process.platform === 'win32';
const quote = (value) => windows ? "'" + value.replaceAll("'", "''") + "'" : "'" + value.replaceAll("'", "'\\''") + "'";
const invoke = (program, ...args) => (windows ? '& ' : '') + [program, ...args].map(quote).join(' ');
const next = windows ? '; if ($LASTEXITCODE -eq 0) { ' : ' && ';
const finish = windows ? ' }; exit $LASTEXITCODE' : '';
const interpreters = { rb: 'ruby', php: 'php', lua: 'lua', pl: 'perl', r: 'Rscript', swift: 'swift', sh: 'bash', bash: 'bash', zig: 'zig', exs: 'elixir', jl: 'julia' };

function recipe(file, scratch, check) {
  const ext = path.extname(file).slice(1).toLowerCase();
  const program = path.join(scratch, windows ? 'relay-run.exe' : 'relay-run');
  const call = (tool, ...args) => invoke(tool, ...args, file);
  switch (ext) {
    case 'py': return check
      ? invoke('python', '-B', '-c', "import sys, tokenize; p=sys.argv[1]; compile(tokenize.open(p).read(), p, 'exec')", file)
      : invoke('python', '-u', file);
    case 'js': case 'mjs': case 'cjs': case 'ts': case 'mts': case 'cts': {
      const configure = windows ? "$env:ELECTRON_RUN_AS_NODE='1'; " : 'ELECTRON_RUN_AS_NODE=1 ';
      return configure + invoke(process.execPath, ...(check ? ['--check'] : []), file);
    }
    case 'c': case 'cc': case 'cpp': case 'cxx': case 'h': case 'hpp': {
      const compiler = ['c', 'h'].includes(ext) ? 'gcc' : 'g++';
      return check ? call(compiler, '-Wall', '-Wextra', '-fsyntax-only')
        : invoke(compiler, '-Wall', '-Wextra', file, '-o', program) + next + invoke(program) + finish;
    }
    case 'rs': return check ? invoke('rustc', '--emit=metadata', file, '-o', path.join(scratch, 'check.rmeta'))
      : invoke('rustc', file, '-o', program) + next + invoke(program) + finish;
    case 'java': return check ? invoke('javac', '-d', scratch, file) : invoke('java', file);
    case 'go': return check ? invoke('go', 'build', '-o', program, file) : invoke('go', 'run', file);
    case 'ps1': return check ? null : invoke(windows ? 'powershell.exe' : 'pwsh', '-NoProfile', '-File', file);
    default:
      if (check) return ['rb', 'php', 'pl', 'sh', 'bash'].includes(ext) ? call(interpreters[ext], ext === 'php' ? '-l' : ['sh', 'bash'].includes(ext) ? '-n' : '-c') : null;
      if (ext === 'zig') return call('zig', 'run');
      return Object.hasOwn(interpreters, ext) ? call(interpreters[ext]) : null;
  }
}

function attachEditorRunner(contents, pagePath, getWorkspace) {
  const pageUrl = pathToFileURL(pagePath).href;
  contents.ipc.handle('editor:python-diagnostics', (event, code) => {
    if (event.senderFrame?.parent !== null || event.senderFrame.url !== pageUrl) throw new Error('Invalid editor request.');
    if (typeof code !== 'string' || Buffer.byteLength(code) > 256 * 1024) return [];
    if (!pythonDiagnostics) {
      const { Workspace, PositionEncoding } = require('@astral-sh/ruff-wasm-nodejs');
      pythonDiagnostics = new Workspace({ lint: { select: ['E4', 'E7', 'E9', 'F', 'FURB105'] } }, PositionEncoding.UTF16);
    }
    return pythonDiagnostics.check(code).slice(0, 200).map(({ code, message, start_location: start, end_location: end, fix }) => ({
      code, message, start, end, help: fix?.message ?? undefined,
      error: code === 'invalid-syntax' || code === 'F821',
    }));
  });
  contents.ipc.handle('editor:run', async (event, { file, check = false, command } = {}) => {
    if (event.senderFrame?.parent !== null || event.senderFrame.url !== pageUrl) throw new Error('Invalid editor request.');
    const workspace = getWorkspace();
    if (!workspace) throw new Error('Choose a workspace first.');
    const { target, stat } = await workspace.target(file);
    if (!stat?.isFile() || getWorkspace() !== workspace) throw new Error('Open a file in the current workspace.');
    const custom = !check && typeof command === 'string' ? command.trim() : '';
    const label = (check ? 'Check: ' : 'Run: ') + path.basename(target);
    if (custom) return processes.start({ command: custom, name: label, cwd: workspace.root });
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-editor-'));
    const cleanup = () => { fs.promises.rm(scratch, { recursive: true, force: true }).catch(() => {}); };
    try {
      const script = recipe(target, scratch, check);
      if (!script) throw new Error(check ? 'Use Problems for live diagnostics or run your project’s compiler.' : 'Enter a project command for this file type.');
      return processes.start({ command: script, name: label, cwd: workspace.root, cleanup });
    } catch (error) {
      cleanup();
      throw error;
    }
  });
}

module.exports = { attachEditorRunner };
