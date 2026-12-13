"""Infolink Query Language (IQL): a small Datalog whose predicates are frames.

    review(reviewer: R, submission: S, verdict: V)
    part_of(whole: W, part: @"HTTP", part: @"HTML")
    causation(effect: E), not causation(cause: E)
    evidence(evidence: E at ~"rejected", claim: C)
    within(thing: X, whole: Y) :- part_of(part: X, whole: Y).
    within(thing: X, whole: Z) :- within(thing: X, whole: Y), within(thing: Y, whole: Z).
    within(thing: @"HTTP", whole: W)

A program is any number of rules (head :- body.) and one query (a body). Predicates are frames, named in
snake_case after the frame's name or id; their arguments are role names used as keywords, and a keyword can
repeat to match several fillers of one role in the same relationship (each repeat matches a different filler).
Built-ins: thought(id:, kind:, zone:, title:, body:, created:, url:) and relation(frame:, role:, filler:).
`R = frame(...)` binds R to the relationship itself. A filler can be followed by `at` and an anchor pattern:
none, a variable, "exact text", ~"contained text", time(from:, to:) or region(x:, y:, w:, h:).

Terms: Variables start with a capital letter or _ (a lone _ matches anything); @"Title" or @id is a thought;
"text" is a string and ~"text" matches any text containing it; numbers; bare words such as web or frontier;
none means an empty role. Comparisons: = != < > <= >=. Comments start with --.

Rules are evaluated bottom-up to a fixpoint, stratum by stratum (negation can't go through recursion); the
query is then solved top-down against frames, built-ins and the derived facts.
"""
import difflib
import re
import time

TIME_LIMIT = 5.0
MAX_ROWS = 1000
MAX_FACTS = 200_000


class QueryError(Exception):
    def __init__(self, msg, pos=None, length=1):
        super().__init__(msg)
        self.msg, self.pos, self.length = msg, pos, max(1, length)


def snake(s):
    """Frame and role names as written in queries: "Review text" -> review_text. query.js has a copy (iqlSnake)."""
    return re.sub(r"[^a-z0-9]+", "_", (s or "").lower()).strip("_")


# ------------------------------------------------------------------ lexer
# static/query.js has a copy of this for highlighting in the editor (IQL_TOKEN): change both together.
TOKEN = re.compile(r'''
    (?P<ws>\s+)
  | (?P<comment>--[^\n]*)
  | (?P<thought>@"(?:[^"\\\n]|\\.)*"|@[A-Za-z0-9_\-]+)
  | (?P<contains>~"(?:[^"\\\n]|\\.)*")
  | (?P<string>"(?:[^"\\\n]|\\.)*")
  | (?P<number>\d+(?:\.\d+)?)
  | (?P<op>:-|<=|>=|!=|[(),.:=<>])
  | (?P<name>[A-Za-z_][A-Za-z0-9_]*)
''', re.X)
KEYWORDS = {"not", "at", "none"}


def unquote(s):
    return re.sub(r'\\(.)', lambda m: {"n": "\n", "t": "\t"}.get(m.group(1), m.group(1)), s)


def tokenize(src):
    out, i = [], 0
    while i < len(src):
        m = TOKEN.match(src, i)
        if not m:
            ch = src[i]
            if ch == '"' or src[i:i + 2] in ('@"', '~"'):
                raise QueryError("This text has no closing quote", i, len(src[i:].split("\n")[0]))
            raise QueryError(f"Unexpected character “{ch}”", i)
        kind, text = m.lastgroup, m.group()
        if kind not in ("ws", "comment"):
            out.append((kind, text, i))
        i = m.end()
    out.append(("end", "", len(src)))
    return out


# ------------------------------------------------------------------ syntax tree
class Var:
    def __init__(self, name, pos): self.name, self.pos = name, pos


class Wild:
    def __init__(self, pos): self.pos = pos


class Const:
    def __init__(self, value, pos, length=1): self.value, self.pos, self.length = value, pos, length


class Contains:
    def __init__(self, text, pos): self.text, self.pos = text, pos


class NoneT:
    def __init__(self, pos): self.pos = pos


class ThoughtRef:  # resolved to a Const once the data is known
    def __init__(self, ref, by_title, pos, length): self.ref, self.by_title, self.pos, self.length = ref, by_title, pos, length


class AnchorPat:  # time(...) or region(...)
    def __init__(self, kind, args, pos): self.kind, self.args, self.pos = kind, args, pos


class Arg:
    def __init__(self, key, term, anchor, pos): self.key, self.term, self.anchor, self.pos = key, term, anchor, pos


class Atom:
    def __init__(self, name, args, pos, bind=None):
        self.name, self.args, self.pos, self.bind = name, args, pos, bind
        self.kind = None  # frame | thought | relation | rule
        self.frame = None


class Not:
    def __init__(self, atom, pos): self.atom, self.pos = atom, pos


class Cmp:
    def __init__(self, op, left, right, pos): self.op, self.left, self.right, self.pos = op, left, right, pos


class Rule:
    def __init__(self, head, body): self.head, self.body = head, body


