import type { Language } from '../api';

export type NamBuilderStrings = {
  buttonLabel: string;
  buttonHint: string;
  dialogTitle: string;
  dialogSubtitleCreate: string;
  dialogSubtitleEdit: string;
  presetLabel: string;
  presetSeriesFewEsrHint: string;
  presetMultiFewEsrHint: string;
  modeSingle: string;
  modeSeries: string;
  modeMulti: string;
  modeManual: string;
  modeSingleHint: string;
  modeSeriesHint: string;
  modeMultiHint: string;
  modeManualHint: string;
  namTargetTitle: string;
  namUpdateCurrent: string;
  namSaveAsNew: string;
  namFilename: string;
  createBackup: string;
  outputLayoutTitle: string;
  outputFlat: string;
  outputSubfolders: string;
  applyLayout: string;
  parGenTitle: string;
  parModeTemplate: string;
  parModePreset: string;
  parModeNone: string;
  parTemplateLabel: string;
  parTemplateAuto: string;
  parPresetLabel: string;
  presetSinglet: string;
  presetNitroxide: string;
  presetDoublet: string;
  odfTemplateLabel: string;
  odfTemplateAuto: string;
  tasksTitle: string;
  tasksCountLabel: string;
  addTask: string;
  duplicateTask: string;
  removeTask: string;
  taskLabel: string;
  odfSectionTitle: string;
  taskOdfType: string;
  applyOdfTypeAll: string;
  spectraTitle: string;
  addSpectrum: string;
  pickFromFolder: string;
  pickFolderAll: string;
  pickFolderNone: string;
  applyAsSeries: string;
  applyAsTasks: string;
  baseBadge: string;
  moveUp: string;
  moveDown: string;
  statusFound: string;
  statusWillCreate: string;
  statusMissing: string;
  statusConflict: string;
  showOutputs: string;
  hideOutputs: string;
  previewTitle: string;
  summaryTitle: string;
  summaryReady: string;
  summaryWillCreate: string;
  summaryNoNewInputs: string;
  summaryExistingProtected: string;
  saveAction: string;
  createAction: string;
  savingAction: string;
  cancelAction: string;
  rescanFolder: string;
  noEsrFoundInFolder: string;
  createdNoticePrefix: string;
  backupNoticePrefix: string;
  // Empty folder & no-NAM workflow cards
  emptyTitle: string;
  emptySubtitle: string;
  emptyImportTitle: string;
  emptyImportDesc: string;
  emptyStarterTitle: string;
  emptyStarterDesc: string;
  emptyStarterPreset: string;
  createStarterAction: string;
  emptyNumericalTitle: string;
  emptyNumericalDesc: string;
  emptyBuilderTitle: string;
  emptyBuilderDesc: string;
  openBuilder: string;
  folderReadyTitle: string;
  folderReadySubtitle: string;
  quickSingle: string;
  quickSeries: string;
  quickMulti: string;
  errNeedTask: string;
  errMaxTasks: string;
  errNeedSpectrum: string;
  errMaxSpectra: string;
  errNamFilename: string;
  errMissingSpec: string;
  errMissingPar: string;
  errDuplicateNewPar: string;
  errPlannedParExists: string;
  errEmptyPath: string;
  errDuplicateOutput: string;
  errOutputOverwritesInput: string;
  errNeedTemplate: string;
};

