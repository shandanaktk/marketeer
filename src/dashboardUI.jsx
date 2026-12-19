import { useEffect, useState } from 'react'
import { formatDateTime, getLanguage, t } from './i18n.js'
import { isCustomPeriod, isoDate, periodLabel } from './period.js'
import { useBrand } from './brandContext.js'
import { MacherLoader } from './MacherBrand.jsx'

function BrandAvatar({ brand }) {
  return brand.logo ? <span className="db-preview-avatar" style={{ backgroundImage: `url(${brand.logo})`, backgroundSize: 'cover', backgroundPosition: 'center', color: 'transparent' }}>{brand.initials}</span> : <span className="db-preview-avatar">{brand.initials}</span>
}

export function Icon({ name, size = 18 }) {
  const paths = {
    home: <><path d="M3 10.8 12 3l9 7.8" /><path d="M5.5 9.5V21h13V9.5M9.5 21v-6h5v6" /></>,
    create: <><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" /></>,
    content: <><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 8h8M8 12h8M8 16h5" /></>,
    calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /></>,
    ads: <><path d="M4 13.5v-3l13-5v13l-13-5Z" /><path d="M7 14.6 8.5 20h3l-1.2-4.4M17 9l3-2M17 15l3 2" /></>,
    campaigns: <><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></>,
    leads: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8" /></>,
    optimize: <><path d="M4 14a8 8 0 1 1 16 0" /><path d="m12 14 4-5" /><path d="M5 19h14" /></>,
    library: <><rect x="3" y="3" width="18" height="18" rx="3" /><path d="m7 15 3-3 2.2 2.2L16 9l2 3M8 8h.01" /></>,
    link: <><path d="M10 13a5 5 0 0 0 7.6.5l2-2a5 5 0 0 0-7.1-7.1l-1.1 1.1" /><path d="M14 11a5 5 0 0 0-7.6-.5l-2 2a5 5 0 0 0 7.1 7.1l1.1-1.1" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="M19 15a2 2 0 0 0 .4 2l-2.5 2.5a2 2 0 0 0-2-.4 2 2 0 0 0-1 1.7H10A2 2 0 0 0 9 19a2 2 0 0 0-2 .4L4.5 17a2 2 0 0 0 .4-2A2 2 0 0 0 3 14v-4a2 2 0 0 0 1.8-1 2 2 0 0 0-.4-2L7 4.5a2 2 0 0 0 2 .4A2 2 0 0 0 10 3h4a2 2 0 0 0 1 1.8 2 2 0 0 0 2-.4L19.5 7a2 2 0 0 0-.4 2 2 2 0 0 0 1.8 1v4a2 2 0 0 0-1.9 1Z" /></>,
    search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
    bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></>,
    plus: <path d="M12 5v14M5 12h14" />, minus: <path d="M5 12h14" />,
    up: <path d="m6 15 6-6 6 6" />, down: <path d="m6 9 6 6 6-6" />,
    arrow: <><path d="M5 12h14M14 7l5 5-5 5" /></>, back: <><path d="M19 12H5M10 17l-5-5 5-5" /></>,
    spark: <path d="M12 2c.4 5.7 3.7 9 9 9.5-5.3.5-8.6 3.8-9 9.5-.4-5.7-3.7-9-9-9.5C8.3 11 11.6 7.7 12 2Z" />,
    more: <><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>,
    wallet: <><path d="M4 6.5h14a2 2 0 0 1 2 2V19H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h13" /><path d="M16 11h5v4h-5a2 2 0 0 1 0-4Z" /></>,
    eye: <><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z" /><circle cx="12" cy="12" r="2.5" /></>,
    send: <><path d="m22 2-7 20-4-9-9-4Z" /><path d="M22 2 11 13" /></>, check: <path d="m5 12 4 4L19 6" />,
    close: <path d="m6 6 12 12M18 6 6 18" />, menu: <><path d="M4 7h16M4 12h16M4 17h16" /></>,
    sidebar: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></>,
    upload: <><path d="M12 16V4M7 9l5-5 5 5" /><path d="M4 16v4h16v-4" /></>,
    trash: <><path d="M4 7h16M9 7V4h6v3M7 7l1 14h8l1-14M10 11v6M14 11v6" /></>,
    refresh: <><path d="M20 7v5h-5" /><path d="M19 12a7 7 0 1 0-2 5" /></>, play: <path d="m8 5 11 7-11 7Z" />,
    pause: <><path d="M9 5H6v14h3ZM18 5h-3v14h3Z" /></>, clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v6l4 2" /></>,
    filter: <path d="M4 5h16l-6 7v6l-4 2v-8Z" />, download: <><path d="M12 3v12M7 10l5 5 5-5" /><path d="M4 20h16" /></>,
    edit: <><path d="M12 20h9" /><path d="m16.5 3.5 4 4L8 20l-5 1 1-5Z" /></>,
    target: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1" /></>,
    globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></>,
    file: <><path d="M6 2h8l4 4v16H6Z" /><path d="M14 2v5h5M9 12h6M9 16h6" /></>, folder: <path d="M3 6h7l2 2h9v11H3Z" />,
    copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V4H4v12h4" /></>,
    image: <><rect x="3" y="3" width="18" height="18" rx="3" /><circle cx="9" cy="9" r="2" /><path d="m4 17 5-5 3 3 2-2 6 5" /></>,
    mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m4 7 8 6 8-6" /></>,
    phone: <path d="M6 3h4l2 5-3 2a16 16 0 0 0 5 5l2-3 5 2v4a3 3 0 0 1-3 3C10 20 4 14 3 6a3 3 0 0 1 3-3Z" />,
    bolt: <path d="m13 2-8 12h7l-1 8 8-12h-7Z" />, undo: <><path d="M9 7 4 12l5 5" /><path d="M5 12h8a6 6 0 0 1 6 6" /></>,
    info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></>,
  }
  return <svg className="db-icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">{paths[name] || paths.spark}</svg>
}

