import { t } from './i18n.js'

// A custom period travels as "range:YYYY-MM-DD:YYYY-MM-DD" (the API turns it into Meta's exact time_range).
export const isoDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const swissDate = (iso) => iso.split('-').reverse().join('.')
export const isCustomPeriod = (value) => /^range:\d{4}-\d{2}-\d{2}:\d{4}-\d{2}-\d{2}$/.test(value || '')
export function periodLabel(value, presets) {
  if (isCustomPeriod(value)) { const [, from, to] = value.split(':'); return `${swissDate(from)} – ${swissDate(to)}` }
  return t((presets.find(([id]) => id === value) || presets[0])[1])
}

