import type { Language } from './api';

export type TooltipEntry = {
  title: string;
  formula?: string;
  body: string;
  note?: string;
};

export type MetricTooltipKey = 'loss' | 'lossWeighted' | 'deltaLossWeighted';
export type LocalizedTooltip = Record<Language, TooltipEntry>;
export type ParameterTooltipMap = Record<string, LocalizedTooltip>;

export const metricTooltips: Record<MetricTooltipKey, LocalizedTooltip> = {
  loss: {
    en: {
      title: 'Loss (unweighted SSE)',
      formula: 'Loss = Σ (S_exp − S_mod)²',
      body: 'Unweighted sum of squared residuals between the experimental and simulated EPR spectra across all model grid points.',
      note: 'Corresponds to SSE_UNW in ODFR5.',
    },
    ru: {
      title: 'Loss (невзвешенная SSE)',
      formula: 'Loss = Σ (S_exp − S_mod)²',
      body: 'Невзвешенная сумма квадратов разностей экспериментального и модельного спектров ЭПР по всем точкам сетки модели.',
      note: 'Соответствует SSE_UNW в ODFR5.',
    },
  },
  lossWeighted: {
    en: {
      title: 'Loss weighted (objective function)',
      formula: 'Loss weighted = Σ (wᵢ · (S_exp − S_mod))² / norm + P_ODF',
      body: 'Weighted objective minimized by ODFR5 during fitting. Includes point weights wᵢ (from weight / weight.dat for iwflag = 4 or 5), normalization norm (via rmsn), and the ODF negativity penalty P_ODF.',
      note: 'Corresponds to SSE_W in ODFR5.',
    },
    ru: {
      title: 'Loss weighted (целевая функция)',
      formula: 'Loss weighted = Σ (wᵢ · (S_exp − S_mod))² / norm + P_ODF',
      body: 'Взвешенная целевая функция, минимизируемая ODFR5 при подборе. Учитывает точечные веса wᵢ (из weight / weight.dat при iwflag = 4 или 5), нормировку norm (через rmsn) и штраф P_ODF за отрицательность ODF.',
      note: 'Соответствует SSE_W в ODFR5.',
    },
  },
  deltaLossWeighted: {
    en: {
      title: 'ΔLoss weighted (fit change)',
      formula: 'ΔLoss weighted = Loss_w(Final) − Loss_w(Start)',
      body: 'Change in the weighted objective from Start to Final. Negative values mean the fit improved.',
      note: 'Difference of SSE_W between Final and Start.',
    },
    ru: {
      title: 'ΔLoss weighted (изменение при подборе)',
      formula: 'ΔLoss weighted = Loss_w(Final) − Loss_w(Start)',
      body: 'Изменение взвешенной целевой функции от начального приближения к финальному спектру. Отрицательные значения означают улучшение подгонки.',
      note: 'Разность SSE_W между Финалом и Началом.',
    },
  },
};

