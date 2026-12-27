"""Check guide excerpts against locally saved source pages. Requires lxml."""
import argparse
import html
import json
from pathlib import Path
import re

from lxml import html as dom

APP = Path(__file__).resolve().parents[1] / "app"


def normalize(text):
    return " ".join(text.split())


def wiki_source(raw):
    # A template's output can't be inferred from its arguments. Block the
    # whole span so no match can rely on an assumed unit, date, etc.
    raw = re.sub(r"<!--.*?-->|<ref\b[^>]*?/>|<ref\b[^>]*>.*?</ref\s*>", "", raw, flags=re.S | re.I)
    while True:
        raw, count = re.subn(r"\{\{[^{}]*\}\}", "\ufffc", raw)
        if not count:
            break
    raw = re.sub(r"\[\[(?:[^\[\]|]+\|)?([^\[\]|]+)\]\]", r"\1", raw)
    return normalize(html.unescape(re.sub("'{2,5}", "", raw)))


def rendered(path, revision=None):
    raw = path.read_text(encoding="utf-8")
    if revision and f'"wgRevisionId":{revision},' not in raw:
        raise ValueError(f"Wrong revision in {path}")
    tree = dom.fromstring(raw)
    for node in tree.xpath('//sup[contains(@class,"reference") or contains(@class,"noprint")]|//style|//script'):
        node.drop_tree()
    if revision:
        return "\n".join(normalize(p.text_content()) for p in tree.xpath(
            '//*[contains(@class,"mw-parser-output")]//p[not(ancestor::table or ancestor::blockquote)]'))
    return normalize(tree.text_content())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sources", type=Path)
    base = parser.parse_args().sources
    raw = {}
    for path in (base / "slatewiki").iterdir():
        for revision in json.loads(path.read_text()).get("revisions", []):
            raw[revision["revid"]] = revision["slots"]["main"]["content"]

    guide = json.loads((APP / "life/guide.json").read_text())
    sources = {}
    counts = {"rendered": 0, "wikitext": 0, "NOAA": 0}
    errors = []

    def verify(label, passage, source, kind):
        # Permit an added serial comma only. Keep the original words,
        # order, and all punctuation already present in the source.
        source = re.sub(r",(?=[A-Za-z])", ", ", source)
        passage = re.sub(r",(?=[A-Za-z])", ", ", passage)
        parts = re.split(r",(?= (?:and|or|nor) )", passage)
        if not passage or (passage not in source and not re.search(
                ",?".join(map(re.escape, parts)), source)):
            errors.append(f"{label}: {passage}")
        else:
            counts[kind] += 1

    for name, entry in guide.items():
        rev = entry.get("rev")
        if rev not in sources:
            path = base / "rendered" / str(rev)
            if entry.get("noaa") == "hawksbill-turtle":
                sources[rev] = rendered(base / "noaalink"), "NOAA"
            elif path.is_file():
                sources[rev] = rendered(path, rev), "rendered"
            else:
                sources[rev] = wiki_source(raw[rev]), "wikitext"
        for paragraph in entry["paragraphs"]:
            verify(name, paragraph, *sources[rev])

    code = (APP / "index.html").read_text()
    def constant(name):
        return json.JSONDecoder().raw_decode(code.split(f"const {name}=", 1)[1])[0]

    refs = constant("CARE_SOURCES")
    alerts = constant("STING_ALERTS")
    pages = {}
    for key, (_, url) in refs.items():
        path = base / key
        if "oldid=" in url:
            rev = url.split("oldid=")[1]
            if f'"wgRevisionId":{rev},' not in path.read_text():
                raise ValueError(f"Wrong revision for {key}")
        pages[key] = rendered(path)
        counts[key] = 0
    for hazard, sections in constant("PRECAUTIONS").items():
        for _, key, *lines in sections:
            if key == alerts[0]:
                lines = alerts[1:]
            if not lines:
                errors.append(f"Missing text for {hazard}")
            for passage in lines:
                verify(hazard, passage, pages[key], key)
    print("Matched passages", counts)
    if errors:
        raise SystemExit("\n".join(errors))


if __name__ == "__main__":
    main()
