import io, json
d = json.load(io.open(r'D:\Work\IM\_design\app-structure.json', encoding='utf-8'))
def flat(els, depth=0, out=None):
    if out is None: out = []
    for e in els:
        t = e.get('t') or e.get('ph') or ''
        c = (e.get('cls') or '').split()
        name = c[0] if c else '-'
        if t and name not in ('statusbar','homebar','sb-right','sb-sig','sb-batt'):
            out.append(('  '*depth) + name + ': ' + t[:70])
        for k in e.get('kids', []): flat([k], depth+1, out)
    return out
lines = []
for p in d['pages']:
    ls = flat(p['els'])
    lines.append('=== ' + p['page'] + ' (' + str(len(ls)) + ')')
    for l in ls: lines.append('  ' + l)
lines.append('')
for s in d['sheets']:
    ls = flat(s['els'])
    lines.append('=== SHEET ' + s['sheet'])
    for l in ls: lines.append('  ' + l)
io.open(r'D:\Work\IM\_design\app-skeleton.txt','w',encoding='utf-8').write('\n'.join(lines))
print('ok')