export function Button({ children, variant = 'primary', className = '', icon, disabled, onClick, type = 'button' }) {
  return <button type={type} className={`db-button ${variant} ${className}`} disabled={disabled} onClick={onClick}>{icon && <Icon name={icon} size={16} />}{children}</button>
}

export function Badge({ children, tone = 'lime' }) {
  return <span className={`db-badge ${tone}`}><i />{children}</span>
}

export function ChannelLogo({ platform, className = '' }) {
  const key = String(platform).toLowerCase().includes('facebook') ? 'facebook' : 'instagram'
  const label = key === 'facebook' ? 'Facebook' : 'Instagram'
  return <img className={`db-channel-logo ${className}`} src={`/social_logos/${key}.png`} alt={label} />
}

export function PlatformMark({ platform }) {
  const key = platform.toLowerCase().includes('instagram') ? 'instagram' : 'facebook'
  const label = key === 'instagram' ? 'Instagram' : 'Facebook'
  const icon = key === 'instagram'
    ? <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="5" fill="none" stroke="currentColor" strokeWidth="1.8" /><circle cx="12" cy="12" r="3.5" fill="none" stroke="currentColor" strokeWidth="1.8" /><circle cx="16.7" cy="7.3" r="1.05" fill="currentColor" /></svg>
    : <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M14.5 8.4V6.7c0-.8.5-1.2 1.3-1.2H17.4V3h-2.3C12.5 3 11 4.5 11 6.8v1.6H8.8v2.8H11V21h3.5v-9.8h2.4l.4-2.8h-2.8Z" /></svg>
  return <span className={`db-platform ${key}`} title={label} aria-label={label}>{icon}</span>
}

export function PageIntro({ eyebrow, title, description, actions, icon }) {
  return (
    <header className="db-page-intro">
      <div><span className="db-eyebrow">{icon && <Icon name={icon} size={14} />}{eyebrow}</span><h1>{title}</h1>{description && <p>{description}</p>}</div>
      {actions && <div className="db-page-actions">{actions}</div>}
    </header>
  )
}

export function Field({ label, hint, children, className = '' }) {
  return <label className={`db-field ${className}`}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>
}

export function Toggle({ checked, onChange, label, hint }) {
  return <button type="button" className={`db-toggle-row ${checked ? 'on' : ''}`} onClick={() => onChange(!checked)}><span className="db-toggle"><i /></span><span><b>{label}</b>{hint && <small>{hint}</small>}</span></button>
}