# ------------------------------------------------------------------ parser
class Parser:
    """Recursive descent over the tokens. program() returns (rules, query); errors are QueryErrors that point
    at the offending token. The grammar, informally:
        program  := (rule | body ".")*  with exactly one query body
        rule     := atom ":-" body "."
        body     := literal ("," literal)*
        literal  := "not" atom | Var "=" atom | atom | term op term
        atom     := name "(" [arg ("," arg)*] ")"
        arg      := name ":" term ["at" (term | time(...) | region(...))]
        term     := Var | _ | @"Title" | @id | "text" | ~"text" | number | none | bare word"""
    def __init__(self, src):
        self.src, self.toks, self.i = src, tokenize(src), 0

    def peek(self, k=0):
        return self.toks[min(self.i + k, len(self.toks) - 1)]

    def next(self):
        t = self.peek()
        self.i += 1
        return t

    def expect(self, text, what=None):
        t = self.peek()
        if t[1] != text:
            got = "the end of the query" if t[0] == "end" else f"“{t[1]}”"
            raise QueryError(f"Expected {what or '“' + text + '”'} but found {got}", t[2], len(t[1]))
        return self.next()

    def program(self):
        rules, query = [], None
        while self.peek()[0] != "end":
            start = self.peek()
            body = self.body()
            if self.peek()[1] == ":-":
                if len(body) != 1 or not isinstance(body[0], Atom) or body[0].bind:
                    raise QueryError("A rule's head must be one predicate, like within(thing: X, whole: Y)", start[2], len(start[1]))
                self.next()
                rules.append(Rule(body[0], self.body()))
                self.expect(".", "“.” at the end of the rule")
                continue
            if query is not None:
                raise QueryError("Only one query can run at a time; rules end with “.” and have “:-”", start[2], len(start[1]))
            query = body
            if self.peek()[1] == ".":
                self.next()
        if query is None:
            raise QueryError("There is no query to run. Write one after the rules, such as review(reviewer: R)", len(self.src))
        return rules, query

    def body(self):
        lits = [self.literal()]
        while self.peek()[1] == ",":
            self.next()
            lits.append(self.literal())
        return lits

    def literal(self):
        t = self.peek()
        if t[0] == "name" and t[1] == "not":
            self.next()
            a = self.peek()
            if not (a[0] == "name" and self.peek(1)[1] == "("):
                raise QueryError("“not” must be followed by a predicate, like not causation(cause: X)", a[2], len(a[1]))
            return Not(self.atom(), t[2])
        if t[0] == "name" and self.peek(1)[1] == "(" and t[1] not in KEYWORDS:
            return self.atom()
        if t[0] == "name" and is_var(t[1]) and self.peek(1)[1] == "=" and self.peek(2)[0] == "name" and self.peek(3)[1] == "(":
            v = Var(t[1], t[2])
            self.next(), self.next()
            a = self.atom()
            a.bind = v
            return a
        left = self.term()
        op = self.peek()
        if op[1] not in ("=", "!=", "<", ">", "<=", ">="):
            raise QueryError("Expected a predicate such as review(...), or a comparison such as X != Y", t[2], len(t[1]) or 1)
        self.next()
        return Cmp(op[1], left, self.term(), op[2])

    def atom(self):
        name = self.next()
        self.expect("(")
        args = []
        if self.peek()[1] != ")":
            args.append(self.arg())
            while self.peek()[1] == ",":
                self.next()
                args.append(self.arg())
        self.expect(")", "“)” or “,”")
        return Atom(name[1], args, name[2])

    def arg(self):
        k = self.peek()
        if k[0] != "name":
            raise QueryError("Expected a role name, like reviewer: R", k[2], len(k[1]) or 1)
        if self.peek(1)[1] != ":":
            raise QueryError(f"Write the role as a keyword: {k[1]}: …  (arguments are named by role, not by position)", k[2], len(k[1]))
        self.next(), self.next()
        term = self.term()
        anchor = None
        if self.peek()[0] == "name" and self.peek()[1] == "at":
            self.next()
            anchor = self.anchor()
        return Arg(k[1], term, anchor, k[2])

    def anchor(self):
        t = self.peek()
        if t[0] == "name" and t[1] in ("time", "region") and self.peek(1)[1] == "(":
            a = self.atom()
            return AnchorPat(a.name, a.args, a.pos)
        return self.term()

    def term(self):
        t = self.next()
        kind, text, pos = t
        if kind == "name":
            if text == "_":
                return Wild(pos)
            if text == "none":
                return NoneT(pos)
            if is_var(text):
                return Var(text, pos)
            return Const(("W", text), pos, len(text))
        if kind == "thought":
            if text.startswith('@"'):
                return ThoughtRef(unquote(text[2:-1]), True, pos, len(text))
            return ThoughtRef(text[1:], False, pos, len(text))
        if kind == "string":
            return Const(("S", unquote(text[1:-1])), pos, len(text))
        if kind == "contains":
            return Contains(unquote(text[2:-1]), pos)
        if kind == "number":
            return Const(("N", float(text)), pos, len(text))
        got = "the end of the query" if kind == "end" else f"“{text}”"
        raise QueryError(f"Expected a value (a Variable, @\"Thought\", \"text\", a number or none) but found {got}", pos, len(text) or 1)


def is_var(name):
    return name[0].isupper() or (name[0] == "_" and len(name) > 1)


# ------------------------------------------------------------------ data
THOUGHT_KEYS = ("id", "kind", "zone", "title", "body", "created", "url")
RELATION_KEYS = ("frame", "role", "filler")


class Data:
    """The workspace as the engine sees it, with indexes: frames by name, relationships by frame, by
    (frame, filler) and by filler, and thoughts by title."""
    def __init__(self, thoughts, instances, frames):
        self.thoughts, self.instances, self.frames = thoughts, instances, frames
        self.frame_by_name = {}
        for fid, f in frames.items():
            self.frame_by_name.setdefault(snake(f["name"]), fid)
        for fid in frames:
            self.frame_by_name.setdefault(snake(fid), fid)
        self.by_frame, self.by_filler, self.by_thought = {}, {}, {}
        for inst in instances.values():
            if inst["frame"] not in frames:
                continue
            self.by_frame.setdefault(inst["frame"], []).append(inst)
            seen = set()
            for role, fs in inst["roles"].items():
                for idx, f in enumerate(fs):
                    if f["thought"] not in thoughts:
                        continue
                    self.by_thought.setdefault(f["thought"], []).append((inst, role, idx))
                    if f["thought"] not in seen:
                        seen.add(f["thought"])
                        self.by_filler.setdefault((inst["frame"], f["thought"]), []).append(inst)
        self.by_title = {}
        for tid, t in thoughts.items():
            self.by_title.setdefault((t.get("title") or "").strip().casefold(), []).append(tid)


