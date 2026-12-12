import React, { useState } from 'react';
import { useI18n } from '../../../i18n';

/**
 * Demo QTO interaktif — ilustrasi cara kerja kalkulator volume.
 * Berlabel DEMO, angka contoh, TIDAK terhubung ke engine produksi.
 */

interface ElementDef {
  id: string;
  nameKey: string;
  dims: Array<{ key: string; labelKey: string; unitKey: string; def: number; step: number }>;
  formula: (d: Record<string, number>) => { labelKey: string; value: number; unit: string };
}

const ELEMENTS: ElementDef[] = [
  {
    id: 'balok',
    nameKey: 'landing.fiturb_qto_el_balok',
    dims: [
      { key: 'p', labelKey: 'landing.fiturb_qto_dim_length', unitKey: 'landing.fiturb_qto_unit_m', def: 4, step: 0.5 },
      { key: 'l', labelKey: 'landing.fiturb_qto_dim_width', unitKey: 'landing.fiturb_qto_unit_m', def: 0.25, step: 0.05 },
      { key: 't', labelKey: 'landing.fiturb_qto_dim_height', unitKey: 'landing.fiturb_qto_unit_m', def: 0.4, step: 0.05 },
      { key: 'n', labelKey: 'landing.fiturb_qto_dim_count', unitKey: 'landing.fiturb_qto_unit_pcs', def: 6, step: 1 },
    ],
    formula: (d) => ({ labelKey: 'landing.fiturb_qto_result_volume', value: d.p * d.l * d.t * d.n, unit: 'm³' }),
  },
  {
    id: 'kolom',
    nameKey: 'landing.fiturb_qto_el_kolom',
    dims: [
      { key: 't', labelKey: 'landing.fiturb_qto_dim_height', unitKey: 'landing.fiturb_qto_unit_m', def: 3.5, step: 0.25 },
      { key: 'l', labelKey: 'landing.fiturb_qto_dim_width', unitKey: 'landing.fiturb_qto_unit_m', def: 0.3, step: 0.05 },
      { key: 'w', labelKey: 'landing.fiturb_qto_dim_thickness', unitKey: 'landing.fiturb_qto_unit_m', def: 0.3, step: 0.05 },
      { key: 'n', labelKey: 'landing.fiturb_qto_dim_count', unitKey: 'landing.fiturb_qto_unit_pcs', def: 8, step: 1 },
    ],
    formula: (d) => ({ labelKey: 'landing.fiturb_qto_result_volume', value: d.t * d.l * d.w * d.n, unit: 'm³' }),
  },
  {
    id: 'pelat',
    nameKey: 'landing.fiturb_qto_el_pelat',
    dims: [
      { key: 'p', labelKey: 'landing.fiturb_qto_dim_length', unitKey: 'landing.fiturb_qto_unit_m', def: 6, step: 0.5 },
      { key: 'l', labelKey: 'landing.fiturb_qto_dim_width', unitKey: 'landing.fiturb_qto_unit_m', def: 4, step: 0.5 },
      { key: 't', labelKey: 'landing.fiturb_qto_dim_thickness', unitKey: 'landing.fiturb_qto_unit_m', def: 0.12, step: 0.02 },
      { key: 'n', labelKey: 'landing.fiturb_qto_dim_count', unitKey: 'landing.fiturb_qto_unit_pcs', def: 1, step: 1 },
    ],
    formula: (d) => ({ labelKey: 'landing.fiturb_qto_result_volume', value: d.p * d.l * d.t * d.n, unit: 'm³' }),
  },
  {
    id: 'dinding',
    nameKey: 'landing.fiturb_qto_el_dinding',
    dims: [
      { key: 'p', labelKey: 'landing.fiturb_qto_dim_length', unitKey: 'landing.fiturb_qto_unit_m', def: 12, step: 1 },
      { key: 't', labelKey: 'landing.fiturb_qto_dim_height', unitKey: 'landing.fiturb_qto_unit_m', def: 3.2, step: 0.2 },
      { key: 'n', labelKey: 'landing.fiturb_qto_dim_sides', unitKey: 'landing.fiturb_qto_unit_pcs', def: 2, step: 1 },
    ],
    formula: (d) => ({ labelKey: 'landing.fiturb_qto_result_area', value: d.p * d.t * d.n, unit: 'm²' }),
  },
];

const NUMBER_LOCALES: Record<string, string> = {
  id: 'id-ID',
  en: 'en-US',
  ja: 'ja-JP',
  zh: 'zh-CN',
};

export const QtoDemo: React.FC = () => {
  const { t, lang } = useI18n();
  const [elId, setElId] = useState('balok');
  const el = ELEMENTS.find((e) => e.id === elId)!;
  const [dims, setDims] = useState<Record<string, number>>(() =>
    Object.fromEntries(el.dims.map((d) => [d.key, d.def])),
  );

  // Artefak float dari step native input number (0.4 → 0.4000000059604645)
  // tidak boleh bocor ke nilai input: bulatkan ke 6 desimal saat menyimpan.
  const roundDim = (v: number): number => Number(v.toFixed(6));

  const selectEl = (id: string) => {
    const next = ELEMENTS.find((e) => e.id === id)!;
    setElId(id);
    setDims(Object.fromEntries(next.dims.map((d) => [d.key, d.def])));
  };

  const result = el.formula(dims);

  return (
    <div className="qto-demo" aria-label={t('landing.fiturb_qto_aria')}>
      <div className="qto-demo-badge">{t('landing.fiturb_qto_badge')}</div>

      <div className="qto-demo-tabs" role="tablist" aria-label={t('landing.fiturb_qto_tabs_aria')}>
        {ELEMENTS.map((e) => (
          <button
            key={e.id}
            role="tab"
            aria-selected={elId === e.id}
            className={`qto-demo-tab ${elId === e.id ? 'is-active' : ''}`}
            onClick={() => selectEl(e.id)}
          >
            {t(e.nameKey)}
          </button>
        ))}
      </div>

      <div className="qto-demo-body">
        <div className="qto-demo-inputs">
          {el.dims.map((d) => (
            <label key={d.key} className="qto-demo-field">
              <span>
                {t(d.labelKey)} <em>({t(d.unitKey)})</em>
              </span>
              <input
                type="number"
                min={0}
                step={d.step}
                value={dims[d.key]}
                onChange={(e) =>
                  setDims((prev) => ({
                    ...prev,
                    [d.key]: Math.max(0, roundDim(Number(e.target.value) || 0)),
                  }))
                }
                aria-label={t('landing.fiturb_qto_dim_aria')
                  .replace('{label}', t(d.labelKey))
                  .replace('{unit}', t(d.unitKey))}
              />
            </label>
          ))}
        </div>

        <div className="qto-demo-result">
          <div className="qto-demo-result-label">{t(result.labelKey)}</div>
          <div className="qto-demo-result-value">
            {result.value.toLocaleString(NUMBER_LOCALES[lang] ?? 'id-ID', { maximumFractionDigits: 2 })}{' '}
            <span>{result.unit}</span>
          </div>
          <p className="qto-demo-result-note">{t('landing.fiturb_qto_note')}</p>
        </div>
      </div>
    </div>
  );
};
