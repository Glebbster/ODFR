import type { Language, OdfFile } from '../api';
import type { Text } from '../i18n';
import { odfCoefficientOrder } from '../parameters';
import { getParameterTooltip } from '../tooltips';
import { InfoTooltip } from './InfoTooltip';
import { ParameterField, ScalarField, Section } from './Fields';

export function updateRows(odf: OdfFile, site: OdfFile['sites'][number], previousStep: number) {
  const previous = new Map((site.rows ?? []).map((row) => [row.rank, row.coefficients]));
  const step = odfCoefficientOrder(odf);
  site.rows = Array.from({ length: Math.floor(site.jmx / 2) + 1 }, (_, index) => {
    const rank = index * 2;
    const coefficients = Array.from({ length: rank / step + 1 }, (_, coefficientIndex) => {
      const previousIndex = coefficientIndex * step / previousStep;
      return previous.get(rank)?.[previousIndex] ?? { value: rank === 0 ? 1 : 0, flag: 0 };
    });
    return { rank, coefficients };
  });
}
export function OdfEditor({ odf, t, language = 'en', change, navigationSite, readOnly = false }: {
  odf: OdfFile; t: Text; language?: Language; change(fn: (odf: OdfFile) => void): void; navigationSite?: number; readOnly?: boolean;
}) {
  const jmxChoices = Array.from({ length: 16 }, (_, index) => index * 2);
  const tip = (key: string) => getParameterTooltip(key, language);
  const odfTypeTip = tip('odf.odfType');
  return <fieldset className="parameter-groups odf-editor-fields" disabled={readOnly}>
    <Section title={t.odfSetup}>
      <div className="scalar-grid">
        <ScalarField label="ODFcontrol" value={odf.control} t={t} choices={[0, 1, 2, 3, 4]} tooltip={tip('odf.control')}
          onChange={(value) => change((target) => {
            const previousStep = odfCoefficientOrder(target);
            target.control = value;
            if (previousStep !== odfCoefficientOrder(target)) target.sites.forEach((site) => updateRows(target, site, previousStep));
          })} />
        <ScalarField label="PenFlg" value={odf.penFlg} t={t} tooltip={tip('odf.penFlg')}
          onChange={(value) => change((target) => { target.penFlg = value; })} />
        <ScalarField label="PenLev" value={odf.penLev} t={t} integer={false} formatKind="scalar" tooltip={tip('odf.penLev')}
          onChange={(value) => change((target) => { target.penLev = value; })} />
        <ScalarField label="Knet" value={odf.knet} t={t} tooltip={tip('odf.knet')}
          onChange={(value) => change((target) => { target.knet = value; })} />
        <div className="scalar">
          <label>{odfTypeTip ? <InfoTooltip entry={odfTypeTip} focusable={false} openDelayMs={160}>ODFtype</InfoTooltip> : 'ODFtype'}</label>
          <output className="number">{odf.odfType}</output>
        </div>
      </div>
    </Section>
    {odf.sites.map((site, siteIndex) => <div key={siteIndex} data-odf-site={siteIndex}><Section title={`${t.site} ${siteIndex + 1} · ${t.coefficients}`}
      expanded={navigationSite === siteIndex}
      active={(site.rows ?? []).some((row) => row.rank > 0 && row.coefficients.some((param) => param.flag || param.value))}>
      <div className="scalar-grid">
        <ScalarField label="Jmx" value={site.jmx} t={t} choices={jmxChoices} tooltip={tip('odf.jmx')}
          onChange={(value) => change((target) => {
            const group = target.sites[siteIndex];
            group.jmx = value;
            updateRows(target, group, odfCoefficientOrder(target));
          })} />
        <ScalarField label="keyODF" value={site.keyOdf} t={t} tooltip={tip('odf.keyOdf')}
          onChange={(value) => change((target) => { target.sites[siteIndex].keyOdf = value; })} />
      </div>
      {(site.rows ?? []).map((row, rowIndex) => <div className="odf-row" key={row.rank}>
        <h3>{t.rank} {row.rank}</h3>
        {row.coefficients.map((param, i) => <ParameterField key={i} label={`C(${row.rank}, ${i * odfCoefficientOrder(odf)})`}
          parameterPath={`odf.sites.${siteIndex}.rows.${rowIndex}.coefficients.${i}.value`}
          formatKind="pot"
          t={t} value={param} options={[0, 1]} tooltip={tip('odf.coeff')} onChange={(value) => change((target) => {
            target.sites[siteIndex].rows![rowIndex].coefficients[i] = value;
          })} />)}
      </div>)}
    </Section></div>)}
  </fieldset>;
}
