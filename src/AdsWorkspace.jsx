import { useEffect, useMemo, useRef, useState } from 'react'
import { formatDate, formatDateTime, formatNumber, getLanguage, stepLabel, t } from './i18n.js'
import {
  applyOptimizations, checkAdQuality, createOptimizationFolder, deleteCreativeAsset, deleteTemplate, downloadLeadsCsv, editLaunchedCampaign, getCampaignTable, getCreativeAssets, getDaily,
  getKnowledge, getLaunches, getLeadsInPeriod, getOptimize, getOptimizeHistory, getPagePosts, getSettings, getStudioBrand, getTemplates,
  launchCampaign, listVacancies, money, moveCreativeAsset, saveLeadStatuses, pollStudioJob, regenerateCopy, regenerateImage, relativeTime, saveAutomation,
  saveBrandRules, setOptimizeMode, startCampaignPlan, syncLeads, undoOptimization, updateEntity, updateLead, uploadStudioImage, useResource,
} from './api.js'
import { AdPreview, Badge, Button, CreativeArt, EmptyState, ErrorState, Field, Icon, LoadingState, Modal, PageIntro, PeriodPicker, Spinner, Toggle } from './dashboardUI.jsx'
import { isCustomPeriod, periodLabel } from './period.js'

const PRESETS = [['today', 'Today'], ['last_7d', 'Last 7 days'], ['last_14d', 'Last 14 days'], ['last_30d', 'Last 30 days']]
const presetLabel = (value) => isCustomPeriod(value) ? periodLabel(value, PRESETS) : t((PRESETS.find(([id]) => id === value) || PRESETS[2])[1])