# ------------------------------------------------------------------ values
# Values are tagged tuples: ("T", thought id), ("I", relationship id), ("A", (relationship, role, index)),
# ("F", frame id), ("S", text), ("W", bare word), ("N", number).

def same(a, b, data):
    """Do two values match? A bare word (W) matches text ignoring case and snake_case ("review_text" matches
    "Review text") and matches a frame by id or name; numbers by value; everything else must be identical."""
    if a == b:
        return True
    if a[0] == "W" or b[0] == "W":
        w, o = (a, b) if a[0] == "W" else (b, a)
        word = w[1].casefold()
        if o[0] == "W":
            return word == o[1].casefold()
        if o[0] == "S":
            return o[1].casefold() == word or snake(o[1]) == word
        if o[0] == "F":
            return word == o[1].casefold() or word == snake(data.frames[o[1]]["name"])
        return False
    if a[0] == "N" and b[0] == "N":
        return a[1] == b[1]
    return False


def text_of(v, data):
    """The text a value can be matched against with ~"…": a thought's title, a frame's name, or the text."""
    if v[0] == "T":
        return data.thoughts[v[1]].get("title") or ""
    if v[0] == "F":
        return data.frames[v[1]]["name"]
    if v[0] in ("S", "W"):
        return v[1]
    return None


def order_key(v, data):
    """How values sort, for < > <= >= and for listing interchangeable results: numbers first, then text."""
    if v[0] == "N":
        return (0, v[1], "")
    t = text_of(v, data)
    return (1, 0, (t if t is not None else str(v[1])).casefold())


# ------------------------------------------------------------------ derived facts
INDEXABLE = ("T", "I", "N", "F", "A")


class FactSet:
    """Facts derived by a rule, with an index per argument built when first asked for."""
    def __init__(self):
        self.facts, self.seen, self.index = [], set(), {}

    def add(self, fact):
        k = frozenset(fact.items())
        if k in self.seen:
            return False
        self.seen.add(k)
        self.facts.append(fact)
        for key, idx in self.index.items():
            v = fact.get(key)
            if v is not None:
                idx.setdefault(v, []).append(fact)
        return True

    def has(self, fact):
        return frozenset(fact.items()) in self.seen

    def lookup(self, key, value):
        idx = self.index.get(key)
        if idx is None:
            idx = self.index[key] = {}
            for f in self.facts:
                v = f.get(key)
                if v is not None:
                    idx.setdefault(v, []).append(f)
        return idx.get(value, ())


