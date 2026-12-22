#!/usr/bin/env python3
"""Lists every English UI string used through tr()/trKey()/FieldSpec/Choice so
the Urdu dictionary (lib/l10n/ur.dart) can be kept complete.
Usage: python3 tool/extract_strings.py [--missing]"""
import re, sys, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent / 'lib'
STR = r"'((?:[^'\\\n]|\\.)*)'|\"((?:[^\"\\\n]|\\.)*)\""

def literals(code):
    out = []
    for m in re.finditer(STR, code):
        s = m.group(1) if m.group(1) is not None else m.group(2)
        out.append(s.replace("\\'", "'").replace('\\"', '"'))
    return out

def first_arg(src, start):
    """Text of the first argument of the call whose '(' is at start-1."""
    depth, i, in_s, q = 0, start, False, ''
    while i < len(src):
        c = src[i]
        if in_s:
            if c == '\\': i += 2; continue
            if c == q: in_s = False
        elif c in '\'"': in_s, q = True, c
        elif c in '([{': depth += 1
        elif c in ')]}':
            if depth == 0: return src[start:i]
            depth -= 1
        elif c == ',' and depth == 0: return src[start:i]
        i += 1
    return src[start:]

def collect():
    keys = set()
    for f in sorted(ROOT.rglob('*.dart')):
        if f.name == 'ur.dart': continue
        src = f.read_text()
        for m in re.finditer(r'\b(?:tr|trKey)\(', src):
            if src[max(0, m.start() - 7):m.start()].endswith('String '): continue  # declaration
            keys.update(literals(first_arg(src, m.end())))
        # Strings translated later through a variable.
        for m in re.finditer(r'\bFieldSpec\(\s*' + "'[^']*'" + r',\s*(' + STR + ')', src): keys.update(literals(m.group(1)))
        for m in re.finditer(r'\bChoice\(\s*(?:' + "'[^']*'" + r'|[A-Za-z_.]+),\s*(' + STR + ')', src): keys.update(literals(m.group(1)))
        for m in re.finditer(r'\b(?:submitLabel|hint|label):\s*(' + STR + ')', src): keys.update(literals(m.group(1)))
        for m in re.finditer(r'\bStatusChip\(\s*(' + STR + ')', src): keys.update(literals(m.group(1)))
    keep = {'optional'}
    def ok(k):
        if k in keep: return True
        if not re.search(r'[A-Za-z]', k) or '$' in k or k.startswith('http'): return False
        if re.fullmatch(r'[a-z][A-Za-z0-9._]*|[A-Z_]+|\{\w+\}', k): return False  # json keys / enum values
        if re.fullmatch(r'[A-Z]{3}-[A-Z0-9-]+|0\d+|[A-Z][a-z]+, [A-Z][a-z]+', k): return False  # sample IDs / phone / cities
        return True
    return {k for k in keys if ok(k)}

if __name__ == '__main__':
    keys = collect()
    if '--missing' in sys.argv:
        ur = (ROOT / 'l10n' / 'ur.dart').read_text()
        have = set(literals(' '.join(re.findall(r'^\s*(' + STR + r')\s*:', ur, re.M) and [m.group(0) for m in re.finditer(r'^\s*(?:' + STR + r')\s*:', ur, re.M)])))
        keys = keys - have
    for k in sorted(keys): print(k)
