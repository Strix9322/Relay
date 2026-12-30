// What a file link in a reply points to and how it is named. Shared with the phone app: scripts/mobile-links.cjs copies it there.
const relayLinkNames = (() => {
  const fileScheme = /^relay-file:/i;
  // What may stay on a link of a reply: web addresses, and files as models write them (relay-file:, file:, a full path or
  // one inside the project). File addresses never reach the page as links.
  const allowed = /^(?:https?:|mailto:|relay-file:|file:|[a-z]:(?:[\\/]|%5c)|(?![a-z][a-z0-9+.-]*:)[^#])/i;

  // The path a link points to, or null. A path inside the project is put after `root` ('' leaves it as it is).
  function fileTarget(href, root) {
    if (/^(?:https?|mailto):/i.test(href) || !allowed.test(href)) return null;
    try {
      let target = decodeURIComponent(href.replace(fileScheme, '').replace(/^file:(?:\/\/(?=\/))?/i, '')).replaceAll('\\', '/').replace(/^\/(?=[a-z]:\/)/i, '');
      if (/^\/\//.test(target)) return null; // another computer
      if (!fileScheme.test(href) && !/^(?:[a-z]:\/|\/)/i.test(target)) {
        if (typeof root !== 'string' || !/[./]/.test(target)) return null;
        target = target.replace(/^(?:\.\/)+/, '');
        return /[\x00-\x1f]/.test(target) ? null : root ? root.replaceAll('\\', '/').replace(/\/+$/, '') + '/' + target : target;
      }
      return /^(?:[a-z]:\/|\/)/i.test(target) && !/[\x00-\x1f]/.test(target) ? target : null;
    } catch {
      return null;
    }
  }

  const lineSuffix = /(?::(\d+)(?::\d+)?(?:-\d+)?|#L(\d+)(?:C\d+)?(?:-L?\d+(?:C\d+)?)?)$/i;
  // "C:/app/a.js:12" or "C:/app/a.js#L12-L20" -> the path and its line.
  function splitLine(target) {
    const found = lineSuffix.exec(target);
    if (!found) return { path: target, line: 0 };
    return { path: target.slice(0, found.index), line: Number(found[1] ?? found[2]) };
  }
  const nameOf = (path) => path.replace(/\/+$/, '').split('/').at(-1);
  // The last folders of a path, as many as it takes to differ from the others that share the name.
  function folderLabel(path, others) {
    const parts = (value) => value.replace(/\/+$/, '').split('/').slice(0, -1).filter(Boolean);
    const own = parts(path);
    const rest = others.map(parts);
    let count = Math.min(2, own.length);
    const tail = (list) => list.slice(-count).join('/').toLowerCase();
    while (count < own.length && rest.some((list) => tail(list) === tail(own))) count++;
    return own.slice(-count).join('/');
  }
  // The label the AI wrote stays when it says something else than the file's name ("the full report").
  function saysName(label, name) {
    const text = splitLine(label.trim().replaceAll('\\', '/')).path.replace(/(?:\s*[·(,]|\s)\s*(?:L|lines? )\d+(?:\s*[-–]\s*L?\d+)?\)?$/i, '').toLowerCase();
    return text === '' || text === name.toLowerCase() || (text.endsWith('/' + name.toLowerCase()) && !/\s/.test(text.slice(0, -name.length)));
  }
  // The text of every file link of a message ({ path, line, text }): "styles.css · L428", "README.md · app/mobile".
  function labels(links) {
    return links.map(({ path, line, text }) => {
      const name = nameOf(path);
      if (!saysName(text, name)) return text;
      const others = links.map((link) => link.path).filter((other) => other.toLowerCase() !== path.toLowerCase() && nameOf(other).toLowerCase() === name.toLowerCase());
      return [name, others.length && folderLabel(path, others), line && 'L' + line].filter(Boolean).join(' · ');
    });
  }
  return { allowed, fileTarget, splitLine, nameOf, folderLabel, saysName, labels };
})();
if (typeof module !== 'undefined') module.exports = relayLinkNames;
