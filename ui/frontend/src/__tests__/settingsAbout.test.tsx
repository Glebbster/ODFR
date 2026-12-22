import { describe, expect, it } from 'vitest';
import { formatBuildDiagnostics } from '../components/Settings';
import type { BuildInfo } from '../api';

describe('Settings About build diagnostics', () => {
  it('formats version, commit, and binary SHA-256 checksums cleanly', () => {
    const info: BuildInfo = {
      version: '0.5.0',
      commit: '63c4817',
      buildDate: '2026-12-07T08:40:00Z',
      goVersion: 'go1.26.0',
      app: { path: 'C:\\app\\ODFR5-UI.exe', exists: true, sha256: 'AAAA1111BBBB2222', size: 1234 },
      serial: { path: 'C:\\app\\ODFR5_serial.exe', exists: true, sha256: 'B8EFB499FD4837E6', size: 5678 },
      mpi: { path: '', exists: false, error: 'not found' },
    };
    const text = formatBuildDiagnostics(info);
    expect(text).toContain('ODFR5-UI v0.5.0 (63c4817)');
    expect(text).toContain('BuildDate: 2026-12-07T08:40:00Z');
    expect(text).toContain('ODFR5-UI.exe [SHA-256: AAAA1111BBBB2222]');
    expect(text).toContain('ODFR5_serial: C:\\app\\ODFR5_serial.exe [SHA-256: B8EFB499FD4837E6]');
    expect(text).toContain('ODFR5_mpi: not found [SHA-256: —]');
  });
});
