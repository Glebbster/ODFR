"""Check that each site's basis and contribution survive site permutations."""

import argparse
import math
from pathlib import Path
import shutil
import tempfile

from test_user_workflow import run


def site(template, kind):
    """Build a site with no tilt, an axial potential and nonzero input Kmax."""
    rows = template[:31]
    rows[9] = "4 0"
    rows[10] = "0 1"
    rows[13] = "4 3 2 2 2"
    rows[18] = "5 0 5 0 7 0 0 0"  # W
    rows[19] = "2.0078125 0 2.0078125 0 2.001953125 0"  # g
    rows[20] = "5.84 0 5.84 0 32.79 0"  # A
    rows[22] = "4e6 0 4e6 0 4e8 0"  # D
    rows[21] = rows[23] = rows[27] = "0 0 0 0 0 0"
    rows[26] = "0.3 0 0 0 0 0"
    if kind == "w":
        rows[18] = template[18]
    elif kind == "a":
        rows[20] = template[20]
    elif kind in ("g", "gd"):
        # Keep mean g identical; tchange shifts each site relative to site 1.
        rows[19] = "2.009765625 0 2.005859375 0 2.001953125 0"
        if kind == "gd":
            rows[22] = "4e6 0 5e7 0 4e8 0"
    elif kind == "linked":
        rows[18] = "5 0 5 14 7 0 0 0"
        rows[19] = "2.0078125 0 2.0078125 14 2.001953125 0"
        rows[20] = "5.84 0 5.84 15 5.84 15"
        rows[22] = "4e6 0 4e6 15 4e6 15"
    elif kind == "child":
        # Deliberately conflicting input; inherit tensors from the parent.
        rows[8] = "1 1"
        rows.append("4 0 2 0 0")
    elif kind != "ax":
        raise ValueError(kind)
    return rows[7:]


def check(root, inputs, command):
    template = (inputs / "ODFR4.par").read_text(encoding="ascii").splitlines()
    shutil.copyfile(inputs / "smoke.esr", root / "exp.esr")
    odf = "0\n0 0 32\n" + "Site\n0 -1\nFlag\n1 0\n" * 2
    (root / "odf.par").write_text(odf, encoding="ascii")
    jobs = [
        ("ax",), ("gd",), ("g",), ("w",), ("a",),
        ("gd", "ax"), ("ax", "gd"),  # The last site must not determine Kmax.
        ("gd", "g"),  # Both Kmax=2, only the first needs the extra K band.
        ("linked", "w"), ("a", "child"),
    ]
    nam = []
    for job, kinds in enumerate(jobs, 1):
        rows = template[:7]
        rows[1] = f"0 {len(kinds)}"
        rows[4] = "57 1 0"
        for index, kind in enumerate(kinds):
            if index:
                rows.append("1" if kind == "child" else "0")
            rows.extend(site(template, kind))
        (root / f"p{job}.par").write_text("\n".join(rows) + "\n", encoding="ascii")
        nam.extend([str(job), f"odf.par,out{job}.odf,1",
                    f"p{job}.par,r{job}.par,exp.esr,o{job}.dat,2"])
    (root / "namODFR.nam").write_text("\n".join(nam + ["end"]) + "\n", encoding="ascii")
    run(root, command, jobs=len(jobs))

    isolated = {}
    for job, kinds in enumerate(jobs, 1):
        par = (root / f"r{job}.par").read_text(encoding="ascii").splitlines()
        # keyODF=-1 disables the distribution. No 0/0 penalty is defined.
        odf = (root / f"out{job}.odf").read_text(encoding="ascii").splitlines()
        penalties = [float(line.split()[-1]) for line in odf if "ODF with neg.part" in line]
        if penalties != [0.0] * len(kinds):
            raise AssertionError(f"{kinds}: invalid disabled ODF penalty {penalties}")
        # The experiment extends beyond the 512 model points.
        dat = (root / f"o{job}.dat").read_text(encoding="ascii").splitlines()[5:517]
        for index, kind in enumerate(kinds):
            kmax = int(par[13 + 25 * index].split()[2])
            expected = 0 if kind in ("ax", "linked") else 2
            if kmax != expected:
                raise AssertionError(f"{kinds}, {kind}: Kmax={kmax}, expected {expected}")
            column = 3 if len(kinds) == 1 else 4 + index
            trace = [float(line.split()[column]) for line in dat]
            if len(trace) != 512 or not all(map(math.isfinite, trace)) or not any(trace):
                raise AssertionError(f"{kinds}, {kind}: invalid contribution")
            if len(kinds) == 1:
                isolated[kind] = trace
            elif kind in isolated:
                for i, (x, y) in enumerate(zip(trace, isolated[kind]), 1):
                    if not math.isclose(x, y, rel_tol=3e-5, abs_tol=1e-10):
                        raise AssertionError(f"{kinds}, {kind}, row {i}: {x} != {y}")


