// More than one account per provider, and the move to the next one when the account in use hits its limit.
//
// A CLI agent is told where its sign-in lives by one variable (CLAUDE_CONFIG_DIR, CODEX_HOME, GROK_HOME). Every extra
// account gets a folder of its own for that: the sign-in stays apart, while sessions, skills and settings are the same ones
// as the first account's, so a chat goes on in the same CLI session after a switch. API providers have no folder; their
// extra accounts are extra keys (providers.cjs).
const fs = require('node:fs');
const path = require('node:path');

const main = 'main'; // the sign-in the program already had

// What the accounts of one agent have in common. Sign-ins and account files are never in these lists.
const shared = {
  claude: { folders: ['projects', 'skills', 'plugins', 'agents', 'commands', 'todos', 'file-history'], files: ['settings.json', 'CLAUDE.md', 'keybindings.json'] },
  codex: { folders: ['sessions', 'skills', 'plugins', 'rules', 'prompts', 'memories', 'generated_images'], files: ['config.toml', 'AGENTS.md', 'hooks.json'] },
  xai: { folders: ['sessions', 'installed-plugins', 'memory-v2'], files: ['config.toml'] },
};

// Where a signed-in program leaves its sign-in, and how the folders of further accounts are usually named beside the
// first one (~/.claude-work, ~/.codex2): people who already keep two accounts apart do it this way.
const signIn = { claude: { file: '.credentials.json', folder: /^\.claude[-_. ]?[^.].*$/i }, codex: { file: 'auth.json', folder: /^\.codex[-_. ]?[^.].*$/i }, xai: { file: 'auth.json', folder: /^\.grok[-_. ]?[^.].*$/i } };

// What a provider says when an account has nothing left: its plan windows, a rate limit, an empty balance.
const limitText = /hit your [^.\n]{0,40}limit|usage.?limit|rate.?limit(?:ed| reached| exceeded| or quota)|limit reached|quota (?:exceeded|reached|exhausted)|insufficient[_ ](?:quota|balance)|out of credits|usageLimitExceeded|RESOURCE_EXHAUSTED/i;
const isLimitError = (text) => limitText.test(String(text ?? ''));

const carryOn = 'The account in use hit its usage limit and another one has taken over. Continue exactly where you stopped, without repeating what is already done or said.';

// Runs a turn, and when it ends at the account's limit, runs it on with the next account. `next(account)` retires the
// account and answers with the one to use; the same one, or one already tried, ends the attempt.
async function withFailover(options, { run, current, next, label, continued }) {
  const { signal, progress, report } = options;
  let request = options, said = '';
  const done = [], tried = new Set();
  for (;;) {
    const account = current();
    tried.add(account);
    let written = '', result, failure;
    try { result = await run({ ...request, progress: (text) => { written += text; progress(text); } }); }
    catch (error) { failure = error; }
    const steps = (failure ?? result).toolLog ?? [];
    const limited = !signal?.aborted && Boolean((failure ?? result).limited || isLimitError(failure ? failure.message : result.notice));
    const follower = limited ? await next(account) : account;
    if (!limited || follower === account || tried.has(follower)) {
      if (failure) { failure.toolLog = [...done, ...steps]; throw failure; }
      if (request === options) return result;
      const whole = { ...result, content: said + (result.content ?? ''), toolLog: [...done, ...steps] };
      continued?.(whole);
      return whole;
    }
    report({ label: `Usage limit reached, continuing with ${label(follower)}` });
    // Nothing happened yet: the same request again. Otherwise the agent is told to carry on from where it was. (A limit
    // message a program writes as its reply is not an answer.)
    if (steps.length || (written && !(written.length < 400 && isLimitError(written)))) {
      done.push(...steps);
      if (written) { said += written + '\n\n'; progress('\n\n'); }
      request = { ...options, fork: false, messages: [...request.messages, { role: 'assistant', content: written }, { role: 'user', content: carryOn }] };
    }
  }
}

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

