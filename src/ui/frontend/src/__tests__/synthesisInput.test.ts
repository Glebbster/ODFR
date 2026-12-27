import { expect, it } from 'vitest';
import { synthesisSinglet } from '../synthesisDraft';
import { synthesisInput } from '../synthesisInput';

it('imports inherited grid and tensor fields while keeping this spectrum’s local values', () => {
  const first = synthesisSinglet(34);
  first.sites[0].g[0].value = 2.009;
  const local = synthesisSinglet(9.4);
  local.sites[0].shift.value = 4;
  const model = synthesisInput(local, first, { b0: true, 'sites.0.g.0.value': true, 'sites.0.basis': true })!;
  expect(model.b0).toBe(first.b0);
  expect(model.sites[0].g[0].value).toBe(2.009);
  expect(model.sites[0].shift.value).toBe(4);
  expect(local.b0).not.toBe(first.b0);
  expect(local.sites[0].g[0].value).toBe(2.006);
  expect(model.sites[0].basis).not.toBe(first.sites[0].basis);
});