export const namBuilderStrings: Record<Language, NamBuilderStrings> = {
  ru: {
    buttonLabel: 'Конструктор',
    buttonHint: 'Конструктор задания (.nam): настроить задачи, серию спектров, шаблоны выходов и создать недостающие .par / ODF.par',
    dialogTitle: 'Конструктор задания (.nam)',
    dialogSubtitleCreate: 'Создание нового .nam файла и недостающих входных файлов в папке',
    dialogSubtitleEdit: 'Настройка структуры задач, спектров и выходных путей',
    presetLabel: 'Пресет:',
    presetSeriesFewEsrHint: 'В папке меньше 2 файлов .esr — подготовлены 2 слота спектров. Укажите второй .esr вручную или импортируйте спектр.',
    presetMultiFewEsrHint: 'В папке меньше 2 файлов .esr — созданы 2 задачи. Во 2-й задаче можно указать другой .esr или оставить тот же спектр с отдельным .par.',
    modeSingle: 'Одна задача',
    modeSeries: 'Серия спектров',
    modeMulti: 'Несколько задач',
    modeManual: 'Текущий / вручную',
    modeSingleHint: '1 задача, 1 спектр (например, одиночный эксперимент)',
    modeSeriesHint: '1 задача, несколько спектров с общими параметрами и ODF (угловая зависимость)',
    modeMultiHint: 'Несколько независимых задач в одном .nam (например, разные температуры или образцы)',
    modeManualHint: 'Сохранить текущую конфигурацию .nam и править вручную',
    namTargetTitle: 'Файл .nam',
    namUpdateCurrent: 'Обновить текущий',
    namSaveAsNew: 'Сохранить как новый',
    namFilename: 'Имя .nam файла',
    createBackup: 'Резервная копия (.bak) перед заменой',
    outputLayoutTitle: 'Стиль выходных путей',
    outputFlat: 'В корне папки',
    outputSubfolders: 'По подпапкам',
    applyLayout: 'Применить ко всем',
    parGenTitle: 'Недостающие файлы .par',
    parModeTemplate: 'Из базового .par',
    parModePreset: 'Стартовый .par',
    parModeNone: 'Не создавать',
    parTemplateLabel: 'Образец .par (в папке или внешний)',
    parTemplateAuto: 'Авто (первый найденный .par задачи)',
    parPresetLabel: 'Стартовая модель',
    presetSinglet: 'Синглет (S = 1/2)',
    presetNitroxide: 'Нитроксид (¹⁴N, I = 1)',
    presetDoublet: 'Дублет (I = 1/2)',
    odfTemplateLabel: 'Образец ODF.par (если отсутствует)',
    odfTemplateAuto: 'Авто (минимальный ODF под выбранный тип)',
    tasksTitle: 'Задачи в .nam',
    tasksCountLabel: 'Задач:',
    addTask: 'Задача',
    duplicateTask: 'Дублировать задачу',
    removeTask: 'Удалить задачу',
    taskLabel: 'Задача',
    odfSectionTitle: 'ODF для задачи',
    taskOdfType: 'Тип ODF для всей задачи',
    applyOdfTypeAll: 'На все спектры',
    spectraTitle: 'Спектры задачи',
    addSpectrum: 'Спектр',
    pickFromFolder: 'Выбрать .esr из папки',
    pickFolderAll: 'Все',
    pickFolderNone: 'Снять',
    applyAsSeries: 'В серию (1 задача)',
    applyAsTasks: 'По отдельным задачам',
    baseBadge: 'базовый',
    moveUp: 'Выше',
    moveDown: 'Ниже',
    statusFound: 'Найден',
    statusWillCreate: 'Создастся',
    statusMissing: 'Нет файла',
    statusConflict: 'Конфликт',
    showOutputs: 'Выходы',
    hideOutputs: 'Скрыть выходы',
    previewTitle: 'Превью файла .nam',
    summaryTitle: 'Проверка перед записью',
    summaryReady: 'Готово к сохранению',
    summaryWillCreate: 'Будут созданы новые файлы:',
    summaryNoNewInputs: 'Все входные .par и ODF уже существуют на диске.',
    summaryExistingProtected: 'Существующие .par и ODF.par не перезаписываются.',
    saveAction: 'Сохранить .nam',
    createAction: 'Создать задание',
    savingAction: 'Сохранение…',
    cancelAction: 'Отмена',
    rescanFolder: 'Обновить файлы',
    noEsrFoundInFolder: 'В папке пока нет файлов .esr — сначала импортируйте спектр или укажите файл вручную.',
    createdNoticePrefix: 'Создано:',
    backupNoticePrefix: 'Резервная копия:',
    emptyTitle: 'Пустая папка — с чего начать?',
    emptySubtitle: 'Выберите сценарий старта: импорт эксперимента, стартовая модель по полю B₀ или сборка .nam вручную.',
    emptyImportTitle: '1. Импорт спектра',
    emptyImportDesc: 'Загрузите файл прибора (BES3T, CSV, TXT), подготовьте .esr и соберите задание.',
    emptyStarterTitle: '2. Стартовый модельный проект',
    emptyStarterDesc: 'Создаст .esr, стартовый .par, ODF.par и namODFR.nam для заданного центрального поля B₀.',
    emptyStarterPreset: 'Модель',
    createStarterAction: 'Создать стартовый проект',
    emptyNumericalTitle: '3. Численный эксперимент',
    emptyNumericalDesc: 'Постройте модельный спектр с шумом и искажениями, затем экспортируйте его в расчёт.',
    emptyBuilderTitle: '4. Конструктор задания (.nam)',
    emptyBuilderDesc: 'Соберите структуру .nam вручную или возьмите готовый .par-шаблон из другой папки.',
    openBuilder: 'Открыть конструктор',
    folderReadyTitle: 'Файлы в папке найдены — соберите .nam',
    folderReadySubtitle: 'Выберите подходящий сценарий, и конструктор подготовит .nam и недостающие .par / ODF.par.',
    quickSingle: '1 задача (1 спектр)',
    quickSeries: 'Серия спектров',
    quickMulti: 'Разложить по задачам',
    errNeedTask: 'Добавьте хотя бы одну задачу.',
    errMaxTasks: 'В одном .nam допускается не более 10 задач.',
    errNeedSpectrum: 'В задаче должен быть хотя бы один спектр.',
    errMaxSpectra: 'В одной задаче допускается не более 20 спектров.',
    errNamFilename: 'Укажите корректное имя .nam файла внутри папки.',
    errMissingSpec: 'Не найден файл эксперимента .esr:',
    errMissingPar: 'Не найден входной .par (выберите существующий или включите автосоздание .par):',
    errDuplicateNewPar: 'Один и тот же новый .par указан для нескольких спектров (задайте уникальное имя):',
    errPlannedParExists: 'Запланированный новый .par уже есть на диске (задайте другое имя, нажмите «Применить ко всем» или выберите файл явно через обзор):',
    errEmptyPath: 'Заполните все обязательные пути задачи и спектров.',
    errDuplicateOutput: 'Конфликт выходных путей (две записи указывают на один файл):',
    errOutputOverwritesInput: 'Выходной путь не должен совпадать с входным файлом или .nam:',
    errNeedTemplate: 'Для режима копирования выберите базовый .par (или добавьте хотя бы один существующий .par в задачу).',
  },
  en: {
    buttonLabel: 'Builder',
    buttonHint: 'Task builder (.nam): configure tasks, spectrum series, output layouts, and generate missing .par / ODF.par files',
    dialogTitle: 'Task Builder (.nam)',
    dialogSubtitleCreate: 'Create a new .nam file and any missing input files in this folder',
    dialogSubtitleEdit: 'Configure tasks, spectra, and output path layout',
    presetLabel: 'Preset:',
    presetSeriesFewEsrHint: 'Fewer than 2 .esr files were found in this folder — 2 spectrum slots were created. Pick the second .esr manually or import another spectrum.',
    presetMultiFewEsrHint: 'Fewer than 2 .esr files were found in this folder — 2 tasks were created. You can pick another .esr for Task 2 or keep the same spectrum with a separate .par.',
    modeSingle: 'Single task',
    modeSeries: 'Spectrum series',
    modeMulti: 'Multiple tasks',
    modeManual: 'Current / manual',
    modeSingleHint: '1 task, 1 spectrum (single experiment)',
    modeSeriesHint: '1 task, multiple spectra sharing parameters and ODF (angular series)',
    modeMultiHint: 'Multiple independent tasks in one .nam (e.g., different temperatures or samples)',
    modeManualHint: 'Keep current .nam layout and edit manually',
    namTargetTitle: '.nam file',
    namUpdateCurrent: 'Update current',
    namSaveAsNew: 'Save as new .nam',
    namFilename: '.nam filename',
    createBackup: 'Create backup (.bak) before replacing',
    outputLayoutTitle: 'Output path style',
    outputFlat: 'Workspace root',
    outputSubfolders: 'Subfolders',
    applyLayout: 'Apply to all',
    parGenTitle: 'Missing .par files',
    parModeTemplate: 'From base .par',
    parModePreset: 'Starter .par',
    parModeNone: 'Existing only',
    parTemplateLabel: 'Template .par (local or external)',
    parTemplateAuto: 'Auto (first existing .par in task)',
    parPresetLabel: 'Starter model',
    presetSinglet: 'Singlet (S = 1/2)',
    presetNitroxide: 'Nitroxide (¹⁴N, I = 1)',
    presetDoublet: 'Doublet (I = 1/2)',
    odfTemplateLabel: 'Template ODF.par (if missing)',
    odfTemplateAuto: 'Auto (minimal ODF for selected type)',
    tasksTitle: 'Tasks in .nam',
    tasksCountLabel: 'Tasks:',
    addTask: 'Task',
    duplicateTask: 'Duplicate task',
    removeTask: 'Remove task',
    taskLabel: 'Task',
    odfSectionTitle: 'Task ODF',
    taskOdfType: 'Task ODF type',
    applyOdfTypeAll: 'Apply to all spectra',
    spectraTitle: 'Task spectra',
    addSpectrum: 'Spectrum',
    pickFromFolder: 'Pick .esr from folder',
    pickFolderAll: 'All',
    pickFolderNone: 'Clear',
    applyAsSeries: 'As series (1 task)',
    applyAsTasks: 'Split into tasks',
    baseBadge: 'base',
    moveUp: 'Move up',
    moveDown: 'Move down',
    statusFound: 'Found',
    statusWillCreate: 'Will create',
    statusMissing: 'Missing',
    statusConflict: 'Conflict',
    showOutputs: 'Outputs',
    hideOutputs: 'Hide outputs',
    previewTitle: '.nam file preview',
    summaryTitle: 'Pre-write check',
    summaryReady: 'Ready to write',
    summaryWillCreate: 'New files to create:',
    summaryNoNewInputs: 'All input .par and ODF files already exist on disk.',
    summaryExistingProtected: 'Existing .par and ODF.par files are never overwritten.',
    saveAction: 'Save .nam',
    createAction: 'Create workspace',
    savingAction: 'Saving…',
    cancelAction: 'Cancel',
    rescanFolder: 'Rescan files',
    noEsrFoundInFolder: 'No .esr files found in this folder yet — import a spectrum first or pick a file manually.',
    createdNoticePrefix: 'Created:',
    backupNoticePrefix: 'Backup:',
    emptyTitle: 'Empty folder — how would you like to start?',
    emptySubtitle: 'Choose a starting workflow: import an experiment, create a starter model for B₀, or assemble a .nam file.',
    emptyImportTitle: '1. Import spectrum',
    emptyImportDesc: 'Load an instrument file (BES3T, CSV, TXT), prepare .esr, and build the task.',
    emptyStarterTitle: '2. Starter model project',
    emptyStarterDesc: 'Creates .esr, starter .par, ODF.par, and namODFR.nam for the specified center field B₀.',
    emptyStarterPreset: 'Model',
    createStarterAction: 'Create starter project',
    emptyNumericalTitle: '3. Numerical experiment',
    emptyNumericalDesc: 'Generate a model spectrum with noise and distortions, then export it for fitting.',
    emptyBuilderTitle: '4. Task Builder (.nam)',
    emptyBuilderDesc: 'Assemble a .nam manually or copy an existing .par template from another folder.',
    openBuilder: 'Open builder',
    folderReadyTitle: 'Workspace files found — build .nam',
    folderReadySubtitle: 'Pick a workflow and the builder will prepare the .nam plus any missing .par / ODF.par files.',
    quickSingle: '1 task (1 spectrum)',
    quickSeries: 'Spectrum series',
    quickMulti: 'Split into tasks',
    errNeedTask: 'Add at least one task.',
    errMaxTasks: 'At most 10 tasks are allowed in one .nam file.',
    errNeedSpectrum: 'Each task must have at least one spectrum.',
    errMaxSpectra: 'At most 20 spectra are allowed per task.',
    errNamFilename: 'Enter a valid .nam filename inside the workspace folder.',
    errMissingSpec: 'Experimental .esr file not found:',
    errMissingPar: 'Input .par file not found (pick an existing file or enable PAR auto-creation):',
    errDuplicateNewPar: 'The same new .par file is assigned to multiple spectra (use a unique name):',
    errPlannedParExists: 'Planned new .par already exists on disk (choose another name, click "Apply to all", or pick it explicitly via Browse):',
    errEmptyPath: 'Fill in all required task and spectrum file paths.',
    errDuplicateOutput: 'Output path collision (two entries write to the same file):',
    errOutputOverwritesInput: 'An output path must not overwrite an input or .nam file:',
    errNeedTemplate: 'Select a template .par file (or include at least one existing .par in the task).',
  },
};