def prepare_single_site(root, inputs):
    root.mkdir()
    template = (inputs / "ODFR4.par").read_text(encoding="ascii").splitlines()
    shutil.copyfile(inputs / "smoke.esr", root / "exp.esr")
    (root / "odf.par").write_text("0\n0 0 32\nSite\n0 -1\nFlag\n1 0\n", encoding="ascii")
    return template


def check_shared(root, inputs, command):
    template = prepare_single_site(root, inputs)
    nam = ["1", "odf.par,out.odf,4"]
    # The second PAR inherits rhombic g despite its local placeholder.
    # The third uses its own axial g. In direct mode the fourth's unequal
    # components are not tied by XPACK, even with flag 14.
    for i, kind in enumerate(("g", "ax", "ax", "ax")):
        rows = template[:7] + site(template, kind)
        rows[0], rows[1], rows[4] = "2 1 2", "0 1", "57 1 0"
        if i >= 2:
            gy = "2.0078125" if i == 2 else "2.005859375"
            rows[19] = f"2.0078125 10 {gy} 14 2.001953125 10"
        (root / f"p{i}.par").write_text("\n".join(rows) + "\n", encoding="ascii")
        nam.append(f"p{i}.par,r{i}.par,exp.esr,o{i}.dat,2")
    (root / "namODFR.nam").write_text("\n".join(nam + ["end"]) + "\n", encoding="ascii")
    run(root, command)
    for i, expected in enumerate((2, 2, 0, 2)):
        rows = (root / f"r{i}.par").read_text(encoding="ascii").splitlines()
        if int(rows[13].split()[2]) != expected:
            raise AssertionError(f"PAR {i}: expected Kmax={expected}, got {rows[13]}")


def check_fit(root, inputs, command):
    """Check Kmax chosen before NL2SNO, independent of where the fit stops."""
    template = prepare_single_site(root, inputs)
    # (gxx, gyy) flags for both spectra, keyiparm(2), expected Kmax.
    # Shared 4 follows X. Local 14/15 do not enforce the same link on all
    # spectra, and flag 6 makes X independent in subsequent spectra.
    cases = [
        ((1, 4), (0, 0), 1, (0, 0)),
        ((1, 14), (0, 0), 1, (2, 2)),
        ((1, 15), (0, 0), 1, (2, 2)),
        ((6, 4), (0, 0), 1, (0, 2)),
        ((0, 0), (11, 14), 1, (0, 2)),
        ((0, 0), (11, 15), 1, (0, 2)),
        ((1, 4), (11, 14), 0, (0, 2)),  # inherit the original Kmax
    ]
    nam = []
    for job, (first, second, key, _) in enumerate(cases, 1):
        nam.extend([str(job), f"odf.par,out{job}.odf,2"])
        for i, (x, y) in enumerate((first, second)):
            rows = template[:7] + site(template, "ax")
            rows[0] = f"3 {key if i else 1} 2"
            rows[1], rows[4] = f"{int(x != 0)} 1", "57 1 0"
            rows[6] = "0.1 0.1 1e-6"
            rows[9] = "1 0"
            z = 15 if y == 15 else 0
            rows[19] = f"2.0078125 {x} 2.0078125 {y} 2.0078125 {z}"
            name = f"{job}-{i}"
            (root / f"p{name}.par").write_text("\n".join(rows) + "\n", encoding="ascii")
            nam.append(f"p{name}.par,r{name}.par,exp.esr,o{name}.dat,2")
    (root / "namODFR.nam").write_text("\n".join(nam + ["end"]) + "\n", encoding="ascii")
    run(root, command, jobs=len(cases))

    failures = []
    for job, (first, second, _, expected) in enumerate(cases, 1):
        for i, limit in enumerate(expected):
            rows = (root / f"r{job}-{i}.par").read_text(encoding="ascii").splitlines()
            kmax = int(rows[13].split()[2])
            if kmax != limit:
                failures.append(
                    f"fit {first}/{second}, PAR {i + 1}: Kmax={kmax}, expected {limit}"
                )
    if failures:
        raise AssertionError("\n".join(failures))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inputs", type=Path)
    parser.add_argument("run_root", type=Path)
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    if not args.command:
        parser.error("expected an executable or MPI launch command")
    args.run_root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="axial-", dir=args.run_root) as tmp:
        check(Path(tmp), args.inputs, args.command)
        check_shared(Path(tmp) / "shared", args.inputs, args.command)
        check_fit(Path(tmp) / "fit", args.inputs, args.command)


if __name__ == "__main__":
    main()
