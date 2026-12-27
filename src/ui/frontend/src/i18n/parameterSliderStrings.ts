import type { Language } from '../api';

const en = {
  sliderTitle: 'Fine-tuning slider',
  sliderHint: 'Select a numeric .par field (g, A, D, W, Shift…)',
  sliderInherited: 'From PAR #1',
  sliderReset: 'Reset value',
  sliderRange: 'Slider range',
  sliderLogScale: 'Logarithmic scale',
} as const;

const ru: Record<keyof typeof en, string> = {
  sliderTitle: 'Ползунок тонкой подкрутки',
  sliderHint: 'Выберите числовое поле .par (g, A, D, W, Shift…)',
  sliderInherited: 'Из PAR #1',
  sliderReset: 'Сбросить значение',
  sliderRange: 'Диапазон ползунка',
  sliderLogScale: 'Логарифмическая шкала',
};

export type ParameterSliderLabels = Record<keyof typeof en, string>;
export const parameterSliderStrings: Record<Language, ParameterSliderLabels> = { en, ru };
