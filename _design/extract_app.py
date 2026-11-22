import io, re, json
from lxml import html
doc = html.parse(io.StringIO(io.open(r'D:\Work\IM\demo\index.html', encoding='utf-8').read())).getroot()

def walk(el, depth=0):
    out = []
    for c in el:
        if not isinstance(c.tag, str): continue
        cls = (c.get('class') or '').strip()
        txt = re.sub(r'\s+', ' ', ' '.join(c.itertext())).strip()
        if c.tag == 'input':
            out.append({'cls': cls, 'ph': c.get('placeholder') or '', 'id': c.get('id') or ''})
        elif len(c) == 0:
            if txt: out.append({'cls': cls, 't': txt})
        else:
            out.append({'cls': cls, 't': txt, 'kids': walk(c, depth+1)})
    return out

pages = []
for sec in doc.xpath('//section[contains(@class,"page")]'):
    pages.append({'page': sec.get('data-page'), 'els': walk(sec)})

sheets = []
for sh in doc.xpath('//div[contains(@class,"sheet")][@data-overlay]'):
    sheets.append({'sheet': sh.get('data-overlay'), 'els': walk(sh)})

res = {'pages': pages, 'sheets': sheets}
io.open(r'D:\Work\IM\_design\app-structure.json', 'w', encoding='utf-8').write(json.dumps(res, ensure_ascii=False, indent=1))
print('pages', len(pages), 'sheets', len(sheets))
print('page list:', ', '.join(p['page'] for p in pages))
print('sheet list:', ', '.join(s['sheet'] for s in sheets))
