import { describe, expect, it } from 'vitest';
import { texts } from '../i18n';
import { compareStrings } from '../i18n/compareStrings';
import { esrPrepStrings } from '../i18n/esrPrepStrings';
import { modelingStrings } from '../i18n/modelingStrings';
import { namBuilderStrings } from '../i18n/namBuilderStrings';
import { parameterSliderStrings } from '../i18n/parameterSliderStrings';
import { uiStrings } from '../i18n/uiStrings';
import { workspacePrepStrings } from '../i18n/workspacePrepStrings';

const FORBIDDEN_RU = /\b(прогон\p{L}*|синтез\p{L}*|автопересч[её]т\p{L}*|базлайн\p{L}*|кроп\p{L}*|слайдер\p{L}*|фиттинг\p{L}*)\b/iu;

describe('v5 i18n parity and terminology', () => {
  const modules = [
    ['texts', texts],
    ['compareStrings', compareStrings],
    ['esrPrepStrings', esrPrepStrings],
    ['modelingStrings', modelingStrings],
    ['namBuilderStrings', namBuilderStrings],
    ['parameterSliderStrings', parameterSliderStrings],
    ['uiStrings', uiStrings],
    ['workspacePrepStrings', workspacePrepStrings],
  ] as const;

  for (const [name, bundle] of modules) {
    it(`${name}: ru and en have identical non-empty keys`, () => {
      const enKeys = Object.keys(bundle.en).sort();
      const ruKeys = Object.keys(bundle.ru).sort();
      expect(ruKeys).toEqual(enKeys);
      for (const key of enKeys) {
        expect((bundle.en as Record<string, string>)[key].trim().length).toBeGreaterThan(0);
        expect((bundle.ru as Record<string, string>)[key].trim().length).toBeGreaterThan(0);
      }
    });

    it(`${name}: ru uses clean EPR terminology without forbidden words`, () => {
      for (const [key, value] of Object.entries(bundle.ru)) {
        expect(value, `${name}.ru.${key}`).not.toMatch(FORBIDDEN_RU);
      }
    });
  }
});
