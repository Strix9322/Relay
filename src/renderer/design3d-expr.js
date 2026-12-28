// Formulas of the 3D studio ("0.5 + $size * sin(pi * u)"), without eval (the page forbids it). A formula is parsed
// once into functions and then only run: a surface asks for the same three formulas at thousands of points.
(() => {
  const compiled = new Map();

  const functions = {
    sin: ([a = 0]) => Math.sin(a), cos: ([a = 0]) => Math.cos(a), tan: ([a = 0]) => Math.tan(a), abs: ([a = 0]) => Math.abs(a),
    sqrt: ([a = 0]) => Math.sqrt(Math.max(0, a)), min: (args) => (args.length ? Math.min(...args) : 0), max: (args) => (args.length ? Math.max(...args) : 0),
    pow: ([a = 0, b = 0]) => Math.pow(a, b), floor: ([a = 0]) => Math.floor(a), ceil: ([a = 0]) => Math.ceil(a), round: ([a = 0]) => Math.round(a),
    clamp: ([a = 0, b = 0, c = 0]) => Math.max(b, Math.min(c, a)), exp: ([a = 0]) => Math.exp(Math.min(50, a)), log: ([a = 0]) => (a > 0 ? Math.log(a) : 0),
    atan2: ([a = 0, b = 0]) => Math.atan2(a, b), asin: ([a = 0]) => Math.asin(Math.max(-1, Math.min(1, a))), acos: ([a = 0]) => Math.acos(Math.max(-1, Math.min(1, a))),
    atan: ([a = 0]) => Math.atan(a), sign: ([a = 0]) => Math.sign(a), mix: ([a = 0, b = 0, c = 0]) => a + (b - a) * c,
    smoothstep: ([a = 0, b = 0, c = 0]) => { const x = Math.max(0, Math.min(1, (c - a) / ((b - a) || 1))); return x * x * (3 - 2 * x); },
  };
  functions.lerp = functions.mix;

  const parameter = (value) => (typeof value === 'boolean' ? (value ? 1 : 0) : (Number(value) || 0));
  const constant = (value) => () => value;

  function tokenize(raw) {
    const tokens = [];
    let i = 0;
    while (i < raw.length) {
      const ch = raw[i];
      if (/\s/.test(ch)) { i++; continue; }
      let j = i + 1;
      if (/[0-9.]/.test(ch)) {
        while (j < raw.length && /[0-9.]/.test(raw[j])) j++;
        tokens.push({ type: 'num', val: Number(raw.slice(i, j)) || 0 });
      } else if (ch === '$' || /[a-zA-Z_]/.test(ch)) {
        while (j < raw.length && /[a-zA-Z0-9_]/.test(raw[j])) j++;
        tokens.push(ch === '$' ? { type: 'param', val: raw.slice(i + 1, j) } : { type: 'id', val: raw.slice(i, j) });
      } else if (['>=', '<=', '==', '!=', '&&', '||'].includes(raw.slice(i, i + 2))) {
        j = i + 2;
        tokens.push({ type: 'op', val: raw.slice(i, j) });
      } else if ('+-*/%()?,:<>!'.includes(ch)) {
        tokens.push({ type: 'op', val: ch });
      }
      i = j;
    }
    return tokens;
  }

  // Each parse step returns a function of (params, t, vars).
  function compile(raw) {
    const tokens = tokenize(raw);
    let pos = 0;
    const at = (val) => tokens[pos]?.type === 'op' && tokens[pos].val === val;
    const take = () => tokens[pos++];
    const chain = (next, operators) => () => {
      let left = next();
      while (tokens[pos]?.type === 'op' && Object.hasOwn(operators, tokens[pos].val)) {
        const apply = operators[take().val], a = left, b = next();
        left = (p, t, v) => apply(a(p, t, v), b(p, t, v));
      }
      return left;
    };
    function primary() {
      const token = tokens[pos];
      if (!token) return constant(0);
      take();
      if (token.type === 'num') return constant(token.val);
      if (token.type === 'param') return (p) => parameter(p[token.val]);
      if (token.type === 'id') {
        const name = token.val;
        if (name === 't') return (p, t) => Number(t) || 0;
        if (name === 'pi' || name === 'PI') return constant(Math.PI);
        if (name === 'true' || name === 'false') return constant(name === 'true' ? 1 : 0);
        const fn = Object.hasOwn(functions, name.toLowerCase()) ? functions[name.toLowerCase()] : ([a = 0]) => a;
        const called = at('(');
        const args = [];
        if (called) {
          take();
          while (tokens[pos] && !at(')')) { args.push(ternary()); if (at(',')) take(); }
          if (at(')')) take();
        }
        const call = (p, t, v) => fn(args.map((arg) => arg(p, t, v)));
        // A bare name is a variable of the formula (u, v) when there is one.
        return called ? call : (p, t, v) => (v && Object.hasOwn(v, name) ? Number(v[name]) || 0 : call(p, t, v));
      }
      if (token.val === '(') { const inner = ternary(); if (at(')')) take(); return inner; }
      return constant(0);
    }
    function unary() {
      if (at('-')) { take(); const a = unary(); return (p, t, v) => -a(p, t, v); }
      if (at('+')) { take(); return unary(); }
      if (at('!')) { take(); const a = unary(); return (p, t, v) => (a(p, t, v) ? 0 : 1); }
      return primary();
    }
    const product = chain(unary, { '*': (a, b) => a * b, '/': (a, b) => (b === 0 ? 0 : a / b), '%': (a, b) => (b === 0 ? 0 : a % b) });
    const sum = chain(product, { '+': (a, b) => a + b, '-': (a, b) => a - b });
    const compare = chain(sum, { '>': (a, b) => +(a > b), '<': (a, b) => +(a < b), '>=': (a, b) => +(a >= b), '<=': (a, b) => +(a <= b), '==': (a, b) => +(a === b), '!=': (a, b) => +(a !== b) });
    const and = chain(compare, { '&&': (a, b) => (a && b ? 1 : 0) });
    const or = chain(and, { '||': (a, b) => (a || b ? 1 : 0) });
    function ternary() {
      const condition = or();
      if (!at('?')) return condition;
      take();
      const yes = ternary();
      if (at(':')) take();
      const no = ternary();
      return (p, t, v) => (condition(p, t, v) ? yes(p, t, v) : no(p, t, v));
    }
    return ternary();
  }

  function evalExpr(expr, params = {}, t = 0, vars = null) {
    if (typeof expr === 'number') return Number.isFinite(expr) ? expr : 0;
    if (typeof expr === 'boolean') return expr ? 1 : 0;
    if (typeof expr !== 'string') return 0;
    let run = compiled.get(expr);
    try {
      if (!run) {
        run = compile(expr.trim());
        // Formulas come from designs: keep the memory bounded however many there are.
        if (compiled.size >= 4000) compiled.clear();
        compiled.set(expr, run);
      }
      const out = run(params, t, vars);
      return Number.isFinite(out) ? out : 0;
    } catch { return 0; }
  }

  const api = { evalExpr };
  if (typeof module !== 'undefined') module.exports = api;
  if (typeof window !== 'undefined') window.relayD3Expr = api;
})();