function createAccounts({ file, root, now = Date.now }) {
  const state = readJson(file) ?? {};
  const save = () => { try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(state, null, 2), { mode: 0o600 }); } catch { /* not remembered */ } };
  const entry = (provider) => (state[provider] ??= { extra: [], active: main, auto: true, limited: {} });
  const ids = (provider) => [main, ...entry(provider).extra.map((account) => account.id)];
  const limitedUntil = (provider, id) => {
    const until = entry(provider).limited[id];
    return until > now() ? until : 0;
  };
  const active = (provider) => (ids(provider).includes(entry(provider).active) ? entry(provider).active : main);
  const found = (provider, id) => entry(provider).extra.find((account) => account.id === id)?.home;
  const list = (provider) => ids(provider).map((id) => ({
    id, label: entry(provider).extra.find((account) => account.id === id)?.label ?? 'Main account',
    active: id === active(provider), limitedUntil: limitedUntil(provider, id) || null, ...(found(provider, id) && { folder: found(provider, id) }),
  }));
  const folder = (provider, id) => (id === main ? '' : found(provider, id) ?? path.join(root, provider, id));
  // A found folder keeps sessions of its own, so a chat's session is looked for under that account only.
  const sessionScope = (provider) => (found(provider, active(provider)) ? active(provider) : '');

  // Adds the accounts that are already signed in on this computer, in folders beside the first one. One the user removed
  // stays out.
  function detect(provider, userHome, mainHome) {
    const rule = signIn[provider];
    if (!rule) return;
    const value = entry(provider);
    let names = [];
    try { names = fs.readdirSync(userHome); } catch { return; }
    for (const name of names) {
      const home = path.join(userHome, name);
      if (!rule.folder.test(name) || path.resolve(home) === path.resolve(mainHome) || !fs.existsSync(path.join(home, rule.file))) continue;
      if (value.extra.some((account) => account.home === home) || value.ignored?.includes(home)) continue;
      add(provider, name.slice(1), home);
    }
  }

  function add(provider, label, home) {
    const value = entry(provider);
    let number = value.extra.length + 2;
    while (value.extra.some((account) => account.id === 'account-' + number)) number++;
    const account = { id: 'account-' + number, label: String(label ?? '').trim().slice(0, 60) || 'Account ' + number, ...(home && { home }) };
    value.extra.push(account);
    save();
    return account.id;
  }

  function use(provider, id) {
    if (!ids(provider).includes(id)) throw new Error('Unknown account.');
    entry(provider).active = id;
    delete entry(provider).limited[id]; // chosen by hand: try it
    save();
  }

  function remove(provider, id) {
    const value = entry(provider);
    if (id === main || !ids(provider).includes(id)) throw new Error('This account cannot be removed.');
    // A folder Relay only found is the user's own: it is left as it is, just no longer used.
    const theirs = found(provider, id);
    if (theirs) value.ignored = [...(value.ignored ?? []), theirs];
    const home = theirs ? '' : folder(provider, id);
    // The links to the shared folders come off first, so removing the account never reaches what they point to.
    if (home && fs.existsSync(home)) {
      for (const name of fs.readdirSync(home)) {
        const target = path.join(home, name);
        if (fs.lstatSync(target).isSymbolicLink()) fs.unlinkSync(target);
      }
      fs.rmSync(home, { recursive: true, force: true });
    }
    value.extra = value.extra.filter((account) => account.id !== id);
    delete value.limited[id];
    if (value.active === id) value.active = main;
    save();
  }

  function setAuto(provider, on) { entry(provider).auto = on === true; save(); }
  const auto = (provider) => entry(provider).auto !== false;

  function markLimited(provider, id, until) {
    entry(provider).limited[id] = Math.max(now() + 60000, Number(until) || now() + 30 * 60000);
    save();
  }

  // The account a new request goes to: the one in use, or the next free one when that one has hit its limit. `usable`
  // leaves out accounts that are not signed in.
  function pick(provider, usable = () => true) {
    const current = active(provider);
    if (!auto(provider) || !limitedUntil(provider, current)) return current;
    const all = ids(provider);
    const from = all.indexOf(current);
    const next = [...all.slice(from + 1), ...all.slice(0, from)].find((id) => !limitedUntil(provider, id) && usable(id));
    if (!next) return current;
    entry(provider).active = next;
    save();
    return next;
  }

  // Gives an account's folder the shared folders (as links) and settings files (as copies, when the first account's are newer).
  function prepare(provider, id, mainHome, extraFile) {
    const home = folder(provider, id);
    if (!home || found(provider, id)) return home;
    fs.mkdirSync(home, { recursive: true });
    for (const name of shared[provider]?.folders ?? []) {
      const link = path.join(home, name), target = path.join(mainHome, name);
      try {
        if (fs.lstatSync(link, { throwIfNoEntry: false })) continue;
        fs.mkdirSync(target, { recursive: true });
        fs.symlinkSync(target, link, 'junction');
      } catch { /* that part stays separate */ }
    }
    for (const name of shared[provider]?.files ?? []) {
      const copy = path.join(home, name), source = path.join(mainHome, name);
      try {
        const from = fs.statSync(source, { throwIfNoEntry: false });
        if (from && !(fs.statSync(copy, { throwIfNoEntry: false })?.mtimeMs >= from.mtimeMs)) fs.copyFileSync(source, copy);
      } catch { /* the account keeps its own */ }
    }
    // Claude Code keeps the user's MCP servers beside the sign-in, in .claude.json: only those are carried over.
    if (provider === 'claude' && extraFile) {
      const servers = readJson(extraFile)?.mcpServers;
      const own = path.join(home, '.claude.json');
      const kept = readJson(own) ?? {};
      if (servers && JSON.stringify(kept.mcpServers) !== JSON.stringify(servers)) {
        try { fs.writeFileSync(own, JSON.stringify({ ...kept, mcpServers: servers }, null, 2)); } catch { /* without them */ }
      }
    }
    return home;
  }

  return { list, detect, sessionScope, add, use, remove, setAuto, auto, active, pick, markLimited, limitedUntil, folder, prepare };
}

module.exports = { createAccounts, isLimitError, withFailover, mainAccount: main };