// ── Times: always absolute and 24-hour ("dd.MM.yyyy HH:mm"), Swiss time unless a zone is named ──
const ZURICH = 'Europe/Zurich'
const partsIn = (value, timeZone) => {
  const format = (zone) => new Intl.DateTimeFormat('en-GB', { timeZone: zone, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  let formatter
  try { formatter = format(timeZone || ZURICH) } catch { formatter = format(ZURICH) }
  return Object.fromEntries(formatter.formatToParts(new Date(value)).map((part) => [part.type, part.value]))
}
const validTime = (value) => Boolean(value) && !Number.isNaN(new Date(value).getTime())
const stamp = (value, timeZone = ZURICH) => {
  if (!validTime(value)) return '—'
  const p = partsIn(value, timeZone)
  return `${p.day}.${p.month}.${p.year} ${p.hour}:${p.minute}`
}
const zoneName = (zone) => String(zone || 'UTC').split('/').pop().replace(/_/g, ' ')
// The calendar day of a moment in Switzerland ("YYYY-MM-DD"), and day arithmetic on such days.
const swissDay = (value = new Date()) => { const p = partsIn(value, ZURICH); return `${p.year}-${p.month}-${p.day}` }
const addDays = (day, days) => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)) + days)).toISOString().slice(0, 10)
// A Swiss wall-clock time ("YYYY-MM-DDTHH:mm", as a datetime-local input holds it) as an absolute moment.
const swissMoment = (local) => {
  const guess = new Date(`${local}:00Z`)
  if (!local || Number.isNaN(guess.getTime())) return null
  const p = partsIn(guess, ZURICH)
  const shown = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute))
  return new Date(guess.getTime() - (shown - guess.getTime()))
}
const swissInput = (value) => { if (!validTime(value)) return ''; const p = partsIn(value, ZURICH); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}` }

// API messages with names or numbers in them, in the interface language (exact texts go through t()).
const LOCAL_MESSAGES = [
  [/^Meta doesn't know the place “(.+)”\. Did you mean: (.+)\?$/, 'Meta doesn’t know the place “{place}”. Did you mean: {list}?', ['place', 'list']],
  [/^Meta doesn't know the place “(.+)” in (.+)\. Check the spelling or enter a nearby larger town, e\.g\. “Schwyz \+ 25 km”\.$/, 'Meta doesn’t know the place “{place}” in {where}. Check the spelling or enter a nearby larger town, e.g. “Schwyz + 25 km”.', ['place', 'where']],
  [/^The radius must be between (\d+) and (\d+) km \(entered: (-?\d+) km\)\. Meta requires at least \d+ km for job ads\.$/, 'The radius must be between {min} and {max} km (entered: {n} km). Meta requires at least {min} km for job ads.', ['min', 'max', 'n']],
  [/^“(.+)” is not in (.+)\. Check the location\.$/, '“{place}” is not in {where}. Check the location.', ['place', 'where']],
  [/^Meta stored a different location than requested: (.+)\. Nothing was activated\. Check the location on the review screen and launch again\.$/, 'Meta stored a different location than requested: {problems}. Nothing was activated. Check the location on the review screen and launch again.', ['problems']],
  [/^The ads did not pass the quality check: (.+)\. Correct the texts \(or deselect them\) and launch again\.$/, 'The ads did not pass the quality check: {issues}. Correct the texts (or deselect them) and launch again.', ['issues']],
  [/^The Knowledge Base radius of (-?\d+) km is outside Meta's (\d+)–(\d+) km for job ads: (\d+) km is proposed\. Check the location before launching\.$/, 'The Knowledge Base radius of {kb} km is outside Meta’s {min}–{max} km for job ads: {n} km is proposed. Check the location before launching.', ['kb', 'min', 'max', 'n']],
  [/^Not recognised as countries \(ignored\): (.+)$/, 'Not recognised as countries (ignored): {list}', ['list']],
  [/^Before launching: (.+)\.$/, 'Before launching: {problems}.', ['problems']],
]
const LOCATION_TAIL = ' Enter the location on the review screen before launching.'
function localMessage(text) {
  const message = String(text ?? '')
  if (message.endsWith(LOCATION_TAIL) && message.length > LOCATION_TAIL.length) return `${localMessage(message.slice(0, -LOCATION_TAIL.length))} ${t(LOCATION_TAIL.trim())}`
  for (const [pattern, key, names] of LOCAL_MESSAGES) {
    const match = message.match(pattern)
    if (match) return t(key, Object.fromEntries(names.map((name, index) => [name, match[index + 1]])))
  }
  return t(message)
}

// Location as typed on the review screen: "City + N km" (25–80 km) or a whole country. Mirrors the API's check.
const COUNTRY_WORDS = /^(ganze\s+|gesamte\s+)?(schweiz|switzerland|suisse|svizzera|deutschland|germany|österreich|oesterreich|austria|liechtenstein)$/i
function checkLocation(text) {
  const value = String(text || '').trim()
  if (!value) return { ok: false, message: t('Enter where the job is: a city with a radius, e.g. “Schwyz + 25 km”, or “Ganze Schweiz”.') }
  if (COUNTRY_WORDS.test(value) || splitList(value).every((part) => COUNTRY_WORDS.test(part))) return { ok: true, country: true }
  const match = value.match(/(\d+(?:[.,]\d+)?)\s*(km|kilometer|kilometres?|kilometers?|mi|miles?)\b\)?\s*$/i)
  if (!match) return { ok: true, radius: null }
  const radius = Math.round(Number(match[1].replace(',', '.')) * (/^mi/i.test(match[2]) ? 1.609 : 1))
  if (radius < 25 || radius > 80) return { ok: false, message: t('The radius must be between {min} and {max} km (entered: {n} km). Meta requires at least {min} km for job ads.', { min: 25, max: 80, n: radius }) }
  return { ok: true, radius }
}

function MetaAccountStrip({ connected, status, onManage, datePreset, setDatePreset }) {
  const account = status?.ad_account
  return (
    <section className={`db-meta-strip db-card ${connected ? '' : 'disconnected'}`}>
      <img className="db-meta-logo" src="/social_logos/meta.png" alt="" /><div><span className="db-eyebrow">{t('Meta ads connection')}</span><h3>{connected ? (account?.name || t('No ad account selected')) : t('No Meta Ads account connected')}</h3><p>{connected ? [status?.page?.page_name || t('No Page selected'), account?.currency, account?.status_label].filter(Boolean).join(' · ') : t('Connect an account to build and manage real campaigns.')}</p></div>
      {connected ? <><div className="db-meta-health"><i /> {t('Connected')}</div>{setDatePreset && <PeriodPicker label={t('Reporting')} value={datePreset} onChange={setDatePreset} presets={PRESETS} />}</> : null}
      <Button variant="secondary" icon="settings" onClick={onManage}>{connected ? t('Manage') : t('Connect Meta')}</Button>
    </section>
  )
}

const AD_STEPS = ['Promote', 'Build', 'Review', 'Launch']
const PLACEMENTS = ['Facebook Feed', 'Instagram Feed', 'Instagram Stories', 'Facebook Reels', 'Instagram Reels']
const PLACEMENT_KEYS = { 'Facebook Feed': 'facebook_feed', 'Instagram Feed': 'instagram_feed', 'Instagram Stories': 'instagram_stories', 'Facebook Reels': 'facebook_reels', 'Instagram Reels': 'instagram_reels' }
const PLACEMENT_LABELS = Object.fromEntries(Object.entries(PLACEMENT_KEYS).map(([label, key]) => [key, label]))
const GENERATE_STEPS = { brand: 0, offer: 1, audience: 2, copy: 3, visuals: 4, assemble: 5, done: 6 }
const LAUNCH_STEPS = { lead_form: 0, campaign: 1, adset: 2, ads: 3, optimize: 4, done: 6 }
const KIND_LABELS = { generated: 'AI styled', styled: 'AI styled', overlay: 'Branded', upload: 'Uploaded', brand: 'Brand asset', post: 'From your post' }
const STANDARD_QUESTIONS = { 'full name': 'FULL_NAME', name: 'FULL_NAME', email: 'EMAIL', 'email address': 'EMAIL', phone: 'PHONE', 'phone number': 'PHONE' }
const splitList = (value) => String(value || '').split(/[,;\n]/).map((item) => item.trim()).filter(Boolean)
const DURATIONS = [7, 14, 21, 30, 60]

function AdStepper({ stage }) {
  const active = stage === 4 ? 4 : stage
  return <ol className="db-flow-stepper ad">{AD_STEPS.map((label, index) => <li className={index < active ? 'done' : index === active ? 'active' : ''} key={label}><span>{index < active ? <Icon name="check" size={13} /> : index + 1}</span><b>{t(label)}</b>{index < AD_STEPS.length - 1 && <i />}</li>)}</ol>
}

function JobSteps({ labels, current }) {
  return <div className="db-job-steps">{labels.map((item, index) => <span className={index < current ? 'done' : index === current ? 'active' : ''} key={item}><i>{index < current ? <Icon name="check" size={12} /> : index + 1}</i>{t(item)}</span>)}</div>
}

// Meta's Employment category is always on for job ads: shown switched on and locked, with the reason.
const EMPLOYMENT_LOCK_REASON = 'Required by Meta for job ads (special ad category “Employment”) and therefore always on. Meta does not allow targeting by age, gender, postcode or detailed interests here, and the radius around a city must be at least 25 km. You choose the location, radius, placements, budget and texts.'
function EmploymentLock() {
  return <div className="db-toggle-row on db-locked-toggle" role="switch" aria-checked="true" aria-disabled="true" title={t(EMPLOYMENT_LOCK_REASON)}><span className="db-toggle"><i /></span><span><b>{t('Employment-safe targeting')} <Badge tone="gray">{t('Locked')}</Badge></b><small>{t(EMPLOYMENT_LOCK_REASON)}</small></span></div>
}

function CampaignTarget({ form, setForm, onBuild, busy, vacancies, templates, pagePosts, brand, onSaveRules, savingRules }) {
  const kinds = [
    ['vacancy', 'Open vacancy', 'Turn a saved role into a complete recruitment campaign.', 'file'],
    ['custom', 'Custom offer', 'Provide a campaign offer and destination.', 'file'],
    ['post', 'Facebook post', 'Promote an existing connected Page post.', 'content'],
  ]
  const togglePlacement = (item) => setForm({ ...form, placements: form.placements.includes(item) ? form.placements.filter((value) => value !== item) : [...form.placements, item] })
  const chooseVacancy = (id) => {
    const vacancy = vacancies.find((item) => item.id === id)
    setForm({ ...form, vacancy: id, url: /^https?:\/\//.test(vacancy?.application || '') ? vacancy.application : form.url })
  }
  const [customDuration, setCustomDuration] = useState(() => !DURATIONS.includes(Number(form.duration)))
  const chooseDuration = (value) => { setCustomDuration(value === 'custom'); if (value !== 'custom') setForm({ ...form, duration: value }) }
  // The API accepts whole days from 3 to 90.
  const validDuration = Number.isInteger(Number(form.duration)) && Number(form.duration) >= 3 && Number(form.duration) <= 90
  const blocked = !validDuration || (form.kind === 'vacancy' && !form.vacancy) || (form.kind === 'custom' && (!form.offer || !form.url)) || (form.kind === 'post' && !form.post) || !form.placements.length
  return <div className="db-ad-target-grid">
    <div className="db-ad-target-main">
      <section className="db-card"><div className="db-section-heading"><span><Icon name="target" size={18} /></span><div><h2>{t('What are you promoting?')}</h2><p>{t('The campaign stays fully editable before anything is sent to Meta.')}</p></div><Badge tone="orange">{t('Employment · required')}</Badge></div><div className="db-choice-grid three">{kinds.map(([id, title, body, icon]) => <button className={form.kind === id ? 'active' : ''} onClick={() => setForm({ ...form, kind: id })} key={id}><span><Icon name={icon} size={19} /></span><b>{t(title)}</b><small>{t(body)}</small>{form.kind === id && <i><Icon name="check" size={13} /></i>}</button>)}</div>
        {form.kind === 'vacancy' && <div className="db-form-grid two"><Field label={t('Vacancy')}>{vacancies.length ? <select value={form.vacancy} onChange={(event) => chooseVacancy(event.target.value)}>{vacancies.map((vacancy) => <option value={vacancy.id} key={vacancy.id}>{vacancy.title} · {vacancy.location}</option>)}</select> : <input value="" readOnly placeholder={t('Add a vacancy first')} />}</Field><Field label={t('Application URL')}><input value={form.url} onChange={(event) => setForm({ ...form, url: event.target.value })} placeholder="https://…" /></Field></div>}
        {form.kind === 'custom' && <div className="db-form-grid two"><Field label={t('Offer title')}><input value={form.offer} onChange={(event) => setForm({ ...form, offer: event.target.value })} /></Field><Field label={t('Landing-page URL')}><input value={form.url} onChange={(event) => setForm({ ...form, url: event.target.value })} placeholder="https://…" /></Field></div>}
        {form.kind === 'post' && (pagePosts.loading ? <p className="db-helper">{t('Loading your Page posts…')}</p> : pagePosts.error ? <p className="db-warning is-error">{pagePosts.error.message}</p> : (pagePosts.data || []).length ? <div className="db-promotable-posts">{pagePosts.data.slice(0, 8).map((post) => { const title = (post.message || t('Untitled post')).split('\n')[0].slice(0, 60); return <button className={form.post === post.post_id ? 'active' : ''} onClick={() => setForm({ ...form, post: post.post_id })} key={post.post_id}>{post.picture_url ? <img className="db-promote-shot" src={post.picture_url} alt="" /> : <CreativeArt compact theme={title.toUpperCase()} />}<span><b>{title}</b><small>{t('Published')} {formatDate(post.created_time)}</small></span>{form.post === post.post_id && <i className="db-channel-check"><Icon name="check" size={12} /></i>}</button> })}</div> : <p className="db-helper">{t('No published posts were found on the connected Page.')}</p>)}
        <Field label={t('Campaign brief (optional)')} hint={t('Share the offer, audience, proof points, or constraints that matter most.')}><textarea rows="4" value={form.brief} onChange={(event) => setForm({ ...form, brief: event.target.value })} /></Field>
      </section>
      <section className="db-card"><div className="db-section-heading compact"><span><Icon name="settings" size={18} /></span><div><h2>{t('Generation options')}</h2><p>{t('Shape the first plan. You can refine every setting later.')}</p></div></div><div className="db-form-grid two"><Field label={t('Duration')}><select value={customDuration ? 'custom' : form.duration} onChange={(event) => chooseDuration(event.target.value)}>{DURATIONS.map((days) => <option value={days} key={days}>{t('{n} days', { n: days })}</option>)}<option value="custom">{t('Custom')}</option></select></Field>{customDuration && <Field label={t('Duration (days)')} hint={t('Between 3 and 90 days.')}><input type="number" min="3" max="90" value={form.duration} onChange={(event) => setForm({ ...form, duration: event.target.value })} /></Field>}<Field label={t('Copy variants')}><select value={form.variants} onChange={(event) => setForm({ ...form, variants: event.target.value })}>{[1, 2, 3, 4, 5].map((count) => <option value={count} key={count}>{count === 1 ? t('1 variant') : t('{n} variants', { n: count })}</option>)}</select></Field><Field label={t('Starting template')}><select value={form.template} onChange={(event) => setForm({ ...form, template: event.target.value })}><option value="">{t('Generate fresh')}</option>{templates.map((item) => <option value={item.template_id} key={item.template_id}>{item.name}</option>)}</select></Field><Field label={t('Target countries')}><input value={form.countries} onChange={(event) => setForm({ ...form, countries: event.target.value })} placeholder={t('Switzerland, Germany')} /></Field><Toggle checked={form.aiImages} onChange={(value) => setForm({ ...form, aiImages: value })} label={t('AI-styled images')} hint={t('Add fresh visual directions.')} /><EmploymentLock /></div><Field label={t('Placements')}><div className="db-select-pills">{PLACEMENTS.map((item) => <button className={form.placements.includes(item) ? 'active' : ''} onClick={() => togglePlacement(item)} key={item}>{form.placements.includes(item) && <Icon name="check" size={12} />}{t(item)}</button>)}</div></Field></section>
    </div>
    <aside className="db-ad-target-aside"><section className="db-card"><span className="db-eyebrow"><Icon name="spark" size={14} /> {t('Brand rules')}</span><h3>{brand?.business_name || t('Your brand')}</h3><p>{[brand?.industry, brand?.tagline || brand?.tone].filter(Boolean).join(' · ') || t('Set your brand in the Knowledge Base.')}</p><Field label={t('Tone')}><input value={form.tone} onChange={(event) => setForm({ ...form, tone: event.target.value })} /></Field><Field label={t('Never use')}><input value={form.banned} onChange={(event) => setForm({ ...form, banned: event.target.value })} /></Field><Field label={t('Must include')}><input value={form.required} onChange={(event) => setForm({ ...form, required: event.target.value })} /></Field><div className="db-form-grid two"><Toggle checked={form.emojis} onChange={(value) => setForm({ ...form, emojis: value })} label={t('Emojis')} /><Toggle checked={form.hashtags} onChange={(value) => setForm({ ...form, hashtags: value })} label={t('Hashtags')} /></div><Button variant="secondary" className="full" icon="check" disabled={savingRules} onClick={onSaveRules}>{savingRules ? t('Saving…') : t('Save brand rules')}</Button></section><Button className="full large" icon="spark" disabled={busy || blocked} onClick={onBuild}>{t('Build my campaign')}</Button><p className="db-safe-note"><Icon name="info" size={14} /> {t('Nothing goes live without your approval.')}</p></aside>
  </div>
}

function toQuestionModels(labels, original) {
  return labels.map((label) => label.trim()).filter(Boolean).map((label) => {
    const known = original.find((question) => (question.label || '').toLowerCase() === label.toLowerCase())
    if (known) return known
    const standard = STANDARD_QUESTIONS[label.toLowerCase()]
    if (standard) return { type: standard, key: standard, label }
    return { type: 'CUSTOM', key: label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'question', label }
  })
}

// Per-day amount: the daily budget, or the lifetime total spread over the campaign's days.
const perDay = (plan) => (plan.budgetType === 'lifetime' ? Number(plan.total || 0) / Math.max(1, Number(plan.duration) || 1) : Number(plan.budget || 0))

// The review screen's copy and image cards ↔ the API's CopyVariant / ImageVariant.
const asCopy = (variant) => ({ id: variant.variant_id, angleKey: variant.angle, angle: variant.angle_label, headline: variant.headline, primary: variant.primary_text, description: variant.description, cta: variant.call_to_action, reel: variant.reel_script || null, selected: variant.selected ?? true, warnings: variant.warnings || [], quality: variant.quality || null, edited: false })
const asCreative = (variant) => ({ id: variant.asset_id, name: variant.label, kind: KIND_LABELS[variant.kind] || variant.kind, rawKind: variant.kind, imageUrl: variant.url, selected: variant.selected ?? true, quality: variant.quality || null, sourcePost: variant.source_post_id || null })
const copyModel = (copy) => ({ variant_id: copy.id, angle: copy.angleKey, angle_label: copy.angle, primary_text: copy.primary, headline: copy.headline, description: copy.description || null, call_to_action: copy.cta, reel_script: copy.reel || null, selected: copy.selected, warnings: [], quality: copy.edited ? null : copy.quality })
const imageModel = (creative) => ({ asset_id: creative.id, url: creative.imageUrl, kind: creative.rawKind || 'upload', label: creative.name, selected: creative.selected, source_post_id: creative.sourcePost, quality: creative.quality })

const QUALITY_STATES = { passed: ['lime', 'Quality check passed'], corrected: ['blue', 'Auto-corrected'], blocked: ['red', 'Blocked by the quality check'], unchecked: ['gray', 'Not checked'] }
const FIELD_LABELS = { primary_text: 'Primary text', headline: 'Headline', description: 'Description' }
const issueText = (issue) => `${t(issue.message || issue.kind || 'Problem')}${issue.original && issue.suggestion ? ` („${issue.original}“ → „${issue.suggestion}“)` : ''}`

// The quality gate's verdict on one ad text: passed, auto-corrected (before → after), blocked (with reasons) or not checked.
function CopyQuality({ copy }) {
  const quality = copy.quality
  const status = copy.edited ? 'unchecked' : quality?.status || 'unchecked'
  const [tone, label] = QUALITY_STATES[status] || QUALITY_STATES.unchecked
  const issues = copy.edited ? [] : (quality?.issues || [])
  return <div className={`db-quality-note ${status}`}>
    <Badge tone={tone}>{t(label)}{!copy.edited && typeof quality?.score === 'number' ? ` · ${quality.score}/100` : ''}</Badge>
    {copy.edited && <small>{t('Edited after the last check. Use “Check quality”, or it is checked again at launch.')}</small>}
    {!copy.edited && status === 'corrected' && (quality.changes || []).length > 0 && <ul className="db-quality-changes">{quality.changes.map((change) => <li key={change.field}><b>{t(FIELD_LABELS[change.field] || change.field)}</b><span className="before">{change.before}</span><span className="after">{change.after}</span></li>)}</ul>}
    {issues.length > 0 && <ul className="db-quality-issues">{issues.map((issue, index) => <li key={index} className={issue.severity === 'error' ? 'error' : 'warning'}>{issueText(issue)}</li>)}</ul>}
    {!copy.edited && quality?.message && <small>{t(quality.message)}</small>}
  </div>
}

function ImageQuality({ quality }) {
  if (!quality) return null
  if (quality.status === 'blocked') return <div className="db-quality-note blocked"><Badge tone="red">{t('Text in the image failed the check')}</Badge><ul className="db-quality-issues">{(quality.issues || []).map((issue, index) => <li key={index} className="error">{issueText(issue)}</li>)}</ul></div>
  if (quality.status === 'unchecked') return <div className="db-quality-note unchecked"><Badge tone="gray">{t('Image text not checked')}</Badge></div>
  return <div className="db-quality-note passed"><Badge tone="lime">{t('Image text checked')}</Badge></div>
}

// Editing a launched campaign: what changes in place and what is replaced.
function EditBanner({ edit }) {
  return <section className="db-card db-edit-banner">
    <div><Badge tone={edit.running ? 'lime' : 'orange'}>{edit.running ? t('Live in Meta') : t('Paused in Meta')}</Badge><h3>{t('You are editing a launched campaign')}</h3>
      <p>{edit.running ? t('Saving updates the same campaign, ad set and ads in Meta. The campaign keeps running.') : t('Saving updates the same campaign, ad set and ads in Meta. The campaign stays paused unless you choose “Save and go live”.')}</p></div>
    <ul>
      <li><b>{t('Changed in place:')}</b> {t('budget, end date, names, location and radius, placements')}{edit.started ? '' : t(', start date')}.</li>
      <li><b>{t('New ads:')}</b> {t('changed texts or images. Meta can’t change the content of an existing ad, so new ads are created and the old ones are paused; their results stay in the reports.')}</li>
      <li><b>{t('New lead form:')}</b> {t('only if the questions, the privacy URL or the thank-you text changed. The old form and all leads received through it stay in the lead center.')}</li>
      {edit.started && <li><b>{t('Start date:')}</b> {t('the campaign has already started, so its start can’t be changed.')}</li>}
    </ul>
  </section>
}

function CampaignReview({ plan, setPlan, raw, copies, setCopies, creatives, setCreatives, onLaunch, onReset, launching, jobId, notify, currency, problem }) {
  const fileInput = useRef(null)
  const [working, setWorking] = useState('')
  const [refining, setRefining] = useState(null)
  const edit = raw.edit || null
  // The clock for "start in the past" checks, refreshed every minute.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 60000); return () => window.clearInterval(timer) }, [])
  const selectedCopies = copies.filter((item) => item.selected)
  const selectedCreatives = creatives.filter((item) => item.selected)
  const adCount = Math.min(6, selectedCopies.length * selectedCreatives.length)
  const textFields = ['primary', 'headline', 'description']
  const patchCopy = (id, patch) => setCopies((current) => current.map((item) => item.id === id ? { ...item, ...patch, edited: item.edited || Object.keys(patch).some((key) => textFields.includes(key)) } : item))
  const run = async (key, work) => { setWorking(key); try { await work() } catch (failure) { notify(localMessage(failure.message), 'error') } finally { setWorking('') } }
  const upload = (file) => file && run('upload', async () => { const added = await uploadStudioImage(file, jobId); setCreatives((current) => [...current, ...added.map(asCreative)]) })
  const addCopy = () => run('copy', async () => { const variant = await regenerateCopy({ job_id: jobId }); setCopies((current) => [...current, asCopy(variant)]) })
  const rewriteCopy = (copy) => run(`rewrite-${copy.id}`, async () => {
    const variant = await regenerateCopy({ job_id: jobId, angle: copy.angleKey, instruction: `Rewrite this ${copy.angle} variant with a fresh hook${plan.language ? ` in ${plan.language}` : ''}. The current version: ${copy.primary}` })
    setCopies((current) => current.map((item) => item.id === copy.id ? { ...asCopy(variant), selected: copy.selected } : item))
  })
  const addCreative = () => run('image', async () => { const variant = await regenerateImage({ job_id: jobId, mode: 'generated' }); setCreatives((current) => [...current, asCreative(variant)]) })
  // Restyles the picture from the prompt. The original stays in the list, unselected, so it can be picked again.
  const refineCreative = () => run('refine', async () => {
    const variant = await regenerateImage({ job_id: jobId, mode: 'styled', asset_id: refining.id, prompt: refining.prompt.trim() })
    setCreatives((current) => [...current.map((item) => item.id === refining.id ? { ...item, selected: false } : item), asCreative(variant)])
    setRefining(null)
  })
  // "Check quality": the texts as edited now go through the quality gate; corrections are applied and shown.
  const checkQuality = () => run('quality', async () => {
    const result = await checkAdQuality(copies.map(copyModel), creatives.map(imageModel))
    const checked = Object.fromEntries((result.copy_variants || []).map((variant) => [variant.variant_id, variant]))
    setCopies((current) => current.map((item) => checked[item.id] ? { ...asCopy(checked[item.id]), selected: item.selected } : item))
    const state = result.quality?.status
    notify(state === 'blocked' ? t('Some texts did not pass the quality check. See the reasons under each text.') : state === 'unchecked' ? t('The quality check could not run. Try again in a moment.') : state === 'corrected' ? t('Quality checked. Corrections were applied; see before → after under each text.') : t('Quality checked. All texts passed.'), state === 'blocked' || state === 'unchecked' ? 'error' : 'success')
  })
  const moveQuestion = (index, offset) => {
    const questions = [...plan.form.questions]
    ;[questions[index], questions[index + offset]] = [questions[index + offset], questions[index]]
    setPlan({ ...plan, form: { ...plan.form, questions } })
  }
  const minBudget = (raw.budget.min_daily_budget || 500) / 100
  const location = checkLocation(plan.location)
  const accountZone = raw.budget.timezone || 'UTC'
  const fixedStart = edit?.started ? edit.start_time : null
  const startMoment = fixedStart ? new Date(fixedStart) : plan.startAt ? swissMoment(plan.startAt) : null
  const startTooSoon = !fixedStart && startMoment && startMoment.getTime() < now + 10 * 60000
  const startLocal = startMoment ? swissInput(startMoment) : ''
  const endMoment = startLocal ? swissMoment(`${addDays(startLocal.slice(0, 10), Number(plan.duration) || 0)}${startLocal.slice(10)}`) : null
  const sameZone = accountZone === ZURICH
  const zoneLine = (moment) => sameZone ? `${stamp(moment)} (${t('Swiss time')})` : `${stamp(moment)} ${t('Zurich')} = ${stamp(moment, accountZone)} ${zoneName(accountZone)}`
  const qualityBlocked = selectedCopies.some((copy) => !copy.edited && copy.quality?.status === 'blocked') || selectedCreatives.some((creative) => creative.quality?.status === 'blocked')
  const ready = adCount > 0 && plan.form.questions.some((question) => question.trim()) && plan.form.privacy.startsWith('http') && perDay(plan) >= minBudget && plan.placements.length > 0 && location.ok && !qualityBlocked
  const notes = (raw.audience.notes || []).filter((note) => !/^Employment special ad category/.test(note))
  const launchLabel = edit
    ? (launching ? t('Saving in Meta…') : edit.running ? t('Save changes (stays live)') : plan.goLive ? t('Save and go live') : t('Save changes (stays paused)'))
    : plan.goLive ? (launching ? t('Launching…') : adCount === 1 ? t('Launch 1 ad') : t('Launch {n} ads', { n: adCount })) : (launching ? t('Creating paused…') : adCount === 1 ? t('Create 1 ad paused in Meta') : t('Create {n} ads paused in Meta', { n: adCount }))
  return <div className="db-campaign-review">
    <div className="db-review-head db-card"><div><Badge>{edit ? t('Edit campaign') : t('Ready to review')}</Badge><h2>{raw.campaign_name}</h2><p>{edit ? t('The current values from Meta. Change what you need and save.') : raw.offer.kind === 'vacancy' ? t('Generated from the vacancy, Knowledge Base and connected Page.') : t('Generated from the brief, Knowledge Base and connected Page.')}</p></div><div><strong>{adCount}</strong><span>{t('ads selected')}</span></div></div>
    {edit && <EditBanner edit={edit} />}
    {raw.warnings?.length > 0 && <p className="db-warning">{raw.warnings.map(localMessage).join(' ')}</p>}
    {problem && <div className="db-warning is-error db-launch-problem"><b>{problem.message}</b>{problem.issues?.length > 0 && <ul>{problem.issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul>}</div>}
    <div className="db-campaign-review-grid"><div className="db-review-stack">
      <section className="db-card"><div className="db-card-title"><div><span>01</span><h3>{t('Copy angles')} <small>{t('{n} selected', { n: selectedCopies.length })}</small></h3></div><div><Button variant="ghost" icon="check" disabled={Boolean(working) || !copies.length} onClick={checkQuality}>{working === 'quality' ? t('Checking…') : t('Check quality')}</Button><Button variant="soft" icon="refresh" disabled={Boolean(working)} onClick={addCopy}>{working === 'copy' ? t('Writing…') : t('Another angle')}</Button></div></div><div className="db-copy-variants">{copies.map((copy) => <article className={copy.selected ? 'selected' : ''} key={copy.id}><button className="db-select-check" onClick={() => patchCopy(copy.id, { selected: !copy.selected })}>{copy.selected && <Icon name="check" size={13} />}</button><Badge tone="blue">{t(copy.angle)}</Badge><Field label={t('Primary text')} hint={t('Line breaks are kept: an empty line starts a new paragraph.')}><textarea rows="6" value={copy.primary} onChange={(event) => patchCopy(copy.id, { primary: event.target.value })} /></Field><Field label={t('Headline')}><input value={copy.headline} maxLength="60" onChange={(event) => patchCopy(copy.id, { headline: event.target.value })} /></Field><Field label={t('Call to action')}><select value={copy.cta} onChange={(event) => patchCopy(copy.id, { cta: event.target.value })}><option value="APPLY_NOW">{t('APPLY NOW')}</option><option value="SIGN_UP">{t('SIGN UP')}</option><option value="LEARN_MORE">{t('LEARN MORE')}</option><option value="GET_QUOTE">{t('GET QUOTE')}</option><option value="SUBSCRIBE">{t('SUBSCRIBE')}</option></select></Field>{copy.warnings?.length > 0 && <p className="db-warning">{copy.warnings.map(localMessage).join(' ')}</p>}<CopyQuality copy={copy} /><button className="db-text-action" disabled={Boolean(working)} onClick={() => rewriteCopy(copy)}><Icon name="spark" size={13} /> {working === `rewrite-${copy.id}` ? t('Rewriting…') : t('Rewrite this angle')}</button></article>)}</div></section>
      <section className="db-card"><div className="db-card-title"><div><span>02</span><h3>{t('Creative directions')} <small>{t('{n} selected', { n: selectedCreatives.length })}</small></h3></div><div><Button variant="ghost" icon="upload" disabled={Boolean(working)} onClick={() => fileInput.current?.click()}>{working === 'upload' ? t('Uploading…') : t('Upload')}</Button><Button variant="soft" icon="spark" disabled={Boolean(working)} onClick={addCreative}>{working === 'image' ? t('Generating…') : t('Generate')}</Button><input ref={fileInput} type="file" accept="image/*" hidden onChange={(event) => { upload(event.target.files?.[0]); event.target.value = '' }} /></div></div>{creatives.length ? <div className="db-creative-variants">{creatives.map((creative) => <article className={creative.selected ? 'selected' : ''} key={creative.id}><button onClick={() => setCreatives((current) => current.map((item) => item.id === creative.id ? { ...item, selected: !item.selected } : item))}><img className="db-creative-shot" src={creative.imageUrl} alt="" /><i>{creative.selected && <Icon name="check" size={13} />}</i></button><div><b>{t(creative.name)}</b><Badge tone="gray">{t(creative.kind)}</Badge><ImageQuality quality={creative.quality} />{(creative.rawKind === 'generated' || creative.rawKind === 'styled') && <button type="button" className="db-text-action" disabled={Boolean(working)} onClick={() => setRefining({ id: creative.id, name: creative.name, imageUrl: creative.imageUrl, prompt: '' })}><Icon name="spark" size={13} /> {t('Refine with a prompt')}</button>}</div></article>)}</div> : <p className="db-helper">{t('No images yet. Upload one or generate a new visual direction.')}</p>}{refining && <div className="db-image-refine"><img src={refining.imageUrl} alt={refining.name} /><div><Field label={t('What should change?')} hint={t('Changes the look only (light, colour, mood). People and objects stay as they are.')}><textarea rows="2" maxLength="500" value={refining.prompt} onChange={(event) => setRefining({ ...refining, prompt: event.target.value })} placeholder={t('e.g. warmer evening light')} /></Field><footer><Button variant="ghost" disabled={working === 'refine'} onClick={() => setRefining(null)}>{t('Cancel')}</Button><Button icon="spark" disabled={!refining.prompt.trim() || Boolean(working)} onClick={refineCreative}>{working === 'refine' ? t('Refining…') : t('Refine image')}</Button></footer></div></div>}</section>
      <Button variant="ghost" icon="refresh" onClick={onReset}>{edit ? t('Cancel editing') : t('Start over')}</Button>
    </div><aside className="db-review-sidebar">
      {selectedCopies[0] && selectedCreatives[0] && <AdPreview headline={selectedCopies[0].headline} primary={selectedCopies[0].primary} cta={selectedCopies[0].cta} imageUrl={selectedCreatives[0].imageUrl} />}
      <section className="db-card db-employment-audience"><h3><Icon name="target" size={17} /> {t('Employment audience')}</h3><p>{t('Meta’s required special ad category is applied automatically. These details help macher.ki keep the audience clear and policy-safe.')}</p><div className="db-form-grid two"><Field label={t('Special ad category')}><input value={t('Employment')} readOnly /></Field><Field label={t('Location')} hint={t('City + radius (25–80 km), e.g. “Schwyz + 25 km”, or a whole country, e.g. “Ganze Schweiz”.')}><input className={location.ok ? '' : 'is-invalid'} value={plan.location} placeholder={t('e.g. Schwyz + 25 km')} onChange={(event) => setPlan({ ...plan, location: event.target.value })} /></Field><Field label={t('Department')}><input value={plan.department} onChange={(event) => setPlan({ ...plan, department: event.target.value })} /></Field><Field label={t('Work model')}><select value={plan.workModel} onChange={(event) => setPlan({ ...plan, workModel: event.target.value })}><option value="Hybrid">{t('Hybrid')}</option><option value="On-site">{t('On-site')}</option><option value="Remote">{t('Remote')}</option></select></Field><Field label={t('Primary language')}><select value={plan.language} onChange={(event) => setPlan({ ...plan, language: event.target.value })}>{[...new Set([plan.language, 'German', 'French', 'Italian', 'English'])].filter(Boolean).map((language) => <option key={language} value={language}>{t(language)}</option>)}</select></Field></div>
        {!location.ok ? <p className="db-warning is-error">{location.message}</p> : <p className="db-helper db-location-target"><Icon name="globe" size={13} /> {plan.location.trim() === (raw.details?.generated_location || '') && raw.audience.geo_summary ? t('Meta targets: {place}', { place: raw.audience.geo_summary.replace(/^All of (.+)$/, (_, list) => t('Whole country: {countries}', { countries: list.split(', ').map((name) => t(name)).join(', ') })) }) : t('Checked against Meta’s place list when you launch: only an exact match is used, otherwise you get suggestions.')}</p>}
        {notes.length > 0 && <ul className="db-plan-notes">{notes.map((note) => <li key={note}>{localMessage(note)}</li>)}</ul>}
        <EmploymentLock />
        <Field label={t('Placements')}><div className="db-select-pills small">{PLACEMENTS.map((item) => <button className={plan.placements.includes(item) ? 'active' : ''} onClick={() => setPlan({ ...plan, placements: plan.placements.includes(item) ? plan.placements.filter((value) => value !== item) : [...plan.placements, item] })} key={item}>{t(item)}</button>)}</div></Field></section>
      <section className="db-card"><h3><Icon name="wallet" size={17} /> {t('Budget & schedule')}</h3><div className="db-view-switch" role="radiogroup" aria-label={t('Budget type')}><button type="button" role="radio" aria-checked={plan.budgetType !== 'lifetime'} className={plan.budgetType !== 'lifetime' ? 'active' : ''} onClick={() => setPlan({ ...plan, budgetType: 'daily', budget: Number(perDay(plan).toFixed(2)) })}>{t('Daily budget')}</button><button type="button" role="radio" aria-checked={plan.budgetType === 'lifetime'} className={plan.budgetType === 'lifetime' ? 'active' : ''} onClick={() => setPlan({ ...plan, budgetType: 'lifetime', total: Math.round(Number(plan.budget) * Number(plan.duration)) })}>{t('Lifetime budget')}</button></div>{edit && plan.budgetType !== raw.budget.budget_type && <p className="db-warning">{t('Changing the budget type replaces the ad set in Meta (the old one is archived with its results).')}</p>}<div className="db-form-grid two">{plan.budgetType === 'lifetime' ? <Field label={t('Total budget for the campaign ({currency})', { currency })}><input type="number" min={Math.ceil(minBudget * Number(plan.duration))} step="0.01" value={plan.total} onChange={(event) => setPlan({ ...plan, total: event.target.value })} /></Field> : <Field label={t('Daily budget ({currency})', { currency })}><input type="number" min={minBudget} step="0.01" value={plan.budget} onChange={(event) => setPlan({ ...plan, budget: event.target.value })} /></Field>}<Field label={t('Duration (days)')}><input type="number" min="3" max="90" value={plan.duration} onChange={(event) => setPlan({ ...plan, duration: event.target.value })} /></Field>
        {fixedStart ? <Field label={t('Start (Swiss time)')} hint={t('Already started: the start can’t be changed.')}><input value={stamp(fixedStart)} readOnly /></Field> : <Field label={t('Start (Swiss time)')} hint={t('Empty = about 20 minutes after launch.')}><input type="datetime-local" value={plan.startAt || ''} min={swissInput(new Date(now + 15 * 60000))} onChange={(event) => setPlan({ ...plan, startAt: event.target.value })} /></Field>}</div>
        <p className="db-helper">{plan.budgetType === 'lifetime' ? t('Meta spreads {total} over {n} days (about {day}/day).', { total: money(Number(plan.total), currency, 2), n: plan.duration, day: money(perDay(plan), currency) }) : <>{t('Estimated total:')} {money(Number(plan.budget) * Number(plan.duration), currency, 2)}</>} {t('· minimum')} {money(minBudget, currency)}{t('/day')}</p>
        <dl className="db-schedule-lines"><div><dt>{t('Start')}</dt><dd>{startMoment ? zoneLine(startMoment) : t('About 20 minutes after launch')}</dd></div><div><dt>{t('End')}</dt><dd>{endMoment ? zoneLine(endMoment) : t('{n} days after the start, at the same time', { n: plan.duration })}</dd></div></dl>
        {startTooSoon && <p className="db-warning">{t('This start is less than 10 minutes away. Meta then starts about 20 minutes after launch.')}</p>}
        {!sameZone && <p className="db-helper">{t('All times here are Swiss time (Zurich). Your Meta ad account runs in the {zone} time zone, so Ads Manager shows the same moment {offset}: that is the same start, not a mistake.', { zone: zoneName(accountZone), offset: startMoment ? t('as {time} ({zone})', { time: stamp(startMoment, accountZone), zone: zoneName(accountZone) }) : t('in its own time') })}</p>}
      </section>
      <section className="db-card db-lead-form-builder"><h3><Icon name="file" size={17} /> {t('Lead form')}</h3>{edit && <p className="db-helper">{t('The questions, privacy URL and thank-you text decide whether a new form is needed. Renaming alone keeps the current form.')}</p>}<Field label={t('Form name')}><input value={plan.form.name} onChange={(event) => setPlan({ ...plan, form: { ...plan.form, name: event.target.value } })} /></Field><Field label={t('Privacy policy URL')}><input value={plan.form.privacy} onChange={(event) => setPlan({ ...plan, form: { ...plan.form, privacy: event.target.value } })} /></Field><Field label={t('Thank-you message')}><textarea rows="3" value={plan.form.thanks} onChange={(event) => setPlan({ ...plan, form: { ...plan.form, thanks: event.target.value } })} /></Field><div className="db-question-list"><span>{t('Questions')}</span>{plan.form.questions.map((question, index) => <div key={index}><input value={question} onChange={(event) => setPlan({ ...plan, form: { ...plan.form, questions: plan.form.questions.map((item, itemIndex) => itemIndex === index ? event.target.value : item) } })} /><button type="button" className="move" disabled={index === 0} onClick={() => moveQuestion(index, -1)} aria-label={t('Move question up')} title={t('Move question up')}><Icon name="up" size={14} /></button><button type="button" className="move" disabled={index === plan.form.questions.length - 1} onClick={() => moveQuestion(index, 1)} aria-label={t('Move question down')} title={t('Move question down')}><Icon name="down" size={14} /></button><button disabled={plan.form.questions.length === 1} onClick={() => setPlan({ ...plan, form: { ...plan.form, questions: plan.form.questions.filter((_, itemIndex) => itemIndex !== index) } })}><Icon name="trash" size={14} /></button></div>)}<Button variant="ghost" icon="plus" onClick={() => setPlan({ ...plan, form: { ...plan.form, questions: [...plan.form.questions, t('New question')] } })}>{t('Add question')}</Button></div></section>
      <section className="db-card db-launch-settings"><h3><Icon name="send" size={17} /> {edit ? t('Save in Meta') : t('Launch')}</h3>
        {edit?.running ? <p className="db-helper">{t('The campaign is live and stays live. Pause it under Campaigns if it should stop.')}</p> : <div className="db-choice-grid two compact"><button className={!plan.goLive ? 'active' : ''} onClick={() => setPlan({ ...plan, goLive: false })}><b>{edit ? t('Keep paused') : t('Save paused')}</b><small>{t('Activate later')}</small></button><button className={plan.goLive ? 'active' : ''} onClick={() => setPlan({ ...plan, goLive: true })}><b>{edit ? t('Save and go live') : t('Go live')}</b><small>{t('Submit active — starts spending')}</small></button></div>}
        {!plan.goLive && !edit?.running && <p className="db-helper">{edit ? t('Meta keeps the campaign, ad set and ads paused. Nothing spends until you activate it under Campaigns.') : t('Meta receives the campaign, ad set and ads paused. Nothing spends until you activate it under Campaigns.')}</p>}
        <Toggle checked={plan.optimize} onChange={(value) => setPlan({ ...plan, optimize: value })} label={t('Optimize for me')} hint={t('Apply guarded nightly checks.')} />{!edit && <Field label={t('Save as template (optional)')}><input value={plan.templateName} onChange={(event) => setPlan({ ...plan, templateName: event.target.value })} /></Field>}
        <p className="db-helper db-quality-line"><Icon name="check" size={13} /> {t('Every selected text is checked again by the quality check right before it goes to Meta. Texts with errors block the launch.')}</p>
        {qualityBlocked && <p className="db-warning is-error">{t('A selected text or image is blocked by the quality check. Correct it (then “Check quality”) or deselect it.')}</p>}
        {!ready && !qualityBlocked && <p className="db-warning">{t('Select copy and images, enter a valid location, keep a lead-form question and a placement, use a valid privacy URL, and meet the minimum budget.')}</p>}
        <Button className="full large" icon={edit ? 'check' : plan.goLive ? 'send' : 'pause'} disabled={!ready || launching} onClick={onLaunch}>{launchLabel}</Button></section>
    </aside></div>
  </div>
}

const changeText = (change) => { const [label, count] = String(change).split('|'); return count ? `${t(label)} (${count})` : t(label) }

function LaunchComplete({ result, onAgain, onCampaigns }) {
  const active = result.status === 'ACTIVE'
  const title = result.edited ? (active ? t('Campaign updated in Meta. It is live.') : t('Campaign updated in Meta. It stays paused.')) : active ? t('Campaign created in Meta.') : t('Campaign created paused in Meta.')
  return <section className="db-card db-launch-complete"><img className="db-success-mascot" src="/brand/mark-success.svg" alt="" /><h2>{title}</h2><p>{result.campaign_name} · {result.ads.length === 1 ? t('1 ad') : t('{n} ads', { n: result.ads.length })} · {active ? t('Active') : t('Paused')}</p>{!active && <p className="db-helper">{t('Campaign, ad set and every ad are paused in Meta. Nothing will spend until you activate it in the campaign list.')}</p>}{result.edited && <div className="db-edit-changes"><b>{t('What changed in Meta')}</b>{(result.changes || []).length ? <ul>{result.changes.map((change) => <li key={change}>{changeText(change)}</li>)}</ul> : <p>{t('Nothing needed changing: Meta already had these values.')}</p>}</div>}<div className="db-created-objects"><div><span>{t('Lead form')}</span><b>{result.lead_form_id}</b></div><div><span>{t('Campaign')}</span><b>{result.campaign_id}</b></div><div><span>{t('Ad set')}</span><b>{result.adset_id}</b></div><div><span>{t('Ads')}</span><b>{result.ads.length}</b></div></div><div><Button variant="secondary" icon="plus" onClick={onAgain}>{result.edited ? t('Create a new campaign') : t('Create another')}</Button><Button icon="campaigns" onClick={onCampaigns}>{t('View campaigns')}</Button></div></section>
}

const EMPTY_FORM = { kind: 'vacancy', vacancy: '', offer: '', url: '', post: '', brief: '', duration: '21', variants: '3', template: '', countries: '', aiImages: true, placements: [...PLACEMENTS], tone: '', banned: '', required: '', emojis: false, hashtags: false }

// The first plan form, prefilled from the Knowledge Base's Ads rules, the brand rules and the chosen vacancy.
function initialStudioForm({ knowledge, settings, brand, vacancies, preset }) {
  const rules = knowledge.data.metaRules
  const available = vacancies.filter((vacancy) => vacancy.status !== 'completed')
  const chosen = vacancies.find((vacancy) => vacancy.id === preset?.vacancyId) || available.find((vacancy) => vacancy.status === 'ready') || available[0]
  return {
    ...EMPTY_FORM,
    vacancy: chosen?.id || '',
    url: /^https?:\/\//.test(chosen?.application || '') ? chosen.application : knowledge.data.brand.website || '',
    duration: String(rules.duration || 21),
    countries: rules.countries || knowledge.data.audience.markets || '',
    aiImages: settings.ai.aiImages,
    tone: brand.rules.tone_override || brand.tone || '',
    banned: (brand.rules.banned_words || []).join(', '),
    required: (brand.rules.must_include || []).join(', '),
    emojis: brand.rules.allow_emojis,
    hashtags: brand.rules.allow_hashtags,
  }
}

function StudioPage({ connected, status, onManage, children }) {
  return <div className="db-page db-ad-studio"><PageIntro eyebrow={t('Recruitment campaign studio')} icon="ads" title={t('Turn a vacancy into a complete Meta campaign.')} description={t('Campaign, ad set, creative, copy, Employment-safe audience, lead form, budget, review, and launch—assembled from your Knowledge Base.')} /><MetaAccountStrip connected={connected} status={status} onManage={onManage} />{children}</div>
}

export function AdsStudio(props) {
  const { connected, status, onManage, preset } = props
  const vacancies = useResource(() => (connected ? listVacancies() : Promise.resolve([])), [connected])
  const templates = useResource(() => (connected ? getTemplates() : Promise.resolve([])), [connected])
  const brand = useResource(() => (connected ? getStudioBrand() : Promise.resolve(null)), [connected])
  const defaults = useResource(() => (connected ? Promise.all([getKnowledge(), getSettings()]) : Promise.resolve(null)), [connected])
  const shell = { connected, status, onManage }
  if (!connected) return <StudioPage {...shell}><EmptyState icon="link" title={t('Connect Meta Ads to begin')} body={t('Campaign creation needs an ad account and Facebook Page identity.')} action={<Button icon="link" onClick={onManage}>{t('Connect Meta Ads')}</Button>} /></StudioPage>
  const failure = defaults.error || brand.error || vacancies.error
  if (failure) return <StudioPage {...shell}><ErrorState error={failure} onRetry={() => { defaults.reload(); brand.reload(); vacancies.reload() }} /></StudioPage>
  if (!defaults.data || !brand.data || !vacancies.data) return <StudioPage {...shell}><LoadingState label={t('Loading your vacancies and brand rules…')} /></StudioPage>
  const [knowledge, settings] = defaults.data
  return <StudioFlow {...props} vacancies={vacancies} templates={templates} brand={brand} initialForm={initialStudioForm({ knowledge, settings, brand: brand.data, vacancies: vacancies.data, preset })} />
}

function StudioFlow({ connected, status, onManage, notify, onGo, onEditDone, vacancies, templates, brand, initialForm, preset }) {
  // A vacancy's campaign is drafted automatically; opening it lands on the review step.
  const [stage, setStage] = useState(preset?.jobId ? 1 : 0)
  const [form, setForm] = useState(initialForm)
  const [plan, setPlan] = useState(null)
  const [raw, setRaw] = useState(null)
  const [jobId, setJobId] = useState(preset?.jobId || null)
  const [copies, setCopies] = useState([])
  const [creatives, setCreatives] = useState([])
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const [savingRules, setSavingRules] = useState(false)
  const [problem, setProblem] = useState(null)
  const [progress, setProgress] = useState({ percent: 6, step: 0, label: preset?.jobId ? (preset?.edit ? t('Loading the campaign from Meta…') : t('Opening the campaign the AI prepared…')) : '' })
  const pageId = status?.page?.page_id
  const pagePosts = useResource(() => (pageId && form.kind === 'post' ? getPagePosts(pageId) : Promise.resolve([])), [pageId, form.kind === 'post'])
  const currency = status?.ad_account?.currency || 'CHF'

  const saveRules = async () => {
    setSavingRules(true)
    try {
      const saved = await saveBrandRules({ tone_override: form.tone, banned_words: splitList(form.banned), must_include: splitList(form.required), allow_emojis: form.emojis, allow_hashtags: form.hashtags })
      brand.setData(saved)
      notify(t('Brand rules saved for every campaign.'))
    } catch (failure) { notify(failure.message, 'error') } finally { setSavingRules(false) }
  }

  const adopt = (job) => {
    const generated = job.plan
    setRaw(generated)
    setCopies(generated.copy_variants.map(asCopy))
    setCreatives(generated.image_variants.map(asCreative))
    setProblem(null)
    setPlan({
      // An unknown place stays empty: the review asks for it instead of guessing.
      location: generated.details?.location_needed ? '' : (generated.details?.location ?? generated.audience.geo_summary ?? ''), department: generated.details?.department || '',
      workModel: generated.details?.work_model || 'Hybrid', language: generated.details?.language || 'English',
      placements: generated.audience.placements.map((key) => PLACEMENT_LABELS[key]).filter(Boolean),
      budget: generated.budget.daily_budget / 100, duration: generated.budget.duration_days, budgetType: generated.budget.budget_type || 'daily',
      total: (generated.budget.lifetime_total || generated.budget.daily_budget * generated.budget.duration_days) / 100,
      startAt: generated.budget.start_at ? swissInput(generated.budget.start_at) : '',
      goLive: Boolean(generated.edit?.running), optimize: generated.details?.optimize ?? true, templateName: '',
      form: { name: generated.lead_form.name, privacy: generated.lead_form.privacy_policy_url, thanks: generated.lead_form.thank_you_message, questions: generated.lead_form.questions.map((question) => question.label || question.key) },
    })
  }

  useEffect(() => {
    if (!preset?.jobId) return undefined
    let cancelled = false
    pollStudioJob(preset.jobId, (update) => { if (!cancelled) setProgress({ percent: update.percent, step: GENERATE_STEPS[update.step] ?? 0, label: update.step_label ? `${stepLabel(update.step_label)}…` : t('Building your recruitment campaign…') }) })
      .then((job) => { if (!cancelled) { adopt(job); setStage(2) } })
      .catch((failure) => { if (!cancelled) { notify(localMessage(failure.message), 'error'); setJobId(null); setStage(0) } })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset?.jobId])

  const build = async () => {
    if (!status?.ad_account || !status?.page) { notify(t('Choose an ad account and a Facebook Page in Connections first.'), 'error'); return }
    setStage(1); setBusy(true); setProgress({ percent: 6, step: 0, label: t('Building your recruitment campaign…') })
    try {
      const id = await startCampaignPlan({
        ad_account_id: status.ad_account.ad_account_id, page_id: status.page.page_id,
        target: { kind: form.kind, vacancy_id: form.kind === 'vacancy' ? form.vacancy : null, post_id: form.kind === 'post' ? form.post : null, title: form.kind === 'custom' ? form.offer : null, landing_url: form.url || null },
        brief: form.brief || null, placements: form.placements.map((label) => PLACEMENT_KEYS[label]), duration_days: Number(form.duration),
        variant_count: Number(form.variants), countries: splitList(form.countries), ai_images: form.aiImages, template_id: form.template || null,
      })
      setJobId(id)
      const job = await pollStudioJob(id, (update) => setProgress({ percent: update.percent, step: GENERATE_STEPS[update.step] ?? 0, label: update.step_label ? `${stepLabel(update.step_label)}…` : t('Building your recruitment campaign…') }))
      adopt(job)
      setStage(2)
    } catch (failure) {
      notify(localMessage(failure.message), 'error')
      setStage(0)
    } finally {
      setBusy(false)
    }
  }

  const launch = async () => {
    setStage(3); setBusy(true); setProgress({ percent: 10, step: 0, label: raw?.edit ? t('Saving your changes in Meta…') : t('Creating your Meta campaign…') })
    const lifetime = plan.budgetType === 'lifetime'
    const total = Math.round(Number(plan.total || 0) * 100)
    const finalPlan = {
      ...raw,
      copy_variants: copies.map(copyModel),
      image_variants: creatives.map(imageModel),
      audience: { ...raw.audience, placements: plan.placements.map((label) => PLACEMENT_KEYS[label]) },
      budget: {
        ...raw.budget, budget_type: lifetime ? 'lifetime' : 'daily', daily_budget: Math.round(perDay(plan) * 100), duration_days: Number(plan.duration),
        // Lifetime: the exact total as entered (in Rappen), so Meta gets precisely that amount.
        lifetime_total: lifetime ? total : null, lifetime_estimate: lifetime ? total : Math.round(perDay(plan) * 100 * Number(plan.duration)),
        // The chosen start in Swiss time (the API reads it as Europe/Zurich); empty = about 20 minutes after launch.
        start_at: !raw.edit?.started && plan.startAt ? plan.startAt : null,
      },
      lead_form: { ...raw.lead_form, name: plan.form.name, privacy_policy_url: plan.form.privacy, thank_you_message: plan.form.thanks, questions: toQuestionModels(plan.form.questions, raw.lead_form.questions) },
      details: { ...(raw.details || {}), location: plan.location.trim(), department: plan.department, work_model: plan.workModel, language: plan.language, optimize: plan.optimize },
    }
    const editing = Boolean(raw.edit)
    const goLive = plan.goLive || Boolean(raw.edit?.running)
    setProblem(null)
    try {
      const job = await launchCampaign({ plan: finalPlan, go_live: goLive, optimize_for_me: plan.optimize, save_as_template: editing ? null : plan.templateName.trim() || null, job_id: jobId }, (update) => setProgress({ percent: update.percent, step: LAUNCH_STEPS[update.step] ?? 0, label: update.step_label ? `${stepLabel(update.step_label)}…` : editing ? t('Saving your changes in Meta…') : t('Creating your Meta campaign…') }))
      setResult(job.launch)
      setStage(4)
      notify(editing ? t('Changes saved in Meta.') : goLive ? t('Campaign and lead form created in Meta.') : t('Campaign created paused in Meta — nothing spends until you activate it.'))
      if (!editing && plan.templateName.trim()) templates.reload()
    } catch (failure) {
      const message = localMessage(failure.message)
      // Quality and location refusals stay on the review screen with their reasons.
      setProblem({ message, issues: Array.isArray(failure.detail?.issues) ? failure.detail.issues : [] })
      notify(message, 'error')
      setStage(2)
    } finally {
      setBusy(false)
    }
  }
  const reset = () => { setStage(0); setResult(null); setCopies([]); setCreatives([]); setPlan(null); setRaw(null); setJobId(null); setProblem(null); vacancies.reload(); onEditDone?.() }

  return <StudioPage connected={connected} status={status} onManage={onManage}>
    <AdStepper stage={stage} />{stage === 0 && <CampaignTarget form={form} setForm={setForm} onBuild={build} busy={busy} vacancies={(vacancies.data || []).filter((vacancy) => vacancy.status !== 'completed')} templates={templates.data || []} pagePosts={pagePosts} brand={brand.data} onSaveRules={saveRules} savingRules={savingRules} />}{stage === 1 && <section className="db-card db-job-card"><Spinner label={progress.label} progress={progress.percent} /><JobSteps labels={['Vacancy', 'Knowledge Base', 'Audience', 'Copy', 'Visuals', 'Assemble']} current={progress.step} /><p>{t('You can safely leave this screen. The generated plan is not published to Meta.')}</p></section>}{stage === 2 && plan && raw && <CampaignReview plan={plan} setPlan={setPlan} raw={raw} copies={copies} setCopies={setCopies} creatives={creatives} setCreatives={setCreatives} onLaunch={launch} onReset={reset} launching={busy} jobId={jobId} notify={notify} currency={currency} problem={problem} />}{stage === 3 && <section className="db-card db-job-card"><Spinner label={progress.label} progress={progress.percent} /><JobSteps labels={['Lead form', 'Campaign', 'Ad set', 'Ads', 'Verify', 'Done']} current={progress.step} /></section>}{stage === 4 && result && <LaunchComplete result={result} onAgain={reset} onCampaigns={() => onGo('campaigns')} />}
  </StudioPage>
}

const CAMPAIGN_STATUSES = [
  ['active', 'Active', 'Healthy'],
  ['learning', 'Learning', 'Learning'],
  ['paused', 'Paused', 'Paused'],
  ['completed', 'Completed', 'Completed'],
]

function CampaignStatusMenu({ value, onChange }) {
  const [open, setOpen] = useState(false)
  const current = CAMPAIGN_STATUSES.find(([id]) => id === value) || CAMPAIGN_STATUSES[0]
  return (
    <div className={`db-status-menu${open ? ' open' : ''}`}>
      <button type="button" className="db-status-trigger" aria-expanded={open} aria-haspopup="listbox" onClick={() => setOpen((next) => !next)}>
        <i className={current[0]} /><span>{t(current[1])}</span><Icon name="arrow" size={14} />
      </button>
      {open && <ul role="listbox">{CAMPAIGN_STATUSES.map(([id, label]) => <li key={id}><button type="button" role="option" aria-selected={value === id} className={value === id ? 'selected' : ''} onClick={() => { onChange(id); setOpen(false) }}><i className={id} />{t(label)}{value === id && <Icon name="check" size={13} />}</button></li>)}</ul>}
    </div>
  )
}

function CampaignSpendLine({ values }) {
  const points = values?.length > 1 ? values : [0, 0]
  const width = 320
  const height = 56
  const step = width / (points.length - 1)
  const peak = Math.max(...points, 1)
  const path = points.map((value, index) => `${index ? 'L' : 'M'}${index * step},${height - (value / peak) * (height - 8) - 4}`).join(' ')
  return <svg className="db-spend-line" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true"><path d={path} /></svg>
}

const LEVELS = [['Campaigns', 'campaign'], ['Ad sets', 'adset'], ['Ads', 'ad']]
const deltaNote = (value, { suffix = '%', lowerIsBetter = false } = {}) => {
  if (value === null || value === undefined) return { text: t('No prior period'), good: false }
  const good = value !== 0 && (value < 0) === lowerIsBetter
  return { text: `${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(suffix === '%' ? 1 : 2)}${suffix === ' pts' ? t(' pts') : suffix} ${t('vs previous')}`, good }
}

export function CampaignsView({ connected, status, onManage, notify, datePreset = 'last_14d', setDatePreset, focus }) {
  const [preset, setPreset] = useState(datePreset)
  const [level, setLevel] = useState('campaign')
  const table = useResource((options) => (connected ? getCampaignTable({ level, datePreset: preset, refresh: options?.refresh }) : Promise.resolve(null)), [connected, level, preset])
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [sort, setSort] = useState('newest')
  const [detail, setDetail] = useState(null)
  const [original, setOriginal] = useState(null)
  const [series, setSeries] = useState([])
  const [busy, setBusy] = useState('')
  const items = useMemo(() => table.data?.rows || [], [table.data])
  const currency = table.data?.currency || status?.ad_account?.currency || 'CHF'
  // Ads carry no start date, so "newest" is offered for campaigns and ad sets only.
  const sortKey = sort === 'newest' && level === 'ad' ? 'spend' : sort
  const visible = useMemo(() => items.filter((item) => (statusFilter === 'all' || item.status === statusFilter) && (item.name || '').toLowerCase().includes(query.toLowerCase())).sort((a, b) => {
    if (sortKey === 'name') return a.name.localeCompare(b.name)
    if (sortKey === 'newest') return (b.start || '').localeCompare(a.start || '') || String(b.updated || '').localeCompare(String(a.updated || ''))
    return b[sortKey] - a[sortKey]
  }), [items, query, statusFilter, sortKey])
  const levelLabel = t(LEVELS.find(([, id]) => id === level)[0])
  const singular = t(LEVELS.find(([, id]) => id === level)[0].slice(0, -1))
  const changePreset = (value) => { setPreset(value); setDatePreset?.(value) }
  const open = async (row) => {
    setDetail(row); setOriginal(row); setSeries([])
    try {
      const daily = await getDaily({ datePreset: preset === 'today' ? 'last_7d' : preset, campaignId: row.campaign_id || row.id })
      setSeries(daily.series.map((day) => day.spend))
    } catch { setSeries([]) }
  }
  const toggle = async (row) => {
    const next = row.status === 'paused' ? 'active' : 'paused'
    setBusy(row.id)
    try {
      await updateEntity(row.id, { level, status: next })
      table.setData((current) => ({ ...current, rows: current.rows.map((item) => item.id === row.id ? { ...item, status: next, delivery: next === 'active' ? 'Healthy' : 'Paused' } : item) }))
      notify(next === 'active' ? t('{name} resumed.', { name: row.name }) : t('{name} paused.', { name: row.name }))
    } catch (failure) { notify(localMessage(failure.message), 'error') } finally { setBusy('') }
  }
  // The budget lives where Meta holds it: on the campaign (CBO) or the ad set, daily or for the whole run.
  const budgetEditable = (row) => level !== 'ad' && Boolean(row.budget_type) && (level === 'campaign' || row.budget_level !== 'campaign')
  const budgetValue = (row) => (row.budget_type === 'lifetime' ? row.lifetime_budget : row.budget)
  const save = async () => {
    const patch = { level }
    if (detail.status !== original.status) patch.status = detail.status
    if (budgetEditable(original) && Number(budgetValue(detail)) !== Number(budgetValue(original))) {
      const amount = Math.round(Number(budgetValue(detail)) * 100) / 100
      if (!(amount >= 1)) { notify(t('Enter a budget of at least 1.'), 'error'); return }
      // Only the changed budget is sent, of the type the object already has.
      patch[original.budget_type === 'lifetime' ? 'lifetime_budget' : 'daily_budget'] = amount
    }
    if (!patch.status && !patch.daily_budget && !patch.lifetime_budget) { setDetail(null); return }
    setBusy('save')
    try {
      await updateEntity(detail.id, patch)
      notify(t('Campaign changes saved in Meta.'))
      setDetail(null)
      table.reload({ refresh: true })
    } catch (failure) { notify(localMessage(failure.message), 'error') } finally { setBusy('') }
  }
  // "Edit campaign": the launched campaign opens on the Studio review screen with its current values from Meta.
  const [editing, setEditing] = useState(null)
  const editInStudio = async (row) => {
    setBusy('edit')
    try {
      const opened = await editLaunchedCampaign({ campaignId: row.campaign_id || row.id })
      setDetail(null)
      setEditing({ jobId: opened.job_id, edit: true, name: row.name })
    } catch (failure) { notify(localMessage(failure.message), 'error') } finally { setBusy('') }
  }
  const closeEditor = () => { setEditing(null); table.reload({ refresh: true }) }
  const accountZone = table.data?.timezone || status?.ad_account?.timezone_name || null
  const scheduleText = (value) => (!validTime(value) ? '—' : !accountZone || accountZone === ZURICH ? stamp(value) : `${stamp(value)} ${t('Zurich')} · ${stamp(value, accountZone)} ${zoneName(accountZone)}`)
  // "Edit campaign" from a vacancy: open that campaign once the table has loaded.
  const focused = useRef(false)
  useEffect(() => {
    if (focused.current || !focus || level !== 'campaign' || !items.length) return
    const match = items.find((row) => row.id === focus.campaignId || row.campaign_id === focus.campaignId) || items.find((row) => focus.name && row.name === focus.name)
    const timer = window.setTimeout(() => { focused.current = true; return match ? open(match) : notify(t('That campaign is not in this reporting window yet — it can take a few minutes to appear after launch.'), 'error') }, 0)
    return () => window.clearTimeout(timer)
  }, [focus, items, level]) // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = async () => { const result = await table.reload({ refresh: true }); if (result) notify(t('Campaign data refreshed.')) }
  const budgetMoney = (value) => money(Number(value), currency, Number.isInteger(Number(value)) ? 0 : 2)
  if (editing) {
    return <div className="db-campaign-editor">
      <div className="db-editor-back"><Button variant="ghost" icon="back" onClick={closeEditor}>{t('Back to campaigns')}</Button><span>{t('Editing “{name}” — nothing changes in Meta until you save.', { name: editing.name })}</span></div>
      <AdsStudio connected={connected} status={status} onManage={onManage} notify={notify} preset={{ jobId: editing.jobId, edit: true }} onGo={closeEditor} onEditDone={closeEditor} />
    </div>
  }
  const totals = table.data?.totals
  const deltas = table.data?.deltas || {}
  const spendDelta = deltaNote(deltas.spend)
  const leadsDelta = deltaNote(deltas.leads)
  const cplDelta = deltaNote(deltas.cpl, { lowerIsBetter: true })
  const ctrDelta = deltaNote(deltas.ctr, { suffix: ' pts' })
  return <div className="db-page db-campaigns"><PageIntro eyebrow={t('Meta campaigns')} icon="campaigns" title={t('Know what is working. Act quickly.')} description={t('Campaign delivery and results across the selected reporting window.')} actions={<Button variant="secondary" icon="refresh" disabled={!connected || table.loading} onClick={refresh}>{t('Refresh')}</Button>} /><MetaAccountStrip connected={connected} status={status} onManage={onManage} datePreset={preset} setDatePreset={changePreset} />
    {!connected ? <EmptyState icon="campaigns" title={t('No campaign data yet')} body={t('Connect Meta Ads to load campaigns and performance.')} /> : !table.data ? (table.error ? <ErrorState error={table.error} onRetry={table.reload} /> : <LoadingState label={t('Loading campaigns from Meta…')} />) : <><div className="db-metric-grid four"><article className="db-card"><span>{t('Spend')}</span><strong>{money(totals.spend, currency, 0)}</strong><small className={spendDelta.good ? 'good' : ''}>{spendDelta.text}</small></article><article className="db-card"><span>{t('Leads')}</span><strong>{totals.leads}</strong><small className={leadsDelta.good ? 'good' : ''}>{leadsDelta.text}</small></article><article className="db-card"><span>{t('Average CPL')}</span><strong>{totals.leads ? money(totals.cpl, currency) : '—'}</strong><small className={cplDelta.good ? 'good' : ''}>{cplDelta.text}</small></article><article className="db-card"><span>{t('Click-through rate')}</span><strong>{Number(totals.ctr).toFixed(2)}%</strong><small className={ctrDelta.good ? 'good' : ''}>{ctrDelta.text}</small></article></div>
      <section className="db-card db-data-section"><header><div><h2>{levelLabel}</h2><p>{t('Live Meta objects with performance from the')} {isCustomPeriod(preset) ? presetLabel(preset) : presetLabel(preset).toLowerCase()}.</p></div><div className="db-view-switch">{LEVELS.map(([label, id]) => <button className={level === id ? 'active' : ''} onClick={() => setLevel(id)} key={id}>{t(label)}</button>)}</div></header><div className="db-toolbar compact"><label className="db-toolbar-search"><Icon name="search" size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('Search {what}…', { what: levelLabel.toLowerCase() })} /></label><Field label={t('Status')}><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="all">{t('All statuses')}</option><option value="active">{t('Active')}</option><option value="learning">{t('Learning')}</option><option value="paused">{t('Paused')}</option><option value="completed">{t('Completed')}</option></select></Field><Field label={t('Sort')}><select value={sortKey} onChange={(event) => setSort(event.target.value)}>{level !== 'ad' && <option value="newest">{t('Newest first')}</option>}<option value="spend">{t('Spend')}</option><option value="impressions">{t('Impressions')}</option><option value="leads">{t('Leads')}</option><option value="name">{t('Name')}</option></select></Field></div>{table.loading && <p className="db-helper">{t('Updating…')}</p>}<div className="db-table-wrap"><table className="db-table campaigns"><thead><tr><th>{singular}</th><th>{t('Delivery')}</th><th>{t('Budget')}</th><th>{t('Spend')}</th><th>{t('Reach')}</th><th>{t('Impressions')}</th><th>{t('Clicks')}</th><th>{t('Leads')}</th><th>{t('CPL')}</th><th>{t('CTR')}</th><th>{t('CPC')}</th><th aria-label={t('Actions')} /></tr></thead><tbody>{visible.map((campaign) => <tr key={campaign.id}><td><button className="db-table-name" onClick={() => open(campaign)}>{campaign.image ? <img className="db-campaign-thumb" src={campaign.image} alt="" /> : <CreativeArt compact theme={(campaign.name || '').toUpperCase()} />}<span><b>{campaign.name}</b><small>{t(campaign.objective)} {t('· Updated')} {relativeTime(campaign.updated)}</small></span></button></td><td><Badge tone={campaign.status === 'active' ? 'lime' : campaign.status === 'learning' ? 'blue' : campaign.status === 'paused' ? 'orange' : 'gray'}>{t(campaign.delivery)}</Badge></td><td>{campaign.budget ? `${budgetMoney(campaign.budget)}${t('/day')}` : campaign.lifetime_budget ? `${budgetMoney(campaign.lifetime_budget)} ${t('total')}` : '—'}{level !== 'campaign' && campaign.budget_level === 'campaign' && <small className="db-budget-level">{t('Campaign budget')}</small>}</td><td>{money(campaign.spend, currency)}</td><td title={t('People who saw it at least once')}>{formatNumber(campaign.reach || 0)}</td><td>{formatNumber(campaign.impressions)}</td><td>{formatNumber(campaign.clicks)}</td><td>{campaign.leads}</td><td>{campaign.leads ? money(campaign.cpl, currency) : '—'}</td><td>{Number(campaign.ctr).toFixed(2)}%</td><td>{money(campaign.cpc, currency)}</td><td>{campaign.status !== 'completed' && <button className="db-icon-action" disabled={busy === campaign.id} onClick={() => toggle(campaign)} aria-label={campaign.status === 'paused' ? t('Resume') : t('Pause')}><Icon name={campaign.status === 'paused' ? 'play' : 'pause'} size={15} /></button>}<button className="db-icon-action" onClick={() => open(campaign)} aria-label={t('Details')}><Icon name="more" size={16} /></button></td></tr>)}</tbody></table></div>{!visible.length && <EmptyState icon="search" title={items.length ? t('No matching results') : t('No {what} yet', { what: levelLabel.toLowerCase() })} body={items.length ? t('Adjust the search or status filter.') : t('Launch a campaign from the Campaign studio to see it here.')} />}</section></>}
    {detail && <Modal title={detail.name} onClose={() => setDetail(null)} wide footer={<><Button variant="ghost" onClick={() => setDetail(null)}>{t('Close')}</Button>{level === 'campaign' && detail.studio && detail.status !== 'completed' && <Button variant="secondary" icon="edit" disabled={busy === 'edit'} onClick={() => editInStudio(detail)}>{busy === 'edit' ? t('Opening…') : t('Edit campaign')}</Button>}<Button icon="check" disabled={busy === 'save'} onClick={save}>{busy === 'save' ? t('Saving…') : t('Save changes')}</Button></>}><div className="db-campaign-detail"><div className="db-campaign-creative"><AdPreview headline={detail.headline || detail.name} primary={detail.primary || t('Applications are open for the {role} role.', { role: detail.vacancy || detail.name })} cta={detail.cta || 'APPLY_NOW'} imageUrl={detail.image} theme={(detail.name || '').toUpperCase()} /><p className="db-campaign-kicker">{t(detail.objective)} {t('· Updated')} {relativeTime(detail.updated)}</p></div><div className="db-campaign-manage"><dl className="db-campaign-stats"><div><dt>{t('Spend')}</dt><dd>{money(detail.spend, currency)}</dd></div><div><dt>{t('Leads')}</dt><dd>{detail.leads}</dd></div><div><dt>{t('Cost per lead')}</dt><dd>{detail.leads ? money(detail.cpl, currency) : '—'}</dd></div><div><dt>{t('Click-through')}</dt><dd>{Number(detail.ctr).toFixed(2)}%</dd></div></dl><CampaignSpendLine values={series} /><div className="db-campaign-settings">{budgetEditable(detail) ? <div className="db-setting-row"><div><b>{detail.budget_type === 'lifetime' ? t('Lifetime budget') : t('Daily budget')}</b><small>{detail.budget_type === 'lifetime' ? t('{currency} for the whole run, spread by Meta', { currency }) : `${currency} ${t('charged by Meta each day')}`}{detail.budget_level === 'campaign' ? ` · ${t('Campaign budget (applies to all its ad sets)')}` : level === 'campaign' ? ` · ${t('Held by the ad set')}` : ''}</small></div><label className="db-budget-field"><span>{money(0, currency, 0).replace(/[\d.,\s]/g, '')}</span><input type="number" min="1" step="0.01" aria-label={detail.budget_type === 'lifetime' ? t('Lifetime budget') : t('Daily budget')} value={budgetValue(detail)} onChange={(event) => setDetail({ ...detail, [detail.budget_type === 'lifetime' ? 'lifetime_budget' : 'budget']: event.target.value })} /></label></div> : level !== 'ad' || detail.budget_type ? <div className="db-setting-row"><div><b>{t('Budget')}</b><small>{detail.budget_type ? (detail.budget_level === 'campaign' && level !== 'campaign' ? t('Set on the campaign (campaign budget). Change it there.') : t('Change it on the campaign or ad set.')) : t('No budget found in Meta.')}</small></div><b>{detail.budget ? `${budgetMoney(detail.budget)}${t('/day')}` : detail.lifetime_budget ? `${budgetMoney(detail.lifetime_budget)} ${t('total')}` : '—'}</b></div> : null}{(detail.start_time || detail.end_time) && <div className="db-setting-row db-schedule-row"><div><b>{t('Run time')}</b><small>{t('Start')}: {scheduleText(detail.start_time)}<br />{t('End')}: {detail.end_time ? scheduleText(detail.end_time) : t('No end date')}</small>{accountZone && accountZone !== ZURICH && <small>{t('Meta shows times in the ad account’s time zone ({zone}); these are the same moments.', { zone: zoneName(accountZone) })}</small>}</div></div>}<div className="db-setting-row"><div><b>{t('Status')}</b><small>{t(detail.delivery)}</small></div><CampaignStatusMenu value={detail.status} onChange={(next) => { const match = CAMPAIGN_STATUSES.find(([id]) => id === next); setDetail({ ...detail, status: next, delivery: match[2] }) }} /></div></div></div></div></Modal>}
  </div>
}

const LEAD_STATUSES = [
  ['new', 'New'],
  ['contacted', 'Contacted'],
  ['qualified', 'Qualified'],
  ['closed', 'Closed'],
]

function LeadMark({ name }) {
  const initials = name.split(' ').map((word) => word[0]).slice(0, 2).join('')
  return <span className="db-lead-mark" aria-hidden="true">{initials}</span>
}

// [id, label, custom?] for the built-in four, then the workspace's own statuses (shown exactly as typed).
const leadStatusOptions = (statuses) => [...LEAD_STATUSES, ...(statuses || []).filter((item) => !item.builtin).map((item) => [item.id, item.label, true])]
const statusLabel = ([, label, custom]) => (custom ? label : t(label))

function LeadStatusMenu({ value, onChange, compact = false, options = LEAD_STATUSES }) {
  const [open, setOpen] = useState(false)
  const current = options.find(([id]) => id === value) || options[0]
  return (
    <div className={`db-status-menu db-lead-status${compact ? ' compact' : ''}${open ? ' open' : ''}`}>
      <button type="button" className="db-status-trigger" aria-expanded={open} aria-haspopup="listbox" onClick={(event) => { event.stopPropagation(); setOpen((next) => !next) }}>
        <i className={current[2] ? 'custom' : current[0]} /><span>{statusLabel(current)}</span><Icon name="arrow" size={14} />
      </button>
      {open && <ul role="listbox">{options.map((option) => <li key={option[0]}><button type="button" role="option" aria-selected={value === option[0]} className={value === option[0] ? 'selected' : ''} onClick={() => { onChange(option[0]); setOpen(false) }}><i className={option[2] ? 'custom' : option[0]} />{statusLabel(option)}{value === option[0] && <Icon name="check" size={13} />}</button></li>)}</ul>}
    </div>
  )
}

// Create, rename and delete the workspace's own lead statuses (the built-in four stay).
function LeadStatusManager({ statuses, onClose, onSaved, notify }) {
  const [items, setItems] = useState(() => (statuses || []).filter((item) => !item.builtin).map((item) => ({ id: item.id, label: item.label })))
  const [label, setLabel] = useState('')
  const [saving, setSaving] = useState(false)
  const add = () => { if (!label.trim()) return; setItems((current) => [...current, { id: '', label: label.trim() }]); setLabel('') }
  const save = async () => {
    setSaving(true)
    try {
      const result = await saveLeadStatuses(items.filter((item) => item.label.trim()))
      notify(result.moved_to_new ? t('Statuses saved. {n} lead(s) with a deleted status are back to “New”.', { n: result.moved_to_new }) : t('Statuses saved.'))
      onSaved(result.statuses)
    } catch (failure) { notify(failure.message, 'error') } finally { setSaving(false) }
  }
  return <Modal title={t('Lead statuses')} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button icon="check" disabled={saving} onClick={save}>{saving ? t('Saving…') : t('Save statuses')}</Button></>}>
    <div className="db-status-manager">
      <p className="db-helper">{t('New, Contacted, Qualified and Closed are always there. Add your own, e.g. “KNIF”. Leads with a status you delete go back to “New”.')}</p>
      <ul>{LEAD_STATUSES.map(([id, text]) => <li key={id} className="builtin"><i className={id} /><span>{t(text)}</span><small>{t('Standard')}</small></li>)}
        {items.map((item, index) => <li key={item.id || `new-${index}`}><i className="custom" /><input value={item.label} maxLength={40} aria-label={t('Status name')} onChange={(event) => setItems((current) => current.map((entry, at) => (at === index ? { ...entry, label: event.target.value } : entry)))} /><button type="button" className="db-icon-action" aria-label={t('Delete {name}', { name: item.label })} onClick={() => setItems((current) => current.filter((_, at) => at !== index))}><Icon name="trash" size={15} /></button></li>)}
      </ul>
      <div className="db-inline-add"><input value={label} maxLength={40} onChange={(event) => setLabel(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && (event.preventDefault(), add())} placeholder={t('New status, e.g. “KNIF”')} /><Button icon="plus" onClick={add}>{t('Add')}</Button></div>
    </div>
  </Modal>
}

const durationText = (minutes) => {
  if (minutes === null || minutes === undefined) return '—'
  if (minutes < 60) return `${minutes}${t('m')}`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours}${t('h')} ${minutes % 60}${t('m')}`
  return `${Math.round(hours / 24)}${t('d')}`
}
// Lead periods are Swiss calendar days; the list and the CSV export use the same bounds.
const LEAD_PERIODS = [['all', 'All time'], ['today', 'Today'], ['last_7d', 'Last 7 days'], ['last_30d', 'Last 30 days'], ['this_month', 'This month'], ['custom', 'Custom range']]
function leadBounds(period, range) {
  const today = swissDay()
  if (period === 'today') return { since: today, until: today }
  if (period === 'last_7d') return { since: addDays(today, -6), until: today }
  if (period === 'last_30d') return { since: addDays(today, -29), until: today }
  if (period === 'this_month') return { since: `${today.slice(0, 8)}01`, until: today }
  if (period === 'custom') return { since: range.since || undefined, until: range.until || undefined }
  return {}
}
const dayLabel = (day) => (day ? `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}` : '')

