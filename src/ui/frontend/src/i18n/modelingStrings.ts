import type { Language } from '../api';

export type ModelingStrings = {
  baseModeling: string;
  baseShort: string;
  modelingPrefix: string;
  newModeling: string;
  newModelingTitle: string;
  newModelingHint: string;
  guardTitle: string;
  guardBodyBase: string;
  guardBodyManaged: string;
  guardActionAutoCalc: string;
  guardActionFit: string;
  guardActionCalc: string;
  guardActionSave: string;
  modifyCurrent: string;
  createNew: string;
  createAndContinue: string;
  createAction: string;
  nameLabel: string;
  namePlaceholder: string;
  pathPreview: string;
  nameRequired: string;
  nameInvalid: string;
  nameTooLong: string;
  nameExists: string;
  switchTitle: string;
  switchBody: string;
  saveAndSwitch: string;
  forkAndSwitch: string;
  discardAndSwitch: string;
  cancel: string;
  close: string;
  saveAndFit: string;
  managedBadgeTitle: string;
  returnToBase: string;
  originFrom: string;
  startStaleBadge: string;
  startStaleHint: string;
  legacyBadge: string;
  legacyHint: string;
  legacyReadOnly: string;
  sharedNam: string;
  activeEditBadge: string;
  createdNotice: string;
  switchedNotice: string;
  noOutputsCompareHint: string;
  weightsReadOnlyManaged: string;
};

export const modelingStrings: Record<Language, ModelingStrings> = {
  ru: {
    baseModeling: 'Основное моделирование',
    baseShort: 'Основной',
    modelingPrefix: 'Моделирование',
    newModeling: 'Новое',
    newModelingTitle: 'Новое моделирование',
    newModelingHint: 'Сохранить текущие параметры в отдельную папку runs/<имя>/, не меняя исходные файлы',
    guardTitle: 'Изменить текущее моделирование?',
    guardBodyBase: 'Исходные файлы в корне рабочей папки будут изменены. Вы можете продолжить в текущем моделировании или создать новое в папке runs/.',
    guardBodyManaged: 'Файлы этого моделирования в папке runs/ будут изменены. Вы можете продолжить в нём или создать новое моделирование из текущих параметров.',
    guardActionAutoCalc: 'Включение «Авторасчёт» автоматически сохраняет правки параметров и обновляет стартовый спектр.',
    guardActionFit: 'Подгонка перезапишет выходные результаты этого моделирования.',
    guardActionCalc: '«Сохранить и рассчитать» перезапишет стартовые параметры этого моделирования.',
    guardActionSave: 'Сохранение перезапишет стартовые параметры этого моделирования.',
    modifyCurrent: 'Изменить текущее',
    createNew: 'Создать новое',
    createAndContinue: 'Создать и продолжить',
    createAction: 'Создать',
    nameLabel: 'Имя нового моделирования',
    namePlaceholder: 'Например: hyp2',
    pathPreview: 'Папка',
    nameRequired: 'Введите имя моделирования.',
    nameInvalid: 'Недопустимые символы в имени (нельзя /, \\, :, *, ?, ", <, >, | или точку в начале).',
    nameTooLong: 'Имя не должно превышать 80 символов.',
    nameExists: 'Моделирование или метка с таким именем уже существует.',
    switchTitle: 'Несохранённые изменения',
    switchBody: 'В текущем моделировании есть несохранённые правки параметров. Что сделать перед переключением?',
    saveAndSwitch: 'Сохранить и переключить',
    forkAndSwitch: 'Сохранить как новое',
    discardAndSwitch: 'Сбросить и переключить',
    cancel: 'Отмена',
    close: 'Закрыть',
    saveAndFit: 'Сохранить и подобрать',
    managedBadgeTitle: 'Активное изолированное моделирование (исходные файлы в корне не затрагиваются)',
    returnToBase: 'Вернуться к основному моделированию',
    originFrom: 'из',
    startStaleBadge: 'старт изменён',
    startStaleHint: 'Стартовые параметры изменены после последнего сохранённого расчёта',
    legacyBadge: 'только просмотр',
    legacyReadOnly: 'Результат открыт только для просмотра. Выберите основное моделирование или укажите новое имя результата.',
    sharedNam: 'Файлы и тип ODF задаются в общем NAM. Чтобы изменить их, вернитесь в основное моделирование.',
    legacyHint: 'Устаревший вариант результата: доступен для просмотра и сравнения, стартовые файлы остаются в корне папки',
    activeEditBadge: 'редактируется',
    createdNotice: 'Создано моделирование',
    switchedNotice: 'Открыто моделирование',
    noOutputsCompareHint: 'Сначала выполните расчёт этого моделирования для сравнения',
    weightsReadOnlyManaged: 'Файл весов общий для рабочей папки. Чтобы редактировать веса, переключитесь на основное моделирование.',
  },
  en: {
    baseModeling: 'Base modeling',
    baseShort: 'Base',
    modelingPrefix: 'Modeling',
    newModeling: 'New',
    newModelingTitle: 'New modeling',
    newModelingHint: 'Save current parameters into runs/<name>/ without modifying original files',
    guardTitle: 'Modify current modeling?',
    guardBodyBase: 'Original files in the workspace root will be overwritten. You can modify them in place or create a new modeling under runs/.',
    guardBodyManaged: 'Files of this modeling under runs/ will be overwritten. You can modify it in place or create a new modeling from current parameters.',
    guardActionAutoCalc: 'Enabling Auto-Calc automatically saves parameter edits and recalculates the starting spectrum.',
    guardActionFit: 'Fitting will overwrite the saved outputs of this modeling.',
    guardActionCalc: 'Save & Calculate will overwrite the starting parameters of this modeling.',
    guardActionSave: 'Saving will overwrite the starting parameters of this modeling.',
    modifyCurrent: 'Modify current',
    createNew: 'Create new',
    createAndContinue: 'Create & continue',
    createAction: 'Create',
    nameLabel: 'New modeling name',
    namePlaceholder: 'e.g. hyp2',
    pathPreview: 'Folder',
    nameRequired: 'Enter a modeling name.',
    nameInvalid: 'Invalid name characters (avoid /, \\, :, *, ?, ", <, >, | or leading dot).',
    nameTooLong: 'Name must be 80 characters or fewer.',
    nameExists: 'A modeling or run label with this name already exists.',
    switchTitle: 'Unsaved changes',
    switchBody: 'The current modeling has unsaved parameter edits. What should happen before switching?',
    saveAndSwitch: 'Save & switch',
    forkAndSwitch: 'Save as new',
    discardAndSwitch: 'Discard & switch',
    cancel: 'Cancel',
    close: 'Close',
    saveAndFit: 'Save & Fit',
    managedBadgeTitle: 'Active isolated modeling (root workspace files remain untouched)',
    returnToBase: 'Switch back to base modeling',
    originFrom: 'from',
    startStaleBadge: 'start edited',
    startStaleHint: 'Starting parameters were edited after the last saved calculation',
    legacyBadge: 'view only',
    legacyReadOnly: 'This result is read-only. Select the base modeling or enter a new output name.',
    sharedNam: 'Files and the ODF type are set in the shared NAM. Return to the base modeling to change them.',
    legacyHint: 'Legacy output name: available for viewing and comparison; input files stay in the workspace root',
    activeEditBadge: 'editing',
    createdNotice: 'Created modeling',
    switchedNotice: 'Switched to modeling',
    noOutputsCompareHint: 'Run this modeling first before comparing',
    weightsReadOnlyManaged: 'The weight file is shared across the workspace. Switch to the base modeling to edit weights.',
  },
};