# ------------------------------------------------------------------ engine
class Engine:
    def __init__(self, data, rules, query):
        """data: the workspace (Data); rules: [Rule]; query: the query's literals. facts holds what rules
        derive, by predicate name; delta the facts new in the last round of derive (semi-naive evaluation)."""
        self.data, self.rules, self.query = data, rules, query
        self.deadline = time.monotonic() + TIME_LIMIT
        self.ticks = 0
        self.facts, self.delta = {}, {}

    def tick(self):
        """Called in every inner loop; stops a query that has run past TIME_LIMIT."""
        self.ticks += 1
        if self.ticks % 2000 == 0 and time.monotonic() > self.deadline:
            raise QueryError(f"This query took longer than {TIME_LIMIT:g} seconds and was stopped. Try binding more of it to particular thoughts.")

    # ---- resolving names against the workspace's frames and thoughts
    def resolve(self):
        """Check names against the workspace before running: every predicate is a frame, a built-in or a rule,
        every keyword one of its roles or arguments, every @"Title" one thought. Annotates the syntax tree as it
        goes: atom.kind (frame | thought | relation | rule), atom.frame (a frame's id), arg.role (the role's
        name as stored), and replaces ThoughtRefs with Consts. Raises QueryError, pointing at the mistake."""
        rule_names = {}
        for r in self.rules:
            name = r.head.name
            if name in ("thought", "relation") or name in self.data.frame_by_name:
                raise QueryError(f"“{name}” is already a frame or built-in; give the rule another name", r.head.pos, len(name))
            rule_names.setdefault(name, set()).update(a.key for a in r.head.args)
            for a in r.head.args:
                if a.anchor is not None:
                    raise QueryError("A rule's head can't have an anchor pattern", a.pos, len(a.key))
                if isinstance(a.term, (Contains, Wild, NoneT)):
                    raise QueryError("A rule's head needs variables or values, not patterns", a.term.pos)
        self.rule_keys = rule_names
        for r in self.rules:
            r.head.kind = "rule"
            self.resolve_terms(r.head)
            for lit in r.body:
                self.resolve_lit(lit)
        for lit in self.query:
            self.resolve_lit(lit)

    def resolve_lit(self, lit):
        """Resolve one literal of a body (see resolve)."""
        if isinstance(lit, Not):
            return self.resolve_lit(lit.atom)
        if isinstance(lit, Cmp):
            lit.left, lit.right = self.resolve_term(lit.left), self.resolve_term(lit.right)
            return
        a = lit
        name = a.name
        if name in self.rule_keys:
            a.kind = "rule"
            keys = self.rule_keys[name]
            for arg in a.args:
                if arg.key not in keys:
                    raise QueryError(f"The rule {name} has no argument “{arg.key}”; it has {', '.join(sorted(keys))}", arg.pos, len(arg.key))
        elif name == "thought":
            a.kind = "thought"
            for arg in a.args:
                if arg.key not in THOUGHT_KEYS:
                    raise QueryError(f"thought has no field “{arg.key}”; it has {', '.join(THOUGHT_KEYS)}", arg.pos, len(arg.key))
                if arg.anchor is not None:
                    raise QueryError("Anchors belong to fillers of a relationship, not to thought(...)", arg.pos, len(arg.key))
        elif name == "relation":
            a.kind = "relation"
            for arg in a.args:
                if arg.key not in RELATION_KEYS:
                    raise QueryError(f"relation has no argument “{arg.key}”; it has frame, role and filler", arg.pos, len(arg.key))
                if arg.anchor is not None and arg.key != "filler":
                    raise QueryError("Only the filler can have an anchor", arg.pos, len(arg.key))
                if arg.key == "filler":
                    self.filler_check(arg.term, arg.key)
        else:
            fid = self.data.frame_by_name.get(snake(name))
            if not fid:
                names = sorted(set(self.data.frame_by_name) | {"thought", "relation"} | set(self.rule_keys))
                close = difflib.get_close_matches(name, names, 1)
                hint = f" Did you mean {close[0]}?" if close else ""
                raise QueryError(f"There's no frame or rule named “{name}”.{hint}", a.pos, len(name))
            a.kind, a.frame = "frame", fid
            roles = {snake(r["name"]): r["name"] for r in self.data.frames[fid]["roles"]}
            for arg in a.args:
                if snake(arg.key) not in roles:
                    raise QueryError(f"{name} has no role “{arg.key}”; its roles are {', '.join(roles)}", arg.pos, len(arg.key))
                arg.role = roles[snake(arg.key)]
            for arg in a.args:
                self.filler_check(arg.term, arg.key)
            for role in set(arg.role for arg in a.args):
                group = [arg for arg in a.args if arg.role == role]
                if len(group) > 1 and any(isinstance(arg.term, NoneT) for arg in group):
                    raise QueryError(f"“{group[0].key}: none” says the role is empty, so it can't also have a filler", group[0].pos, len(group[0].key))
        self.resolve_terms(a)

    def filler_check(self, term, key):
        """Roles are filled by thoughts, so text there could never match: say so, and suggest the thought."""
        if isinstance(term, Const) and term.value[0] in ("S", "W"):
            text = term.value[1]
            if self.data.by_title.get(text.strip().casefold()):
                raise QueryError(f"“{text}” here is text, but {key} is filled by thoughts. Did you mean @\"{text}\"?", term.pos, term.length)
            raise QueryError(f"{key} is filled by thoughts: write @\"Title\" for a thought, or ~\"…\" to match titles containing some text", term.pos, term.length)

    def resolve_terms(self, a):
        """Resolve the values in an atom's arguments and anchor patterns."""
        for arg in a.args:
            arg.term = self.resolve_term(arg.term)
            if isinstance(arg.anchor, AnchorPat):
                allowed = ("from", "to") if arg.anchor.kind == "time" else ("x", "y", "w", "h")
                for x in arg.anchor.args:
                    if x.key not in allowed:
                        raise QueryError(f"{arg.anchor.kind}(…) takes {', '.join(allowed)}", x.pos, len(x.key))
                    x.term = self.resolve_term(x.term)
            elif arg.anchor is not None:
                arg.anchor = self.resolve_term(arg.anchor)

    def resolve_term(self, t):
        """A @"Title" or @id becomes the thought's value; other terms are returned unchanged."""
        if not isinstance(t, ThoughtRef):
            return t
        d = self.data
        if not t.by_title:
            if t.ref not in d.thoughts:
                raise QueryError(f"There's no thought with the id {t.ref}", t.pos, t.length)
            return Const(("T", t.ref), t.pos, t.length)
        ids = d.by_title.get(t.ref.strip().casefold(), [])
        if not ids:
            titles = [x["title"] for x in d.thoughts.values() if x.get("title")]
            close = difflib.get_close_matches(t.ref, titles, 1, 0.6)
            hint = f" Did you mean @\"{close[0]}\"?" if close else ""
            raise QueryError(f"There's no thought titled “{t.ref}”.{hint}", t.pos, t.length)
        if len(ids) > 1:
            raise QueryError(f"{len(ids)} thoughts are titled “{t.ref}”; name one by its id: " + ", ".join("@" + i for i in ids), t.pos, t.length)
        return Const(("T", ids[0]), t.pos, t.length)

    # ---- terms
    def unify(self, term, value, env):
        """Match a term against a value. env maps variable names to values; returns a new env (with the
        variable bound if it was free), or None if they don't match. env is never changed in place, so
        backtracking just drops the returned env."""
        if isinstance(term, Var):
            cur = env.get(term.name)
            if cur is None:
                e = dict(env)
                e[term.name] = value
                return e
            return env if same(cur, value, self.data) else None
        if isinstance(term, Wild):
            return env
        if isinstance(term, Const):
            return env if same(term.value, value, self.data) else None
        if isinstance(term, Contains):
            t = text_of(value, self.data)
            return env if t is not None and term.text.casefold() in t.casefold() else None
        return None

    def value(self, term, env):
        """A term's value if it has one yet (a bound variable or a constant), else None."""
        if isinstance(term, Var):
            return env.get(term.name)
        if isinstance(term, Const):
            return term.value
        return None

    def anchor_ok(self, pat, anchor, key, env):
        """Match an `at` pattern against a filler's anchor (a dict, or None for the whole thought). key
        identifies the anchor as (relationship, role, index), the value an anchor variable is bound to.
        Returns the new env, or None."""
        if pat is None or isinstance(pat, Wild):
            return env
        if isinstance(pat, NoneT):
            return env if not anchor else None
        if not anchor:
            return None
        if isinstance(pat, Var):
            return self.unify(pat, ("A", key), env)
        if isinstance(pat, AnchorPat):
            if anchor.get("type") != pat.kind:
                return None
            names = {"from": "start", "to": "end", "x": "x", "y": "y", "w": "w", "h": "h"}
            for x in pat.args:
                env = self.unify(x.term, ("N", float(anchor.get(names[x.key], 0))), env)
                if env is None:
                    return None
            return env
        if anchor.get("type") != "text":
            return None
        q = anchor.get("quote") or ""
        if isinstance(pat, Contains):
            return env if pat.text.casefold() in q.casefold() else None
        if isinstance(pat, Const) and pat.value[0] in ("S", "W"):
            return env if q.strip().casefold() == pat.value[1].strip().casefold() else None
        return None

    # ---- literals
    def vars_of(self, lit):
        """The names of the variables in a literal."""
        out = set()
        def term_vars(t):
            if isinstance(t, Var):
                out.add(t.name)
            elif isinstance(t, AnchorPat):
                for x in t.args:
                    term_vars(x.term)
        if isinstance(lit, Not):
            return self.vars_of(lit.atom)
        if isinstance(lit, Cmp):
            term_vars(lit.left), term_vars(lit.right)
            return out
        if lit.bind:
            out.add(lit.bind.name)
        for a in lit.args:
            term_vars(a.term)
            if a.anchor is not None:
                term_vars(a.anchor)
        return out

    def solve(self, lits, env):
        """All the ways to satisfy every literal, given the bindings so far."""
        self.tick()
        if not lits:
            yield env
            return
        pick = None
        for i, lit in enumerate(lits):
            if isinstance(lit, Cmp):
                lv, rv = self.value(lit.left, env), self.value(lit.right, env)
                if (lv is not None and rv is not None) or (lit.op == "=" and (lv is not None or rv is not None)):
                    pick = i
                    break
            elif isinstance(lit, Not):
                # ready once every variable it shares with the rest of the body has a value; variables that
                # appear only inside the "not" mean "any"
                others = set().union(set(), *(self.vars_of(x) for j, x in enumerate(lits) if j != i))
                if all(v in env for v in self.vars_of(lit) & others):
                    pick = i
                    break
        if pick is None:
            # next, the atom likely to narrow things most: one reading only new facts, then one with an argument
            # that already has a value, then simply the first
            best = None
            for i, lit in enumerate(lits):
                if not isinstance(lit, Atom):
                    continue
                bound = (lit.bind is not None and lit.bind.name in env) or any(self.value(x.term, env) is not None for x in lit.args)
                score = 2 if getattr(lit, "use_delta", False) else 1 if bound else 0
                if best is None or score > best[0]:
                    best = (score, i)
            pick = best[1] if best else None
        if pick is None:
            lit = lits[0]
            names = sorted(v for v in self.vars_of(lit) if v not in env)
            said = names[0] + " is" if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1] + " are"
            raise QueryError(f"{said} never given a value; use {'it' if len(names) == 1 else 'them'} in a predicate too", lit.pos)
        lit, rest = lits[pick], lits[:pick] + lits[pick + 1:]
        for e in self.literal(lit, env):
            yield from self.solve(rest, e)

    def literal(self, lit, env):
        """Every way to satisfy one literal given env: yields an env per solution. Comparisons and "not" are
        tests that yield env once or not at all; "=" with one side unbound binds it."""
        if isinstance(lit, Cmp):
            lv, rv = self.value(lit.left, env), self.value(lit.right, env)
            if lit.op == "=":
                if lv is None:
                    e = self.unify(lit.left, rv, env)
                elif rv is None:
                    e = self.unify(lit.right, lv, env)
                elif isinstance(lit.right, Contains) or isinstance(lit.left, Contains):
                    e = self.unify(lit.right if isinstance(lit.right, Contains) else lit.left, lv if isinstance(lit.right, Contains) else rv, env)
                else:
                    e = env if same(lv, rv, self.data) else None
                if e is not None:
                    yield e
                return
            if isinstance(lit.right, Contains) or isinstance(lit.left, Contains):
                raise QueryError("~\"…\" can only be used with = or as a value", lit.pos)
            if lit.op == "!=":
                if not same(lv, rv, self.data):
                    yield env
                return
            a, b = order_key(lv, self.data), order_key(rv, self.data)
            if {"<": a < b, ">": a > b, "<=": a <= b, ">=": a >= b}[lit.op]:
                yield env
            return
        if isinstance(lit, Not):
            for _ in self.literal(lit.atom, env):
                return
            yield env
            return
        yield from {"frame": self.frame_atom, "thought": self.thought_atom, "relation": self.relation_atom, "rule": self.rule_atom}[lit.kind](lit, env)

    def frame_atom(self, a, env):
        """A frame predicate: try each relationship of the frame. When an argument is already a known thought,
        only relationships that thought is in are tried (Data.by_filler). R = frame(...) binds R to it."""
        d = self.data
        cands = None
        if a.bind and self.value(a.bind, env) is not None:
            v = self.value(a.bind, env)
            inst = d.instances.get(v[1]) if v[0] == "I" else None
            cands = [inst] if inst and inst["frame"] == a.frame else []
        else:
            for arg in a.args:
                v = self.value(arg.term, env)
                if v is not None and v[0] == "T":
                    lst = d.by_filler.get((a.frame, v[1]), [])
                    if cands is None or len(lst) < len(cands):
                        cands = lst
            if cands is None:
                cands = d.by_frame.get(a.frame, [])
        groups = {}
        for arg in a.args:
            groups.setdefault(arg.role, []).append(arg)
        groups = list(groups.items())
        for inst in cands:
            self.tick()
            e = env
            if a.bind:
                e = self.unify(a.bind, ("I", inst["id"]), e)
                if e is None:
                    continue
            yield from self.match_roles(inst, groups, 0, e)

    def match_roles(self, inst, groups, gi, env):
        """Match an atom's arguments, grouped by role, against one relationship's fillers, a role at a time
        (groups[gi:]). Within a role, each argument takes a different filler, so repeated keywords mean
        different fillers: this backtracks over every assignment. "role: none" needs the role empty."""
        if gi == len(groups):
            yield env
            return
        role, args = groups[gi]
        fillers = [(i, f) for i, f in enumerate(inst["roles"].get(role, [])) if f["thought"] in self.data.thoughts]
        if isinstance(args[0].term, NoneT):
            if not fillers:
                yield from self.match_roles(inst, groups, gi + 1, env)
            return
        # each argument takes a different filler of this role
        def assign(k, used, e):
            if k == len(args):
                yield from self.match_roles(inst, groups, gi + 1, e)
                return
            arg = args[k]
            for i, f in fillers:
                if i in used:
                    continue
                e2 = self.unify(arg.term, ("T", f["thought"]), e)
                if e2 is None:
                    continue
                e2 = self.anchor_ok(arg.anchor, f.get("anchor"), (inst["id"], role, i), e2)
                if e2 is None:
                    continue
                yield from assign(k + 1, used | {i}, e2)
        yield from assign(0, frozenset(), env)

    def thought_atom(self, a, env):
        """The built-in thought(id:, kind:, zone:, title:, body:, created:, url:). A known id or an exact title
        narrows it to one thought; otherwise every thought is tried."""
        d = self.data
        args = {arg.key: arg for arg in a.args}
        if "id" in args and self.value(args["id"].term, env) is not None:
            v = self.value(args["id"].term, env)
            ids = [v[1]] if v[0] == "T" and v[1] in d.thoughts else []
        elif "title" in args and isinstance(args["title"].term, Const) and args["title"].term.value[0] in ("S", "W"):
            ids = d.by_title.get(args["title"].term.value[1].strip().casefold(), [])
        else:
            ids = list(d.thoughts)
        for tid in ids:
            self.tick()
            t, e = d.thoughts[tid], env
            for arg in a.args:
                if arg.key == "id":
                    val = ("T", tid)
                else:
                    raw = t.get(arg.key)
                    if isinstance(arg.term, NoneT):
                        e = e if not raw else None
                        if e is None:
                            break
                        continue
                    if raw is None:
                        e = None
                        break
                    val = ("S", raw)
                e = self.unify(arg.term, val, e)
                if e is None:
                    break
            if e is not None:
                yield e

    def relation_atom(self, a, env):
        """The built-in relation(frame:, role:, filler:): one solution per filler of every relationship, of any
        frame, narrowed to the filler's relationships when it is a known thought."""
        d = self.data
        args = {arg.key: arg for arg in a.args}
        if "filler" in args and self.value(args["filler"].term, env) is not None:
            v = self.value(args["filler"].term, env)
            rows = d.by_thought.get(v[1], []) if v[0] == "T" else []
        elif a.bind and self.value(a.bind, env) is not None:
            v = self.value(a.bind, env)
            inst = d.instances.get(v[1]) if v[0] == "I" else None
            rows = [(inst, r, i) for r, fs in inst["roles"].items() for i, f in enumerate(fs) if f["thought"] in d.thoughts] if inst and inst["frame"] in d.frames else []
        else:
            rows = [r for lst in d.by_thought.values() for r in lst]
        for inst, role, idx in rows:
            self.tick()
            f = inst["roles"][role][idx]
            e = env
            if a.bind:
                e = self.unify(a.bind, ("I", inst["id"]), e)
            for arg in a.args:
                if e is None:
                    break
                val = {"frame": ("F", inst["frame"]), "role": ("S", role), "filler": ("T", f["thought"])}[arg.key]
                e = self.unify(arg.term, val, e)
                if e is not None and arg.key == "filler":
                    e = self.anchor_ok(arg.anchor, f.get("anchor"), (inst["id"], role, idx), e)
            if e is not None:
                yield e

    def rule_atom(self, a, env):
        """A rule's predicate: look up the facts its rules derived (all of them, or only the new ones in a
        semi-naive round), using the index on the most selective argument that already has a value."""
        fs = (self.delta if getattr(a, "use_delta", False) else self.facts).get(a.name)
        if fs is None:
            return
        rows = fs.facts
        for arg in a.args:  # narrow by the most selective argument that already has a value
            v = self.value(arg.term, env)
            if v is not None and v[0] in INDEXABLE:
                hit = fs.lookup(arg.key, v)
                if len(hit) < len(rows):
                    rows = hit
        for fact in rows:
            self.tick()
            e = env
            for arg in a.args:
                v = fact.get(arg.key)
                if v is None:
                    e = None
                    break
                e = self.unify(arg.term, v, e)
                if e is None:
                    break
            if e is not None:
                yield e

    # ---- rules: bottom-up, stratum by stratum
    def derive(self):
        """Work out every rule's facts before the query runs, bottom-up. Rules are taken a strongly connected
        group at a time, dependencies first, so a rule only uses "not" on facts that are already complete
        (stratified negation; negation through recursion is an error). Within a group, rules run again until
        nothing new appears; after the first round each recursive rule only joins against the facts new in
        the round before (semi-naive evaluation), so long chains don't redo all their work each round."""
        names = list(self.rule_keys)
        deps = {n: set() for n in names}
        neg = set()
        for r in self.rules:
            for lit in r.body:
                atom, negative = (lit.atom, True) if isinstance(lit, Not) else (lit, False)
                if isinstance(atom, Atom) and atom.kind == "rule":
                    deps[r.head.name].add(atom.name)
                    if negative:
                        neg.add((r.head.name, atom.name))
        order = strongly_connected(names, deps)
        total = 0
        for comp in order:
            for (h, b) in neg:
                if h in comp and b in comp:
                    rule = next(r for r in self.rules if r.head.name == h)
                    raise QueryError(f"{shown(h)} uses “not {shown(b)}” while {shown(b)} depends on {shown(h)}; negation can't go through recursion", rule.head.pos, len(shown(h)))
            for n in comp:
                self.facts.setdefault(n, FactSet())
            rules = [r for r in self.rules if r.head.name in comp]
            # Semi-naive evaluation: after the first round, each recursive rule is re-run once per recursive atom
            # in its body, with that atom reading only the facts that are new since the last round.
            variants = []
            for r in rules:
                rec = [j for j, lit in enumerate(r.body) if isinstance(lit, Atom) and lit.kind == "rule" and lit.name in comp]
                for j in rec:
                    body = list(r.body)
                    d = Atom(body[j].name, body[j].args, body[j].pos, body[j].bind)
                    d.kind, d.use_delta = "rule", True
                    body[j] = d
                    variants.append((r, body))
            self.delta = {}
            todo = [(r, list(r.body)) for r in rules]
            while todo:
                fresh = {n: FactSet() for n in comp}
                for r, body in todo:
                    for env in self.solve(body, {}):
                        fact = {}
                        for arg in r.head.args:
                            v = self.value(arg.term, env)
                            if v is None:
                                raise QueryError(f"{arg.term.name} in the head of {shown(r.head.name)} isn't given a value by the rule's body", arg.term.pos, len(arg.term.name))
                            fact[arg.key] = v
                        if not self.facts[r.head.name].has(fact) and fresh[r.head.name].add(fact):
                            total += 1
                            if total > MAX_FACTS:
                                raise QueryError(f"The rule {shown(r.head.name)} produced more than {MAX_FACTS:,} results and was stopped", r.head.pos, len(shown(r.head.name)))
                for n, fs in fresh.items():
                    for f in fs.facts:
                        self.facts[n].add(f)
                self.delta = fresh
                todo = variants if any(fs.facts for fs in fresh.values()) else []
            self.delta = {}

    # ---- goal-directed rules (magic sets)
    def magic(self):
        """Rewrite the rules so they only derive what the query asks about. A rule predicate called with some
        arguments known (say within(thing: @"HTTP", whole: W)) gets an adorned copy, within#thing, plus a
        "magic" predicate holding the values asked for; the copy's rules only fire for those values, and calls
        it makes in turn pass their known arguments on the same way. Calls with nothing known, and calls under
        "not", use the plain rules. Only predicates the query reaches are derived at all."""
        rules_by = {}
        for r in self.rules:
            rules_by.setdefault(r.head.name, []).append(r)
        out, done, work, full = [], set(), [], set()

        def mk(name, args, pos, bind=None):
            a = Atom(name, args, pos, bind)
            a.kind = "rule"
            return a

        def request(name, keys):
            if not keys:
                full.add(name)
                return name
            an = f"{name}#{'+'.join(sorted(keys))}"
            if (name, keys) not in done:
                done.add((name, keys))
                work.append((name, keys))
            return an

        def known(t, bound):
            return isinstance(t, Const) or (isinstance(t, Var) and t.name in bound)

        seeds = {}
        for lit in self.query:
            atom = lit.atom if isinstance(lit, Not) else lit
            if not (isinstance(atom, Atom) and atom.kind == "rule"):
                continue
            if isinstance(lit, Not):
                full.add(atom.name)
                continue
            keys = frozenset(a.key for a in atom.args if isinstance(a.term, Const))
            an = request(atom.name, keys)
            if an != atom.name:
                seeds.setdefault("magic#" + an, []).append({a.key: a.term.value for a in atom.args if a.key in keys})
                atom.name = an
        while work:
            name, keys = work.pop()
            an = f"{name}#{'+'.join(sorted(keys))}"
            for r in rules_by.get(name, []):
                head_keys = {a.key for a in r.head.args}
                if not keys <= head_keys:
                    continue
                bound = {a.term.name for a in r.head.args if a.key in keys and isinstance(a.term, Var)}
                body = [mk("magic#" + an, [Arg(a.key, a.term, None, a.pos) for a in r.head.args if a.key in keys], r.head.pos)]
                for lit in r.body:
                    atom = lit.atom if isinstance(lit, Not) else lit
                    if isinstance(atom, Atom) and atom.kind == "rule":
                        if isinstance(lit, Not):
                            full.add(atom.name)
                            body.append(lit)
                            continue
                        qkeys = frozenset(a.key for a in atom.args if known(a.term, bound))
                        qn = request(atom.name, qkeys)
                        if qn != atom.name:
                            # the values this call asks about: whatever the literals before it allow
                            prefix = [x for x in body if isinstance(x, Atom) or self.vars_of(x) <= bound]
                            out.append(Rule(mk("magic#" + qn, [Arg(a.key, a.term, None, a.pos) for a in atom.args if a.key in qkeys], atom.pos), prefix))
                        body.append(mk(qn, atom.args, atom.pos, atom.bind))
                        bound |= self.vars_of(atom)
                        continue
                    body.append(lit)
                    if isinstance(lit, Atom):
                        bound |= self.vars_of(lit)
                    elif isinstance(lit, Cmp) and lit.op == "=" and (known(lit.left, bound) or known(lit.right, bound)):
                        bound |= self.vars_of(lit)
                out.append(Rule(mk(an, r.head.args, r.head.pos), body))
        # plain rules for everything called with nothing known, and all they depend on
        stack = list(full)
        while stack:
            n = stack.pop()
            for r in rules_by.get(n, []):
                for lit in r.body:
                    atom = lit.atom if isinstance(lit, Not) else lit
                    if isinstance(atom, Atom) and atom.kind == "rule" and atom.name not in full:
                        full.add(atom.name)
                        stack.append(atom.name)
        out += [r for r in self.rules if r.head.name in full]
        self.rules = out
        self.rule_keys = {r.head.name: set() for r in out}
        for n, facts in seeds.items():
            self.rule_keys.setdefault(n, set())
            fs = self.facts.setdefault(n, FactSet())
            for f in facts:
                fs.add(f)

    # ---- the query
    def run(self):
        """Resolve, rewrite the rules for the query (magic), derive their facts, then solve the query. Returns
        (column names, rows, truncated): one column per variable in order of first use, ignoring _names and
        variables used only inside "not"; rows are distinct, at most MAX_ROWS."""
        self.resolve()
        self.magic()
        self.derive()
        cols = []
        for lit in self.query:
            for v in ordered_vars(lit):
                if not v.startswith("_") and v not in cols:
                    cols.append(v)
        symmetric = self.symmetric_groups()
        rows, seen, truncated = [], set(), False
        for env in self.solve(list(self.query), {}):
            row = [env.get(c) for c in cols]
            for group in symmetric:
                idx = [cols.index(v) for v in group]
                vals = sorted((row[i] for i in idx), key=lambda v: (order_key(v, self.data), str(v)))
                for i, v in zip(idx, vals):
                    row[i] = v
            k = tuple(row)
            if k in seen:
                continue
            seen.add(k)
            rows.append(row)
            if len(rows) >= MAX_ROWS:
                truncated = True
                break
        return cols, rows, truncated

    def symmetric_groups(self):
        """Variables that only fill the same role of the same atom are interchangeable: (HTTP, HTML) and
        (HTML, HTTP) say the same thing, so each set is shown once."""
        count = {}
        for lit in self.query:
            for v in all_var_uses(lit):
                count[v] = count.get(v, 0) + 1
        groups = []
        for lit in self.query:
            if isinstance(lit, Atom) and lit.kind == "frame":
                by_role = {}
                for arg in lit.args:
                    if isinstance(arg.term, Var) and count.get(arg.term.name) == 1 and arg.anchor is None and not arg.term.name.startswith("_"):
                        by_role.setdefault(arg.role, []).append(arg.term.name)
                groups += [g for g in by_role.values() if len(g) > 1]
        return groups


