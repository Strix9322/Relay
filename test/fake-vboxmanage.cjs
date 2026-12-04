// A stand-in for VBoxManage, used by the tests: one machine, state in a JSON file, and a "guest" that is a local folder
// (commands run through the local bash with HOME set to that folder). Usage: set RELAY_VBOXMANAGE to this file.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

const root = process.env.FAKE_VBOX_DIR;
const stateFile = path.join(root, 'state.json');
const guest = path.join(root, 'guest');
const read = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return { state: 'poweroff', snapshots: [] }; } };
const write = (value) => fs.writeFileSync(stateFile, JSON.stringify(value));
const args = process.argv.slice(2);
const out = (text) => process.stdout.write(text);
const fail = (text, code = 1) => { process.stderr.write(text + '\n'); process.exit(code); };
// Git Bash shows Windows paths as /c/... and the temp folder as /tmp; the fake guest needs the real ones.
const toHost = (value) => value.startsWith('/tmp/') ? path.join(os.tmpdir(), value.slice(5)) : /^\/[a-zA-Z]\//.test(value) ? value[1].toUpperCase() + ':' + value.slice(2) : value;
const state = read();
const [command, machine, sub] = args;

if (command === 'list') out('"TestVM" {11111111-2222-3333-4444-555555555555}\n');
else if (command === 'showvminfo') out(`name="TestVM"\nostype="Ubuntu_64"\nmemory=2048\ncpus=2\nVMState="${state.state}"\n`);
else if (command === 'startvm') { state.state = 'running'; write(state); out('VM started\n'); }
else if (command === 'controlvm') {
  if (state.state !== 'running') fail('VBOX_E_INVALID_VM_STATE: not currently running');
  if (sub === 'poweroff' || sub === 'acpipowerbutton') { state.state = 'poweroff'; write(state); }
  else if (sub === 'screenshotpng') fs.writeFileSync(args[3], Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64'));
  else if (sub === 'keyboardputstring') fs.appendFileSync(path.join(root, 'typed.txt'), args[3]);
} else if (command === 'guestcontrol') {
  if (state.state !== 'running') fail('VBOX_E_INVALID_VM_STATE: machine is not currently running');
  const option = (name) => { const index = args.indexOf(name); return index < 0 ? undefined : args[index + 1]; };
  const user = option('--username');
  const passwordFile = option('--passwordfile');
  if (user !== 'tester' || !passwordFile || fs.readFileSync(passwordFile, 'utf8') !== 'secret') fail('VERR_AUTHENTICATION_FAILURE: The specified user was not able to logon');
  fs.mkdirSync(guest, { recursive: true });
  if (sub === 'run') {
    const exe = option('--exe');
    if (exe === '/bin/true') process.exit(0);
    // Like VirtualBox 7: what follows "--" are the arguments of the program, without its own name as argv[0].
    const rest = args.slice(args.indexOf('--') + 1);
    if (rest[0] !== '-lc') { process.stderr.write(exe + ': ' + exe + ': cannot execute binary file\n'); process.exit(126); }
    const script = rest[1];
    const result = spawnSync(process.env.RELAY_TEST_BASH || 'bash', ['-lc', script], { env: { ...process.env, HOME: guest }, cwd: guest, encoding: 'utf8' });
    out((result.stdout ?? '') + (result.stderr ?? ''));
    process.exit(0);
  } else if (sub === 'copyto') {
    const target = toHost(option('--target-directory').replace(/^\/home\/tester/, guest.replaceAll('\\', '/')));
    const sources = args.slice(args.indexOf('--target-directory') + 2).filter((item) => item !== '--recursive');
    fs.mkdirSync(target, { recursive: true });
    for (const source of sources) fs.cpSync(source, path.join(target, path.basename(source)), { recursive: true });
  } else if (sub === 'copyfrom') {
    const target = option('--target-directory');
    const source = toHost(args.at(-1));
    fs.cpSync(source, path.join(target, path.basename(source)), { recursive: true });
  }
}