// The form's answers as the candidate saw them: [{key, question, answer}] from the API (older responses: {key: value}).
function leadAnswers(answers) {
  if (Array.isArray(answers)) return answers
  return Object.entries(answers || {}).map(([key, answer]) => ({ key, question: key.replace(/_/g, ' '), answer: String(answer) }))
}

export function LeadsView({ connected, status, onManage, notify, onNewCount }) {
  const [period, setPeriod] = useState('all')
  const [range, setRange] = useState({ since: '', until: '' })
  const rangeError = period === 'custom' && range.since && range.until && range.since > range.until
  const bounds = useMemo(() => (rangeError ? {} : leadBounds(period, range)), [period, range, rangeError])
  const leadsResource = useResource(() => getLeadsInPeriod(bounds), [bounds.since, bounds.until])
  const [exporting, setExporting] = useState(false)
  const leads = useMemo(() => leadsResource.data?.leads || [], [leadsResource.data])
  const metrics = leadsResource.data?.metrics
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [leadTab, setLeadTab] = useState('all')
  const [campaignFilter, setCampaignFilter] = useState('')
  const [detail, setDetail] = useState(null)
  const [syncing, setSyncing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [managing, setManaging] = useState(false)
  const statusOptions = useMemo(() => leadStatusOptions(leadsResource.data?.statuses), [leadsResource.data])
  useEffect(() => { if (metrics) onNewCount?.(metrics.new) }, [metrics, onNewCount])
  const campaignNames = [...new Set(leads.map((lead) => lead.campaign))]
  const scopedLeads = campaignFilter ? leads.filter((lead) => lead.campaign === campaignFilter) : leads
  const visible = scopedLeads.filter((lead) => (statusFilter === 'all' || lead.status === statusFilter) && `${lead.name} ${lead.email} ${lead.campaign}`.toLowerCase().includes(query.toLowerCase()))
  const applyLead = (updated) => {
    leadsResource.setData((current) => {
      const nextLeads = current.leads.map((lead) => lead.id === updated.id ? updated : lead)
      return { ...current, leads: nextLeads, metrics: { ...current.metrics, new: nextLeads.filter((lead) => lead.status === 'new').length, qualified: nextLeads.filter((lead) => lead.status === 'qualified').length } }
    })
  }
  const setLeadStatus = async (lead, next) => {
    try { applyLead(await updateLead(lead.id, { status: next })); notify(t('Lead status updated.')) } catch (failure) { notify(failure.message, 'error') }
  }
  const saveDetail = async () => {
    setSaving(true)
    try { applyLead(await updateLead(detail.id, { status: detail.status, note: detail.note })); setDetail(null); notify(t('Lead updated.')) } catch (failure) { notify(failure.message, 'error') } finally { setSaving(false) }
  }
  const sync = async () => {
    setSyncing(true)
    try {
      const result = await syncLeads()
      await leadsResource.reload()
      notify(result.created ? (result.created === 1 ? t('Lead sync complete · 1 new lead.') : t('Lead sync complete · {n} new leads.', { n: result.created })) : result.notes?.[0] || t('Lead sync complete. You are up to date.'))
    } catch (failure) { notify(failure.message, 'error') } finally { setSyncing(false) }
  }
  // The CSV comes from the API: every lead of the period with all form answers as columns, for Excel (";", UTF-8).
  const download = async () => {
    setExporting(true)
    try {
      const { blob, count } = await downloadLeadsCsv({ ...bounds, campaign: campaignFilter || undefined, status: statusFilter, q: query.trim() || undefined, lang: getLanguage() === 'en' ? 'en' : 'de' })
      const slug = (text) => String(text).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      link.download = ['leads', campaignFilter ? slug(campaignFilter) : '', bounds.since || '', bounds.until || (bounds.since ? '' : swissDay())].filter(Boolean).join('_') + '.csv'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(link.href), 1000)
      notify(count === 1 ? t('CSV with 1 lead downloaded.') : t('CSV with {n} leads downloaded.', { n: count || visible.length }))
    } catch (failure) { notify(localMessage(failure.message), 'error') } finally { setExporting(false) }
  }
  const periodText = period === 'all' ? t('All time') : period === 'custom' ? [dayLabel(bounds.since) || '…', dayLabel(bounds.until) || '…'].join(' – ') : t(LEAD_PERIODS.find(([id]) => id === period)[1])
  const responseChange = metrics?.response_change_minutes
  return <div className="db-page db-leads"><PageIntro eyebrow={t('Lead center')} icon="leads" title={t('Turn form fills into conversations.')} description={t('Lead-form submissions from Meta, organized for quick follow-up.')} actions={<><Button variant="secondary" icon="refresh" disabled={!connected || syncing} onClick={sync}>{syncing ? t('Syncing…') : t('Sync leads')}</Button><Button icon="download" disabled={!visible.length || exporting} onClick={download}>{exporting ? t('Preparing…') : t('Export CSV')}</Button></>} /><MetaAccountStrip connected={connected} status={status} onManage={onManage} /><div className="db-lead-tabs" role="tablist" aria-label={t('Lead views')}><button className={leadTab === 'all' ? 'active' : ''} onClick={() => { setLeadTab('all'); setCampaignFilter('') }}>{t('All leads')}</button><button className={leadTab === 'campaigns' ? 'active' : ''} onClick={() => { setLeadTab('campaigns'); setCampaignFilter('') }}>{t('By campaign')}</button></div>{leadTab === 'campaigns' && <section className="db-card db-campaign-lead-picker"><header><div><h2>{t('Find leads by campaign')}</h2><p>{t('Choose a campaign to open only the people who came through it.')}</p></div><Badge tone="blue">{t('{n} campaigns', { n: campaignNames.length })}</Badge></header><div className="db-campaign-lead-grid">{campaignNames.map((campaign) => <button key={campaign} onClick={() => setCampaignFilter(campaign)} className={campaignFilter === campaign ? 'selected' : ''}><span><Icon name="campaigns" size={17} /></span><div><b>{campaign}</b><small>{leads.filter((lead) => lead.campaign === campaign).length} {t('leads')}</small></div><Icon name="arrow" size={15} /></button>)}</div>{campaignFilter && <button className="db-clear-campaign" onClick={() => setCampaignFilter('')}>{t('Show all campaigns')}</button>}</section>}
    {!connected && !leads.length ? <EmptyState icon="leads" title={t('Connect Meta to receive leads')} body={t('Lead delivery and Page subscriptions are configured from Connections.')} /> : !leadsResource.data ? (leadsResource.error ? <ErrorState error={leadsResource.error} onRetry={leadsResource.reload} /> : <LoadingState label={t('Loading leads…')} />) : <><div className="db-metric-grid four"><article className="db-card"><span>{period === 'all' ? t('Total leads') : t('Leads in period')}</span><strong>{period === 'all' ? metrics.total : leads.length}</strong><small>{periodText}</small></article><article className="db-card"><span>{t('New')}</span><strong>{metrics.new}</strong><small>{t('Needs follow-up')}</small></article><article className="db-card"><span>{t('Qualified')}</span><strong>{metrics.qualified}</strong><small className="good">{metrics.qualification_rate}{t('% qualification rate')}</small></article><article className="db-card"><span>{t('Average response')}</span><strong>{durationText(metrics.average_response_minutes)}</strong><small className={responseChange > 0 ? 'good' : ''}>{responseChange === null || responseChange === undefined ? t('Time to first follow-up') : (responseChange >= 0 ? t('{delta} faster this week', { delta: durationText(Math.abs(responseChange)) }) : t('{delta} slower this week', { delta: durationText(Math.abs(responseChange)) }))}</small></article></div><section className="db-card db-data-section"><header><div><h2>{t('Leads from ads')}</h2><p>{t('Synced from your selected Facebook Page and Meta webhook.')}</p></div><Badge tone={leadsResource.data.lead_delivery ? 'blue' : 'orange'}>{leadsResource.data.lead_delivery ? t('Lead delivery active') : t('Lead delivery off')}</Badge></header>{!leadsResource.data.lead_delivery && connected && <p className={`db-warning ${leadsResource.data.lead_delivery_error ? 'is-error' : ''}`}>{leadsResource.data.lead_delivery_error || t('The selected Page is not subscribed to lead delivery. Use Refresh in Connections, then Sync leads.')}</p>}<div className="db-toolbar compact"><label className="db-toolbar-search"><Icon name="search" size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('Search leads…')} /></label><Field label={t('Status')}><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="all">{t('All statuses')}</option>{statusOptions.map((option) => <option value={option[0]} key={option[0]}>{statusLabel(option)}</option>)}</select></Field><Field label={t('Period')}><select value={period} onChange={(event) => setPeriod(event.target.value)}>{LEAD_PERIODS.map(([id, label]) => <option value={id} key={id}>{t(label)}</option>)}</select></Field>{period === 'custom' && <><Field label={t('From')}><input type="date" value={range.since} max={range.until || swissDay()} onChange={(event) => setRange({ ...range, since: event.target.value })} /></Field><Field label={t('To')}><input type="date" value={range.until} min={range.since || undefined} max={swissDay()} onChange={(event) => setRange({ ...range, until: event.target.value })} /></Field></>}<Button variant="ghost" icon="settings" onClick={() => setManaging(true)}>{t('Manage statuses')}</Button></div>{rangeError && <p className="db-warning is-error">{t('The start date must be before the end date.')}</p>}<p className="db-helper db-lead-period-note">{t('Received times are Swiss time (24 h). The period and the CSV export use the same days.')}</p><div className="db-table-wrap"><table className="db-table leads"><thead><tr><th>{t('Lead')}</th><th>{t('Contact')}</th><th>{t('Campaign')}</th><th>{t('Timeline')}</th><th>{t('Status')}</th><th>{t('Received')}</th></tr></thead><tbody>{visible.map((lead) => <tr key={lead.id}><td><button className="db-lead-name" onClick={() => setDetail(lead)}><LeadMark name={lead.name} /><span><b>{lead.name}</b></span></button></td><td><span>{lead.email}</span><small>{lead.phone}</small></td><td><b>{lead.campaign}</b><small>{t(lead.source)}</small></td><td>{lead.timeline}</td><td><LeadStatusMenu compact options={statusOptions} value={lead.status} onChange={(next) => setLeadStatus(lead, next)} /></td><td title={relativeTime(lead.received)}>{stamp(lead.received)}</td></tr>)}</tbody></table></div>{!visible.length && <EmptyState icon="search" title={leads.length ? t('No matching leads') : period !== 'all' ? t('No leads in this period') : t('No leads yet')} body={leads.length ? t('Try another status or search term.') : period !== 'all' ? t('Choose a longer period or “All time”.') : t('Leads arrive here as soon as someone submits one of your lead forms.')} />}</section></>}
    {managing && <LeadStatusManager statuses={leadsResource.data?.statuses} notify={notify} onClose={() => setManaging(false)} onSaved={() => { setManaging(false); leadsResource.reload() }} />}
    {detail && <Modal title={t('Lead details')} onClose={() => setDetail(null)} footer={<><Button variant="ghost" onClick={() => setDetail(null)}>{t('Close')}</Button><Button icon="check" disabled={saving} onClick={saveDetail}>{saving ? t('Saving…') : t('Save lead')}</Button></>}><div className="db-lead-detail"><header className="db-lead-head"><LeadMark name={detail.name} /><div><h3>{detail.name}</h3><p>{detail.campaign}</p></div></header><div className="db-lead-contacts">{detail.email && <a href={`mailto:${detail.email}`}><Icon name="mail" size={15} />{detail.email}</a>}{detail.phone && <a href={`tel:${detail.phone}`}><Icon name="phone" size={15} />{detail.phone}</a>}</div><dl><div><dt>{t('Campaign')}</dt><dd>{detail.campaign}</dd></div><div><dt>{t('Placement')}</dt><dd>{t(detail.source)}</dd></div><div><dt>{t('Availability')}</dt><dd>{detail.timeline}</dd></div><div><dt>{t('Received')}</dt><dd>{stamp(detail.received)}</dd></div>{leadAnswers(detail.answers).map((item) => <div key={item.key}><dt>{t(item.question)}</dt><dd>{item.answer || '—'}</dd></div>)}</dl><div className="db-setting-row"><div><b>{t('Status')}</b><small>{t('Where this conversation stands')}</small></div><LeadStatusMenu options={statusOptions} value={detail.status} onChange={(next) => setDetail({ ...detail, status: next })} /></div><Field label={t('Internal note')}><textarea rows="4" value={detail.note || ''} onChange={(event) => setDetail({ ...detail, note: event.target.value })} placeholder={t('Add context for the next follow-up…')} /></Field></div></Modal>}
  </div>
}

