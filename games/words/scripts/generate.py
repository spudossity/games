#!/usr/bin/env python3
"""Generate the Words answer and guess lists from pinned SCOWL and ENABLE sources."""
import hashlib
import io
import json
import random
import re
import sys
import tarfile
import urllib.request
from pathlib import Path

SCOWL_URL = "https://downloads.sourceforge.net/wordlist/scowl-2020.12.07.tar.gz"
SCOWL_SHA256 = "5587667caa20c4891390c2d42dbb4d5c4c3f41bee77af1457ece3ba23fb859cc"
ENABLE_URL = "https://raw.githubusercontent.com/dolph/dictionary/233d25a56b9ac8bef906916ccf091a976995cce0/enable1.txt"
ENABLE_SHA256 = "3f16130220645692ed49c7134e24a18504c2ca55b3c012f7290e3e77c63b1a89"
SEED = 20270102
MAX_SIZE = 50

HERE = Path(__file__).resolve().parent
WORDS = HERE.parent
FIVE = re.compile(r"^[a-z]{5}$")


def source(path, url, sha):
    data = Path(path).read_bytes() if path else urllib.request.urlopen(url).read()
    got = hashlib.sha256(data).hexdigest()
    if got != sha:
        sys.exit(f"sha256 mismatch for {url}: {got}")
    return data


def word_id(n):
    return f"W-{n:04d}"


def plural_bases(w):
    bases = [w[:-1]]
    if w.endswith("es"):
        bases.append(w[:-2])
    if w.endswith("ies"):
        bases.append(w[:-3] + "y")
    return bases


def compact(value):
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False)


def main(argv):
    scowl = source(argv[0] if len(argv) > 0 else None, SCOWL_URL, SCOWL_SHA256)
    enable = source(argv[1] if len(argv) > 1 else None, ENABLE_URL, ENABLE_SHA256)

    scowl_words = set()
    copyright_text = None
    with tarfile.open(fileobj=io.BytesIO(scowl)) as tar:
        for m in tar.getmembers():
            parts = m.name.split("/")
            if parts[-1] == "Copyright" and len(parts) == 2:
                copyright_text = tar.extractfile(m).read().decode("latin-1")
            if len(parts) == 3 and parts[1] == "final":
                mm = re.fullmatch(r"(english|american)-words\.(\d+)", parts[2])
                if mm and int(mm.group(2)) <= MAX_SIZE:
                    scowl_words.update(tar.extractfile(m).read().decode("latin-1").splitlines())
    enable_words = set(enable.decode("ascii").split())

    five = {w for w in scowl_words if FIVE.match(w)}
    vocab = scowl_words | enable_words
    kept = {
        w
        for w in five
        if not (w.endswith("s") and not w.endswith("ss") and any(b in vocab for b in plural_bases(w)))
    }
    deny = set((HERE / "deny.txt").read_text().split())
    answers = kept - deny

    answers_path = WORDS / "src" / "answers.json"
    snapshot_path = WORDS / "tests" / "words.snapshot.json"
    existing = json.loads(answers_path.read_text()) if answers_path.exists() else []
    snapshot = json.loads(snapshot_path.read_text()) if snapshot_path.exists() else {}

    by_id = {e["id"]: e["word"] for e in existing}
    problems = [f"{i}: snapshot {w}, answers {by_id.get(i)}" for i, w in snapshot.items() if by_id.get(i) != w]
    problems += [f"{e['id']}: missing from snapshot" for e in existing if e["id"] not in snapshot]
    if problems:
        sys.exit("snapshot violation:\n" + "\n".join(problems))

    old_words = {e["word"] for e in existing}
    new = sorted(answers - old_words)
    random.Random(SEED).shuffle(new)
    out = list(existing) + [{"id": word_id(len(existing) + i + 1), "word": w} for i, w in enumerate(new)]
    for e in out[len(existing):]:
        snapshot[e["id"]] = e["word"]

    answer_words = {e["word"] for e in out}
    guesses = sorted({w for w in enable_words if FIVE.match(w)} | answer_words)

    (WORDS / "src").mkdir(exist_ok=True)
    snapshot_path.parent.mkdir(exist_ok=True)
    answers_path.write_text(compact(out))
    (WORDS / "src" / "guesses.json").write_text(compact(guesses))
    snapshot_path.write_text(compact(snapshot))
    (WORDS / "public").mkdir(exist_ok=True)
    (WORDS / "public" / "licenses.txt").write_text(
        copyright_text.rstrip("\n")
        + "\n\nENABLE\n\nThe ENABLE master word list, WORD.LST, is herewith formally released into the"
        " Public Domain. Anyone is free to use it or distribute it in any manner they see fit.\n"
        "ENABLE is used here as the source of valid guesses, with thanks to its authors.\n"
        "\nThe word lists in this game were filtered (five-letter words, plurals and a deny list"
        " removed from answers) and reordered.\n"
    )
    print(f"answers {len(out)} guesses {len(guesses)} five {len(five)} plurals {len(five) - len(kept)} denied {len(kept & deny)}")


if __name__ == "__main__":
    main(sys.argv[1:])