export const parameterTooltips: ParameterTooltipMap = {
  // --- Count strip ---
  fileNprm: {
    ru: {
      title: 'Переменных в файле (fileNprm)',
      body: 'Число варьируемых параметров в текущем .par (флаги 1, 2, 11, 12 с учётом широковещательных флагов 6/7/8).',
      note: 'Автоматически пересчитывается при сохранении .par.',
    },
    en: {
      title: 'Varying parameters in file (fileNprm)',
      body: 'Number of free parameters in the current .par file (flags 1, 2, 11, 12 accounting for broadcast flags 6/7/8).',
      note: 'Automatically updated on save.',
    },
  },
  varyingOdf: {
    ru: {
      title: 'Варьируемые параметры ODF (nprm4)',
      body: 'Количество свободных коэффициентов разложения функции распределения ориентаций (ODF), участвующих в оптимизации.',
      note: 'Активно при ODFtype ≥ 2 и ODFcontrol < 2.',
    },
    en: {
      title: 'Varying ODF parameters (nprm4)',
      body: 'Number of free Orientation Distribution Function (ODF) expansion coefficients included in optimization.',
      note: 'Active when ODFtype ≥ 2 and ODFcontrol < 2.',
    },
  },
  jvar: {
    ru: {
      title: 'Всего переменных оптимизатора (JVAR)',
      formula: 'JVAR = nprm1 + nprm2 + nprm4',
      body: 'Общая размерность вектора xfit, передаваемого в оптимизатор NL2SOL или MINPACK по всем спектрам и ODF задания.',
    },
    en: {
      title: 'Total optimizer variables (JVAR)',
      formula: 'JVAR = nprm1 + nprm2 + nprm4',
      body: 'Total length of the xfit parameter vector optimized by NL2SOL or MINPACK across all spectra and ODF coefficients.',
    },
  },

  // --- Mode & field header ---
  kcontrol: {
    ru: {
      title: 'Kcontrol — режим работы решателя',
      formula: '0 = MINPACK · 2 = расчёт · 3 = NL2SOL',
      body: 'Определяет алгоритм ODFR5: 0 — подбор Левенберга–Марквардта (MINPACK), 2 — разовый расчёт спектра без подгонки, 3 — подбор NL2SOL.',
      note: 'Значение 1 зарезервировано для штатной остановки через temp 1.par.',
    },
    en: {
      title: 'Kcontrol — solver execution mode',
      formula: '0 = MINPACK · 2 = single calc · 3 = NL2SOL',
      body: 'Selects the ODFR5 mode: 0 = Levenberg–Marquardt fit (MINPACK), 2 = single spectrum simulation, 3 = NL2SOL nonlinear least-squares fit.',
      note: 'Value 1 is reserved as the soft-stop signal in temp 1.par.',
    },
  },
  b0: {
    ru: {
      title: 'B0 — центральное магнитное поле',
      formula: 'H ∈ [B0 + Fieldi, B0 + Fieldf] (Гс)',
      body: 'Опорное (центральное) магнитное поле расчётной сетки в гауссах (например, ~3350 Гс).',
    },
    en: {
      title: 'B0 — center magnetic field',
      formula: 'H ∈ [B0 + Fieldi, B0 + Fieldf] (G)',
      body: 'Reference center magnetic field of the calculation grid in Gauss (e.g. ~3350 G).',
    },
  },
  fieldI: {
    ru: {
      title: 'Fieldi — левая граница развёртки',
      formula: 'H_start = B0 + Fieldi (Гс)',
      body: 'Смещение начала расчётной сетки поля относительно B0 в гауссах (обычно отрицательное число, например −50 Гс).',
    },
    en: {
      title: 'Fieldi — sweep start offset',
      formula: 'H_start = B0 + Fieldi (G)',
      body: 'Start of the simulated magnetic-field window relative to B0 in Gauss (typically negative, e.g. −50 G).',
    },
  },
  fieldF: {
    ru: {
      title: 'Fieldf — правая граница развёртки',
      formula: 'H_end = B0 + Fieldf (Гс)',
      body: 'Смещение конца расчётной сетки поля относительно B0 в гауссах (обычно положительное число, например +50 Гс).',
    },
    en: {
      title: 'Fieldf — sweep end offset',
      formula: 'H_end = B0 + Fieldf (G)',
      body: 'End of the simulated magnetic-field window relative to B0 in Gauss (typically positive, e.g. +50 G).',
    },
  },
  nfld: {
    ru: {
      title: 'NFLD — число точек расчётного спектра',
      formula: 'ΔH = (Fieldf − Fieldi) / (NFLD − 1)',
      body: 'Количество равноотстоящих точек магнитного поля, в которых рассчитывается модельный спектр.',
      note: 'При использовании файла weight число строк в нём должно равняться сумме NFLD по всем спектрам задания.',
    },
    en: {
      title: 'NFLD — number of simulated field points',
      formula: 'ΔH = (Fieldf − Fieldi) / (NFLD − 1)',
      body: 'Number of uniformly spaced magnetic-field grid points computed for the simulated spectrum.',
      note: 'When using a weight file, its total entry count must equal the sum of NFLD across all spectra in the job.',
    },
  },
  iwflag: {
    ru: {
      title: 'IWflag — режим взвешивания невязки',
      formula: '0 = без весов · 1–3 = /RMSN · 4 = weight · 5 = weight/RMSN',
      body: 'Задаёт способ взвешивания целевой функции: 0 — единичные веса; 1–3 — деление невязки на уровень шума RMSN; 4 — поточечные веса из файла weight / weight.dat; 5 — веса из файла и деление на RMSN.',
      note: 'Берётся из первого .par файла задания.',
    },
    en: {
      title: 'IWflag — residual weighting mode',
      formula: '0 = unweighted · 1–3 = /RMSN · 4 = weight · 5 = weight/RMSN',
      body: 'Controls objective weighting: 0 = unit weights; 1–3 = divide residuals by RMSN noise; 4 = point weights from weight / weight.dat; 5 = point weights plus division by RMSN.',
      note: 'Read from the first .par file in the job.',
    },
  },
  shiftExp: {
    ru: {
      title: 'ShiftExp — сдвиг экспериментального поля',
      formula: 'H_exp′ = H_exp − ShiftExp (Гс)',
      body: 'Постоянный сдвиг в гауссах, вычитаемый из поля экспериментального .esr файла при чтении (калибровка поля).',
    },
    en: {
      title: 'ShiftExp — experimental field shift',
      formula: 'H_exp′ = H_exp − ShiftExp (G)',
      body: 'Constant offset in Gauss subtracted from the experimental .esr magnetic-field axis on read (field calibration).',
    },
  },
  naver: {
    ru: {
      title: 'Naver — окно аппроксимации эксперимента',
      body: 'Для каждой точки сетки модели ODFR строит локальную линейную аппроксимацию по 2 × Naver соседним точкам экспериментального спектра. При Naver = 1 это линейная интерполяция.',
      note: 'Задаётся в первом .par файле задания.',
    },
    en: {
      title: 'Naver — local fitting window',
      body: 'For each model grid point, ODFR fits a line to the 2 × Naver neighboring experimental points. Naver = 1 gives linear interpolation.',
      note: 'Read from the first .par file in the job.',
    },
  },
  keySpExp: {
    ru: {
      title: 'KeySpExp — множитель амплитуды экспериментального спектра',
      formula: 'S_exp′ = KeySpExp · S_exp',
      body: 'ODFR умножает интенсивность из .esr на этот коэффициент. 0 обнуляет кривую, 1 сохраняет её, −1 меняет знак.',
    },
    en: {
      title: 'KeySpExp — experimental amplitude factor',
      formula: 'S_exp′ = KeySpExp · S_exp',
      body: 'ODFR multiplies the intensities from the .esr file by this factor. 0 zeros the curve, 1 preserves it, and −1 reverses its sign.',
    },
  },
  keySpCalc: {
    ru: {
      title: 'KeySpCalc — множитель амплитуды модельного спектра',
      formula: 'S_mod′ = KeySpCalc · S_mod',
      body: 'ODFR умножает интенсивность первой производной каждой компоненты модели на этот коэффициент. 0 обнуляет модель, 1 сохраняет знак и масштаб, −1 меняет знак.',
    },
    en: {
      title: 'KeySpCalc — modeled amplitude factor',
      formula: 'S_mod′ = KeySpCalc · S_mod',
      body: 'ODFR multiplies the first derivative of each model component by this factor. 0 zeros the model, 1 preserves its sign and scale, and −1 reverses its sign.',
    },
  },
  rmsn: {
    ru: {
      title: 'RMSN — среднеквадратичный шум спектра',
      formula: 'rᵢ = wᵢ · (S_exp − S_mod) / RMSN',
      body: 'Оценка уровня шума экспериментального спектра для нормировки невязки при IWflag = 1–3 или 5 (чтобы сумма квадратов приближала χ²).',
      note: 'Если RMSN ≤ 0, ODFR5 автоматически подставляет 1.0.',
    },
    en: {
      title: 'RMSN — experimental RMS noise level',
      formula: 'rᵢ = wᵢ · (S_exp − S_mod) / RMSN',
      body: 'Estimated experimental noise used to normalize residuals when IWflag is 1–3 or 5 so squared residuals approximate χ².',
      note: 'If RMSN ≤ 0, ODFR5 defaults it to 1.0.',
    },
  },
  keyIparm: {
    ru: {
      title: 'KeyIparm — наследование параметров из 1-го PAR',
      formula: '0 = наследовать из PAR #1 · 1 = собственные',
      body: 'Для спектров #2 и далее: при 0 общие целочисленные параметры и число сайтов берутся из первого .par файла; при 1 используются значения данного файла.',
    },
    en: {
      title: 'KeyIparm — parameter inheritance from PAR #1',
      formula: '0 = inherit from PAR #1 · 1 = use own values',
      body: 'For spectrum #2 onward: 0 inherits common settings and site count from the first .par file; 1 reads this file’s own settings.',
    },
  },
  keyCov: {
    ru: {
      title: 'KeyCov — расчёт ковариационной матрицы (NL2SOL)',
      formula: '0 = выкл · 1–3 = режимы IV(COVREQ)',
      body: 'Управляет оценкой ковариационной матрицы и стандартных ошибок параметров в NL2SOL после завершения подбора.',
      note: 'Задаётся только в первом .par; при значениях > 3 используется режим 2.',
    },
    en: {
      title: 'KeyCov — NL2SOL covariance matrix mode',
      formula: '0 = off · 1–3 = IV(COVREQ) modes',
      body: 'Controls covariance matrix and parameter uncertainty estimation at the end of an NL2SOL fit.',
      note: 'Read from the first .par only; values > 3 fall back to mode 2.',
    },
  },

  // --- Basis & solver ---
  'basis.0': {
    ru: {
      title: 'LEMX — макс. чётный ранг L базиса SLE',
      body: 'Максимальное чётное вращательное квантовое число L в усечённом базисе стохастического уравнения Лиувилля (SLE).',
      note: 'Чем медленнее вращение (меньше D), тем выше нужен LEMX; с потенциалом ODFR требует LEMX ≤ 48.',
    },
    en: {
      title: 'LEMX — max even L in SLE basis',
      body: 'Maximum even rotational quantum number L in the truncated Stochastic Liouville Equation (SLE) basis set.',
      note: 'Slower rotational motion (smaller D) needs larger LEMX; with orienting potential ODFR requires LEMX ≤ 48.',
    },
  },
  'basis.1': {
    ru: {
      title: 'LOMX — макс. нечётный ранг L базиса SLE',
      body: 'Максимальное нечётное квантовое число L в базисе SLE (обычно близко к LEMX − 1 или чуть меньше).',
    },
    en: {
      title: 'LOMX — max odd L in SLE basis',
      body: 'Maximum odd rotational quantum number L in the SLE basis set (typically near LEMX − 1 or smaller).',
    },
  },
  'basis.2': {
    ru: {
      title: 'KMX — макс. проекция K базиса SLE',
      body: 'Максимальное значение молекулярной проекции K в базисе SLE. Задаёт точность описания неосевых (ромбических) тензоров и диффузии.',
    },
    en: {
      title: 'KMX — max K quantum number in SLE basis',
      body: 'Maximum molecular-frame projection K in the SLE basis; controls accuracy for rhombic tensors and anisotropic diffusion.',
    },
  },
  'basis.3': {
    ru: {
      title: 'MMX — макс. лабораторная проекция M',
      body: 'Максимальное квантовое число M (проекция на ось магнитного поля) в базисе SLE. Влияет на сходимость при ненулевых углах наклона и потенциале.',
    },
    en: {
      title: 'MMX — max M quantum number in SLE basis',
      body: 'Maximum laboratory-frame projection M in the SLE basis; governs convergence for tilted frames and orienting potentials.',
    },
  },
  'basis.4': {
    ru: {
      title: 'IPNMX — макс. ядерное квантовое число p_I',
      formula: 'Обычно IPNMX = 2I (например, 2 для ¹⁴N)',
      body: 'Максимальная разность проекций ядерного спина в базисе SLE. При 2I = 0 равно 0; при 2I > 0 обычно равно 2I.',
    },
    en: {
      title: 'IPNMX — max nuclear p_I index in SLE basis',
      formula: 'Typically IPNMX = 2I (e.g. 2 for ¹⁴N)',
      body: 'Maximum nuclear-spin coherence index in the SLE basis. Zero when 2I = 0; typically set equal to 2I when 2I > 0.',
    },
  },
  cgtol: {
    ru: {
      title: 'CGtol — точность решателя CSCG / Ланцоша',
      body: 'Критерий сходимости алгоритма сопряжённых градиентов / тридиагонализации при решении СЛАУ Лиувилля (обычно 1e-4 … 1e-6).',
    },
    en: {
      title: 'CGtol — Lanczos / CSCG convergence tolerance',
      body: 'Stopping tolerance for the complex-symmetric conjugate-gradient / Lanczos tridiagonalization solver (typically 1e-4 to 1e-6).',
    },
  },
  nstep: {
    ru: {
      title: 'NSTEP — макс. число шагов Ланцоша / CG',
      body: 'Максимальное число итераций тридиагонализации (например, 500–2000). Недостаточный NSTEP приводит к артефактам и осцилляциям спектра.',
    },
    en: {
      title: 'NSTEP — maximum Lanczos / CG steps',
      body: 'Maximum number of tridiagonalization iterations (typically 500–2000). Too small NSTEP causes spectral ripples or failed convergence.',
    },
  },
  nort: {
    ru: {
      title: 'NORT — число ориентаций усреднения',
      body: 'Число узлов интегрирования по полярному углу директора (MOMD / ODF). NORT = 1 для изотропного раствора или одной ориентации; больше — точнее порошковое/ориентационное усреднение.',
      note: 'Расчёт по ориентациям распараллеливается через MPI.',
    },
    en: {
      title: 'NORT — number of orientational grid points',
      body: 'Number of director-orientation quadrature points (MOMD / ODF). Use 1 for isotropic fast limit; larger values refine powder/oriented averaging.',
      note: 'Orientations are parallelized across MPI ranks.',
    },
  },
  siteType: {
    ru: {
      title: 'IItypeSite — связывание сайта (сайт ≥ 2)',
      formula: '0 = независимый · k > 0 = копия сайта k',
      body: 'При 0 сайт имеет собственные магнитные, диффузионные и базисные параметры. При k > 0 наследует их от сайта #k и отличается только доп. СТС (AddNuclei) и долей.',
    },
    en: {
      title: 'IItypeSite — site parameter linkage (site ≥ 2)',
      formula: '0 = independent · k > 0 = copy from site k',
      body: '0 gives this site independent magnetic, diffusion, and basis parameters. k > 0 inherits them from site #k, differing only by additional hyperfine nuclei and content.',
    },
  },
  xtol: {
    ru: {
      title: 'Xtol — допуск сходимости по параметрам',
      body: 'Относительный порог остановки оптимизатора (NL2SOL / MINPACK) по изменению вектора параметров x.',
    },
    en: {
      title: 'Xtol — parameter-step stopping tolerance',
      body: 'Relative convergence tolerance on parameter vector updates x in NL2SOL / MINPACK.',
    },
  },
  ftol: {
    ru: {
      title: 'Ftol — допуск сходимости по целевой функции',
      body: 'Относительный порог остановки оптимизатора по уменьшению суммы квадратов невязок (Loss weighted).',
    },
    en: {
      title: 'Ftol — objective-function stopping tolerance',
      body: 'Relative convergence tolerance on reductions in the weighted objective (Loss weighted).',
    },
  },
  gtol: {
    ru: {
      title: 'Gtol — шаг якобиана (NL2SOL) / градиент (MINPACK)',
      body: 'В NL2SOL задаёт шаг конечно-разностного якобиана (stepJac = gtol); в MINPACK — порог косинуса градиента для остановки.',
    },
    en: {
      title: 'Gtol — Jacobian step (NL2SOL) / gradient tol (MINPACK)',
      body: 'Sets the finite-difference Jacobian step (stepJac = gtol) in NL2SOL, or the gradient orthogonality stopping tolerance in MINPACK.',
    },
  },

  // --- Spin & Base ---
  spin: {
    ru: {
      title: 'Спин ядра (in2, GammaN)',
      body: 'Параметры основного магнитного ядра, дающего сверхтонкое расщепление (СТС) на данном сайте.',
    },
    en: {
      title: 'Nuclear spin (in2, GammaN)',
      body: 'Parameters of the primary magnetic nucleus producing hyperfine splitting at this site.',
    },
  },
  in2: {
    ru: {
      title: '2I (in2) — удвоенный спин основного ядра',
      formula: '0 → без ядра · 1 → I=1/2 (¹⁵N) · 2 → I=1 (¹⁴N) · 3 → I=3/2',
      body: 'Удвоенное квантовое число ядерного спина (2I). Задаёт число линий сверхтонкой структуры (2I + 1).',
      note: 'Кнопка «Подобрать базис» автоматически выставит IPNMX = 2I и NSTEP.',
    },
    en: {
      title: '2I (in2) — twice the primary nuclear spin',
      formula: '0 → none · 1 → I=1/2 (¹⁵N) · 2 → I=1 (¹⁴N) · 3 → I=3/2',
      body: 'Twice the nuclear spin quantum number (2I), producing 2I + 1 hyperfine lines.',
      note: 'Use the basis fix action to sync IPNMX = 2I and NSTEP automatically.',
    },
  },
  gamman: {
    ru: {
      title: 'GammaN — ядерное гиромагнитное отношение',
      formula: 'zeen = B0 · GammaN / γ_e,   ед.: рад/(с·Гс)',
      body: 'Гиромагнитное отношение ядра для учёта ядерного зеемановского взаимодействия (для ¹⁴N ≈ 1934 рад/(с·Гс); 0 — высокополевое приближение без ядерного зеемана).',
    },
    en: {
      title: 'GammaN — nuclear gyromagnetic ratio',
      formula: 'zeen = B0 · GammaN / γ_e,   unit: rad/(s·G)',
      body: 'Nuclear gyromagnetic ratio for the nuclear Zeeman term (~1934 rad/(s·G) for ¹⁴N; 0 omits nuclear Zeeman splitting).',
    },
  },
  signal: {
    ru: {
      title: 'Сдвиг, фаза и доля сайта',
      body: 'Позиция спектра по полю, примесь дисперсии и весовой вклад данного сайта в суммарный спектр.',
    },
    en: {
      title: 'Shift, phase, and site content',
      body: 'Field offset, dispersion phase admixture, and amplitude weight of this site in the total spectrum.',
    },
  },
  shift: {
    ru: {
      title: 'Shift — сдвиг модельного спектра по полю',
      formula: 'Ед.: Гс',
      body: 'Общий сдвиг расчётного спектра по магнитному полю в гауссах (компенсирует неточность калибровки B0 / резонатора).',
      note: 'В ODFR5 берётся из сайта #1 и одинаков для всех сайтов спектра.',
    },
    en: {
      title: 'Shift — simulated magnetic-field shift',
      formula: 'Unit: G',
      body: 'Global field offset in Gauss applied to the simulated spectrum (compensates minor B0 calibration offsets).',
      note: 'In ODFR5, site #1’s shift is shared across all sites of the spectrum.',
    },
  },
  phase: {
    ru: {
      title: 'Phase — фазовая примесь дисперсии',
      formula: 'Ед.: градусы (0° = чистая абсорбция)',
      body: 'Угол фазового смешивания сигнала поглощения и дисперсии в градусах.',
    },
    en: {
      title: 'Phase — absorption/dispersion phase angle',
      formula: 'Unit: degrees (0° = pure absorption)',
      body: 'Phase mixing angle in degrees between absorption and dispersion components.',
    },
  },
  content: {
    ru: {
      title: 'Content — амплитуда / доля сайта (AmpFac)',
      body: 'Амплитудный множитель вклада данного сайта в суммарный модельный спектр. В многосайтовых задачах определяет относительный вес компонента.',
    },
    en: {
      title: 'Content — site amplitude / weight (AmpFac)',
      body: 'Amplitude scaling factor for this site’s contribution to the total spectrum; governs relative site populations in multi-site models.',
    },
  },
  gauss: {
    ru: {
      title: 'Gauss — неоднородное гауссово уширение',
      formula: 'Ед.: Гс (HWHM)',
      body: 'Параметры ориентационно-зависимой (Gib0, Gib2, GibX) и изотропной свёрточной (Lbg) гауссовой ширины линии.',
    },
    en: {
      title: 'Gauss — inhomogeneous Gaussian broadening',
      formula: 'Unit: G (HWHM)',
      body: 'Orientation-dependent (Gib0, Gib2, GibX) and isotropic convolution (Lbg) Gaussian linewidth parameters.',
    },
  },
  gib0: {
    ru: {
      title: 'Gib0 — изотропное гауссово уширение',
      formula: 'Ед.: Гс (берётся |Gib0|)',
      body: 'Изотропная компонента неоднородного гауссова уширения линии (неразрешённая СТС протонов, неоднородность поля).',
    },
    en: {
      title: 'Gib0 — isotropic Gaussian broadening',
      formula: 'Unit: G (uses |Gib0|)',
      body: 'Isotropic inhomogeneous Gaussian linewidth contribution (unresolved proton superhyperfine splitting, field inhomogeneity).',
    },
  },
  gib2: {
    ru: {
      title: 'Gib2 — угловая добавка гауссова уширения (sin²ψ)',
      formula: 'gib = Gib0 + Gib2 · sin²ψ,  wline = √(gib² + Lbg²) (Гс)',
      body: 'Аксиальная угловая добавка к неоднородному гауссову уширению (при GibX = 0).',
      note: 'Если GibX > 0, ODFR5 автоматически обнуляет Gib2 и переходит на формулу с GibX.',
    },
    en: {
      title: 'Gib2 — angular Gaussian broadening term (sin²ψ)',
      formula: 'gib = Gib0 + Gib2 · sin²ψ,  wline = √(gib² + Lbg²) (G)',
      body: 'Axial orientation-dependent Gaussian linewidth increment (active when GibX = 0).',
      note: 'When GibX > 0, ODFR5 automatically zeroes Gib2 and switches to the GibX formula.',
    },
  },
  gibX: {
    ru: {
      title: 'GibX — поперечное гауссово уширение (ψ = 90°)',
      formula: 'gib = Gib0 + (GibX − Gib0) · sin²ψ,  wline = √(gib² + Lbg²) (Гс)',
      body: 'Неоднородная гауссова ширина при поперечной ориентации (ψ = 90°) до квадратурного сложения с Lbg; при ψ = 0° вклад равен Gib0. При GibX > 0 включается флаг IIFLGGIB = 1.',
      note: 'При GibX > 0 значение Gib2 игнорируется и обнуляется решателем.',
    },
    en: {
      title: 'GibX — perpendicular Gaussian broadening (ψ = 90°)',
      formula: 'gib = Gib0 + (GibX − Gib0) · sin²ψ,  wline = √(gib² + Lbg²) (G)',
      body: 'Inhomogeneous Gaussian broadening at perpendicular orientation (ψ = 90°) before adding Lbg in quadrature; at ψ = 0° the term equals Gib0. Setting GibX > 0 enables IIFLGGIB = 1.',
      note: 'When GibX > 0, Gib2 is zeroed by the solver.',
    },
  },
  lbg: {
    ru: {
      title: 'Lbg — дополнительное гауссово уширение (свёртка)',
      formula: 'Ед.: Гс',
      body: 'Изотропная ширина гауссова ядра пост-свёртки модельного спектра (вклад Фойгта вместе с Lbl).',
    },
    en: {
      title: 'Lbg — post-convolution Gaussian width',
      formula: 'Unit: G',
      body: 'Isotropic Gaussian convolution linewidth applied to the calculated spectrum (forms a Voigt profile together with Lbl).',
    },
  },
  itw: {
    ru: {
      title: 'ITW — система координат тензора ширин W',
      formula: '0 = оси g-тензора · 1 = оси A-тензора · 2 = оси D-тензора',
      body: 'Выбирает молекулярную систему координат, в которой задан анизотропный тензор лоренцевой ширины (Wₓₓ, Wᵧᵧ, W𝑧𝑧).',
    },
    en: {
      title: 'ITW — coordinate frame of Lorentzian width tensor W',
      formula: '0 = g-frame · 1 = A-frame · 2 = D-frame',
      body: 'Selects the molecular coordinate frame in which the anisotropic Lorentzian linewidth tensor (Wₓₓ, Wᵧᵧ, W𝑧𝑧) is defined.',
    },
  },
  w: {
    ru: {
      title: 'Lorentz (Wₓₓ, Wᵧᵧ, W𝑧𝑧, Lbl) — лоренцево уширение',
      formula: 'Ед.: Гс (берётся |W|, в системе ITW)',
      body: 'Главные компоненты остаточного однородного (лоренцева) уширения линии ЭПР вдоль осей x, y, z и свёрточная ширина Lbl.',
      note: 'Кнопки Изо / Аксиал / Ромб быстро выставляют симметрию флагов.',
    },
    en: {
      title: 'Lorentz (Wₓₓ, Wᵧᵧ, W𝑧𝑧, Lbl) — Lorentzian linewidth',
      formula: 'Unit: G (uses |W|, in ITW frame)',
      body: 'Principal components of the residual homogeneous Lorentzian linewidth along axes x, y, z plus isotropic convolution width Lbl.',
      note: 'Use Iso / Axial / Rhombic buttons to set symmetry flags quickly.',
    },
  },
  lbl: {
    ru: {
      title: 'Lbl — дополнительное лоренцево уширение (свёртка)',
      formula: 'Ед.: Гс',
      body: 'Изотропная ширина лоренцева ядра пост-свёртки спектра (вместе с Lbg задаёт профиль Фойгта).',
    },
    en: {
      title: 'Lbl — post-convolution Lorentzian width',
      formula: 'Unit: G',
      body: 'Isotropic Lorentzian convolution linewidth applied after simulation (combines with Lbg into a Voigt lineshape).',
    },
  },
  g: {
    ru: {
      title: 'g-фактор (gₓₓ, gᵧᵧ, g𝑧𝑧) — главные значения g-тензора',
      formula: 'Безразмерн. · флаг 2/12: x = (g − 2) · 1000',
      body: 'Главные значения электронного g-тензора (зеемановское расщепление). Определяют положение центра спектра и его анизотропию.',
      note: 'Флаг 2/12 масштабирует (g − 2)·1000 для лучшей обусловленности подбора; флаг 3/13 фиксирует след gₓₓ + gᵧᵧ + g𝑧𝑧.',
    },
    en: {
      title: 'g-factor (gₓₓ, gᵧᵧ, g𝑧𝑧) — principal g-tensor values',
      formula: 'Dimensionless · flag 2/12: x = (g − 2) · 1000',
      body: 'Principal values of the electronic g-tensor governing Zeeman resonance position and anisotropy.',
      note: 'Flag 2/12 optimizes (g − 2)·1000 for better conditioning; flag 3/13 constrains the trace gₓₓ + gᵧᵧ + g𝑧𝑧.',
    },
  },
  a: {
    ru: {
      title: 'Aₓₓ, Aᵧᵧ, A𝑧𝑧 — тензор сверхтонкого взаимодействия (СТС)',
      formula: 'Ед.: Гс · флаг 3/13 фиксирует след Aₓₓ + Aᵧᵧ + A𝑧𝑧',
      body: 'Главные компоненты тензора СТС между электронным спином и основным ядром (in2) в гауссах.',
      note: 'При 2I = 0 блок A не влияет на спектр и свёрнут по умолчанию.',
    },
    en: {
      title: 'Aₓₓ, Aᵧᵧ, A𝑧𝑧 — hyperfine coupling tensor',
      formula: 'Unit: G · flag 3/13 fixes trace Aₓₓ + Aᵧᵧ + A𝑧𝑧',
      body: 'Principal components of the hyperfine interaction tensor between electron spin and primary nucleus (in2) in Gauss.',
      note: 'Inactive and collapsed by default when 2I = 0.',
    },
  },
  d: {
    ru: {
      title: 'Dₓ, Dᵧ, D𝑧 — тензор вращательной диффузии',
      formula: 'Ед.: с⁻¹ · флаг 2/12 варьирует log₁₀(D)',
      body: 'Главные коэффициенты вращательной диффузии спинового зонда вокруг молекулярных осей x, y, z в с⁻¹ (например, 10⁶–10¹⁰ с⁻¹).',
      note: 'Для подбора почти всегда удобнее использовать флаг 2/12 (логарифмический масштаб log₁₀ D).',
    },
    en: {
      title: 'Dₓ, Dᵧ, D𝑧 — rotational diffusion tensor',
      formula: 'Unit: s⁻¹ · flag 2/12 optimizes log₁₀(D)',
      body: 'Principal rotational diffusion rates of the spin probe around molecular axes x, y, z in s⁻¹ (e.g. 10⁶–10¹⁰ s⁻¹).',
      note: 'Flag 2/12 (log₁₀ D scaling) is strongly recommended when fitting diffusion rates.',
    },
  },

  // --- Tilts ---
  magTilt: {
    ru: {
      title: 'Magnetic tilt (alm, bem, gam)',
      formula: 'Углы Эйлера α, β, γ (градусы): A-frame → g-frame',
      body: 'Углы Эйлера, задающие поворот главных осей тензора СТС (A) относительно системы координат g-тензора.',
    },
    en: {
      title: 'Magnetic tilt (alm, bem, gam)',
      formula: 'Euler angles α, β, γ (degrees): A-frame → g-frame',
      body: 'Euler angles rotating the hyperfine tensor (A) principal axes into the g-tensor frame.',
    },
  },
  diffTilt: {
    ru: {
      title: 'Diffusion tilt (ald, bed, gad)',
      formula: 'Углы Эйлера α, β, γ (градусы): mag-frame → D-frame',
      body: 'Углы Эйлера, задающие ориентацию главных осей магнитного g-тензора относительно главных осей тензора вращательной диффузии (D).',
    },
    en: {
      title: 'Diffusion tilt (ald, bed, gad)',
      formula: 'Euler angles α, β, γ (degrees): mag-frame → D-frame',
      body: 'Euler angles transforming the magnetic (g) frame into the rotational diffusion (D) frame.',
    },
  },

  // --- Jumps & non-Brownian ---
  ist: {
    ru: {
      title: 'IST — число дискретных сайтов перескоков',
      formula: '0 = без дискретных прыжков · n > 0 = n-позиционные прыжки',
      body: 'Число эквивалентных ориентационных состояний для модели дискретных вращательных прыжков вокруг оси симметрии.',
    },
    en: {
      title: 'IST — number of discrete jump sites',
      formula: '0 = off · n > 0 = n-site discrete jumps',
      body: 'Number of discrete rotational jump sites around the symmetry axis.',
    },
  },
  'nonBrownian.0': {
    ru: {
      title: 'ml — модель неброуновского движения (⊥)',
      formula: '0 = броуновская · 1 = свободная · 2 = прыжковая',
      body: 'Выбор модели переориентации для перпендикулярного движения в стохастическом уравнении Лиувилля.',
    },
    en: {
      title: 'ml — non-Brownian model flag (⊥)',
      formula: '0 = Brownian · 1 = free · 2 = jump',
      body: 'Reorientation model selector for perpendicular rotational motion in the SLE.',
    },
  },
  'nonBrownian.1': {
    ru: {
      title: 'mxy — модель неброуновского движения (внутр.)',
      formula: '0 = броуновская · 1 = свободная · 2 = прыжковая',
      body: 'Выбор модели переориентации для внутреннего вращения.',
    },
    en: {
      title: 'mxy — non-Brownian model flag (internal)',
      formula: '0 = Brownian · 1 = free · 2 = jump',
      body: 'Reorientation model selector for internal motion.',
    },
  },
  'nonBrownian.2': {
    ru: {
      title: 'mzz — модель неброуновского движения (∥)',
      formula: '0 = броуновская · 1 = свободная · 2 = прыжковая',
      body: 'Выбор модели переориентации для вращения вокруг главной оси z.',
    },
    en: {
      title: 'mzz — non-Brownian model flag (∥)',
      formula: '0 = Brownian · 1 = free · 2 = jump',
      body: 'Reorientation model selector for parallel (z-axis) rotational motion.',
    },
  },
  pm: {
    ru: {
      title: 'Параметры оседлости (pml, pmxy, pmzz)',
      formula: 'pm = D · τ_res (безразмерн., связано с углом прыжка)',
      body: 'Безразмерные произведения коэффициента диффузии на время оседлой жизни для неброуновских моделей (ml, mxy, mzz > 0).',
    },
    en: {
      title: 'Residence parameters (pml, pmxy, pmzz)',
      formula: 'pm = D · τ_res (dimensionless, sets rms jump angle)',
      body: 'Dimensionless products of diffusion rate and residence time used with non-Brownian motion models (ml, mxy, mzz > 0).',
    },
  },
  'jumps.0': {
    ru: {
      title: 'djf — частота дискретных прыжков / диффузия директора',
      formula: 'Ед.: с⁻¹ · флаг 2/12: log₁₀',
      body: 'Константа скорости дискретных прыжков (при IST > 0) или параллельной анизотропной диффузии (при IPDF = 2).',
    },
    en: {
      title: 'djf — discrete jump / anisotropic diffusion rate',
      formula: 'Unit: s⁻¹ · flag 2/12: log₁₀',
      body: 'Discrete jump rate constant (when IST > 0) or parallel anisotropic-viscosity rate (when IPDF = 2).',
    },
  },
  'jumps.1': {
    ru: {
      title: 'djfprp — перпендикулярная скорость диффузии (IPDF = 2)',
      formula: 'Ед.: с⁻¹ · флаг 2/12: log₁₀',
      body: 'Перпендикулярная компонента в модели анизотропной вязкости (IPDF = 2).',
    },
    en: {
      title: 'djfprp — perpendicular anisotropic rate (IPDF = 2)',
      formula: 'Unit: s⁻¹ · flag 2/12: log₁₀',
      body: 'Perpendicular rate component for the anisotropic-viscosity model (IPDF = 2).',
    },
  },
  'jumps.2': {
    ru: {
      title: 'oss — частота спинового обмена Гейзенберга (ω_ss)',
      formula: 'Ед.: с⁻¹ · флаг 2/12: log₁₀',
      body: 'Скорость гейзенберговского спинового обмена (например, при высокой концентрации спиновых зондов или кислорода).',
    },
    en: {
      title: 'oss — Heisenberg spin-exchange frequency (ω_ss)',
      formula: 'Unit: s⁻¹ · flag 2/12: log₁₀',
      body: 'Heisenberg spin-exchange rate in s⁻¹ (concentration broadening or paramagnetic collision exchange).',
    },
  },

  // --- Potential & sample angles ---
  pot1: {
    ru: {
      title: 'Потенциал упорядочения (c20, c22, c40)',
      formula: '−U(Ω)/k_B T = c20·D²₀₀ + c22·(D²₀₂+D²₀₋₂) + c40·D⁴₀₀ + …',
      body: 'Безразмерные коэффициенты разложения ориентирующего потенциала (в единицах k_B T) для жидких кристаллов, мембран и полимеров.',
    },
    en: {
      title: 'Orienting potential (c20, c22, c40)',
      formula: '−U(Ω)/k_B T = c20·D²₀₀ + c22·(D²₀₂+D²₀₋₂) + c40·D⁴₀₀ + …',
      body: 'Dimensionless orienting potential expansion coefficients (in units of k_B T) for liquid crystals, membranes, and oriented polymers.',
    },
  },
  pot2: {
    ru: {
      title: 'Потенциал (c42, c44) и распределение директора (dlam)',
      formula: 'c42, c44 (в k_B T) · dlam — ширина распр. директора',
      body: 'Члены 4-го ранга ориентирующего потенциала и параметр dlam (dc20) для учёта мозаичного разброса директора.',
    },
    en: {
      title: 'Potential (c42, c44) and director spread (dlam)',
      formula: 'c42, c44 (in k_B T) · dlam — director distribution width',
      body: 'Rank-4 orienting potential terms and dlam (dc20) describing director mosaic spread.',
    },
  },
  'pot2.2': {
    ru: {
      title: 'dlam — разброс ориентации директора',
      body: 'Параметр распределения локального директора (учёт мозаичности / дисперсии ориентирующего потенциала в ODFR5).',
    },
    en: {
      title: 'dlam — director orientation spread',
      body: 'Parameter describing mosaic spread of the local director / potential dispersion in ODFR5.',
    },
  },
  ipdf: {
    ru: {
      title: 'IPDF — модель вращательной диффузии',
      formula: '0 = броуновская · 1 = анизотр. вязкость · 2 = прыжки/свободная',
      body: 'Переключатель типа диффузионного оператора в SLE. При ненулевом потенциале с прыжками/свободной диффузией ODFR сбрасывает IPDF в 0.',
    },
    en: {
      title: 'IPDF — rotational diffusion model',
      formula: '0 = Brownian · 1 = aniso. viscosity · 2 = jump/free',
      body: 'Selects the SLE diffusion operator. ODFR resets IPDF to 0 for incompatible potential/jump combinations.',
    },
  },
  ipt: {
    ru: {
      title: 'IPT — число ненулевых членов потенциала',
      body: 'Количество активных коэффициентов потенциала (c20…dlam). ODFR5 автоматически корректирует IPT по ненулевым или варьируемым членам.',
    },
    en: {
      title: 'IPT — number of active potential terms',
      body: 'Count of active orienting potential terms (c20…dlam). ODFR5 automatically adjusts IPT from nonzero or varying terms.',
    },
  },
  angles: {
    ru: {
      title: 'Углы образца (angfi, psi, angksi)',
      formula: 'Ед.: градусы (общие для всех сайтов спектра)',
      body: 'Углы Эйлера, задающие ориентацию образца / директора относительно внешнего магнитного поля B0 (угловая зависимость ЭПР).',
    },
    en: {
      title: 'Sample orientation angles (angfi, psi, angksi)',
      formula: 'Unit: degrees (shared across all sites of a spectrum)',
      body: 'Euler angles defining sample / director orientation relative to the external magnetic field B0 (angular-dependent EPR).',
    },
  },
  'angles.1': {
    ru: {
      title: 'psi — угол наклона директора к магнитному полю B0',
      formula: 'Ед.: градусы (0° = директор ∥ B0, 90° = директор ⊥ B0)',
      body: 'Полярный угол между осью симметрии (нормалью) образца и направлением внешнего магнитного поля B0.',
      note: 'В многоспектровых угловых задачах обычно варьируется со сдвигом относительно начального значения.',
    },
    en: {
      title: 'psi — tilt angle between director and magnetic field B0',
      formula: 'Unit: degrees (0° = director ∥ B0, 90° = director ⊥ B0)',
      body: 'Polar angle between the sample symmetry axis (director) and the static magnetic field B0.',
      note: 'Shared across all sites within the spectrum.',
    },
  },

  // --- Librations ---
  keyLib: {
    ru: {
      title: 'KeyLib — модель быстрых либраций',
      formula: '0 = выкл · 1 = малые углы · 2 = Griffith · 3 = Timofeev · 4 = Vorobiev',
      body: 'Включает усреднение g- и A-тензоров быстрыми качаниями (либрациями) вокруг положения равновесия. Выводит эффективные g и A в .dat.',
    },
    en: {
      title: 'KeyLib — fast libration averaging model',
      formula: '0 = off · 1 = small-angle · 2 = Griffith · 3 = Timofeev · 4 = Vorobiev',
      body: 'Averages magnetic g- and A-tensors over rapid rotational oscillations (librations) and reports effective g/A in output .dat files.',
    },
  },
  lib1: {
    ru: {
      title: 'Lib 1 (x, y, z) — амплитуды либраций',
      formula: 'Ед.: градусы',
      body: 'Угловые амплитуды быстрых либрационных колебаний вокруг осей x, y, z (активно при KeyLib > 0).',
    },
    en: {
      title: 'Lib 1 (x, y, z) — libration amplitudes',
      formula: 'Unit: degrees',
      body: 'Angular amplitudes of fast libration oscillations around axes x, y, z (active when KeyLib > 0).',
    },
  },
  lib2: {
    ru: {
      title: 'Lib 2 (x, y, z) — ориентация осей либраций',
      formula: 'Ед.: градусы · флаг 3/13 приравнивает к DiffTilt',
      body: 'Углы Эйлера ориентации системы осей либраций относительно g-тензора (для моделей с произвольными осями, например KeyLib = 3 или 4).',
    },
    en: {
      title: 'Lib 2 (x, y, z) — libration frame orientation',
      formula: 'Unit: degrees · flag 3/13 locks to DiffTilt',
      body: 'Euler angles orienting the libration axes relative to the g-tensor frame (used by arbitrary-axis models such as KeyLib = 3 or 4).',
    },
  },

  // --- Additional nuclei ---
  'addNucleus.in2': {
    ru: {
      title: '2I — удвоенный спин доп. ядра',
      formula: '1 → I = 1/2 (¹H, ¹³C, ¹⁹F) · 2 → I = 1 (²H, ¹⁴N)',
      body: 'Спин дополнительного ядра для учёта суперсверхтонкого расщепления (в ODFR5 поддерживаются 2I = 1 и 2).',
    },
    en: {
      title: '2I — twice the spin of additional nucleus',
      formula: '1 → I = 1/2 (¹H, ¹³C, ¹⁹F) · 2 → I = 1 (²H, ¹⁴N)',
      body: 'Spin of the additional superhyperfine nucleus (ODFR5 supports 2I = 1 and 2).',
    },
  },
  'addNucleus.eq': {
    ru: {
      title: 'IEQs — эквивалентность доп. ядра',
      formula: '0 = независимое · k > 0 = эквивалентно ядру #k',
      body: 'Если IEQs = k > 0, ядро копирует спин и константы A∥, A⊥ от дополнительного ядра #k и не варьируется отдельно.',
    },
    en: {
      title: 'IEQs — equivalent additional nucleus index',
      formula: '0 = independent · k > 0 = equivalent to nucleus #k',
      body: 'When IEQs = k > 0, this nucleus mirrors the spin and A∥, A⊥ constants of additional nucleus #k.',
    },
  },
  'addNucleus.aPar': {
    ru: {
      title: 'A∥ — параллельная константа доп. СТС',
      formula: 'Ед.: Гс',
      body: 'Параллельная компонента аксиального тензора сверхтонкого взаимодействия дополнительного ядра.',
    },
    en: {
      title: 'A∥ — parallel superhyperfine coupling',
      formula: 'Unit: G',
      body: 'Parallel component of the axial hyperfine tensor for this additional nucleus.',
    },
  },
  'addNucleus.aPerp': {
    ru: {
      title: 'A⊥ — перпендикулярная константа доп. СТС',
      formula: 'Ед.: Гс',
      body: 'Перпендикулярная компонента аксиального тензора сверхтонкого взаимодействия дополнительного ядра.',
    },
    en: {
      title: 'A⊥ — perpendicular superhyperfine coupling',
      formula: 'Unit: G',
      body: 'Perpendicular component of the axial hyperfine tensor for this additional nucleus.',
    },
  },

  // --- ODF parameters ---
  'odf.control': {
    ru: {
      title: 'ODFcontrol — режим работы с ODF',
      formula: '0 = подбор · 1 = аксиальная · 2 = заморозить · 3/4 = конвертация',
      body: '0 — штатный режим; 1 — обнулить неаксиальные члены (аксиальная ODF); 2 — заморозить ODF (не варьировать коэффициенты); 3 — перевод орторомбической ODF в неорторомбическую; 4 — обратный перевод.',
    },
    en: {
      title: 'ODFcontrol — ODF handling mode',
      formula: '0 = normal · 1 = axial · 2 = frozen · 3/4 = convert',
      body: '0 = standard fit/calc; 1 = force axial ODF (zero non-axial terms); 2 = freeze all ODF coefficients; 3 = convert orthorhombic to non-orthorhombic; 4 = reverse conversion.',
    },
  },
  'odf.penFlg': {
    ru: {
      title: 'PenFlg — штраф за отрицательность ODF',
      formula: '0 = выкл · > 0 = включить штраф P_ODF',
      body: 'Включает добавление штрафа в целевую функцию, если восстановленная функция распределения ориентаций принимает нефизичные отрицательные значения.',
    },
    en: {
      title: 'PenFlg — ODF negativity penalty switch',
      formula: '0 = off · > 0 = enable P_ODF penalty',
      body: 'Enables an objective penalty whenever the reconstructed orientation distribution function becomes negative.',
    },
  },
  'odf.penLev': {
    ru: {
      title: 'PenLev — коэффициент штрафа за отрицательность ODF',
      body: 'Весовой коэффициент силы штрафа P_ODF (активен при PenFlg > 0). Большее значение жёстче подавляет отрицательные области ODF.',
    },
    en: {
      title: 'PenLev — ODF negativity penalty strength',
      body: 'Penalty weight multiplying negative ODF excursions when PenFlg > 0. Larger values enforce positivity more strictly.',
    },
  },
  'odf.knet': {
    ru: {
      title: 'Knet — густота сетки интегрирования ODF',
      body: 'Число узлов угловой сетки, используемой ODFR5 для нормировки ODF и вычисления отрицательной части.',
    },
    en: {
      title: 'Knet — ODF integration mesh size',
      body: 'Angular mesh resolution used by ODFR5 to integrate ODF normalization and detect negative regions.',
    },
  },
  'odf.odfType': {
    ru: {
      title: 'ODFtype — тип симметрии ODF (из NAM)',
      formula: '0 = MOMD · 1 = аксиал./потенциал · 2 = орторомб. · 3 = неорторомб.',
      body: 'Задаётся в файле .nam для спектра и определяет структуру таблицы коэффициентов разложения ODF.',
    },
    en: {
      title: 'ODFtype — ODF symmetry type (from NAM)',
      formula: '0 = MOMD · 1 = axial/potential · 2 = orthorhombic · 3 = non-orthorhombic',
      body: 'Configured in the .nam file; determines the symmetry and layout of the ODF coefficient table.',
    },
  },
  'odf.jmx': {
    ru: {
      title: 'Jmx — максимальный чётный ранг разложения ODF',
      formula: 'J = 0, 2, 4, …, Jmx',
      body: 'Максимальный порядок функций Вигнера/Лежандра в разложении ODF данного сайта. Чем выше Jmx, тем более острые пики ориентации можно описать.',
    },
    en: {
      title: 'Jmx — maximum even ODF expansion rank',
      formula: 'J = 0, 2, 4, …, Jmx',
      body: 'Highest even Wigner/Legendre rank in this site’s ODF expansion. Larger Jmx captures sharper orientational order.',
    },
  },
  'odf.keyOdf': {
    ru: {
      title: 'keyODF — связывание ODF сайта',
      formula: '0 = собственная ODF · > 0 = копия ODF сайта #1',
      body: 'При 0 сайт использует собственную ODF. При > 0 копирует коэффициенты ODF от сайта #1 и не варьирует их отдельно.',
    },
    en: {
      title: 'keyODF — site ODF sharing flag',
      formula: '0 = own ODF · > 0 = mirror site #1 ODF',
      body: '0 gives this site its own ODF expansion; > 0 copies site #1’s ODF and disables separate ODF fitting for this site.',
    },
  },
  'odf.coeff': {
    ru: {
      title: 'C(J, M) — коэффициент разложения ODF',
      formula: 'P(Ω) = Σ C(J, M) · D^J_M(Ω)',
      body: 'Коэффициент разложения функции распределения ориентаций порядка J и проекции M (флаг 0 = фикс., 1 = варьировать).',
    },
    en: {
      title: 'C(J, M) — ODF expansion coefficient',
      formula: 'P(Ω) = Σ C(J, M) · D^J_M(Ω)',
      body: 'Orientation distribution function expansion coefficient of rank J and order M (flag 0 = fixed, 1 = vary).',
    },
  },
};

function normalizeParamKey(raw: string): string {
  return raw
    .replace(/^sites\.\d+\./, '')
    .replace(/^addNuclei\.\d+\./, 'addNucleus.');
}

export function getMetricTooltip(key: MetricTooltipKey, lang: Language): TooltipEntry {
  return metricTooltips[key][lang] ?? metricTooltips[key].en;
}

export function getParameterTooltip(key: string, lang: Language): TooltipEntry | undefined {
  const normalized = normalizeParamKey(key);
  const direct = parameterTooltips[normalized];
  if (direct) return direct[lang] ?? direct.en;
  const dot = normalized.lastIndexOf('.');
  if (dot > 0) {
    const fallback = parameterTooltips[normalized.slice(0, dot)];
    if (fallback) return fallback[lang] ?? fallback.en;
  }
  return undefined;
}