const EMPTY_FOLDER = { name: '', cap: '', target: '', campaigns: [] }

export function OptimizeView({ connected, status, onManage, notify }) {
  const [folderId, setFolderId] = useState('')
  const queue = useResource((options) => (connected ? getOptimize({ folderId, refresh: options?.refresh }) : Promise.resolve(null)), [connected, folderId])
  const history = useResource(() => (connected ? getOptimizeHistory() : Promise.resolve([])), [connected])
  const campaigns = useResource(() => (connected ? getCampaignTable({ datePreset: 'last_30d' }).then((table) => table.rows).catch(() => []) : Promise.resolve([])), [connected])
  // Local edits layered over the server's queue: picked recommendations, unsaved settings, a just-switched mode.
  const [picked, setPicked] = useState({})
  const [settingsDraft, setSettings] = useState(null)
  const [modeOverride, setMode] = useState(null)
  const [busy, setBusy] = useState('')
  const [folderOpen, setFolderOpen] = useState(false)
  const [folder, setFolder] = useState(EMPTY_FOLDER)
  const recommendations = (queue.data?.recommendations || []).map((item) => ({ ...item, selected: picked[item.id] ?? item.selected }))
  const settings = settingsDraft || queue.data?.automation || null
  const mode = modeOverride || queue.data?.mode || 'review'
  const selected = recommendations.filter((item) => item.selected)
  const currency = queue.data?.currency || status?.ad_account?.currency || 'CHF'
  const accountId = status?.ad_account?.ad_account_id
  const apply = async (items = selected) => {
    if (!items.length) return
    setBusy('apply')
    try {
      const result = await applyOptimizations(accountId, items.map((item) => item.id), folderId)
      const failed = result.results.filter((item) => !item.applied)
      notify(result.applied_count ? `${result.applied_count === 1 ? t('1 optimization applied.') : t('{n} optimizations applied.', { n: result.applied_count })}${failed.length ? ` ${t('{n} skipped: {reason}', { n: failed.length, reason: failed[0].error || failed[0].guardrail_note || t('guardrail') })}` : ''}` : t('Nothing applied: {reason}.', { reason: failed[0]?.error || failed[0]?.guardrail_note || t('no change needed') }), result.applied_count ? 'success' : 'error')
      await Promise.all([queue.reload({ refresh: true }), history.reload()])
    } catch (failure) { notify(failure.message, 'error') } finally { setBusy('') }
  }
  const switchMode = async (next) => {
    if (next === mode) return
    setMode(next)
    try { await setOptimizeMode(next); notify(next === 'auto' ? t('Hands-free mode on. Safe changes apply at your run hour.') : t('Review-first mode on. Nothing changes without your approval.')) } catch (failure) { setMode(null); notify(failure.message, 'error') }
  }
  const saveSettings = async () => {
    setBusy('settings')
    try {
      const updated = await saveAutomation({ target: Number(settings.target) || null, change: Number(settings.change), min: Number(settings.min), hour: Number(settings.hour), budgets: settings.budgets, pause: settings.pause, creative: settings.creative, audience: settings.audience })
      queue.setData(updated)
      setSettings(null)
      notify(t('Automation settings saved.'))
    } catch (failure) { notify(failure.message, 'error') } finally { setBusy('') }
  }
  const undo = async (item) => {
    setBusy(`undo-${item.id}`)
    try { await undoOptimization(item.id); history.setData((current) => current.map((entry) => entry.id === item.id ? { ...entry, undone: true } : entry)); notify(t('Optimization change undone.')); queue.reload({ refresh: true }) } catch (failure) { notify(failure.message, 'error') } finally { setBusy('') }
  }
  const saveFolder = async () => {
    if (!folder.name.trim()) { notify(t('Name the folder first.'), 'error'); return }
    setBusy('folder')
    try {
      const created = await createOptimizationFolder({ ad_account_id: accountId, name: folder.name.trim(), campaign_ids: folder.campaigns, daily_cap: folder.cap ? Math.round(Number(folder.cap) * 100) : null, target_cost_per_conversion: folder.target ? Number(folder.target) : null })
      setFolderOpen(false); setFolder(EMPTY_FOLDER); setFolderId(created.folder_id)
      notify(t('Optimization folder saved.'))
    } catch (failure) { notify(failure.message, 'error') } finally { setBusy('') }
  }
  const folders = queue.data?.folders || []
  const count = recommendations.length
  const campaignCount = queue.data?.campaign_count || 0
  return <div className="db-page db-optimize-page"><PageIntro eyebrow={t('Account optimization')} icon="optimize" title={t('Make every learning count.')} description={t('See simple, suggested changes for your campaigns, understand why they matter, and apply only the ones you trust. You can also let macher.ki handle safe routine checks for you.')} /><MetaAccountStrip connected={connected} status={status} onManage={onManage} />
    {!connected ? <EmptyState icon="optimize" title={t('No account to optimize')} body={t('Connect Meta Ads to calculate account-level recommendations.')} /> : !queue.data || !settings ? (queue.error ? <ErrorState error={queue.error} onRetry={queue.reload} /> : <LoadingState label={t('Reviewing your campaigns…')} />) : <><section className="db-optimize-hero db-card"><div><span className="db-eyebrow"><Icon name="spark" size={14} /> {t('Optimize for me')}</span><h2>{count ? t('{n} found across {campaigns}.', { n: count === 1 ? t('1 opportunity') : t('{n} opportunities', { n: count }), campaigns: campaignCount === 1 ? t('1 campaign') : t('{n} campaigns', { n: campaignCount }) }) : queue.data.has_data ? t('No changes recommended right now.') : t('Not enough delivery to judge yet.')}</h2><p>{t('Recommendations use delivery, cost, frequency, and creative fatigue from the last 14 days.')}</p></div><div className="db-mode-switch"><button className={mode === 'review' ? 'active' : ''} onClick={() => switchMode('review')}>{t('Review first')}</button><button className={mode === 'auto' ? 'active' : ''} onClick={() => switchMode('auto')}>{t('Hands-free')}</button></div></section><div className="db-scope-bar db-card"><span><Icon name="folder" size={15} /> {t('Scope')}</span><button className={!folderId ? 'active' : ''} onClick={() => setFolderId('')}>{t('Whole account')}</button>{folders.map((item) => <button className={folderId === item.folder_id ? 'active' : ''} onClick={() => setFolderId(item.folder_id)} key={item.folder_id}>{item.name}</button>)}<Button variant="ghost" icon="plus" onClick={() => setFolderOpen(true)}>{t('Folder')}</Button></div>
      <div className="db-optimize-layout"><section className="db-card db-recommendation-panel"><header><div><h2>{t('Review queue')}</h2><p>{t('Choose exactly which changes macher.ki can apply.')}</p></div><Badge tone="blue">{t('{n} ready', { n: count })}</Badge></header>{queue.loading && <p className="db-helper">{t('Updating…')}</p>}{count ? <div className="db-recommendation-list">{recommendations.map((item) => <article className={item.selected ? 'selected' : ''} key={item.id}><button className="db-select-check" onClick={() => setPicked((current) => ({ ...current, [item.id]: !item.selected }))}>{item.selected && <Icon name="check" size={13} />}</button><span className={`db-rec-icon ${item.type}`}><Icon name={item.type === 'budget' ? 'wallet' : item.type === 'pause' ? 'pause' : item.type === 'creative' ? 'image' : 'target'} size={18} /></span><div><Badge tone={item.confidence === 'High' ? 'lime' : 'blue'}>{t('{level} confidence', { level: t(item.confidence) })}</Badge><h3>{item.title}</h3><p>{item.body}</p><strong>{item.impact}</strong></div><Button variant="soft" disabled={Boolean(busy)} onClick={() => apply([item])}>{t('Apply')}</Button></article>)}</div> : <EmptyState icon="check" title={t('Queue cleared')} body={t('No more changes are recommended for this scope.')} />}<footer><Button variant="secondary" disabled={!count} onClick={() => setPicked(Object.fromEntries(recommendations.map((item) => [item.id, true])))}>{t('Select all')}</Button><Button icon="check" disabled={!selected.length || Boolean(busy)} onClick={() => apply()}>{busy === 'apply' ? t('Applying…') : t('Apply selected ({n})', { n: selected.length })}</Button></footer></section>
      <aside className="db-automation-panel"><section className="db-card"><div className="db-card-title"><div><span><Icon name="bolt" size={15} /></span><h3>{t('Automation settings')}</h3></div><Button variant="soft" icon="check" disabled={busy === 'settings'} onClick={saveSettings}>{busy === 'settings' ? t('Saving…') : t('Save')}</Button></div><div className="db-form-grid two"><Field label={t('Target CPL ({currency})', { currency })}><input type="number" min="0" value={settings.target} onChange={(event) => setSettings({ ...settings, target: event.target.value })} /></Field><Field label={t('Max budget change %')}><input type="number" min="1" max="100" value={settings.change} onChange={(event) => setSettings({ ...settings, change: event.target.value })} /></Field><Field label={t('Minimum daily budget')}><input type="number" min="0.01" step="0.01" value={settings.min} onChange={(event) => setSettings({ ...settings, min: event.target.value })} /></Field><Field label={t('Run hour (UTC)')}><input type="number" min="0" max="23" value={settings.hour} onChange={(event) => setSettings({ ...settings, hour: event.target.value })} /></Field></div><div className="db-automation-toggles"><Toggle checked={settings.budgets} onChange={(value) => setSettings({ ...settings, budgets: value })} label={t('Budget pacing')} hint={t('Scale strong ad sets within guardrails.')} /><Toggle checked={settings.pause} onChange={(value) => setSettings({ ...settings, pause: value })} label={t('Waste control')} hint={t('Pause ads after enough evidence.')} /><Toggle checked={settings.creative} onChange={(value) => setSettings({ ...settings, creative: value })} label={t('Fatigue alerts')} hint={t('Watch frequency and CTR decline.')} /><Toggle checked={settings.audience} onChange={(value) => setSettings({ ...settings, audience: value })} label={t('Audience expansion')} hint={t('Shift spend to the platform audience converting cheapest.')} /></div></section></aside></div>
      <section className="db-card db-history"><header><div><h2>{t('Change history')}</h2><p>{t('Applied actions remain visible and reversible when supported.')}</p></div></header>{(history.data || []).length ? history.data.map((item) => <div key={item.id}><span><Icon name="bolt" size={15} /></span><div><b>{item.action}</b><p>{item.target} · {formatDateTime(item.date)} · {item.by}</p></div>{item.undone ? <Badge tone="gray">{t('Undone')}</Badge> : <Button variant="ghost" icon="undo" disabled={busy === `undo-${item.id}`} onClick={() => undo(item)}>{t('Undo')}</Button>}</div>) : <p className="db-helper">{t('No changes applied yet.')}</p>}</section></>}
    {folderOpen && <Modal title={t('New optimization folder')} onClose={() => setFolderOpen(false)} footer={<><Button variant="ghost" onClick={() => setFolderOpen(false)}>{t('Cancel')}</Button><Button icon="check" disabled={busy === 'folder'} onClick={saveFolder}>{busy === 'folder' ? t('Saving…') : t('Save folder')}</Button></>}><div className="db-modal-form"><Field label={t('Folder name')}><input value={folder.name} onChange={(event) => setFolder({ ...folder, name: event.target.value })} placeholder={t('Priority campaigns')} /></Field><Field label={t('Daily spend cap ({currency})', { currency })}><input type="number" min="0" value={folder.cap} onChange={(event) => setFolder({ ...folder, cap: event.target.value })} /></Field><Field label={t('Target cost per lead ({currency})', { currency })}><input type="number" min="0" value={folder.target} onChange={(event) => setFolder({ ...folder, target: event.target.value })} /></Field><Field label={t('Campaigns')}><div className="db-checkbox-list">{(campaigns.data || []).length ? campaigns.data.map((item) => <label key={item.id}><input type="checkbox" checked={folder.campaigns.includes(item.id)} onChange={(event) => setFolder({ ...folder, campaigns: event.target.checked ? [...folder.campaigns, item.id] : folder.campaigns.filter((id) => id !== item.id) })} /> {item.name}</label>) : <small>{t('No campaigns yet.')}</small>}</div></Field></div></Modal>}
  </div>
}