// A generated photo is a real image layer under a light scrim (`has-image` removes the colour plate in every
// stylesheet); a CSS background here was painted under the plate and stayed invisible.
export function CreativeArt({ palette = 'lime', theme, compact = false, imageUrl, loadingLabel, background }) {
  const brand = useBrand()
  const [first, ...rest] = (theme || t('YOUR / MESSAGE')).split(' / ')
  return (
    <div className={`db-creative-art ${palette} ${compact ? 'compact' : ''} ${imageUrl ? 'has-image' : ''} ${loadingLabel ? 'is-loading' : ''}`} style={!imageUrl && background ? { background } : undefined}>
      {imageUrl && <img className="db-creative-photo" src={imageUrl} alt="" />}
      {imageUrl && <i className="db-creative-scrim" aria-hidden="true" />}
      <span>{brand.name.toUpperCase()} / {new Date().getFullYear()}</span>{!imageUrl && <><i className="orbit one" /><i className="orbit two" /></>}<b>{first}<em>{rest.join(' ')}</em></b>
      {loadingLabel && <p className="db-creative-loading" role="status"><i />{loadingLabel}</p>}
    </div>
  )
}

// The files a carousel publishes, in order: everything but SVGs, at most ten (the same rule as the publisher).
const slidesOf = (media) => (media || []).filter((item) => item.url && !String(item.type).startsWith('image/svg')).slice(0, 10)

export function SlideShow({ media, className }) {
  const [index, setIndex] = useState(0)
  const slides = slidesOf(media)
  const current = Math.min(index, slides.length - 1)
  const slide = slides[current]
  if (!slide) return null
  const move = (offset) => setIndex((current + offset + slides.length) % slides.length)
  const label = t('Slide {i} of {n}', { i: current + 1, n: slides.length })
  return (
    <div className="db-slides">
      {String(slide.type).startsWith('video') ? <video className={className} src={slide.url} muted controls playsInline /> : <img className={className} src={slide.url} alt={label} />}
      <button type="button" className="prev" onClick={() => move(-1)} aria-label={t('Previous slide')}><Icon name="back" size={16} /></button>
      <button type="button" className="next" onClick={() => move(1)} aria-label={t('Next slide')}><Icon name="arrow" size={16} /></button>
      <span aria-hidden="true">{current + 1} / {slides.length}</span>
    </div>
  )
}

export function SocialPreview({ caption, hashtags = [], platforms = ['Instagram'], palette = 'lime', theme, imageUrl, format = 'Post', mediaType = '', media }) {
  const brand = useBrand()
  const carousel = format === 'Carousel' && slidesOf(media).length > 1
  const isVideo = String(mediaType).startsWith('video')
  return (
    <article className={`db-social-preview ${format.toLowerCase()}`}>
      <header>
        <BrandAvatar brand={brand} />
        <div><b>{brand.handle}</b><small>{format}</small></div>
        <span className="db-library-logos">{platforms.map((platform) => <ChannelLogo platform={platform} key={platform} />)}</span>
      </header>
      {carousel ? <SlideShow media={media} className="db-preview-shot" /> : imageUrl ? (isVideo ? <video className="db-preview-shot" src={imageUrl} muted loop autoPlay playsInline /> : <img className="db-preview-shot" src={imageUrl} alt="" />) : <CreativeArt palette={palette} theme={theme} />}
      <div className="db-preview-actions" aria-hidden="true">
        <svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-9a4 4 0 0 1 7-2 4 4 0 0 1 7 2c0 4.6-7 9-7 9Z" /></svg>
        <svg viewBox="0 0 24 24"><path d="M6 17.5 4.5 20.5 7 19.2A8.5 8.5 0 1 0 6 17.5Z" /></svg>
        <svg viewBox="0 0 24 24"><path d="M14 5h5v5M19 5l-8 8M10 6H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4" /></svg>
      </div>
      <p className="db-caption-text"><b>{brand.handle}</b> {caption || t('Your caption will appear here.')}</p>
      {!!hashtags.length && <p className="tags">{hashtags.map((tag) => `#${tag}`).join(' ')}</p>}
    </article>
  )
}

export function AdPreview({ headline, primary, cta = 'SIGN_UP', palette = 'lime', theme, imageUrl }) {
  const brand = useBrand()
  return (
    <article className="db-ad-preview-card">
      <header><BrandAvatar brand={brand} /><div><b>{brand.name}</b><small>{t('Sponsored')}</small></div><ChannelLogo platform="Facebook" /></header>
      <p className="db-caption-text">{primary}</p>
      {imageUrl ? <img className="db-ad-shot" src={imageUrl} alt="" /> : <CreativeArt palette={palette} theme={theme} />}
      <footer><div><small>{(brand.domain || brand.name).toUpperCase()}</small><b>{headline}</b></div><button type="button">{t(String(cta).replaceAll('_', ' '))}</button></footer>
    </article>
  )
}

