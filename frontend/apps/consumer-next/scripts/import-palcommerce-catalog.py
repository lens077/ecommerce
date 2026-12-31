#!/usr/bin/env python3
"""Project only public catalog fields from the legacy PalCommerce dump; never execute it."""
import argparse
import hashlib
import json
import re
import shutil
from pathlib import Path

TABLES = {"shop_products": 19, "shop_product_versions": 7, "shop_product_categories": 5}
HIDDEN = {"blueprint", "proof", "uncategorized"}
VALUE = re.compile(r"\s*(?:'((?:[^']|'')*)'|(NULL|true|false|-?\d+))(?:,|$)")


def values(text):
    result = []
    end = 0
    while end < len(text):
        match = VALUE.match(text, end)
        if not match:
            raise ValueError("unsupported legacy dump value; do not guess column layout")
        quoted, literal = match.groups()
        result.append(quoted.replace("''", "'") if quoted is not None else
                      {"NULL": None, "true": True, "false": False}[literal] if literal in {"NULL", "true", "false"} else int(literal))
        end = match.end()
    return result


def project(source, target):
    web = source / "shop-web"
    dump = source / "db/pal_data.sql"
    manifest = web / "catalog-manifest.json"
    source_data = json.loads(manifest.read_text())
    for key, count in [("items", "itemCount"), ("pals", "palCount")]:
        rows = source_data[key]
        if source_data[count] != len(rows) or len({x['code'] for x in rows}) != len(rows):
            raise ValueError(f"{key} count or identity mismatch")
    tables = {k: [] for k in TABLES}
    with dump.open() as lines:
        for line in lines:
            m = re.match(r"^INSERT INTO public\.(\w+) VALUES \((.*)\) ON CONFLICT DO NOTHING;$", line.rstrip("\n"))
            if m and m[1] in tables:
                row = values(m[2]); assert len(row) == TABLES[m[1]], m[1]
                tables[m[1]].append(row)
    assert all(tables.values()), "missing catalog rows"
    cats = sorted((c for c in tables["shop_product_categories"] if c[4] == "ACTIVE"), key=lambda c: (c[3], c[1]))
    category = {c[0]: c for c in cats}
    prices = {}
    for _, product, version, amount, _delivery, status, _ in tables["shop_product_versions"]:
        if status == "ACTIVE" and version > prices.get(product, (0, 0))[0]:
            prices[product] = version, amount
    products = []
    for row in tables["shop_products"]:
        ident, cat, code, _, name, desc, _, _kind, _preset, _, _, _, status, _, _, rarity, icon, display_only, _tier = row
        if status != "ACTIVE" or cat not in category or ident not in prices or category[cat][1] in HIDDEN:
            continue
        assert prices[ident][1] >= 0
        products.append(dict(id=ident, category=category[cat][1], code=code, name=name, description=desc, rarity=rarity, icon=icon, priceCents=prices[ident][1], displayOnly=display_only))
    order = {c[1]: i for i, c in enumerate(cats)}
    products.sort(key=lambda p: (order[p["category"]], p["name"], p["id"]))
    assert products and len({p['id'] for p in products}) == len(products)
    media = set()
    for row in [*products, *source_data['items'], *source_data['pals']]:
        icon = row.get('icon')
        if icon and re.fullmatch(r'icons/(?:items|pals)/[A-Za-z0-9_.\-]+\.(?:webp|png)', icon) and (web / icon).is_file() and not (web / icon).is_symlink():
            media.add(icon)
    target.mkdir(parents=True, exist_ok=True)
    for icon in sorted(media):
        dest = target / icon
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(web / icon, dest)
    for row in products:
        if row.get('icon') not in media:
            row['icon'] = None
    result = dict(source='PalCommerce db/pal_data.sql (legacy snapshot)', sha256=hashlib.sha256(dump.read_bytes()).hexdigest(), categories=[dict(code=c[1], name=c[2]) for c in cats if c[1] not in HIDDEN], products=products)
    for name, value in [('store.json', result), ('library.json', source_data)]:
        (target / name).write_text(json.dumps(value, ensure_ascii=False, separators=(',', ':')) + '\n')
    print(f"{len(products)} shop rows, {len(result['categories'])} active categories, {len(source_data['items'])} items, {len(source_data['pals'])} pals, {len(media)} local icons")


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('reference', type=Path)
    args = parser.parse_args()
    project(args.reference.resolve(), Path(__file__).resolve().parents[1] / 'public/pal-catalog')