def shown(name):
    """The name a person wrote, without the marks the magic-sets rewrite adds."""
    return name.replace("magic#", "").split("#")[0]


def all_var_uses(lit):
    out = []
    def term(t):
        if isinstance(t, Var):
            out.append(t.name)
        elif isinstance(t, AnchorPat):
            for x in t.args:
                term(x.term)
    if isinstance(lit, Not):
        return all_var_uses(lit.atom)
    if isinstance(lit, Cmp):
        term(lit.left), term(lit.right)
        return out
    if lit.bind:
        out.append(lit.bind.name)
    for a in lit.args:
        term(a.term)
        if a.anchor is not None:
            term(a.anchor)
    return out


def ordered_vars(lit):
    if isinstance(lit, Not):
        return []
    return all_var_uses(lit)


def strongly_connected(nodes, edges):
    """Tarjan's algorithm; components come out dependencies first."""
    index, low, stack, on, out, counter = {}, {}, [], set(), [], [0]

    def visit(v):
        index[v] = low[v] = counter[0]
        counter[0] += 1
        stack.append(v)
        on.add(v)
        for w in edges.get(v, ()):
            if w not in index:
                visit(w)
                low[v] = min(low[v], low[w])
            elif w in on:
                low[v] = min(low[v], index[w])
        if low[v] == index[v]:
            comp = set()
            while True:
                w = stack.pop()
                on.discard(w)
                comp.add(w)
                if w == v:
                    break
            out.append(comp)

    for n in nodes:
        if n not in index:
            visit(n)
    return out


