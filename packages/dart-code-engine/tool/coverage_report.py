"""Joins coverage_static.json (tool/coverage.dart) and coverage_runtime.json (brew.test.ts FC_COVERAGE)
into the numbers in planning/BREW_COVERAGE.md.  python tool/coverage_report.py <evidence dir> <project lib dir>"""
import collections as C, json, os, re, sys

ev, lib = sys.argv[1], sys.argv[2]
static = json.load(open(os.path.join(ev, "coverage_static.json")))
runtime = json.load(open(os.path.join(ev, "coverage_runtime.json")))
user_classes = set()
for d, _, fs in os.walk(lib):
    for f in fs:
        if f.endswith(".dart"):
            user_classes |= set(re.findall(r"\bclass (\w+)", open(os.path.join(d, f), encoding="utf-8").read()))

def split_args(call):
    """Top-level named args of `Name(...)` source → {name: source}."""
    i = call.find("(")
    if i < 0 or not call.endswith(")"):
        return {}
    body, depth, cur, out = call[i + 1 : -1], 0, "", []
    for ch in body:
        if ch in "([{": depth += 1
        if ch in ")]}": depth -= 1
        if ch == "," and depth == 0:
            out.append(cur); cur = ""
        else:
            cur += ch
    if cur.strip(): out.append(cur)
    res = {}
    for part in out:
        m = re.match(r"\s*(\w+)\s*:\s*(.*)$", part, re.S)
        if m: res[m.group(1)] = m.group(2).strip()
    return res

def kind(src):
    s = src.strip()
    if s.startswith("["): return "children"
    if "=>" in s or re.match(r"^\([^)]*\)\s*\{", s): return "callback"
    if "Theme.of" in s: return "theme"
    if re.search(r"\$|\?|\bif\b", s): return "expression"
    names = re.findall(r"(?<![\w.'\"])([A-Za-z_]\w*)(?=\s*(\.|\(|:|,|\)|$))", re.sub(r"'[^']*'", "''", s))
    for name, nxt in names:
        if nxt == ":": continue                      # named-arg label
        if name in user_classes: return "token"      # BrewColors.caramel
        if name[0].islower() and name not in ("true", "false", "null", "double", "infinity"): return "variable"
    return "literal"

# Properties a designer cares about: everything except child/children/callbacks/state wiring.
SKIP = {"child", "children", "body", "home", "key", "onPressed", "onTap", "onSelected", "onDestinationSelected", "builder",
        "listenable", "destinations", "appBar", "bottomNavigationBar", "label", "icon", "selectedIcon", "title", "leading", "trailing", "content"}
NESTED = {"style": "TextStyle", "decoration": "BoxDecoration"}

def engine_editable(row, name):
    name = {"decoration.borderRadius": "radius", "borderRadius": "radius"}.get(name, name)  # setRadius since 6D
    if row["widget"].split(".")[0] == "ListTile" and name == "contentPadding": name = "padding"  # 6E
    if row["widget"].split(".")[0] == "IconButton" and name == "iconSize": name = "size"  # 6E
    for p in row["engineProperties"]:
        if p["name"] == name and p.get("editableBy"): return p["editableBy"]
    return None

props = []
for r in static:
    for a in r["arguments"]:
        n, src = a["name"], a["full"]
        if a["isWidget"] or n in SKIP: continue
        if n == "(positional)":
            what = {"Text": "text content", "Icon": "icon glyph"}.get(r["widget"].split(".")[0], "positional")
            op = engine_editable(r, {"text content": "text", "icon glyph": "icon"}.get(what, ""))  # setText 6B, setIcon 6C
            props.append((r, what, kind(src), op)); continue
        if n in NESTED and src.startswith(NESTED[n]):
            for sub, ssrc in split_args(src).items():
                key = {"style": sub, "decoration": "color" if sub == "color" else f"decoration.{sub}"}[n]
                props.append((r, f"{n}.{sub}", kind(ssrc), engine_editable(r, key)))
            continue
        if n == "style":  # FilledButton.styleFrom(...)
            for sub, ssrc in split_args(src[src.find("styleFrom"):] if "styleFrom" in src else src).items():
                props.append((r, f"style.{sub}", kind(ssrc), engine_editable(r, sub)))
            continue
        props.append((r, n, kind(src), engine_editable(r, n)))

# Runtime: which source locations are repeated / custom / editable.
loc_kind = {}
for screen in runtime.values():
    for w in screen:
        if w["local"] and w["file"]:
            loc_kind[(w["file"], w["line"], w["type"])] = w["editKind"]
def rt_kind(r):
    return loc_kind.get((r["file"], r["line"], r["widget"].split(".")[0]), "not on screen")

def reason(r, k, op):
    if op is None:
        return "no operation for this property" if k == "literal" else f"{k} value (not a literal)"
    rk = rt_kind(r)
    if rk == "repeated":  # editable since 6A when the runtime says so; before, inspect-only
        shared_ok = any(w["editable"] for sc in runtime.values() for w in sc if (w["file"], w["line"], w["type"]) == (r["file"], r["line"], r["widget"].split(".")[0]))
        return "editable (shared)" if shared_ok else "editable in source, blocked: repeated widget"
    if rk in ("editable", "not on screen"): return "editable"
    return f"editable in source, blocked: {rk}"

rows = [(r, n, k, op, reason(r, k, op)) for r, n, k, op in props]
total = len(rows)
by_reason = C.Counter(x[4] for x in rows)
by_missing = C.Counter(x[1] for x in rows if x[4] == "no operation for this property")
by_nonlit = C.Counter((x[2], x[1]) for x in rows if "not a literal" in x[4])

print(f"## Properties written in source: {total}")
for k, v in by_reason.most_common(): print(f"  {v:4d}  {100*v/total:5.1f}%  {k}")
print("\n## Literal properties with no operation (top 25)")
for k, v in by_missing.most_common(25): print(f"  {v:4d}  {k}")
print("\n## Non-literal values")
for k, v in by_nonlit.most_common(20): print(f"  {v:4d}  {k}")

print("\n## Widgets on screen (laid out, from your source), per screen")
for name, screen in runtime.items():
    vis = [w for w in screen if w["local"] and w["visible"]]
    if name in ("order", "profile", "menu"):
        tabfile = {"menu": ("home_screen", "drink_card"), "order": ("cart_screen",), "profile": ("profile_screen",)}[name]
        vis = [w for w in vis if any(t in (w["file"] or "") for t in tabfile) or "main.dart" in (w["file"] or "")]
    else:
        vis = [w for w in vis if "detail_screen" in (w["file"] or "")]
    prop = sum(1 for w in vis if w["editable"] and any(o.startswith("set") for o in w["ops"]))
    struct = sum(1 for w in vis if w["editable"] and not any(o.startswith("set") for o in w["ops"]) and w["ops"])
    kinds = C.Counter(w["editKind"] for w in vis if not w["editable"])
    print(f"  {name:8s} {len(vis):4d} widgets · {prop} with editable properties ({100*prop/max(len(vis),1):.0f}%) · {struct} structure-only · blocked: {dict(kinds)}")

json.dump([{"file": r["file"], "line": r["line"], "widget": r["widget"], "property": n, "kind": k, "op": op, "reason": why} for r, n, k, op, why in rows],
          open(os.path.join(ev, "coverage_properties.json"), "w"), indent=1)