export function EmptyState({ icon = 'spark', title, body, action }) {
  return <div className="db-empty"><span><Icon name={icon} size={25} /></span><h3>{title}</h3><p>{body}</p>{action}</div>
}

export function Modal({ title, onClose, children, wide = false, footer }) {
  useEffect(() => {
    const close = (event) => event.key === 'Escape' && onClose()
    document.addEventListener('keydown', close)
    return () => document.removeEventListener('keydown', close)
  }, [onClose])
  return (
    <div className="db-modal-layer" role="dialog" aria-modal="true" aria-label={title}>
      <button className="db-modal-scrim" onClick={onClose} aria-label={t('Close dialog')} />
      <section className={`db-modal ${wide ? 'wide' : ''}`}><header><h2>{title}</h2><button onClick={onClose} aria-label={t('Close')}><Icon name="close" size={19} /></button></header><div className="db-modal-body">{children}</div>{footer && <footer>{footer}</footer>}</section>
    </div>
  )
}

export function Spinner({ label, progress, detail }) {
  return <div className="db-spinner-state"><MacherLoader size={64} className="db-loader-mark" /><h2>{label || t('Working on it…')}</h2><p>{detail || t('macher.ki is using your brand context and selections.')}</p><div className="db-progress"><i style={{ width: `${progress || 68}%` }} /></div></div>
}

export function LoadingState({ label }) {
  return <div className="db-empty" aria-busy="true"><span className="db-empty-loader"><MacherLoader size={30} /></span><h3>{label || t('Loading…')}</h3><p>{t('Fetching the latest from your workspace.')}</p></div>
}

export function ErrorState({ error, onRetry }) {
  return <div className="db-empty"><span><Icon name="info" size={25} /></span><h3>{t('Couldn’t load this')}</h3><p>{error?.message || t('Something went wrong.')}</p>{onRetry && <Button variant="secondary" icon="refresh" onClick={() => onRetry()}>{t('Try again')}</Button>}</div>
}

// ── Reporting period: the usual presets plus a custom start and end date ─────
export function PeriodPicker({ value, onChange, presets, label }) {
  const today = new Date()
  const earliest = new Date(today.getFullYear(), today.getMonth() - 37, today.getDate())
  const custom = isCustomPeriod(value)
  const [open, setOpen] = useState(custom)
  const [from, setFrom] = useState(custom ? value.split(':')[1] : isoDate(new Date(today.getFullYear(), today.getMonth() - 1, today.getDate())))
  const [to, setTo] = useState(custom ? value.split(':')[2] : isoDate(today))
  const valid = from && to && from <= to && to <= isoDate(today) && from >= isoDate(earliest)
  const choose = (next) => { if (next === 'custom') { setOpen(true); return } setOpen(false); onChange(next) }
  return <div className="db-period-picker">
    <label className="db-field"><span>{label}</span>
      <select value={open || custom ? 'custom' : value} onChange={(event) => choose(event.target.value)}>
        {presets.map(([id, text]) => <option value={id} key={id}>{t(text)}</option>)}
        <option value="custom">{custom ? periodLabel(value, presets) : t('Custom range…')}</option>
      </select>
    </label>
    {open && <div className="db-period-range">
      <label><span>{t('From')}</span><input type="date" value={from} min={isoDate(earliest)} max={to || isoDate(today)} onChange={(event) => setFrom(event.target.value)} /></label>
      <label><span>{t('To')}</span><input type="date" value={to} min={from || isoDate(earliest)} max={isoDate(today)} onChange={(event) => setTo(event.target.value)} /></label>
      <Button variant="secondary" icon="check" disabled={!valid} onClick={() => onChange(`range:${from}:${to}`)}>{t('Apply')}</Button>
    </div>}
  </div>
}

// ── Quality gate ─────────────────────────────────────────────────────────────
// What the automatic check found before publishing: errors block, tips don't.
const QUALITY_FIELDS = { caption: 'Caption', theme: 'Image headline', headline: 'Headline', primary_text: 'Primary text', description: 'Description', title: 'Title', image_text: 'Text on the image' }
function qualityFieldLabel(field) {
  if (!field) return t('Check')
  const slide = /^slide_(\d+)$/.exec(field)
  if (slide) return t('Slide {n}', { n: slide[1] })
  const image = /^image_(\d+)$/.exec(field)
  if (image) return t('Image {n}', { n: image[1] })
  return t(QUALITY_FIELDS[field] || field)
}
const qualityMessage = (issue) => (getLanguage() === 'de' && issue.message_de ? issue.message_de : issue.message)


