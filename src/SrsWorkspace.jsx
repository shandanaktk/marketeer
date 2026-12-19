import { useEffect, useMemo, useState } from 'react'
import { TIMEZONE, formatNumber, stepLabel, t } from './i18n.js'
import { archiveVacancy, compact, deleteVacancy, importVacancy, listVacanciesIn, redraftVacancy, relaunchVacancy, restoreVacancy, currencySymbol, getAdsStatus, getKnowledge, getReporting, money, saveKnowledge, uploadMedia, useResource } from './api.js'
import { RADII } from './countries.js'
import { Badge, Button, EmptyState, ErrorState, Field, Icon, LoadingState, Modal, PageIntro, PeriodPicker, Toggle } from './dashboardUI.jsx'
import { clientTokens, resolveClientColor, useLogoColor } from './clientColors.js'

// Swiss formats on every screen here, whatever the interface language: dd.MM.yyyy and 24-hour time (Europe/Zurich).
function swissFormat(value, options) {
  if (!value) return '—'
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat('de-CH', { timeZone: TIMEZONE, hourCycle: 'h23', ...options }).format(date)
}
const swissDate = (value) => swissFormat(value, { day: '2-digit', month: '2-digit', year: 'numeric' })
const swissDateTime = (value) => swissFormat(value, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
// "vor 5 Min." for the last two days, then the date itself.
function swissRelative(value) {
  if (!value) return '—'
  const minutes = Math.round((Date.now() - new Date(value).getTime()) / 60000)
  if (minutes < 1) return t('just now')
  if (minutes < 60) return t('{n} min ago', { n: minutes })
  if (minutes < 24 * 60) return t('{n} hr ago', { n: Math.round(minutes / 60) })
  if (minutes < 48 * 60) return t('Yesterday')
  return swissDate(value)
}

// The workspace (client) colour: what drives the logo head and dot, buttons, tabs and active states.
// Explicit choice → logo colour → first brand colour → macher Lime (client-colour rules).
const WORKSPACE_COLOR_SOURCE = {
  manual: 'Set manually.',
  logo: 'Taken from your logo.',
  colors: 'Taken from your first brand colour.',
  lime: 'No saturated brand colour, so macher Lime is used.',
}
function useWorkspaceColor(data) {
  const logoColor = useLogoColor(data.brand?.logo || '')
  const resolved = resolveClientColor({ explicit: data.visual?.clientColor, logo: logoColor, colors: data.visual?.colors || [] })
  return { ...resolved, logoColor, tokens: clientTokens(resolved.color) }
}
function WorkspaceColorNote({ data }) {
  const { color, source, tokens } = useWorkspaceColor(data)
  return <p className="db-kb-workspace-line"><i style={{ background: tokens.logo }} /><b>{t('Workspace colour')}</b> {tokens.fallback ? '#B9DC20' : color} · {t(WORKSPACE_COLOR_SOURCE[tokens.fallback && source !== 'lime' ? 'lime' : source])}</p>
}
function WorkspaceColor({ draft, update }) {
  const { color, source, logoColor, tokens } = useWorkspaceColor(draft)
  const explicit = draft.visual.clientColor || ''
  const shown = tokens.fallback ? '#B9DC20' : color
  return <section className="db-kb-workspace-color">
    <header><b>{t('Workspace colour')}</b><small>{t('Used for the logo head and dot, buttons, tabs and active states in macher.ki. Unless you set it here, it follows your logo, or your first brand colour if the logo cannot be read.')}</small></header>
    <div>
      <label className="db-kb-workspace-swatch" style={{ background: tokens.logo }}><input type="color" value={shown} aria-label={t('Workspace colour')} onChange={(event) => update('visual', 'clientColor', event.target.value.toUpperCase())} /></label>
      <span><b>{shown}</b><small>{t(WORKSPACE_COLOR_SOURCE[source])}{tokens.fallback && source !== 'lime' ? ` ${t('Too neutral for the logo — macher Lime is used instead.')}` : ''}</small></span>
      {logoColor && source !== 'logo' && explicit.toUpperCase() !== logoColor && <Button variant="soft" icon="image" onClick={() => update('visual', 'clientColor', logoColor)}>{t('Use logo colour')}</Button>}
      {explicit && <Button variant="ghost" onClick={() => update('visual', 'clientColor', '')}>{t('Automatic')}</Button>}
    </div>
  </section>
}

function SectionHeading({ icon, title, copy }) {
  return <div className="db-section-heading"><span><Icon name={icon} size={18} /></span><div><h2>{title}</h2><p>{copy}</p></div></div>
}

const KNOWLEDGE_TABS = [
  ['brand', 'Identity'],
  ['audience', 'Audience'],
  ['voice', 'Voice'],
  ['offerings', 'Offerings'],
  ['messaging', 'Messaging'],
  ['visual', 'Look'],
  ['posting', 'Publishing'],
  ['metaRules', 'Ads'],
  ['templates', 'Campaign templates'],
]

const MARKET_STYLES = [
  ['swiss', 'Swiss Standard German (Sie, ss, CHF)'],
  ['germany', 'German as written in Germany'],
  ['english', 'English'],
  ['custom', 'Custom (describe below)'],
]
const marketStyleLabel = (id) => t((MARKET_STYLES.find(([key]) => key === id) || MARKET_STYLES[0])[1])

function newTemplate(name) {
  return {
    id: `tpl-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name, suggested: false, tone: '', structure: '',
    anonymisation: { hideEmployer: true, hideSite: false, hideSalary: false, identifiers: '', employerPlaceholder: '', sitePlaceholder: '' },
    wording: { required: '', forbidden: '', preferred: '' }, marketStyle: 'swiss', marketNotes: '',
  }
}

// What a template hides, in one line: "Hides employer, workplace".
function anonymisationSummary(template) {
  const hidden = [['hideEmployer', 'employer'], ['hideSite', 'workplace'], ['hideSalary', 'salary']].filter(([key]) => template.anonymisation?.[key]).map(([, label]) => t(label))
  return hidden.length ? t('Hides {list}', { list: hidden.join(', ') }) : t('Nothing hidden')
}

function CampaignTemplatesEditor({ templates, onChange }) {
  const [openId, setOpenId] = useState(templates.find((item) => item.suggested)?.id || templates[0]?.id || '')
  const [newName, setNewName] = useState('')
  const setOne = (id, patch) => onChange(templates.map((item) => (item.id === id ? { ...item, ...patch } : item)))
  const setPart = (id, part, key, value) => onChange(templates.map((item) => (item.id === id ? { ...item, [part]: { ...item[part], [key]: value } } : item)))
  const add = () => {
    if (!newName.trim()) return
    const item = { ...newTemplate(newName.trim()), suggested: templates.length === 0 }
    onChange([...templates, item]); setOpenId(item.id); setNewName('')
  }
  const duplicate = (item) => {
    const copy = { ...JSON.parse(JSON.stringify(item)), id: newTemplate('').id, name: t('{name} (copy)', { name: item.name }).slice(0, 80), suggested: false }
    onChange([...templates, copy]); setOpenId(copy.id)
  }
  const remove = (item) => {
    const rest = templates.filter((entry) => entry.id !== item.id)
    // The suggested template can go; another one becomes the suggestion.
    onChange(item.suggested && rest.length ? rest.map((entry, index) => ({ ...entry, suggested: index === 0 })) : rest)
  }
  const suggest = (item) => onChange(templates.map((entry) => ({ ...entry, suggested: entry.id === item.id })))

  return <div className="db-template-editor">
    {templates.length === 0 && <p className="db-helper">{t('No templates yet. Add one — every vacancy import asks for a template before the campaign is generated.')}</p>}
    <div className="db-template-list">{templates.map((item) => {
      const open = openId === item.id
      return <article className={`db-template-card ${open ? 'open' : ''}`} key={item.id}>
        <header>
          <button type="button" className="db-template-toggle" onClick={() => setOpenId(open ? '' : item.id)} aria-expanded={open}>
            <span><Icon name="file" size={16} /></span>
            <p><b>{item.name || t('Untitled template')}</b><small>{anonymisationSummary(item)} · {marketStyleLabel(item.marketStyle)}</small></p>
          </button>
          {item.suggested ? <Badge tone="blue">{t('Suggested')}</Badge> : <button type="button" className="db-text-link" onClick={() => suggest(item)}>{t('Make suggested')}</button>}
          <button type="button" className="db-icon-button" onClick={() => duplicate(item)} aria-label={t('Duplicate {name}', { name: item.name })} title={t('Duplicate')}><Icon name="copy" size={15} /></button>
          <button type="button" className="db-icon-button" onClick={() => remove(item)} aria-label={t('Delete {name}', { name: item.name })} title={t('Delete')}><Icon name="trash" size={15} /></button>
        </header>
        {open && <div className="db-template-body">
          <div className="db-form-grid two">
            <Field label={t('Name')} hint={t('Shown when a vacancy is imported, e.g. “Anonymised skilled trades”.')}><input value={item.name} maxLength={80} onChange={(event) => setOne(item.id, { name: event.target.value })} /></Field>
            <Field label={t('Market style')}><select value={item.marketStyle} onChange={(event) => setOne(item.id, { marketStyle: event.target.value })}>{MARKET_STYLES.map(([id, label]) => <option value={id} key={id}>{t(label)}</option>)}</select></Field>
            <Field label={t('Tone')} className="span-two" hint={t('How the ad should sound. Replaces the profile’s tone for these campaigns.')}><input value={item.tone} onChange={(event) => setOne(item.id, { tone: event.target.value })} placeholder={t('Direct, appreciative, formal “Sie”')} /></Field>
            <Field label={t('Structure')} className="span-two" hint={t('Order and length of primary text, headline, description and call to action.')}><textarea rows="3" value={item.structure} onChange={(event) => setOne(item.id, { structure: event.target.value })} placeholder={t('Primary text: one opening sentence, three bullet points with tasks, one sentence call to action. Headline: up to 6 words.')} /></Field>
            <Field label={t('Market style notes')} className="span-two" hint={t('Regional wording or anything the style above should add.')}><input value={item.marketNotes} onChange={(event) => setOne(item.id, { marketNotes: event.target.value })} placeholder={t('“Pensum” instead of “Arbeitszeit”, mention CHF, Central Switzerland')} /></Field>
          </div>
          <h4>{t('Anonymisation')}</h4>
          <div className="db-settings-toggles">
            <Toggle checked={item.anonymisation.hideEmployer} onChange={(value) => setPart(item.id, 'anonymisation', 'hideEmployer', value)} label={t('Hide the employer')} hint={t('The hiring company is never named, even if the vacancy names it.')} />
            <Toggle checked={item.anonymisation.hideSite} onChange={(value) => setPart(item.id, 'anonymisation', 'hideSite', value)} label={t('Hide the exact workplace')} hint={t('No street, site or building — only the region.')} />
            <Toggle checked={item.anonymisation.hideSalary} onChange={(value) => setPart(item.id, 'anonymisation', 'hideSalary', value)} label={t('Hide the salary')} hint={t('No pay figures in the ad, even if the vacancy has them.')} />
          </div>
          <div className="db-form-grid two">
            <Field label={t('Employer placeholder')}><input value={item.anonymisation.employerPlaceholder} onChange={(event) => setPart(item.id, 'anonymisation', 'employerPlaceholder', event.target.value)} placeholder={t('an established industrial company')} /></Field>
            <Field label={t('Workplace placeholder')}><input value={item.anonymisation.sitePlaceholder} onChange={(event) => setPart(item.id, 'anonymisation', 'sitePlaceholder', event.target.value)} placeholder={t('in the Schwyz region')} /></Field>
            <Field label={t('Other names to hide')} className="span-two" hint={t('One per line: brands, products, project names, places.')}><textarea rows="2" value={item.anonymisation.identifiers} onChange={(event) => setPart(item.id, 'anonymisation', 'identifiers', event.target.value)} /></Field>
          </div>
          <h4>{t('Wording')}</h4>
          <div className="db-form-grid two">
            <Field label={t('Must appear')} hint={t('One phrase per line. Wins over “Always include”.')}><textarea rows="3" value={item.wording.required} onChange={(event) => setPart(item.id, 'wording', 'required', event.target.value)} placeholder={t('Jetzt bewerben')} /></Field>
            <Field label={t('Must not appear')} hint={t('One phrase per line. Wins over “Never say”.')}><textarea rows="3" value={item.wording.forbidden} onChange={(event) => setPart(item.id, 'wording', 'forbidden', event.target.value)} placeholder={t('Traumjob')} /></Field>
            <Field label={t('Preferred terms')} className="span-two"><input value={item.wording.preferred} onChange={(event) => setPart(item.id, 'wording', 'preferred', event.target.value)} placeholder={t('“Mitarbeitende” instead of “Mitarbeiter”')} /></Field>
          </div>
        </div>}
      </article>
    })}</div>
    <div className="db-inline-add"><input value={newName} onChange={(event) => setNewName(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && (event.preventDefault(), add())} placeholder={t('Name of a new template, e.g. “Anonymised skilled trades”')} maxLength={80} /><Button icon="plus" onClick={add}>{t('Add template')}</Button></div>
  </div>
}

// The workspace logo: one stored file, edited here, on the Look tab and in brand settings.
export function LogoUpload({ value, onChange, compact = false }) {
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const choose = async (event) => {
    const file = event.target.files?.[0]
    if (!file) return
    setUploading(true); setError('')
    try { onChange((await uploadMedia(file)).url) } catch (failure) { setError(failure.message) } finally { setUploading(false); event.target.value = '' }
  }
  return <div className={`db-logo-upload ${compact ? 'compact' : ''}`}>
    <span className="db-logo-thumb">{value ? <img src={value} alt={t('Your logo')} /> : <Icon name="image" size={18} />}</span>
    <div><b>{value ? t('Your logo') : t('No logo yet')}</b><small>{t('Placed on every generated campaign and content image.')}</small>{error && <small className="db-warning">{error}</small>}</div>
    <label className="db-file-button"><input type="file" accept="image/png,image/jpeg,image/webp" onChange={choose} disabled={uploading} />{uploading ? t('Uploading…') : value ? t('Replace logo') : t('Upload logo')}</label>
  </div>
}

function knowledgeScore(data) {
  const values = [
    data.brand.name, data.brand.website, data.brand.tagline, data.brand.industry, data.brand.location, data.brand.description, data.brand.story, data.brand.mission,
    data.audience.primary, data.audience.secondary, data.audience.pains, data.audience.markets,
    data.voice.tone, data.voice.personality, data.voice.languages, data.voice.sample,
    data.messaging.pillars, data.messaging.proof, data.messaging.required, data.messaging.restricted, data.messaging.differentiator, data.messaging.cta,
    data.visual.imageStyle, data.visual.typeStyle, data.visual.colors.join(''),
    data.posting.frequency, data.posting.timezone, data.posting.bestTimes, data.posting.hashtags, data.posting.mix, data.posting.platforms.join(''),
    data.metaRules.countries, data.metaRules.objective, String(data.metaRules.dailyBudget || ''),
    ...data.offerings.flatMap((item) => [item.name, item.detail]),
  ]
  const filled = values.filter((item) => String(item || '').trim()).length
  return { filled, total: values.length }
}

function savedWhen(iso) {
  if (!iso) return t('Not saved yet')
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (minutes < 1) return t('Saved just now')
  if (minutes < 60) return t('Saved {n} min ago', { n: minutes })
  return t('Saved {when}', { when: swissDateTime(iso) })
}

function KbSection({ icon, title, open = false, children }) {
  return <details className="db-card db-kb-section" open={open}>
    <summary><span><Icon name={icon} size={17} /></span><h3>{title}</h3><Icon name="down" size={16} /></summary>
    <div>{children}</div>
  </details>
}

function KnowledgePreview({ data, savedAt }) {
  const facts = [
    ['Voice', data.voice.tone],
    ['Personality', data.voice.personality],
    ['Languages', data.voice.languages],
    ['Form of address', t(ADDRESS_LABEL[data.voice.address] || ADDRESS_LABEL.Sie)],
    ['Emojis', t(EMOJI_LABEL[data.voice.emojis] || EMOJI_LABEL.few)],
    ['Audience', data.audience.primary],
    ['Also reaches', data.audience.secondary],
    ['Markets', data.audience.markets],
  ].filter(([, value]) => value)
  const messages = [
    ['Pillars', data.messaging.pillars],
    ['Proof', data.messaging.proof],
    ['Always include', data.messaging.required],
    ['Never say', data.messaging.restricted],
    ['Difference', data.messaging.differentiator],
    ['Call to action', data.messaging.cta],
  ].filter(([, value]) => value)
  const rules = data.metaRules
  const adSettings = [
    [rules.budgetType === 'lifetime' ? 'Total budget' : 'Daily budget', money(rules.dailyBudget, undefined, 0)],
    ['Duration', t('{n} days', { n: rules.duration })],
    ['Campaign objective', t(rules.objective)],
    ['Hiring city and radius', rules.city ? `${rules.city} + ${rules.radius} km` : ''],
    ['Hiring countries (ad targeting)', rules.countries],
    ['Lead form type', t(rules.leadForm)],
    ['Special ad category', t(rules.category)],
    ['Standard lead form questions', (rules.defaultQuestions || []).filter((item) => item.enabled).map((item) => item.question).join(' · ') || t('None')],
    ['Logo on images', data.visual.logoOnPosts ? (data.brand.logo ? t('On') : t('On, but no logo uploaded yet')) : t('Off')],
    ['Company name on images', data.visual.showBrandName ? t('On') : t('Off')],
    ['Photography', data.visual.imageStyle],
    ['Typography', data.visual.typeStyle],
    ['Launch status', t('Every campaign is reviewed and launched by you')],
    ['Budget pacing', rules.optimize ? t('On') : t('Off')],
  ].filter(([, value]) => value)
  return <div className="db-kb-preview">
    <article className="db-card db-kb-cover">
      <div>
        <span className="db-eyebrow"><Icon name="spark" size={14} /> {savedWhen(savedAt)}</span>
        <h2 className="db-kb-name">{data.brand.logo && <img className="db-kb-name-logo" src={data.brand.logo} alt={t('Your logo')} />}{data.brand.name || t('Your brand')}</h2>
        {data.brand.tagline && <p className="db-kb-tagline">{data.brand.tagline}</p>}
        <div className="db-kb-meta">{[data.brand.industry, data.brand.location, data.brand.website].filter(Boolean).map((item) => <span key={item}>{item}</span>)}</div>
      </div>
      {data.visual.colors.length > 0 && <div className="db-kb-swatches">{data.visual.colors.map((color) => <i style={{ background: color }} key={color} title={color} />)}</div>}
      <WorkspaceColorNote data={data} />
      {data.brand.description && <p>{data.brand.description}</p>}
    </article>
    {(data.brand.mission || data.brand.story) && <KbSection icon="target" title={t('Brand story')}><div className="db-kb-split">
      {data.brand.mission && <article className="db-card"><small>{t('Mission')}</small><p>{data.brand.mission}</p></article>}
      {data.brand.story && <article className="db-card"><small>{t('Origin')}</small><p>{data.brand.story}</p></article>}
    </div></KbSection>}
    {(facts.length > 0 || data.audience.pains || data.voice.sample) && <KbSection icon="leads" title={t('Audience & voice')} open>
      {facts.length > 0 && <div className="db-kb-facts">{facts.map(([label, value]) => <article className="db-card" key={label}><small>{t(label)}</small><b>{value}</b></article>)}</div>}
      {data.audience.pains && <article className="db-card db-kb-note"><small>{t('What they are tired of')}</small><p>{data.audience.pains}</p></article>}
      {data.voice.sample && <article className="db-card db-kb-quote"><small>{t('How it should sound')}</small><p>{data.voice.sample}</p></article>}
    </KbSection>}
    {data.offerings.length > 0 && <KbSection icon="folder" title={t('What you offer')}><div className="db-kb-offers">{data.offerings.map((item) => <article className="db-card" key={item.id}><b>{item.name}</b>{item.who && <em>{item.who}</em>}<p>{item.detail}</p></article>)}</div></KbSection>}
    {messages.length > 0 && <KbSection icon="content" title={t('What every piece should say')}><div className="db-kb-messages">{messages.map(([label, value]) => <article className="db-card" key={label}><small>{t(label)}</small><p>{value}</p></article>)}</div></KbSection>}
    <KbSection icon="calendar" title={t('Publishing')}>
      <div className="db-kb-publish">
        <div className="db-kb-logos">{data.posting.platforms.map((platform) => <img src={`/social_logos/${platform.toLowerCase()}.png`} alt={platform} key={platform} />)}</div>
        <ul>{[t(data.posting.frequency), data.posting.timezone, data.posting.bestTimes, data.posting.mix, data.posting.hashtags, data.posting.autoPublish ? t('Publishes automatically after approval') : t('Holds every post for a manual publish')].filter(Boolean).map((item) => <li key={item}>{item}</li>)}</ul>
      </div>
    </KbSection>
    <KbSection icon="ads" title={t('Meta ads')}>
      <dl className="db-kb-settings">{adSettings.map(([label, value]) => <div key={label}><dt>{t(label)}</dt><dd>{value}</dd></div>)}</dl>
    </KbSection>
    <KbSection icon="file" title={t('Campaign templates')}>{(data.campaignTemplates || []).length ? <div className="db-kb-offers">{data.campaignTemplates.map((item) => <article className="db-card" key={item.id}><b>{item.name}</b>{item.suggested && <em>{t('Suggested')}</em>}<p>{anonymisationSummary(item)} · {marketStyleLabel(item.marketStyle)}</p></article>)}</div> : <p className="db-helper">{t('No campaign templates yet. Vacancy imports need one — add it under Edit knowledge → Campaign templates.')}</p>}</KbSection>
  </div>
}

export function KnowledgeBaseView({ notify, onSaved }) {
  const knowledge = useResource(getKnowledge)
  if (!knowledge.data) {
    return <div className="db-page db-srs-page"><PageIntro eyebrow={t('Knowledge Base')} icon="spark" title={t('The profile behind every generation.')} description={t('This saved profile is what content, campaigns, and ads are written from.')} />{knowledge.error ? <ErrorState error={knowledge.error} onRetry={knowledge.reload} /> : <LoadingState label={t('Loading your Knowledge Base…')} />}</div>
  }
  return <KnowledgeEditor initial={knowledge.data} notify={notify} onSaved={onSaved} />
}

const LOGO_POSITIONS = [['top-left', 'Top left'], ['top-right', 'Top right'], ['bottom-left', 'Bottom left'], ['bottom-right', 'Bottom right']]

function LogoSettings({ draft, update }) {
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const choose = async (event) => {
    const file = event.target.files?.[0]
    if (!file) return
    const first = !draft.brand.logo
    setUploading(true); setError('')
    try {
      update('brand', 'logo', (await uploadMedia(file)).url)
      // A first logo is meant to be used: switch it on (it can be switched off again right here).
      if (first) update('visual', 'logoOnPosts', true)
    } catch (failure) { setError(failure.message) } finally { setUploading(false); event.target.value = '' }
  }
  const { logoOnPosts, logoPosition, logoSize, showBrandName } = draft.visual
  const hasLogo = Boolean(draft.brand.logo)
  const stamped = hasLogo && logoOnPosts
  return <div className="db-kb-logo">
    <div className={`db-logo-stage ${logoPosition}`}>{stamped ? <img src={draft.brand.logo} alt={t('Your logo')} style={{ width: `${{ Small: 22, Medium: 30, Large: 40 }[logoSize] || 30}%` }} /> : showBrandName && draft.brand.name ? <em className="db-logo-stage-name">{draft.brand.name.toUpperCase()}</em> : <span>{hasLogo ? t('Logo switched off') : t('No logo yet')}</span>}<b>{t('YOUR MESSAGE')}</b></div>
    <div className="db-kb-logo-controls">
      <Field label={t('Logo')} hint={t('PNG with a transparent background works best.')}><label className="db-file-button"><input type="file" accept="image/png,image/jpeg,image/webp" onChange={choose} />{uploading ? t('Uploading…') : hasLogo ? t('Replace logo') : t('Upload logo')}</label></Field>
      <Toggle checked={logoOnPosts} onChange={(value) => update('visual', 'logoOnPosts', value)} label={t('Show logo on images')} hint={t('Your logo is placed on generated posts, stories, reels and ad images.')} />
      {logoOnPosts && !hasLogo && <p className="db-kb-logo-hint"><Icon name="info" size={14} /> {t('No logo uploaded yet — images are created without a logo until you upload one.')}</p>}
      {logoOnPosts && <>
        <Field label={t('Position')}><div className="db-view-switch">{LOGO_POSITIONS.map(([id, label]) => <button type="button" className={logoPosition === id ? 'active' : ''} onClick={() => update('visual', 'logoPosition', id)} key={id}>{t(label)}</button>)}</div></Field>
        <Field label={t('Size')}><div className="db-view-switch">{['Small', 'Medium', 'Large'].map((size) => <button type="button" className={logoSize === size ? 'active' : ''} onClick={() => update('visual', 'logoSize', size)} key={size}>{t(size)}</button>)}</div></Field>
      </>}
      <Toggle checked={showBrandName} onChange={(value) => update('visual', 'showBrandName', value)} label={t('Show company name on images')} hint={t('Writes your company name on generated images. Switch it off if the logo already shows the name.')} />
      {error && <p className="db-warning">{error}</p>}
    </div>
  </div>
}

const ADDRESS_LABEL = { Sie: 'Formal (Sie)', Du: 'Informal (Du)' }
const EMOJI_LABEL = { none: 'None', few: 'A few (1–2)', many: 'More' }
const QUESTION_LIMIT = 5
const QUESTION_LENGTH = 120

// MA: the standard questions every lead form asks before the vacancy's own screening questions.
function DefaultQuestionsEditor({ questions, onChange }) {
  const [text, setText] = useState('')
  const setOne = (index, patch) => onChange(questions.map((item, at) => (at === index ? { ...item, ...patch } : item)))
  const move = (index, step) => {
    const next = [...questions]
    const [item] = next.splice(index, 1)
    next.splice(index + step, 0, item)
    onChange(next)
  }
  const add = () => {
    const question = text.trim().slice(0, QUESTION_LENGTH)
    if (!question || questions.length >= QUESTION_LIMIT) return
    onChange([...questions, { question, enabled: true }]); setText('')
  }
  return <section className="db-default-questions">
    <header><b>{t('Standard questions in every lead form')}</b><small>{t('These questions appear in every lead form before the vacancy-specific questions.')}</small></header>
    {questions.length === 0 && <p className="db-helper">{t('No standard questions. Lead forms only ask the vacancy-specific questions.')}</p>}
    <ol>{questions.map((item, index) => <li className={item.enabled ? '' : 'off'} key={index}>
      <span className="db-question-number">{index + 1}</span>
      <input value={item.question} maxLength={QUESTION_LENGTH} aria-label={t('Question {n}', { n: index + 1 })} onChange={(event) => setOne(index, { question: event.target.value })} />
      <label className="db-question-enabled"><input type="checkbox" checked={item.enabled} onChange={(event) => setOne(index, { enabled: event.target.checked })} />{t('Active')}</label>
      <button type="button" className="db-icon-button" disabled={index === 0} onClick={() => move(index, -1)} aria-label={t('Move question up')} title={t('Move up')}><Icon name="up" size={15} /></button>
      <button type="button" className="db-icon-button" disabled={index === questions.length - 1} onClick={() => move(index, 1)} aria-label={t('Move question down')} title={t('Move down')}><Icon name="down" size={15} /></button>
      <button type="button" className="db-icon-button" onClick={() => onChange(questions.filter((_, at) => at !== index))} aria-label={t('Remove question {n}', { n: index + 1 })} title={t('Remove')}><Icon name="trash" size={15} /></button>
    </li>)}</ol>
    {questions.length < QUESTION_LIMIT
      ? <div className="db-inline-add"><input value={text} maxLength={QUESTION_LENGTH} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && (event.preventDefault(), add())} placeholder={t('Another standard question, e.g. “Do you have a driving licence?”')} /><Button icon="plus" onClick={add}>{t('Add question')}</Button></div>
      : <p className="db-helper">{t('At most {n} standard questions — remove one to add another.', { n: QUESTION_LIMIT })}</p>}
  </section>
}

function KnowledgeEditor({ initial, notify, onSaved }) {
  const [tab, setTab] = useState('brand')
  const [saved, setSaved] = useState(initial.data)
  const [draft, setDraft] = useState(initial.data)
  const [mode, setMode] = useState('preview')
  const [savedAt, setSavedAt] = useState(initial.updated_at)
  const [saving, setSaving] = useState(false)
  const [newOffering, setNewOffering] = useState('')

  const data = mode === 'preview' ? saved : draft
  const score = knowledgeScore(saved)
  const update = (group, key, value) => setDraft((current) => ({ ...current, [group]: { ...current[group], [key]: value } }))
  const addOffering = () => {
    if (!newOffering.trim()) return
    setDraft((current) => ({ ...current, offerings: [...current.offerings, { id: `service-${Date.now()}`, name: newOffering.trim(), detail: '', who: '' }] }))
    setNewOffering('')
  }
  const save = async () => {
    if (!draft.brand.name.trim()) { notify(t('Add a brand name before saving.'), 'error'); setTab('brand'); return }
    if ((draft.campaignTemplates || []).some((item) => !item.name.trim())) { notify(t('Give every campaign template a name before saving.'), 'error'); setTab('templates'); return }
    if ((draft.metaRules.defaultQuestions || []).some((item) => !item.question.trim())) { notify(t('Fill in or remove the empty standard question before saving.'), 'error'); setTab('metaRules'); return }
    setSaving(true)
    try {
      const result = await saveKnowledge(draft)
      setSaved(result.data)
      setDraft(result.data)
      setSavedAt(result.updated_at)
      setMode('preview')
      onSaved?.()
      notify(t('Knowledge Base saved. This is the profile generations will use.'))
    } catch (failure) {
      notify(failure.message, 'error')
    } finally {
      setSaving(false)
    }
  }

  return <div className="db-page db-srs-page">
    <PageIntro eyebrow={t('Knowledge Base')} icon="spark" title={mode === 'preview' ? t('The profile behind every generation.') : t('Tell macher.ki who you are.')} description={mode === 'preview' ? t('This saved profile is what content, campaigns, and ads are written from.') : t('The more specific this is, the less generic the work becomes.')} actions={mode === 'preview' ? <Button icon="edit" onClick={() => { setDraft(saved); setMode('edit') }}>{t('Edit knowledge')}</Button> : <><Button variant="secondary" disabled={saving} onClick={() => { setDraft(saved); setMode('preview') }}>{t('Cancel')}</Button><Button icon="check" disabled={saving} onClick={save}>{saving ? t('Saving…') : t('Save knowledge')}</Button></>} />
    <div className="db-context-status db-card"><span><Icon name="spark" size={18} /></span><div><b>{mode === 'preview' ? t('Saved profile') : t('Editing profile')}</b><p>{t('{a} of {b} details filled', { a: score.filled, b: score.total })} · {savedWhen(savedAt)}</p></div><Badge>{mode === 'preview' ? (saved.brand.name ? t('Ready for generation') : t('Add a brand name')) : t('Unsaved edits')}</Badge></div>
    {mode === 'preview' ? <KnowledgePreview data={data} savedAt={savedAt} /> : <div className="db-srs-layout">
      <nav className="db-card db-srs-tabs" aria-label={t('Knowledge Base sections')}>{KNOWLEDGE_TABS.map(([id, label], index) => <button className={tab === id ? 'active' : ''} onClick={() => setTab(id)} key={id}><span>{String(index + 1).padStart(2, '0')}</span>{t(label)}<Icon name="arrow" size={14} /></button>)}</nav>
      <section className="db-card db-srs-editor">
        {tab === 'brand' && <><SectionHeading icon="target" title={t('Identity')} copy={t('The facts a stranger should be able to repeat after one look at your work.')} /><div className="db-form-grid two"><Field label={t('Brand name')}><input value={draft.brand.name} onChange={(event) => update('brand', 'name', event.target.value)} /></Field><Field label={t('Logo')}><LogoUpload compact value={draft.brand.logo} onChange={(url) => update('brand', 'logo', url)} /></Field><Field label={t('Website')}><input value={draft.brand.website} onChange={(event) => update('brand', 'website', event.target.value)} /></Field><Field label={t('Tagline')} className="span-two"><input value={draft.brand.tagline} onChange={(event) => update('brand', 'tagline', event.target.value)} placeholder={t('One line people should remember')} /></Field><Field label={t('Industry')}><input value={draft.brand.industry} onChange={(event) => update('brand', 'industry', event.target.value)} /></Field><Field label={t('Based in')}><input value={draft.brand.location} onChange={(event) => update('brand', 'location', event.target.value)} /></Field><Field label={t('What you do')} className="span-two"><textarea rows="4" value={draft.brand.description} onChange={(event) => update('brand', 'description', event.target.value)} /></Field><Field label={t('Mission')}><textarea rows="4" value={draft.brand.mission} onChange={(event) => update('brand', 'mission', event.target.value)} /></Field><Field label={t('Origin story')}><textarea rows="4" value={draft.brand.story} onChange={(event) => update('brand', 'story', event.target.value)} /></Field></div></>}
        {tab === 'audience' && <><SectionHeading icon="leads" title={t('Audience')} copy={t('Who the work is for, and what they are already frustrated by.')} /><div className="db-form-grid two"><Field label={t('Primary audience')} className="span-two"><textarea rows="3" value={draft.audience.primary} onChange={(event) => update('audience', 'primary', event.target.value)} /></Field><Field label={t('Secondary audience')} className="span-two"><textarea rows="3" value={draft.audience.secondary} onChange={(event) => update('audience', 'secondary', event.target.value)} /></Field><Field label={t('Pains')}><textarea rows="4" value={draft.audience.pains} onChange={(event) => update('audience', 'pains', event.target.value)} /></Field><Field label={t('Markets')}><textarea rows="4" value={draft.audience.markets} onChange={(event) => update('audience', 'markets', event.target.value)} /></Field></div></>}
        {tab === 'voice' && <><SectionHeading icon="content" title={t('Voice')} copy={t('How the brand should sound when nobody from the team is in the room.')} /><div className="db-form-grid two"><Field label={t('Tone')}><input value={draft.voice.tone} onChange={(event) => update('voice', 'tone', event.target.value)} /></Field><Field label={t('Personality')}><input value={draft.voice.personality} onChange={(event) => update('voice', 'personality', event.target.value)} placeholder={t('Warm, precise, confident')} /></Field><Field label={t('Languages')} className="span-two"><input value={draft.voice.languages} onChange={(event) => update('voice', 'languages', event.target.value)} /></Field><Field label={t('Form of address')} hint={t('How posts, ads and lead forms address readers.')}><div className="db-view-switch">{Object.entries(ADDRESS_LABEL).map(([id, label]) => <button type="button" className={draft.voice.address === id ? 'active' : ''} onClick={() => update('voice', 'address', id)} key={id}>{t(label)}</button>)}</div></Field><Field label={t('Emojis')} hint={t('How many emojis generated texts may use.')}><div className="db-view-switch">{Object.entries(EMOJI_LABEL).map(([id, label]) => <button type="button" className={draft.voice.emojis === id ? 'active' : ''} onClick={() => update('voice', 'emojis', id)} key={id}>{t(label)}</button>)}</div></Field><Field label={t('A line that sounds like you')} className="span-two"><textarea rows="4" value={draft.voice.sample} onChange={(event) => update('voice', 'sample', event.target.value)} /></Field></div></>}
        {tab === 'offerings' && <><SectionHeading icon="folder" title={t('Offerings')} copy={t('Each product or service the work is allowed to talk about.')} /><div className="db-offering-list">{draft.offerings.map((item) => <article key={item.id}><span><Icon name="spark" size={16} /></span><div><input value={item.name} aria-label={t('Offering name')} onChange={(event) => setDraft((current) => ({ ...current, offerings: current.offerings.map((entry) => entry.id === item.id ? { ...entry, name: event.target.value } : entry) }))} /><input value={item.who || ''} aria-label={t('Who it is for')} placeholder={t('Who it is for')} onChange={(event) => setDraft((current) => ({ ...current, offerings: current.offerings.map((entry) => entry.id === item.id ? { ...entry, who: event.target.value } : entry) }))} /><textarea rows="2" aria-label={t('Offering detail')} value={item.detail} onChange={(event) => setDraft((current) => ({ ...current, offerings: current.offerings.map((entry) => entry.id === item.id ? { ...entry, detail: event.target.value } : entry) }))} /></div><button onClick={() => setDraft((current) => ({ ...current, offerings: current.offerings.filter((entry) => entry.id !== item.id) }))} aria-label={t('Remove {name}', { name: item.name })}><Icon name="trash" size={16} /></button></article>)}</div><div className="db-inline-add"><input value={newOffering} onChange={(event) => setNewOffering(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && addOffering()} placeholder={t('Add another product or service')} /><Button icon="plus" onClick={addOffering}>{t('Add')}</Button></div></>}
        {tab === 'messaging' && <><SectionHeading icon="target" title={t('Messaging')} copy={t('The claims to repeat, the proof behind them, and the lines to leave out.')} /><div className="db-form-grid two"><Field label={t('Messaging pillars')} className="span-two"><textarea rows="3" value={draft.messaging.pillars} onChange={(event) => update('messaging', 'pillars', event.target.value)} /></Field><Field label={t('Proof points')}><textarea rows="4" value={draft.messaging.proof} onChange={(event) => update('messaging', 'proof', event.target.value)} /></Field><Field label={t('Differentiator')}><textarea rows="4" value={draft.messaging.differentiator} onChange={(event) => update('messaging', 'differentiator', event.target.value)} /></Field><Field label={t('Always include')}><textarea rows="3" value={draft.messaging.required} onChange={(event) => update('messaging', 'required', event.target.value)} /></Field><Field label={t('Never say')}><textarea rows="3" value={draft.messaging.restricted} onChange={(event) => update('messaging', 'restricted', event.target.value)} /></Field><Field label={t('Default call to action')} className="span-two"><input value={draft.messaging.cta} onChange={(event) => update('messaging', 'cta', event.target.value)} /></Field></div></>}
        {tab === 'visual' && <><SectionHeading icon="image" title={t('Look')} copy={t('Color, photography, and type so generated visuals stay in the same family.')} /><WorkspaceColor draft={draft} update={update} /><div className="db-kb-colors">{draft.visual.colors.map((color, index) => <label key={`${color}-${index}`}><input type="color" value={color} aria-label={t('Brand color {n}', { n: index + 1 })} onChange={(event) => update('visual', 'colors', draft.visual.colors.map((entry, entryIndex) => entryIndex === index ? event.target.value.toUpperCase() : entry))} /><b>{color}</b>{draft.visual.colors.length > 1 && <button type="button" aria-label={t('Remove color {color}', { color })} onClick={() => update('visual', 'colors', draft.visual.colors.filter((_, entryIndex) => entryIndex !== index))}><Icon name="close" size={12} /></button>}</label>)}{draft.visual.colors.length < 6 && <button type="button" className="db-kb-add-color" onClick={() => update('visual', 'colors', [...draft.visual.colors, '#b9dc20'])}><Icon name="plus" size={14} />{t('Add color')}</button>}</div><LogoSettings draft={draft} update={update} /><div className="db-form-grid two"><Field label={t('Photography')}><textarea rows="3" value={draft.visual.imageStyle} onChange={(event) => update('visual', 'imageStyle', event.target.value)} /></Field><Field label={t('Typography')}><textarea rows="3" value={draft.visual.typeStyle} onChange={(event) => update('visual', 'typeStyle', event.target.value)} /></Field></div></>}
        {tab === 'posting' && <><SectionHeading icon="calendar" title={t('Publishing')} copy={t('Where, how often, and in what rhythm the content should go out.')} /><div className="db-kb-platforms">{['Instagram', 'Facebook'].map((platform) => <button className={draft.posting.platforms.includes(platform) ? 'active' : ''} key={platform} onClick={() => update('posting', 'platforms', draft.posting.platforms.includes(platform) ? draft.posting.platforms.filter((item) => item !== platform) : [...draft.posting.platforms, platform])}><img src={`/social_logos/${platform.toLowerCase()}.png`} alt="" />{platform}<Icon name="check" size={14} /></button>)}</div><div className="db-form-grid two"><Field label={t('Frequency')}><select value={draft.posting.frequency} onChange={(event) => update('posting', 'frequency', event.target.value)}><option value="3 posts per week">{t('3 posts per week')}</option><option value="4 posts per week">{t('4 posts per week')}</option><option value="5 posts per week">{t('5 posts per week')}</option><option value="Daily">{t('Daily')}</option></select></Field><Field label={t('Timezone')}><input value={draft.posting.timezone} onChange={(event) => update('posting', 'timezone', event.target.value)} /></Field><Field label={t('Best window')}><input value={draft.posting.bestTimes} onChange={(event) => update('posting', 'bestTimes', event.target.value)} placeholder={t('Tuesday to Thursday, 5–7 PM')} /></Field><Field label={t('Hashtags')}><input value={draft.posting.hashtags} onChange={(event) => update('posting', 'hashtags', event.target.value)} /></Field><Field label={t('Content mix')} className="span-two"><textarea rows="3" value={draft.posting.mix} onChange={(event) => update('posting', 'mix', event.target.value)} /></Field></div><Toggle checked={draft.posting.autoPublish} onChange={(value) => update('posting', 'autoPublish', value)} label={t('Automatic publishing')} hint={t('Publish approved calendar items at the scheduled time.')} /></>}
        {tab === 'metaRules' && <><SectionHeading icon="ads" title={t('Ads')} copy={t('Defaults applied whenever a vacancy becomes a Meta campaign.')} /><div className="db-form-grid two"><Field label={t('Budget type')} hint={t('Daily: the amount is spent per day. Total: the amount is spread over the whole run.')}><div className="db-view-switch">{[['daily', 'Daily budget'], ['lifetime', 'Total budget']].map(([id, label]) => <button type="button" className={draft.metaRules.budgetType === id ? 'active' : ''} onClick={() => update('metaRules', 'budgetType', id)} key={id}>{t(label)}</button>)}</div></Field><Field label={t(draft.metaRules.budgetType === 'lifetime' ? 'Total budget ({currency})' : 'Daily budget ({currency})', { currency: currencySymbol() })}><span className="db-input-prefix"><b>{currencySymbol()}</b><input type="number" min="5" value={draft.metaRules.dailyBudget} onChange={(event) => update('metaRules', 'dailyBudget', Number(event.target.value))} /></span></Field><Field label={t('Default duration')}><select value={draft.metaRules.duration} onChange={(event) => update('metaRules', 'duration', Number(event.target.value))}><option value="14">{t('14 days')}</option><option value="21">{t('21 days')}</option><option value="30">{t('30 days')}</option></select></Field><Field label={t('Objective')}><select value={draft.metaRules.objective} onChange={(event) => update('metaRules', 'objective', event.target.value)}><option value="Lead generation">{t('Lead generation')}</option><option value="Traffic">{t('Traffic')}</option><option value="Awareness">{t('Awareness')}</option></select></Field><Field label={t('Lead form')}><select value={draft.metaRules.leadForm} onChange={(event) => update('metaRules', 'leadForm', event.target.value)}><option value="Higher intent">{t('Higher intent')}</option><option value="More volume">{t('More volume')}</option></select></Field><Field label={t('Countries')} className="span-two" hint={t('Where you hire. Vacancies that name their own country override this.')}><input value={draft.metaRules.countries} onChange={(event) => update('metaRules', 'countries', event.target.value)} placeholder={t('Switzerland, Germany')} /></Field><Field label={t('City')} hint={t('Optional — leave empty to target the whole country.')}><input value={draft.metaRules.city} onChange={(event) => update('metaRules', 'city', event.target.value)} placeholder={t('e.g. Schwyz')} /></Field><Field label={t('Radius around the city')}><select value={draft.metaRules.radius} disabled={!draft.metaRules.city.trim()} onChange={(event) => update('metaRules', 'radius', Number(event.target.value))}>{RADII.map((km) => <option value={km} key={km}>{km} km</option>)}</select></Field><Field label={t('Special ad category')}><input value={t(draft.metaRules.category)} readOnly /></Field></div><DefaultQuestionsEditor questions={draft.metaRules.defaultQuestions || []} onChange={(list) => update('metaRules', 'defaultQuestions', list)} /><div className="db-settings-toggles"><Toggle checked={draft.metaRules.optimize} onChange={(value) => update('metaRules', 'optimize', value)} label={t('Automatic budget pacing')} hint={t('Use the saved budget and delivery window automatically.')} /></div><div className="db-employment-note"><Icon name="info" size={18} /><p><b>{t('Employment category is locked on.')}</b> {t('Recruitment campaigns use Meta’s Employment special ad category and its required targeting limitations.')}</p></div></>}
        {tab === 'templates' && <><SectionHeading icon="file" title={t('Campaign templates')} copy={t('Your own rules for recruitment campaigns. One is chosen on every vacancy import; on tone, structure, anonymisation, wording and market style it wins over the profile.')} /><CampaignTemplatesEditor templates={draft.campaignTemplates || []} onChange={(list) => setDraft((current) => ({ ...current, campaignTemplates: list }))} /></>}
      </section>
    </div>}
  </div>
}

function automationMessage(automation) {
  if (automation?.auto) return t('The AI is preparing the campaign. When it is ready, open Review & launch: check and edit everything, then launch it.')
  if (automation?.reason === 'connect_meta') return t('Vacancy imported. Connect Meta Ads and the AI prepares its campaign for your review.')
  if (automation?.reason === 'ai_not_configured') return t('Vacancy imported. AI generation is not configured on the server.')
  if (automation?.reason === 'already_running') return t('This vacancy’s campaign is already being built.')
  return automation?.reason ? t('Vacancy imported, but the campaign could not start: {reason}', { reason: automation.reason }) : t('Vacancy imported.')
}

const vacancyTone = (status) => status === 'campaign live' ? 'lime' : status === 'drafting' ? 'blue' : status === 'ready' || status === 'paused' || status === 'in review' ? 'orange' : 'gray'
const SOURCES = [['auto', 'Detect automatically'], ['own', 'Our vacancy'], ['client', 'Client vacancy']]
const IMPORT_STEPS = ['Reading the vacancy page…', 'Extracting the role, tasks and profile…', 'Writing it to your template…', 'Preparing the campaign for your review…']

// The required template choice on the import step (a preselected suggestion counts: it is visible and can be changed).
function TemplateChoice({ templates, value, onChange, disabled, highlight, onGo }) {
  if (!templates.length) {
    return <div className="db-template-choice empty"><Icon name="info" size={16} /><p>{t('Every imported vacancy follows a campaign template, and there is none yet.')}</p><Button variant="soft" icon="spark" onClick={() => onGo('knowledge')}>{t('Create one in the Knowledge Base')}</Button></div>
  }
  return <div className={`db-template-choice ${highlight ? 'highlight' : ''}`} role="radiogroup" aria-label={t('Campaign template')}>
    <span>{t('Campaign template')}</span>
    <div>{templates.map((item) => <button type="button" role="radio" aria-checked={value === item.id} className={value === item.id ? 'active' : ''} onClick={() => onChange(item.id)} disabled={disabled} key={item.id}>
      <b>{item.name}</b><small>{anonymisationSummary(item)} · {marketStyleLabel(item.marketStyle)}</small>
    </button>)}</div>
  </div>
}
const LIVE = ['campaign live', 'paused', 'completed']

function SourceBadge({ vacancy }) {
  // The employer of an anonymised client vacancy is shown only in the labelled internal field of the detail view.
  if (vacancy.source === 'client') return <span className="db-source-tag client"><Icon name="eye" size={12} /> {t('Client · anonymised')}</span>
  if (vacancy.source === 'own') return <span className="db-source-tag"><Icon name="link" size={12} /> {t('Own vacancy')}</span>
  return null
}

function VacancyDetail({ vacancy, onClose }) {
  const sections = [['Introduction and tasks', vacancy.description], ['Profile', vacancy.requirements], ['Benefits', vacancy.benefits]].filter(([, text]) => text)
  const client = vacancy.source === 'client'
  const department = vacancy.department && vacancy.department !== 'General' ? vacancy.department : ''
  return <Modal title={vacancy.title} onClose={onClose} wide footer={<Button variant="ghost" onClick={onClose}>{t('Close')}</Button>}>
    <div className="db-vacancy-detail">
      <p className="db-vacancy-facts"><SourceBadge vacancy={vacancy} />{vacancy.archived && <span className="db-source-tag"><Icon name="folder" size={12} /> {t('Archived')}</span>}<span>{vacancy.location}</span><span>{t(vacancy.type)}{vacancy.workload ? ` · ${vacancy.workload}` : ''}</span>{department && <span>{department}</span>}</p>
      {client && <div className="db-employment-note"><Icon name="info" size={18} /><p><b>{t('Anonymised for advertising.')}</b> {t('The employer’s name and identifying details were removed and the text rewritten in your style.')}</p></div>}
      {/* The only place the real employer of a client vacancy appears: labelled, for the team only. */}
      {client && (vacancy.client_name || vacancy.source_url) && <dl className="db-vacancy-internal">
        <div><dt>{t('Client (internal)')}</dt><dd>{vacancy.client_name || '—'}</dd></div>
        {vacancy.source_url && <div><dt>{t('Original posting (internal)')}</dt><dd><a className="db-text-link" href={vacancy.source_url} target="_blank" rel="noreferrer"><Icon name="link" size={14} /> {t('Open the original posting')}</a></dd></div>}
        <small>{t('Only visible to your team here. It never appears in ads, posts or lead forms.')}</small>
      </dl>}
      {sections.map(([label, text]) => <section key={label}><h3>{t(label)}</h3><p>{text}</p></section>)}
      {!client && vacancy.source_url && <a className="db-text-link" href={vacancy.source_url} target="_blank" rel="noreferrer"><Icon name="link" size={14} /> {t('Open the original posting')}</a>}
      <p className="db-helper">{t('Imported {date}', { date: swissDateTime(vacancy.created_at) })} · {t('Last change {date}', { date: swissDateTime(vacancy.updated_at) })}{vacancy.archived_at ? ` · ${t('Archived {date}', { date: swissDateTime(vacancy.archived_at) })}` : ''}</p>
    </div>
  </Modal>
}

// Archive or delete, always confirmed. Delete only exists for vacancies that never reached Meta.
const launchedVacancy = (vacancy) => LIVE.includes(vacancy.status) || Boolean(vacancy.campaign_id)
function VacancyRemoval({ vacancy, kind, busy, onCancel, onConfirm }) {
  const archive = kind === 'archive'
  return <Modal title={archive ? t('Archive “{title}”?', { title: vacancy.title }) : t('Delete “{title}”?', { title: vacancy.title })} onClose={onCancel} footer={<><Button variant="ghost" disabled={busy} onClick={onCancel}>{t('Cancel')}</Button><Button variant={archive ? undefined : 'danger'} icon={archive ? 'folder' : 'trash'} disabled={busy} onClick={onConfirm}>{busy ? t('Working…') : archive ? t('Archive') : t('Delete permanently')}</Button></>}>
    <div className="db-vacancy-removal">
      {archive
        ? <><p>{t('The vacancy leaves the pipeline. Its campaign, leads and report history stay exactly as they are.')}</p><p>{t('You find it again under “Archived” and can restore it at any time.')}</p></>
        : <><p>{t('The vacancy and its unlaunched campaign draft are deleted for good. This cannot be undone.')}</p><p>{t('No campaign was launched for it, so no leads or reports are affected.')}</p></>}
    </div>
  </Modal>
}

export function VacanciesView({ notify, onGo }) {
  const [view, setView] = useState('active')
  const vacancies = useResource(() => listVacanciesIn(view), [view])
  const ads = useResource(() => getAdsStatus().catch(() => null))
  const knowledge = useResource(getKnowledge)
  const templates = knowledge.data?.data?.campaignTemplates || []
  const logo = knowledge.data?.data?.brand?.logo
  const currency = ads.data?.ad_account?.currency || 'CHF'
  const [templateId, setTemplateId] = useState('')
  const [askTemplate, setAskTemplate] = useState(false)
  const [url, setUrl] = useState('')
  const [source, setSource] = useState('auto')
  const [pasting, setPasting] = useState(false)
  const [text, setText] = useState('')
  const [importing, setImporting] = useState(false)
  const [importStep, setImportStep] = useState(0)
  const [busy, setBusy] = useState('')
  const [open, setOpen] = useState(null)
  const [removal, setRemoval] = useState(null)
  const list = vacancies.data || []
  const working = list.some((vacancy) => vacancy.status === 'drafting')
  const { reload } = vacancies
  // Follow the AI while it builds and launches campaigns.
  useEffect(() => {
    if (!working) return undefined
    const timer = window.setInterval(() => reload(), 5000)
    return () => window.clearInterval(timer)
  }, [working, reload])
  useEffect(() => {
    if (!importing) return undefined
    const timer = window.setInterval(() => setImportStep((step) => Math.min(step + 1, IMPORT_STEPS.length - 1)), 4000)
    return () => window.clearInterval(timer)
  }, [importing])
  // The suggested template is preselected; a choice that no longer exists falls back to it.
  const chosenTemplate = templates.some((item) => item.id === templateId) ? templateId : ((templates.find((item) => item.suggested) || templates[0])?.id || '')
  const hasInput = pasting ? Boolean(text.trim()) : Boolean(url.trim())

  const replace = (updated) => vacancies.setData((current) => current.map((item) => (item.id === updated.id ? updated : item)))
  const act = async (vacancy, action, success) => {
    setBusy(vacancy.id)
    try {
      const updated = await action(vacancy.id)
      replace(updated)
      notify(updated.automation?.auto ? success : automationMessage(updated.automation))
    } catch (failure) {
      notify(failure.message, 'error')
    } finally {
      setBusy('')
    }
  }
  const submit = async (event) => {
    event.preventDefault()
    if (pasting ? !text.trim() : !url.trim()) { notify(pasting ? t('Paste the vacancy text first.') : t('Paste the link to the vacancy first.'), 'error'); return }
    // Nothing is read or generated until a campaign template is chosen.
    if (!templates.length) { setAskTemplate(true); notify(t('Create a campaign template in the Knowledge Base first.'), 'error'); return }
    if (!chosenTemplate) { setAskTemplate(true); notify(t('Choose a campaign template first.'), 'error'); return }
    setImportStep(0)
    setImporting(true)
    try {
      const created = await importVacancy({ url: url.trim(), source, template_id: chosenTemplate, ...(pasting ? { text } : {}) })
      if (view === 'active') vacancies.setData((current) => [created, ...(current || [])])
      else setView('active')
      setUrl(''); setText(''); setPasting(false); setAskTemplate(false)
      notify(created.anonymised
        ? t('Imported “{title}” — the employer was anonymised. {next}', { title: created.title, next: automationMessage(created.automation) })
        : t('Imported “{title}”. {next}', { title: created.title, next: automationMessage(created.automation) }))
    } catch (failure) {
      if (failure.status === 422 && /javascript/i.test(failure.message)) setPasting(true)
      notify(failure.message, 'error')
    } finally {
      setImporting(false)
    }
  }

  // MA-09: a prepared campaign opens in the review screen (texts, images, location, lead form, budget, duration,
  // placements); it is launched from there, never automatically.
  const review = async (vacancy) => {
    let jobId = vacancy.draft?.job_id
    if (vacancy.launch_failed || !jobId) {
      setBusy(vacancy.id)
      try {
        const updated = await relaunchVacancy(vacancy.id)
        replace(updated)
        jobId = updated.automation?.job_id
        if (!jobId) { notify(automationMessage(updated.automation)); return }
      } catch (failure) { notify(failure.message, 'error'); return } finally { setBusy('') }
    }
    onGo('adstudio', { jobId, vacancyId: vacancy.id })
  }
  const confirmRemoval = async () => {
    const { vacancy, kind } = removal
    setBusy(vacancy.id)
    try {
      if (kind === 'delete') {
        await deleteVacancy(vacancy.id)
        notify(t('“{title}” was deleted.', { title: vacancy.title }))
      } else {
        await archiveVacancy(vacancy.id)
        notify(t('“{title}” was archived. Its campaign, leads and reports are kept.', { title: vacancy.title }))
      }
      vacancies.setData((current) => (current || []).filter((item) => item.id !== vacancy.id))
      setRemoval(null)
    } catch (failure) {
      notify(failure.message, 'error')
    } finally {
      setBusy('')
    }
  }
  const restore = async (vacancy) => {
    setBusy(vacancy.id)
    try {
      await restoreVacancy(vacancy.id)
      vacancies.setData((current) => (current || []).filter((item) => item.id !== vacancy.id))
      notify(t('“{title}” is back in the pipeline.', { title: vacancy.title }))
    } catch (failure) { notify(failure.message, 'error') } finally { setBusy('') }
  }
  const manage = (vacancy) => {
    if (vacancy.archived) return <Button variant="soft" icon="refresh" disabled={busy === vacancy.id} onClick={() => restore(vacancy)}>{t('Restore')}</Button>
    if (vacancy.status === 'drafting') return null
    return <span className="db-vacancy-manage">
      {vacancy.status !== 'campaign live' && <button type="button" className="db-icon-button" disabled={busy === vacancy.id} onClick={() => setRemoval({ vacancy, kind: 'archive' })} aria-label={t('Archive {title}', { title: vacancy.title })} title={t('Archive')}><Icon name="folder" size={15} /></button>}
      {launchedVacancy(vacancy)
        ? <button type="button" className="db-icon-button" disabled aria-label={t('Delete {title}', { title: vacancy.title })} title={t('This vacancy had a campaign in Meta: its leads and reports refer to it, so it can only be archived.')}><Icon name="trash" size={15} /></button>
        : <button type="button" className="db-icon-button" disabled={busy === vacancy.id} onClick={() => setRemoval({ vacancy, kind: 'delete' })} aria-label={t('Delete {title}', { title: vacancy.title })} title={t('Delete')}><Icon name="trash" size={15} /></button>}
    </span>
  }
  const action = (vacancy) => {
    if (vacancy.archived) return null
    if (vacancy.status === 'drafting') return <span className="db-ai-working small"><i /> {t('AI working')}</span>
    if (LIVE.includes(vacancy.status)) return <Button variant="secondary" icon="edit" onClick={() => onGo('campaigns', { campaignId: vacancy.campaign_id, name: vacancy.campaign })}>{t('Edit campaign')}</Button>
    if (vacancy.draft?.waiting_for_meta) return <Button variant="soft" icon="link" onClick={() => onGo('connections')}>{t('Connect Meta')}</Button>
    if (vacancy.launch_failed || vacancy.status === 'in review') return <Button icon="edit" disabled={busy === vacancy.id} onClick={() => review(vacancy)}>{busy === vacancy.id ? t('Opening…') : t('Review & launch')}</Button>
    return <Button variant="soft" icon="spark" disabled={busy === vacancy.id} onClick={() => act(vacancy, redraftVacancy, t('The AI is building the campaign for {title}.', { title: vacancy.title }))}>{busy === vacancy.id ? t('Starting…') : t('Generate campaign')}</Button>
  }

  return <div className="db-page db-srs-page">
    <PageIntro eyebrow={t('Vacancy input')} icon="file" title={t('Paste a vacancy link. The AI does the rest.')} description={t('Import a vacancy from your own website or straight from a client, and choose a campaign template. The complete Meta campaign is prepared to that template; you review it, edit anything, and launch it yourself.')} />
    <form className="db-card db-vacancy-import" onSubmit={submit}>
      <div className="db-import-row">
        <label className="db-import-url"><Icon name="link" size={18} /><input type="url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder={t('https://… link to the vacancy')} disabled={importing} aria-label={t('Vacancy link')} /></label>
        <Button type="submit" icon="spark" disabled={importing}>{importing ? t('Importing…') : t('Import vacancy')}</Button>
      </div>
      <div className="db-import-options">
        <div className="db-view-switch" role="radiogroup" aria-label={t('Whose vacancy is it?')}>{SOURCES.map(([id, label]) => <button type="button" role="radio" aria-checked={source === id} className={source === id ? 'active' : ''} onClick={() => setSource(id)} key={id} disabled={importing}>{t(label)}</button>)}</div>
        <small>{source === 'client' ? t('The employer is removed and the vacancy rewritten in your structure before anything is advertised.') : source === 'own' ? t('Used as published, in your branding.') : t('Links on your Knowledge Base website count as your own; any other site is treated as a client and anonymised.')}</small>
        <button type="button" className="db-text-link" onClick={() => setPasting((value) => !value)} disabled={importing}>{pasting ? t('Use only the link') : t('Page won’t load? Paste the text')}</button>
      </div>
      {pasting && <Field label={t('Vacancy text')} hint={t('Copy everything from the job ad — title, tasks, profile and benefits.')}><textarea rows="7" value={text} onChange={(event) => setText(event.target.value)} disabled={importing} /></Field>}
      {(hasInput || askTemplate) && knowledge.data && <TemplateChoice templates={templates} value={chosenTemplate} onChange={(id) => { setTemplateId(id); setAskTemplate(false) }} disabled={importing} highlight={askTemplate} onGo={onGo} />}
      {(hasInput || askTemplate) && knowledge.data && !logo && <p className="db-helper"><Icon name="image" size={13} /> {t('No logo saved yet — the images are generated without one. Add it in the Knowledge Base or in brand settings.')}</p>}
      {importing && <p className="db-ai-working"><i /> {t(IMPORT_STEPS[importStep])}</p>}
      <footer><Icon name="spark" size={14} /> {t('From the link: vacancy text, ad copy written to your template, images with your logo, Employment audience, a lead form with screening questions, budget — prepared for your review. You edit and launch it.')}</footer>
    </form>
    <section className="db-card db-vacancy-table"><header><div><h2>{view === 'archived' ? t('Archived vacancies') : t('Vacancy pipeline')}</h2><p>{view === 'archived' ? t('Hidden from the pipeline. Campaigns, leads and reports are kept; restore a vacancy to work on it again.') : t('Each vacancy stays linked to its generated campaign and results.')}</p></div><div className="db-view-switch" role="radiogroup" aria-label={t('Show vacancies')}>{[['active', 'Pipeline'], ['archived', 'Archived']].map(([id, label]) => <button type="button" role="radio" aria-checked={view === id} className={view === id ? 'active' : ''} onClick={() => setView(id)} key={id}>{t(label)}</button>)}</div><Badge tone="blue">{list.length === 1 ? t('1 role') : t('{n} roles', { n: list.length })}</Badge></header>
      {vacancies.loading && !vacancies.data ? <LoadingState label={t('Loading vacancies…')} /> : vacancies.error && !vacancies.data ? <ErrorState error={vacancies.error} onRetry={vacancies.reload} /> : list.length ? <div className="db-table-wrap"><table className="db-table"><thead><tr><th>{t('Vacancy')}</th><th>{t('Status')}</th><th>{t('Campaign')}</th><th>{t('Applicants')}</th><th>{t('CPL')}</th><th>{t('Updated')}</th><th aria-label={t('Actions')} /></tr></thead><tbody>{list.map((vacancy) => <tr key={vacancy.id}>
        <td><button className="db-vacancy-title" onClick={() => setOpen(vacancy)}><span>{vacancy.title.split(/[\s/]+/).filter((word) => /^\p{L}/u.test(word)).slice(0, 2).map((word) => word[0].toUpperCase()).join('')}</span><p><b>{vacancy.title}</b><small>{vacancy.location} · {t(vacancy.type)}</small><SourceBadge vacancy={vacancy} />{vacancy.template_name && <span className="db-source-tag" title={t('Campaign template')}><Icon name="file" size={12} /> {vacancy.template_name}</span>}</p></button></td>
        <td><Badge tone={vacancy.launch_failed && !vacancy.launch_needs_person ? 'blue' : vacancyTone(vacancy.status)}>{t(vacancy.launch_failed ? (vacancy.launch_needs_person ? 'needs you' : 'AI working') : vacancy.status)}</Badge></td>
        <td><b>{t(vacancy.campaign)}</b>{vacancy.status === 'drafting' && <small>{vacancy.draft?.step_label ? stepLabel(vacancy.draft.step_label) : t('Starting')}{vacancy.draft?.percent ? ` · ${vacancy.draft.percent}%` : ''}</small>}{vacancy.status === 'ready' && vacancy.draft?.error && <small className="db-warning">{vacancy.draft.error}</small>}{vacancy.launch_failed && vacancy.launch_retry_at && <small className="db-ai-fixed"><Icon name="refresh" size={12} /> {t(vacancy.launch_needs_person ? 'Only this step needs you; the AI launches by itself once it is done (next check {when}).' : 'The AI is still fixing what Meta refused — next try {when}.', { when: swissDateTime(vacancy.launch_retry_at) })}</small>}{vacancy.launch_repairs?.length > 0 && !vacancy.launch_failed && <small className="db-ai-fixed" title={vacancy.launch_repairs.join('\n')}><Icon name="spark" size={12} /> {t('The AI fixed what Meta refused: {list}', { list: vacancy.launch_repairs.join('; ') })}</small>}</td>
        <td>{vacancy.applicants || '—'}</td><td>{vacancy.cpl ? money(vacancy.cpl, currency) : '—'}</td><td title={swissDateTime(vacancy.updated_at)}>{swissRelative(vacancy.updated_at)}</td>
        <td><span className="db-vacancy-actions">{action(vacancy)}{manage(vacancy)}</span></td></tr>)}</tbody></table></div> : view === 'archived' ? <EmptyState icon="folder" title={t('No archived vacancies')} body={t('Archived vacancies appear here. Their campaigns, leads and reports are kept.')} /> : <EmptyState icon="file" title={t('No vacancies yet')} body={t('Paste a vacancy link above — the campaign is prepared from it for your review.')} />}
    </section>
    {open && <VacancyDetail vacancy={open} onClose={() => setOpen(null)} />}
    {removal && <VacancyRemoval vacancy={removal.vacancy} kind={removal.kind} busy={busy === removal.vacancy.id} onCancel={() => setRemoval(null)} onConfirm={confirmRemoval} />}
  </div>
}

const REPORT_PERIODS = [['last_7d', 'Last 7 days'], ['last_30d', 'Last 30 days'], ['last_90d', 'Last 90 days']]
const REFRESH_MS = 30 * 60 * 1000

function bucketSeries(series, buckets = 12) {
  if (!series?.length) return { bars: [], axis: [] }
  const size = Math.max(1, Math.ceil(series.length / buckets))
  const groups = []
  for (let index = 0; index < series.length; index += size) {
    const slice = series.slice(index, index + size)
    groups.push({ date: slice[0].date, leads: slice.reduce((sum, day) => sum + day.leads, 0), spend: slice.reduce((sum, day) => sum + day.spend, 0) })
  }
  const maxLeads = Math.max(...groups.map((group) => group.leads), 1)
  const maxSpend = Math.max(...groups.map((group) => group.spend), 1)
  const bars = groups.map((group) => ({ ...group, bar: Math.max(4, Math.round((group.leads / maxLeads) * 100)), line: Math.max(4, Math.round((group.spend / maxSpend) * 100)) }))
  const label = (iso) => swissFormat(new Date(`${iso}T12:00:00`), { day: '2-digit', month: '2-digit', timeZone: undefined })
  const picks = [0, Math.floor((groups.length - 1) / 3), Math.floor(((groups.length - 1) * 2) / 3), groups.length - 1]
  return { bars, axis: [...new Set(picks)].map((index) => label(groups[index].date)) }
}

function trend(value, { lowerIsBetter = false, points = false } = {}) {
  if (value === null || value === undefined) return t('No prior period')
  const arrow = value === 0 ? '→' : value > 0 ? '↑' : '↓'
  const good = value === 0 ? t('steady') : (value > 0) !== lowerIsBetter ? t('improving') : t('watch')
  return `${arrow} ${formatNumber(Math.abs(value), { minimumFractionDigits: points ? 2 : 1, maximumFractionDigits: points ? 2 : 1 })}${points ? t(' pts') : '%'} · ${good}`
}

export function ReportingView({ notify, connected, loadingStatus, onManage }) {
  const [period, setPeriod] = useState('last_30d')
  const [level, setLevel] = useState('Campaigns')
  const report = useResource((options) => (connected ? getReporting({ datePreset: period, refresh: options?.refresh }) : Promise.resolve(null)), [period, connected])
  const { data, reload } = report
  useEffect(() => {
    if (!connected) return undefined
    const timer = window.setInterval(() => reload({ refresh: true }), REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [connected, reload])
  const chart = useMemo(() => bucketSeries(data?.series), [data])
  const refresh = async () => { const result = await report.reload({ refresh: true }); if (result) notify(t('Meta Insights refreshed just now.')) }
  useEffect(() => { if (report.error && data) notify(report.error.message, 'error') }, [report.error, data, notify])
  const rows = data ? data.rows[level === 'Campaigns' ? 'campaign' : level === 'Ad sets' ? 'adset' : 'ad'] : []
  const totals = data?.totals
  const currency = data?.currency || 'CHF'

  return <div className="db-page db-srs-page">
    <PageIntro eyebrow={t('Meta performance')} icon="campaigns" title={t('Every result, traced back to the vacancy.')} description={t('Automatically refreshed Meta Insights across vacancy, campaign, and ad levels.')} actions={<><PeriodPicker label={t('Reporting window')} value={period} onChange={setPeriod} presets={REPORT_PERIODS} /><Button className="db-refresh-button" variant="secondary" icon="refresh" disabled={!connected || report.loading} onClick={refresh}>{report.loading && data ? t('Refreshing…') : t('Refresh')}</Button></>} />
    {!connected ? (loadingStatus ? <LoadingState label={t('Checking your Meta connection…')} /> : <EmptyState icon="campaigns" title={t('Connect Meta Ads to see reporting')} body={t('Campaign results appear here, traced back to the vacancy that created them.')} action={<Button icon="link" onClick={onManage}>{t('Connect Meta Ads')}</Button>} />) : !data ? (report.error ? <ErrorState error={report.error} onRetry={report.reload} /> : <LoadingState label={t('Loading Meta Insights…')} />) : <>
      <div className="db-report-status"><span><i /> {t('Meta data synced')}</span><small>{t('Automatic refresh every 30 minutes · Updated')} {swissRelative(data.fetched_at)} ({swissDateTime(data.fetched_at)})</small></div>
      <section className="db-report-metrics">{[
        ['Spend', money(totals.spend, currency, 0), 'wallet', trend(data.deltas.spend)],
        ['Impressions', compact(totals.impressions), 'eye', trend(data.deltas.impressions)],
        ['Clicks', formatNumber(totals.clicks), 'target', trend(data.deltas.clicks)],
        ['CTR', `${Number(totals.ctr).toFixed(2)}%`, 'campaigns', trend(data.deltas.ctr, { points: true })],
        ['CPC', money(totals.cpc, currency), 'wallet', trend(data.deltas.cpc, { lowerIsBetter: true })],
        ['Leads', totals.leads, 'leads', trend(data.deltas.leads)],
        ['Cost per lead', totals.leads ? money(totals.cpl, currency) : '—', 'optimize', trend(data.deltas.cpl, { lowerIsBetter: true })],
      ].map(([label, value, icon, note]) => <article className="db-card" key={label}><span><Icon name={icon} size={17} /></span><small>{t(label)}</small><strong>{value}</strong><em>{note}</em></article>)}</section>
      <section className="db-card db-report-chart"><header><div><h2>{t('Lead efficiency')}</h2><p>{t('Spend and lead volume across the selected period.')}</p></div><div className="db-chart-legend"><span><i /> {t('Leads')}</span><span><i /> {t('Spend')}</span></div></header>{chart.bars.length ? <><div className="db-chart-bars">{chart.bars.map((bar, index) => <i style={{ '--bar': `${bar.bar}%`, '--line': `${bar.line}%` }} key={index} title={`${swissDate(`${bar.date}T12:00:00`)}: ${bar.leads} ${t('leads')} · ${money(bar.spend, currency)}`}><b /><span /></i>)}</div><div className="db-chart-axis">{chart.axis.map((label) => <span key={label}>{label}</span>)}</div></> : <p className="db-helper">{t('No delivery in this window yet.')}</p>}</section>
      <section className="db-card db-data-section db-report-table"><header><div><h2>{t('Performance by vacancy')}</h2><p>{t('Campaign results remain attached to the role that created them.')}</p></div><div className="db-view-switch">{['Campaigns', 'Ad sets', 'Ads'].map((item) => <button className={level === item ? 'active' : ''} onClick={() => setLevel(item)} key={item}>{t(item)}</button>)}</div></header>{rows.length ? <div className="db-table-wrap"><table className="db-table"><thead><tr><th>{t({ Campaigns: 'Vacancy / campaign', 'Ad sets': 'Vacancy / ad set', Ads: 'Vacancy / ad' }[level])}</th><th>{t('Status')}</th><th>{t('Spend')}</th><th>{t('Impressions')}</th><th>{t('Clicks')}</th><th>{t('CTR')}</th><th>{t('CPC')}</th><th>{t('Leads')}</th><th>{t('CPL')}</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td><b>{['Not linked to a vacancy', 'Vacancy'].includes(row.vacancy) ? t(row.vacancy) : row.vacancy}</b><small>{level === 'Campaigns' ? row.name : `${row.campaign} · ${row.name}`}</small></td><td><Badge tone={row.state === 'active' ? 'lime' : row.state === 'paused' ? 'orange' : row.state === 'learning' ? 'blue' : 'gray'}>{t(row.status)}</Badge></td><td>{money(row.spend, currency)}</td><td>{formatNumber(row.impressions)}</td><td>{formatNumber(row.clicks)}</td><td>{Number(row.ctr).toFixed(2)}%</td><td>{money(row.cpc, currency)}</td><td><b>{row.leads}</b></td><td><b>{row.leads ? money(row.cpl, currency) : '—'}</b></td></tr>)}</tbody></table></div> : <EmptyState icon="campaigns" title={t('No campaign results yet')} body={t('Launch a campaign from a vacancy and its results will appear here.')} />}</section>
    </>}
  </div>
}