export function AdsLibraryView({ connected, status, onManage, notify, onGo }) {
  const input = useRef(null)
  const library = useResource(() => (connected ? getCreativeAssets() : Promise.resolve({ assets: [], folders: [] })), [connected])
  const templates = useResource(() => (connected ? getTemplates() : Promise.resolve([])), [connected])
  const launches = useResource(() => (connected ? getLaunches() : Promise.resolve([])), [connected])
  const [folder, setFolder] = useState('All')
  const assets = library.data?.assets || []
  const folders = ['All', ...new Set(assets.map((item) => item.folder))]
  const visible = folder === 'All' ? assets : assets.filter((item) => item.folder === folder)
  const upload = async (file) => {
    if (!file) return
    try { await uploadStudioImage(file); await library.reload(); notify(t('Creative added to the asset library.')) } catch (failure) { notify(failure.message, 'error') }
  }
  const move = async (asset, target) => { try { await moveCreativeAsset(asset.asset_id, target); library.reload() } catch (failure) { notify(failure.message, 'error') } }
  const remove = async (asset) => { try { await deleteCreativeAsset(asset.asset_id); library.reload(); notify(t('Asset deleted.')) } catch (failure) { notify(failure.message, 'error') } }
  const removeTemplate = async (template) => { try { await deleteTemplate(template.template_id); templates.reload() } catch (failure) { notify(failure.message, 'error') } }
  return <div className="db-page"><PageIntro eyebrow={t('Creative library')} icon="library" title={t('Reuse the work that already works.')} description={t('Campaign templates, generated visuals, uploads, and recent launch records.')} actions={<Button icon="upload" onClick={() => input.current?.click()}>{t('Upload asset')}</Button>} /><input ref={input} type="file" accept="image/*" hidden onChange={(event) => { upload(event.target.files?.[0]); event.target.value = '' }} /><MetaAccountStrip connected={connected} status={status} onManage={onManage} />
    {!connected ? <EmptyState icon="library" title={t('Connect Meta to load the library')} body={t('Generated campaign assets and templates are stored against your connected workspace.')} /> : <><section className="db-card db-template-section"><header><div><h2>{t('Campaign templates')}</h2><p>{t('Saved plans include copy, images, targeting, lead form, and budget.')}</p></div><Badge tone="blue">{t('{n} templates', { n: (templates.data || []).length })}</Badge></header><div className="db-template-grid">{(templates.data || []).map((template) => <article key={template.template_id}><span><Icon name="copy" size={19} /></span><Badge tone="gray">{t('{n} uses', { n: template.uses })}</Badge><h3>{template.name}</h3><p>{template.description}</p><div><small>{template.copy_count} {t('copy angles')}</small><small>{template.image_count} {t('images')}</small><small>{money((template.daily_budget || 0) / 100, template.currency || 'CHF', 0)}{t('/day')}</small></div><footer><Button variant="soft" icon="play" onClick={() => { notify(t('Choose “{name}” as the starting template in Campaign Studio.', { name: template.name })); onGo('adstudio') }}>{t('Use template')}</Button><button onClick={() => removeTemplate(template)} aria-label={t('Delete template')}><Icon name="trash" size={15} /></button></footer></article>)}</div></section>
      <section className="db-card db-asset-section"><header><div><h2>{t('Asset library')}</h2><p>{t('Generated and uploaded creative, organized into reusable folders.')}</p></div><Button variant="secondary" icon="upload" onClick={() => input.current?.click()}>{t('Upload')}</Button></header><div className="db-folder-pills">{folders.map((name) => <button className={folder === name ? 'active' : ''} onClick={() => setFolder(name)} key={name}><Icon name="folder" size={13} />{name === 'All' ? t('All') : name}<span>{name === 'All' ? assets.length : assets.filter((item) => item.folder === name).length}</span></button>)}</div>{visible.length ? <div className="db-asset-grid">{visible.map((asset) => <article key={asset.asset_id}><CreativeArt theme={(asset.label || 'ASSET').toUpperCase()} imageUrl={asset.url} compact /><div><b>{t(asset.label)}</b><Badge tone="gray">{t(KIND_LABELS[asset.kind] || asset.kind)}</Badge><Field label={t('Folder')}><select value={asset.folder} onChange={(event) => move(asset, event.target.value)}>{folders.filter((item) => item !== 'All').map((name) => <option key={name}>{name}</option>)}<option value="uploads">{t('Uploads')}</option></select></Field><button onClick={() => remove(asset)}><Icon name="trash" size={15} /> {t('Delete')}</button></div></article>)}</div> : <EmptyState icon="image" title={t('No assets in this folder')} body={t('Choose another folder or upload a new creative.')} />}</section>
      <section className="db-card db-launch-records"><header><div><h2>{t('Recent launches')}</h2><p>{t('Campaigns created from macher.ki’s Campaign Studio.')}</p></div></header><div className="db-table-wrap"><table className="db-table"><thead><tr><th>{t('Campaign')}</th><th>{t('Offer')}</th><th>{t('Status')}</th><th>{t('Ads')}</th><th>{t('Budget')}</th><th>{t('Created')}</th></tr></thead><tbody>{(launches.data || []).map((launch) => <tr key={launch.launch_id}><td><b>{launch.campaign_name}</b></td><td>{launch.offer_title}</td><td><Badge tone={launch.status === 'ACTIVE' ? 'lime' : 'gray'}>{launch.status === 'ACTIVE' ? t('Active') : t('Paused')}</Badge></td><td>{launch.ad_count}</td><td>{launch.daily_budget ? `${money(launch.daily_budget / 100, launch.currency || 'CHF', 0)}/day` : '—'}</td><td>{relativeTime(launch.created_at)}</td></tr>)}</tbody></table></div></section></>}
  </div>
}