export function QualityBadge({ quality, current = true }) {
  if (!quality) return <span className="db-quality-badge none">{t('Not checked yet')}</span>
  if (!quality.ok) return <span className="db-quality-badge blocked"><Icon name="info" size={12} /> {t('Blocked by quality check')}</span>
  return <span className={`db-quality-badge ok ${current ? '' : 'stale'}`}><Icon name="check" size={12} /> {current ? t('Quality checked · {score}/100', { score: quality.score ?? '—' }) : t('Changed since the check')}</span>
}

export function QualityPanel({ quality, current = true, busy = '', onCheck, onApplyFixes, title }) {
  if (!quality) {
    return <section className="db-quality none">
      <header><Icon name="info" size={16} /><b>{title || t('Quality check')}</b></header>
      <p className="db-helper">{t('Every post is checked automatically before it is published: spelling, grammar, Swiss Standard German, Sie/Du, dates, brand rules and the text on the images.')}</p>
      {onCheck && <footer><Button variant="secondary" icon="spark" disabled={Boolean(busy)} onClick={onCheck}>{busy === 'check' ? t('Checking…') : t('Check quality now')}</Button></footer>}
    </section>
  }
  const issues = quality.issues || []
  const errors = issues.filter((issue) => issue.severity === 'error')
  const fixes = Object.keys(quality.fixed || {}).length
  return <section className={`db-quality ${quality.ok ? 'ok' : 'blocked'}`}>
    <header>
      <Icon name={quality.ok ? 'check' : 'info'} size={16} />
      <b>{quality.ok ? t('Quality check passed') : t('Not ready to publish — {n} problem(s) to fix', { n: errors.length })}</b>
      {quality.score !== undefined && quality.score !== null && <span className="db-quality-score">{quality.score}/100</span>}
    </header>
    {quality.checked_at && <small className="db-quality-when">{t('Checked {when}', { when: formatDateTime(quality.checked_at) })}{!current ? ` · ${t('changed since — it is checked again before publishing')}` : ''}</small>}
    {issues.length > 0 ? <ul>{issues.map((issue, index) => <li className={issue.severity} key={`${issue.field}-${index}`}>
      <span className="db-quality-sev">{issue.severity === 'error' ? t('Must fix') : t('Tip')}</span>
      <div><b>{qualityFieldLabel(issue.field)}</b> {qualityMessage(issue)}
        {(issue.original || issue.suggestion) && <span className="db-quality-change">{issue.original && <q>{issue.original}</q>}{issue.suggestion && <> → <q>{issue.suggestion}</q></>}</span>}</div>
    </li>)}</ul> : <p className="db-helper">{t('No problems found in the text or on the images.')}</p>}
    {(onCheck || (onApplyFixes && fixes > 0)) && <footer>
      {onApplyFixes && fixes > 0 && <Button icon="spark" disabled={Boolean(busy)} onClick={onApplyFixes}>{busy === 'fix' ? t('Applying…') : t('Apply corrections')}</Button>}
      {onCheck && <Button variant="ghost" icon="refresh" disabled={Boolean(busy)} onClick={onCheck}>{busy === 'check' ? t('Checking…') : t('Check again')}</Button>}
    </footer>}
  </section>
}

// Asks before anything goes to the real channels: nothing is published or scheduled without this explicit yes.
export function ConfirmDialog({ title, body, confirmLabel, onConfirm, onClose, busy = false, danger = false, requireTick = '' }) {
  const [ticked, setTicked] = useState(!requireTick)
  return <Modal title={title} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button icon={danger ? 'trash' : 'check'} disabled={busy || !ticked} onClick={onConfirm}>{busy ? t('Working…') : confirmLabel}</Button></>}>
    <div className="db-confirm-dialog">
      {typeof body === 'string' ? <p>{body}</p> : body}
      {requireTick && <label className="db-confirm-tick"><input type="checkbox" checked={ticked} onChange={(event) => setTicked(event.target.checked)} /> <span>{requireTick}</span></label>}
    </div>
  </Modal>
}