# ------------------------------------------------------------------ entry point
def line_col(src, pos):
    pos = max(0, min(pos, len(src)))
    line = src.count("\n", 0, pos) + 1
    col = pos - (src.rfind("\n", 0, pos) + 1) + 1
    return line, col


def render(v, data):
    k, x = v
    if k == "T":
        t = data.thoughts[x]
        return {"t": "thought", "id": x, "title": t.get("title") or "Untitled", "kind": t.get("kind")}
    if k == "I":
        inst = data.instances[x]
        fr = data.frames[inst["frame"]]
        parts = []
        for r in fr["roles"]:
            names = [data.thoughts[f["thought"]].get("title") for f in inst["roles"].get(r["name"], []) if f["thought"] in data.thoughts]
            if names:
                parts.append(f"{r['name']}: {', '.join(names)}")
        return {"t": "rel", "id": x, "frame": fr["name"], "label": " · ".join(parts)}
    if k == "A":
        iid, role, idx = x
        f = data.instances[iid]["roles"][role][idx]
        a = f.get("anchor") or {}
        out = {"t": "anchor", "thought": f["thought"], "title": data.thoughts[f["thought"]].get("title"), "type": a.get("type"), "inst": iid, "role": role}
        out.update({k2: a[k2] for k2 in ("quote", "start", "end", "x", "y", "w", "h") if k2 in a})
        return out
    if k == "F":
        return {"t": "frame", "id": x, "name": data.frames[x]["name"]}
    if k == "N":
        return {"t": "num", "v": int(x) if float(x).is_integer() else x}
    return {"t": "text", "v": x}


def run_query(src, thoughts, instances, frames):
    """Parse and run a program. Returns {columns, rows, count, truncated, ms} or raises QueryError."""
    t0 = time.monotonic()
    rules, query = Parser(src).program()
    data = Data(thoughts, instances, frames)
    eng = Engine(data, rules, query)
    cols, rows, truncated = eng.run()
    return {"columns": cols, "rows": [[render(v, data) if v is not None else None for v in row] for row in rows],
            "count": len(rows), "truncated": truncated, "ms": round((time.monotonic() - t0) * 1000, 1)}
