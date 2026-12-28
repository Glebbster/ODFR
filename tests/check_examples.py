"""Verify the shipped ODFR examples without modifying any user data."""
import csv
import hashlib
import json
import math
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def validate(folder):
    task = (folder / "namODFR.nam").read_text().splitlines()
    lines = list(csv.reader(task[1:16], skipinitialspace=True, quotechar="'"))
    assert task[0].strip() == "1" and int(lines[0][2]) == 14
    assert (folder / lines[0][0]).is_file() and (folder / lines[0][1]).stat().st_size
    losses = [[], []]
    totals = []
    for i, (par, output, esr, dat, kind) in enumerate(lines[1:], 1):
        angle = Path(par).stem
        assert re.fullmatch(r"\d{3}", angle) and kind == "2"
        assert angle == Path(esr).stem == Path(dat).stem == Path(output).stem
        assert (folder / esr).is_file()
        for name in (par, output):
            raw = (folder / name).read_bytes()
            assert b"***" not in raw and int(raw.splitlines()[1].split()[1]) == 2
            if i == 1:
                assert int(raw.split()[0]) == 2
        data = (folder / dat).read_text().splitlines()
        assert [x.strip() for x in data[0].split(",")] == ["ODFR5", esr, par, lines[0][0]]
        assert data[1].strip() == "Forward calculation (no fit)"
        assert re.search(r"Spectrum=\s*%d\s+NPTS=\s*1024\b" % i, data[3])
        totals.append([float(x) for x in re.findall(r"SSE_(?:W|UNW)=\s*(\S+)", data[2])])
        for column, key in enumerate(("W", "UNW")):
            value = float(re.search(r"SSE_" + key + r"_SP=\s*(\S+)", data[3])[1])
            assert math.isfinite(value) and value > 0
            losses[column].append(value)
        assert len(data[5:]) == 1024
        for line in data[5:]:
            field, total, first, second = map(float, line.split()[-4:])
            assert all(map(math.isfinite, (field, total, first, second)))
            # The DAT writer rounds each signal independently to five significant digits.
            assert abs(first + second - total) <= 1.1e-4 * (abs(first) + abs(second))
    assert len(set(tuple(x) for x in totals)) == 1
    for parts, total in zip(losses, totals[0], strict=True):
        assert math.isclose(sum(parts), total, rel_tol=1e-6)
    print(folder.name, "SSE_W, SSE_UNW", totals[0], flush=True)


def check(root, solver=None):
    legacy = root / "Legacy"
    entries = json.loads((legacy / "manifest.json").read_text())["files"]
    assert len(entries) == 456
    for item in entries:
        assert digest(legacy / item["path"]) == item["sha256"], item["path"]
    study = root / "Studies/GO-Membranes-Orientational-Order"
    for name in ("LC-FL", "LC-PR", "ISO-FL", "ISO-PR"):
        case = study / name
        validate(case)
        if solver:
            with tempfile.TemporaryDirectory() as work:
                copy = Path(work) / name
                shutil.copytree(case, copy, ignore=shutil.ignore_patterns("results"))
                (copy / "results").mkdir()
                subprocess.run([solver], cwd=copy, check=True, stdout=subprocess.DEVNULL, timeout=300)
                validate(copy)
                for saved in (case / "results").iterdir():
                    assert digest(saved) == digest(copy / "results" / saved.name), saved


if __name__ == "__main__":
    check(Path(__file__).resolve().parents[1] / "examples",
          Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else None)
