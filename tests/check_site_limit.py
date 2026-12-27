"""Check the per-PAR site limit, site contributions and totals in ODFR output."""

import argparse
import math
from pathlib import Path
import tempfile

from test_user_workflow import prepare, run


def prepare_sites(case_dir, inputs, jobs):
    # A job contains one or more spectra. Each spectrum lists its site IDs.
    prepare(case_dir, inputs, [[0] * len(job) for job in jobs], orientations=3)
    odf = case_dir / "odf.par"
    # Four identical isotropic ODFs, with a small integration grid.
    odf_block = "ODF\n0 0\nAn0 Fl\n1 0\n"
    odf.write_text("0\n0 0 64\n" + odf_block * 4, encoding="ascii")
    for job, spectra in enumerate(jobs, 1):
        for index, sites in enumerate(spectra):
            path = case_dir / f"p{job}-{index}.par"
            template = path.read_text(encoding="ascii").splitlines()
            par = template[:7]
            par[1] = f"0,{len(sites)}"
            for position, site in enumerate(sites):
                if position:
                    par.append("0")  # Independent site, no extra HFI.
                block = template[7:31]
                block[9] = f"0,0,0,0,{1.0 - 0.2 * site},0"  # Content.
                block[10] = f"{1.5 + site},0,0.6,0,0,0,0,0"  # Gaussian width.
                block[12] = "2.0087,0,2.006,0,2.0023,0"
                par.extend(block)
            path.write_text("\n".join(par) + "\n", encoding="ascii")


def model(case_dir, job, index, count):
    par = case_dir / f"r{job}-{index}.par"
    if int(par.read_text(encoding="ascii").splitlines()[1].split()[1]) != count:
        raise AssertionError(f"{par.name}: expected {count} sites")
    dat = case_dir / f"o{job}-{index}.dat"
    # Direct calculation with no libration. A single site has no extra column.
    # The 700-point experiment has 188 trailing rows with empty model fields.
    lines = [line for line in dat.read_text(encoding="ascii").splitlines()[5:] if "," not in line]
    if len(lines) != 512:
        raise AssertionError(f"{dat.name}: expected 512 model rows, got {len(lines)}")
    rows = []
    for line_no, line in enumerate(lines, 6):
        row = tuple(float(x.replace("D", "E")) for x in line.split()[3:])
        if len(row) != (1 if count == 1 else count + 1) or not all(map(math.isfinite, row)):
            raise AssertionError(f"{dat.name}:{line_no}: invalid model columns {row}")
        rows.append(row)
    return rows


def check_valid(case_dir, inputs, command):
    # Four one-site jobs provide references for the following mixtures.
    jobs = [[[i]] for i in range(4)]
    jobs.extend([[range(2)], [range(3)], [range(4)], [range(4), range(4)]])
    prepare_sites(case_dir, inputs, jobs)
    run(case_dir, command, jobs=len(jobs))
    references = [model(case_dir, job, 0, 1) for job in range(1, 5)]
    if len({tuple(ref) for ref in references}) != 4 or any(
            not any(row[0] for row in ref) for ref in references):
        raise AssertionError("Expected distinct nonzero one-site spectra")
    for job, spectra in enumerate(jobs[4:], 5):
        for index, sites in enumerate(spectra):
            for point, (total, *parts) in enumerate(model(case_dir, job, index, len(sites))):
                expected = [references[site][point][0] for site in sites]
                if not all(math.isclose(x, y, rel_tol=3e-5, abs_tol=1e-10)
                           for x, y in zip(parts, expected)):
                    raise AssertionError(f"o{job}-{index}.dat row {point + 1}: {parts} != {expected}")
                # DAT rounds each value to G14.5. Scale by absolute contributions
                # so the tolerance also works near cancellation of signed sites.
                if abs(total - sum(parts)) > 1.1e-4 * sum(map(abs, parts)) + 1e-12:
                    raise AssertionError(f"o{job}-{index}.dat row {point + 1}: {total} != sum({parts})")


def check_rejected(case_dir, command, message):
    # A PAR error skips the entire job, including earlier spectra in that job.
    run(case_dir, command, jobs=0)
    history = (case_dir / "history").read_text(encoding="ascii")
    if message not in history or any(case_dir.glob("*.dat")):
        raise AssertionError(f"{case_dir.name}: expected {message!r} and no DAT\n{history}")


def check_recovery(case_dir, inputs, command):
    prepare_sites(case_dir, inputs, [[range(2), range(5)], [range(4)]])
    run(case_dir, command, jobs=1)
    history = (case_dir / "history").read_text(encoding="ascii")
    if ("exceeds MXSITE" not in history or "p2-0.par" not in history
            or (case_dir / "fort.2").exists() or any(case_dir.glob("o1-*.dat"))):
        raise AssertionError(f"Bad PAR disrupted batch reporting: {history}")
    model(case_dir, 2, 0, 4)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inputs", type=Path)
    parser.add_argument("run_root", type=Path)
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    if not args.command:
        parser.error("expected an executable or MPI launch command")
    args.run_root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="sites-", dir=args.run_root) as tmp:
        root = Path(tmp)
        check_valid(root / "valid", args.inputs, args.command)
        check_recovery(root / "recovery", args.inputs, args.command)
        ratio = root / "ratio"
        prepare_sites(ratio, args.inputs, [[range(4)]])
        par = ratio / "p1-0.par"
        lines = par.read_text(encoding="ascii").splitlines()
        lines[16] = "0 0 0 0 1 95"  # No fifth site for the ratio.
        par.write_text("\n".join(lines) + "\n", encoding="ascii")
        check_rejected(ratio, args.command, "Invalid ratio site")
        for case, spectra, message in (
            ("first", [range(5)], "exceeds MXSITE"),
            ("later", [range(4), range(5)], "exceeds MXSITE"),
            ("empty", [[]], "Invalid number of sites"),
        ):
            prepare_sites(root / case, args.inputs, [spectra])
            check_rejected(root / case, args.command, message)

        # Site 2 cannot inherit from itself, a later site or a missing site.
        for index in (2, 3, 5):
            parent = root / f"parent-{index}"
            prepare_sites(parent, args.inputs, [[range(3)]])
            par = parent / "p1-0.par"
            lines = par.read_text(encoding="ascii").splitlines()
            lines[31] = str(index)
            par.write_text("\n".join(lines) + "\n", encoding="ascii")
            check_rejected(parent, args.command, "Invalid parent site")


if __name__ == "__main__":
    main()
