export const odfWorkspaceStrings = {
  en: {
    odfIsotropic: 'Isotropic', odfIsoBadge: 'Iso', odfType0: '0 — Isotropic',
    odfType1: '1 — Local potential (.par)', odfType2: '2 — Axial / general ODF',
    odfType3: '3 — Orthorhombic ODF', odfIsotropicHint: 'This spectrum uses an isotropic distribution.',
    odfPotentialInParHint: 'Local potential coefficients (c20, c22, c40, c42, c44, dlam), IPT, IPDF, and angles are edited in the .par file on the Modeling tab, as in ODFR5.',
    odfOpenPotentialInPar: 'Open local potential in .par',
    odfShowFile: 'ODF.par settings', odfPotential: 'Local potential', odfAccept: 'Use final ODF as input',
    odfRawCurrent: 'Current values', odfRawDisk: 'On disk', odfNoFile: 'No ODF file is available.',
    odfLossWarning: 'This ODF type would discard nonzero or varied odd-order coefficients. Restore the original type or preserve them in a separate ODF file.',
  },
  ru: {
    odfIsotropic: 'Изотропная', odfIsoBadge: 'Изо', odfType0: '0 — Изотропная',
    odfType1: '1 — Локальный потенциал (.par)', odfType2: '2 — Аксиальная / общая ODF',
    odfType3: '3 — Орторомбическая ODF', odfIsotropicHint: 'Для этого спектра используется изотропное распределение.',
    odfPotentialInParHint: 'Коэффициенты локального потенциала (c20, c22, c40, c42, c44, dlam), IPT, IPDF и углы задаются в файле .par на вкладке «Моделирование», как в ODFR5.',
    odfOpenPotentialInPar: 'Открыть локальный потенциал в .par',
    odfShowFile: 'Настройки ODF.par', odfPotential: 'Локальный потенциал', odfAccept: 'Принять финал ODF как старт',
    odfRawCurrent: 'Текущие значения', odfRawDisk: 'На диске', odfNoFile: 'Файл ODF недоступен.',
    odfLossWarning: 'Этот тип ODF удалит ненулевые или варьируемые нечётные коэффициенты. Верните исходный тип или сохраните их в отдельном файле ODF.',
  },
} as const;
