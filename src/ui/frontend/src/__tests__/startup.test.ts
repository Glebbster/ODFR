import { expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../hooks/useWorkspaceActions';

it('starts in English and light mode before saved settings load', () => {
  expect(DEFAULT_CONFIG).toMatchObject({ language: 'en', theme: 'light' });
});
