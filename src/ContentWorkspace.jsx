import { useEffect, useMemo, useRef, useState } from 'react'
import { formatDate, formatDateTime, stepLabel, t, weekdayShort } from './i18n.js'
import {
  applyQualityFixes, approvePost, checkDraftQuality, checkPostQuality, deletePost, generateContent, getCampaignTable, getChannels, getContentCapabilities, getKnowledge, getSettings, isoDay, listPosts, zurichMoment,
  money, newBackground, publishPost, refineImage, refinePrompt, renderCreative, renderSlide, reschedulePost, rewriteCaption, savePost, suggestHashtags, toPostRecord, unschedulePost, uploadMedia, useResource,
} from './api.js'
import { useBrand } from './brandContext.js'
import { Badge, Button, ChannelLogo, ConfirmDialog, CreativeArt, EmptyState, ErrorState, Field, Icon, LoadingState, Modal, PageIntro, QualityBadge, QualityPanel, SlideShow, SocialPreview, Spinner } from './dashboardUI.jsx'

const CONTENT_STEPS = ['Brief & assets', 'Generate', 'Refine', 'Preview & schedule', 'Confirm']
const FORMATS = [
  ['Post', 'Square or portrait feed creative', 'content'],
  ['Carousel', 'A swipeable story across multiple slides', 'library'],
  ['Story', 'An immersive 9:16 moment', 'eye'],
  ['Reel', 'Short-form motion made for discovery', 'play'],
]
const TONES = ['Bold & warm', 'Playful', 'Editorial', 'Educational', 'Minimal']
const FONTS = ['Display serif', 'Modern sans', 'Heavy grotesk', 'Editorial italic']

const CHANNEL_NAMES = { facebook: 'Facebook', instagram: 'Instagram' }
// The API marks a post "published" as soon as one channel succeeds; `results` says which channels really did.
function channelOutcome(post) {
  const entries = Object.entries(post?.results || {})
  const named = (ok) => entries.filter(([, result]) => (result.status === 'published') === ok).map(([key]) => CHANNEL_NAMES[key] || key).join(', ')
  return { live: named(true), failed: named(false) }
}
// Pending (waiting for approval) and scheduled (approved) are different things; a scheduled post that waits
// for a manual publish, and one the quality check stopped, get their own labels.
const BLOCKED = 'Blocked by the quality check'
const displayStatus = (post) => {
  if (post.status === 'published' && channelOutcome(post).failed) return 'partial'
  if (post.status === 'scheduled' && post.hold) return 'hold'
  if (post.status === 'failed' && String(post.error || '').startsWith(BLOCKED)) return 'blocked'
  return post.status
}
// A 422 from publish / schedule / approve carries the quality check: show it instead of a bare error.
const qualityFromError = (failure) => (failure?.status === 422 && failure.detail?.quality ? failure.detail : null)
const partialMessage = (post) => t('Published to {live} only. {failed} failed.', channelOutcome(post))

const tomorrow = () => { const date = new Date(); date.setDate(date.getDate() + 1); return isoDay(date) }

// The colour variations of the brand's own colours (the same rules as the server's renderer), for the editor's swatches.
const PALETTE_KEYS = ['lime', 'blue', 'orange', 'pink', 'violet']
const hexRgb = (hex) => { const match = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim()); if (!match) return null; const n = parseInt(match[1], 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255] }
const luminance = (rgb) => { const c = (v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }; return 0.2126 * c(rgb[0]) + 0.7152 * c(rgb[1]) + 0.0722 * c(rgb[2]) }
const saturation = (rgb) => { const hi = Math.max(...rgb); return hi ? (hi - Math.min(...rgb)) / hi : 0 }
const mixRgb = (a, b, amount) => a.map((value, index) => Math.round(value + (b[index] - value) * amount))
const darkenTo = (rgb, target) => { let out = rgb; let step = 0; while (luminance(out) > target && step < 0.95) { step += 0.05; out = mixRgb(rgb, [0, 0, 0], step) } return out }
function brandGradient(colors, palette) {
  const rgbs = (colors || []).map(hexRgb).filter(Boolean)
  if (!rgbs.length) return null
  const chroma = rgbs.filter((c) => saturation(c) >= 0.15 && luminance(c) > 0.005 && luminance(c) < 0.97)
  const accent = chroma.length ? chroma.reduce((a, b) => (saturation(b) > saturation(a) ? b : a)) : rgbs.reduce((a, b) => (luminance(b) > luminance(a) ? b : a))
  const darks = chroma.filter((c) => c !== accent && luminance(c) < 0.25)
  const base = darkenTo(darks.length ? darks.reduce((a, b) => (luminance(b) < luminance(a) ? b : a)) : darkenTo(accent, 0.05), 0.08)
  const deepest = darkenTo(base, 0.012)
  const deepAccent = darkenTo(accent, 0.12)
  const pairs = { lime: [base, deepest], blue: [deepest, base], orange: [deepAccent, base], pink: [base, deepAccent], violet: [mixRgb(base, deepest, 0.5), deepest] }
  const [start, end] = pairs[palette] || pairs.lime
  return `radial-gradient(circle at 75% 20%, rgba(${accent.join(',')},.35), transparent 45%), linear-gradient(135deg, rgb(${start.join(',')}), rgb(${end.join(',')}))`
}

function ContentStepper({ step }) {
  return <ol className="db-flow-stepper">{CONTENT_STEPS.map((label, index) => <li className={index < step ? 'done' : index === step ? 'active' : ''} key={label}><span>{index < step ? <Icon name="check" size={13} /> : index + 1}</span><b>{t(label)}</b>{index < CONTENT_STEPS.length - 1 && <i />}</li>)}</ol>
}

function AssetRow({ asset, onChange, onRemove }) {
  return (
    <div className="db-uploaded-asset">
      <div>{asset.type.startsWith('video') ? <video src={asset.url} muted /> : <img src={asset.url} alt={t('Selected asset')} />}</div>
      <Field label={asset.uploading ? t('Uploading…') : asset.error ? t('Upload failed') : t('Use this as')}>
        <select value={asset.role} disabled={asset.uploading || Boolean(asset.error)} onChange={(event) => onChange({ role: event.target.value })}><option value="product">{t('Product to feature')}</option><option value="person">{t('Person')}</option><option value="background">{t('Background / scene')}</option><option value="logo">{t('Logo or brand mark')}</option><option value="as-is">{t('Finished creative — use as is')}</option></select>
      </Field>
      <Field label={t('Creative note')}><input value={asset.note} disabled={Boolean(asset.error)} onChange={(event) => onChange({ note: event.target.value })} placeholder={asset.error || t('e.g. keep the bottle upright')} /></Field>
      <button onClick={onRemove} aria-label={t('Remove asset')}><Icon name="trash" size={16} /></button>
    </div>
  )
}

// Resolves once the browser has the picture, so the preview never flashes an empty or old frame.
function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(url)
    image.onerror = () => reject(new Error(t('The new background could not be loaded. The current one is kept.')))
    image.src = url
  })
}

function DesignEditor({ variant, format, onClose, onSave, brandColors = [] }) {
  const [theme, setTheme] = useState(variant.theme || '')
  const [palette, setPalette] = useState(variant.palette || 'lime')
  const [font, setFont] = useState(variant.design?.font || 'Display serif')
  const [size, setSize] = useState(variant.design?.size || 64)
  const [align, setAlign] = useState(variant.design?.align || 'Left')
  const [base, setBase] = useState(variant.base_image || '')
  const [baseId, setBaseId] = useState('')
  const [variation, setVariation] = useState(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [instruction, setInstruction] = useState('')
  // Prompt refinement of the picture: the image model changes only what the instruction says.
  const refinePicture = async () => {
    setBusy('refine'); setError('')
    try {
      const result = await refineImage({ base_image: base || variant.image, instruction, format })
      await loadImage(result.base_image)
      setBase(result.base_image); setBaseId(result.asset_id || ''); setInstruction('')
    } catch (failure) {
      setError(failure.message || t('The picture could not be changed. The current one is kept.'))
    } finally {
      setBusy('')
    }
  }
  // Every click asks for a new variation; the preview swaps only once the new picture has loaded.
  // A missing, failed or identical result keeps the current background and says so.
  const regenerate = async () => {
    setBusy('background'); setError('')
    try {
      const result = await newBackground({ palette, format, theme, previous: baseId || base || null, variation })
      if (!result?.base_image) throw new Error(t('No new background came back. The current one is kept.'))
      if (result.base_image === base || (result.asset_id && result.asset_id === baseId)) throw new Error(t('The new background was identical to the current one. The current one is kept — try again.'))
      await loadImage(result.base_image)
      setBase(result.base_image); setBaseId(result.asset_id || ''); setVariation(result.variation ?? null)
    } catch (failure) {
      setError(failure.message || t('The background could not be regenerated. The current one is kept.'))
    } finally {
      setBusy('')
    }
  }
  const apply = async () => {
    setBusy('apply'); setError('')
    try {
      const rendered = await renderCreative({ base_image: base || null, theme, palette, font, size: Number(size), align, format })
      const rest = (variant.media || []).slice(1).filter((item) => !String(item.type).startsWith('video'))
      onSave({ ...variant, theme, palette, base_image: base, image: rendered.image, design: { font, size: Number(size), align }, media: [rendered.media_item, ...rest] })
    } catch (failure) {
      setError(failure.message)
      setBusy('')
    }
  }
  return (
    <Modal title={t('Edit generated creative')} onClose={onClose} wide footer={<><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button icon="check" disabled={Boolean(busy)} onClick={apply}>{busy === 'apply' ? t('Applying…') : t('Apply changes')}</Button></>}>
      <div className="db-design-editor">
        <CreativeArt palette={palette} theme={theme} imageUrl={base || undefined} background={brandGradient(brandColors, palette)} loadingLabel={busy === 'background' ? t('Painting a new scene…') : busy === 'refine' ? t('Changing the picture…') : ''} />
        <div className="db-design-controls">
          <span className="db-eyebrow"><Icon name="edit" size={14} /> {t('Creative controls')}</span>
          <Field label={t('On-image message')} hint={t('Separate the two lines with “ / ”.')}><textarea rows="3" value={theme} maxLength="80" onChange={(event) => setTheme(event.target.value)} /></Field>
          <div className="db-form-grid two"><Field label={t('Typeface')}><select value={font} onChange={(event) => setFont(event.target.value)}>{FONTS.map((item) => <option key={item} value={item}>{t(item)}</option>)}</select></Field><Field label={t('Alignment')}><select value={align} onChange={(event) => setAlign(event.target.value)}><option value="Left">{t('Left')}</option><option value="Center">{t('Center')}</option><option value="Right">{t('Right')}</option></select></Field></div>
          <Field label={t('Text size · {size}px', { size })}><input type="range" min="32" max="110" value={size} onChange={(event) => setSize(event.target.value)} /></Field>
          <Field label={t('Color direction')} hint={brandColors.length ? t('Variations of your brand colours from the Knowledge Base.') : undefined}><div className="db-color-options">{PALETTE_KEYS.map((color, index) => { const gradient = brandGradient(brandColors, color); return <button className={`${color} ${palette === color ? 'active' : ''}`} style={gradient ? { background: gradient } : undefined} onClick={() => setPalette(color)} key={color} aria-label={t('Variation {n}', { n: index + 1 })} /> })}</div></Field>
          <Button variant="secondary" icon="refresh" disabled={Boolean(busy)} onClick={regenerate}>{busy === 'background' ? t('Painting a new scene…') : t('Regenerate background')}</Button>
          {(base || variant.image) && <div className="db-image-refine">
            <Field label={t('Change the picture')} hint={t('Describe what to change, e.g. “brighter, morning light” or “remove the person on the left”. Everything else stays.')}><textarea rows="2" maxLength="600" value={instruction} onChange={(event) => setInstruction(event.target.value)} /></Field>
            <Button variant="soft" icon="spark" disabled={Boolean(busy) || instruction.trim().length < 3} onClick={refinePicture}>{busy === 'refine' ? t('Changing the picture…') : t('Apply to the picture')}</Button>
          </div>}
          {error ? <p className="db-warning">{error}</p> : <p className="db-helper"><Icon name="info" size={14} /> {t('The preview updates as you type. Apply renders the final creative at full resolution.')}</p>}
        </div>
      </div>
    </Modal>
  )
}

// Every Content Studio prompt: the field, and at its end the refinement that turns a rough idea into a clear brief.
// The refined text replaces the field; one undo brings the previous text back. Generation always uses what is in the field.
function PromptField({ label, hint, value, onChange, placeholder, format, notify, rows = 6 }) {
  const [refining, setRefining] = useState(false)
  const [before, setBefore] = useState(null)
  const refine = async () => {
    const original = value
    setRefining(true)
    try {
      const refined = await refinePrompt(original, format)
      setBefore(original)
      onChange(refined)
    } catch (failure) {
      notify(failure.message, 'error')
    } finally {
      setRefining(false)
    }
  }
  const undo = () => { onChange(before); setBefore(null) }
  return <div className="db-field db-prompt-field">
    <span>{label}</span>
    <div className="db-prompt-box">
      <textarea rows={rows} value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} disabled={refining} aria-label={label} />
      <footer>
        {before !== null && <button type="button" className="db-text-link" onClick={undo} disabled={refining}><Icon name="undo" size={13} /> {t('Undo refinement')}</button>}
        <Button variant="soft" icon={refining ? 'refresh' : 'spark'} disabled={!value.trim() || refining} onClick={refine}>{refining ? t('Refining…') : t('Refine prompt')}</Button>
      </footer>
    </div>
    {hint && <small>{hint}</small>}
  </div>
}

function BriefStep({ prompt, setPrompt, format, setFormat, platforms, setPlatforms, channels, assets, setAssets, onGenerate, reelsEnabled, notify }) {
  const fileInput = useRef(null)
  const upload = (files) => {
    Array.from(files || []).forEach((file, index) => {
      const localId = `${file.name}-${index}-${Date.now()}`
      setAssets((current) => [...current, { localId, id: null, name: file.name, type: file.type || 'image/jpeg', url: URL.createObjectURL(file), role: file.type.startsWith('video') ? 'as-is' : 'product', note: '', uploading: true }])
      uploadMedia(file)
        .then((stored) => setAssets((current) => current.map((item) => item.localId === localId ? { ...item, id: stored.id, url: stored.url, type: stored.type, uploading: false } : item)))
        .catch((failure) => setAssets((current) => current.map((item) => item.localId === localId ? { ...item, uploading: false, error: failure.message } : item)))
    })
  }
  const busyAssets = assets.some((asset) => asset.uploading)
  const reel = format === 'Reel'
  const ownVideo = assets.some((asset) => asset.role === 'as-is' && String(asset.type).startsWith('video'))
  // A Reel without your own finished video is generated with Higgsfield — only when the server has its key.
  const reelBlocked = reel && !ownVideo && !reelsEnabled
  return (
    <div className="db-create-brief-layout">
      <section className="db-card db-brief-main">
        <div className="db-section-heading"><span><Icon name="spark" size={18} /></span><div><h2>{t('Start with the idea')}</h2><p>{t('Describe the post in your own words. macher.ki will build the visual, caption, and hashtags around it.')}</p></div></div>
        {reel
          ? <PromptField label={t('What should happen in this reel?')} hint={t('A short motion brief in plain words: who or what is on screen, what happens, and where. Refine prompt fills in the camera, light and pace.')} value={prompt} onChange={setPrompt} format={format} notify={notify} placeholder={t('Example: A young carpenter planes a wooden board in a sunny workshop, sawdust in the air, then looks up and smiles.')} />
          : <PromptField label={t('What should this post communicate?')} hint={t('The clearer the goal, offer, and audience, the stronger the first draft.')} value={prompt} onChange={setPrompt} format={format} notify={notify} placeholder={t('Example: Announce our autumn collection with a calm, editorial feel. Focus on considered materials and invite people to explore the full edit.')} />}
        <div className="db-divider" />
        <div className="db-section-heading compact"><span><Icon name="upload" size={18} /></span><div><h2>{t('Add optional assets')}</h2><p>{t('Tell the designer what each upload represents.')}</p></div></div>
        <button className="db-dropzone" onClick={() => fileInput.current?.click()} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); upload(event.dataTransfer.files) }}><Icon name="upload" size={23} /><b>{t('Drop brand or product media here')}</b><small>{t('JPG, PNG, MP4 or MOV · multiple files supported')}</small></button>
        <input ref={fileInput} type="file" accept="image/*,video/*" multiple hidden onChange={(event) => { upload(event.target.files); event.target.value = '' }} />
        {!!assets.length && <div className="db-upload-list">{assets.map((asset) => <AssetRow key={asset.localId} asset={asset} onChange={(patch) => setAssets((current) => current.map((item) => item.localId === asset.localId ? { ...item, ...patch } : item))} onRemove={() => setAssets((current) => current.filter((item) => item.localId !== asset.localId))} />)}</div>}
      </section>
      <aside className="db-create-settings">
        <section className="db-card"><h3>{t('Format')}</h3><div className="db-format-picker">{FORMATS.map(([name, body, icon]) => <button className={format === name ? 'active' : ''} onClick={() => setFormat(name)} key={name}><span><Icon name={icon} size={18} /></span><b>{t(name)}</b><small>{name === 'Reel' && !reelsEnabled ? t('Needs the Higgsfield key') : t(body)}</small>{format === name && <i><Icon name="check" size={12} /></i>}</button>)}</div>{reel && <p className={reelBlocked ? 'db-warning' : 'db-helper'}><Icon name="info" size={14} /> {reelsEnabled ? t('One 9:16 video is generated from your prompt with Higgsfield. A person, product or scene photo you upload becomes its first frame.') : t('AI reels switch on automatically once a Higgsfield API key is set on the server. Until then you can post your own video: upload it and mark it “Finished creative — use as is”.')}</p>}</section>
        <section className="db-card"><h3>{t('Publish to')}</h3><div className="db-channel-picker">{channels.map((channel) => <button disabled={!channel.connected} className={platforms.includes(channel.name) ? 'active' : ''} onClick={() => setPlatforms((current) => current.includes(channel.name) ? current.filter((item) => item !== channel.name) : [...current, channel.name])} key={channel.id}><ChannelLogo platform={channel.name} /><span><b>{channel.name}</b><small>{channel.connected ? channel.handle : t('Connect first')}</small></span>{platforms.includes(channel.name) && <i className="db-channel-check"><Icon name="check" size={12} /></i>}</button>)}</div></section>
        <Button className="full" icon="spark" disabled={!prompt.trim() || !platforms.length || busyAssets || reelBlocked} onClick={onGenerate}>{busyAssets ? t('Uploading assets…') : reel && !ownVideo ? t('Generate reel') : t('Generate content')}</Button>
        <p className="db-safe-note"><Icon name="info" size={14} /> {channels.some((channel) => channel.connected) ? t('Nothing publishes without your approval.') : t('Connect Instagram or Facebook in Connections to choose a channel.')}</p>
      </aside>
    </div>
  )
}

// The carousel's slides in publishing order: reorder, remove, edit a text slide, add a text slide or an image.
// Text slides are rendered in the brand's colours by the server; every slide is checked before publishing.
function SlideEditor({ media, palette, onChange, notify }) {
  const [busy, setBusy] = useState('')
  const [draftText, setDraftText] = useState('')
  const [texts, setTexts] = useState({})
  const fileInput = useRef(null)
  const items = media || []
  const move = (index, offset) => {
    const next = [...items]
    const [item] = next.splice(index, 1)
    next.splice(index + offset, 0, item)
    onChange(next)
  }
  const remove = (index) => onChange(items.filter((_, position) => position !== index))
  const rerender = async (index) => {
    const text = (texts[index] ?? items[index].text ?? '').trim()
    if (!text) return
    setBusy(`slide-${index}`)
    try {
      const slide = await renderSlide({ text, palette, index: index + 1 })
      onChange(items.map((item, position) => (position === index ? slide : item)))
      setTexts((current) => { const next = { ...current }; delete next[index]; return next })
    } catch (failure) { notify(failure.message, 'error') } finally { setBusy('') }
  }
  const addText = async () => {
    setBusy('add')
    try {
      const slide = await renderSlide({ text: draftText.trim(), palette, index: items.length + 1 })
      onChange([...items, slide]); setDraftText('')
    } catch (failure) { notify(failure.message, 'error') } finally { setBusy('') }
  }
  const addImage = async (file) => {
    if (!file) return
    setBusy('upload')
    try {
      const stored = await uploadMedia(file)
      onChange([...items, { id: stored.id, url: stored.url, type: stored.type || file.type, kind: String(stored.type || file.type).startsWith('video') ? 'video' : 'image' }])
    } catch (failure) { notify(failure.message, 'error') } finally { setBusy('') }
  }
  const full = items.length >= 10
  return <section className="db-slide-editor">
    <header><h3>{t('Carousel slides ({n})', { n: items.length })}</h3>{items.length < 2 && <small className="db-warning">{t('A carousel needs at least two slides.')}</small>}</header>
    <ol className="db-slide-list">{items.map((item, index) => <li className="db-slide-item" key={`${item.url}-${index}`}>
      <span>{index + 1}</span>
      {String(item.type || '').startsWith('video') ? <video src={item.url} muted /> : <img src={item.url} alt={t('Slide {n}', { n: index + 1 })} />}
      <div>{item.role === 'slide'
        ? <><textarea maxLength="220" value={texts[index] ?? item.text ?? ''} onChange={(event) => setTexts((current) => ({ ...current, [index]: event.target.value }))} aria-label={t('Slide text')} />
          {texts[index] !== undefined && texts[index] !== item.text && <Button variant="soft" icon="refresh" disabled={Boolean(busy) || !texts[index].trim()} onClick={() => rerender(index)}>{busy === `slide-${index}` ? t('Rendering…') : t('Update slide')}</Button>}</>
        : <small>{index === 0 ? t('Cover') : t('Image')}</small>}</div>
      <div className="db-slide-actions">
        <button type="button" disabled={index === 0 || Boolean(busy)} onClick={() => move(index, -1)} aria-label={t('Move up')}><Icon name="back" size={13} /></button>
        <button type="button" disabled={index === items.length - 1 || Boolean(busy)} onClick={() => move(index, 1)} aria-label={t('Move down')}><Icon name="arrow" size={13} /></button>
        <button type="button" disabled={items.length <= 1 || Boolean(busy)} onClick={() => remove(index)} aria-label={t('Remove slide')}><Icon name="trash" size={13} /></button>
      </div>
    </li>)}</ol>
    {!full && <div className="db-slide-add">
      <textarea maxLength="220" rows="2" value={draftText} placeholder={t('Text for a new slide (one clear statement)')} onChange={(event) => setDraftText(event.target.value)} />
      <Button variant="secondary" icon="plus" disabled={Boolean(busy) || !draftText.trim()} onClick={addText}>{busy === 'add' ? t('Rendering…') : t('Add text slide')}</Button>
      <Button variant="ghost" icon="upload" disabled={Boolean(busy)} onClick={() => fileInput.current?.click()}>{busy === 'upload' ? t('Uploading…') : t('Add image')}</Button>
      <input ref={fileInput} type="file" accept="image/*" hidden onChange={(event) => { addImage(event.target.files?.[0]); event.target.value = '' }} />
    </div>}
  </section>
}

function draftVariant(draft) {
  if (!draft?.id) return null
  return { id: `edit-${draft.id}`, title: draft.title, angle: draft.angle, palette: draft.palette || 'lime', theme: draft.theme || '', caption: draft.caption || '', hashtags: draft.hashtags || [], image: draft.image, base_image: draft.base_image, media: draft.media || [], design: draft.design || {} }
}

export function ContentCreate({ notify, onGo, draft = null }) {
  const editing = Boolean(draft?.id)
  const [step, setStep] = useState(editing ? 2 : 0)
  const [postId, setPostId] = useState(editing && draft.status !== 'published' ? draft.id : null)
  const [prompt, setPrompt] = useState(draft?.prompt || '')
  const [format, setFormat] = useState(draft?.format || 'Post')
  // null until the user picks: a new post then defaults to every connected channel.
  const [chosenPlatforms, setChosenPlatforms] = useState(draft?.platforms?.length ? draft.platforms : null)
  const [assets, setAssets] = useState([])
  const [variants, setVariants] = useState([])
  const [progress, setProgress] = useState({ percent: 6, label: t('Designing three directions…') })
  const [selected, setSelected] = useState(() => draftVariant(draft))
  const [caption, setCaption] = useState(draft?.caption || '')
  const [title, setTitle] = useState(draft?.title || '')
  const [quality, setQuality] = useState(draft?.quality || null)
  const [qualityBusy, setQualityBusy] = useState('')
  const [released, setReleased] = useState(false)
  const [hashtags, setHashtags] = useState(draft?.hashtags || [])
  const [suggestions, setSuggestions] = useState(draft?.hashtags || [])
  const [tone, setTone] = useState('Bold & warm')
  const [generating, setGenerating] = useState(false)
  const [rewriting, setRewriting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editingDesign, setEditingDesign] = useState(false)
  const [scheduleMode, setScheduleMode] = useState('schedule')
  const [date, setDate] = useState(draft?.scheduleDate || (draft?.date && draft.date >= isoDay(new Date()) ? draft.date : tomorrow()))
  const [time, setTime] = useState(draft?.time24 || '18:00')
  const [done, setDone] = useState(null)
  const channels = useResource(getChannels)
  const preferences = useResource(getSettings)
  const knowledge = useResource(getKnowledge)
  const capabilities = useResource(getContentCapabilities)
  const reelsEnabled = Boolean(capabilities.data?.reels?.enabled)
  const channelList = channels.data || []
  const autoHashtags = Boolean(preferences.data?.ai?.autoHashtags)
  const bestTimes = knowledge.data?.data?.posting?.bestTimes

  const platforms = chosenPlatforms ?? channelList.filter((item) => item.connected).map((item) => item.name)
  const setPlatforms = (update) => setChosenPlatforms((current) => (typeof update === 'function' ? update(current ?? platforms) : update))
  // An edited post gets fresh suggestions to choose from.
  useEffect(() => {
    if (!editing || !draft.caption) return
    suggestHashtags(draft.caption).then((tags) => setSuggestions((current) => [...new Set([...current, ...tags])])).catch(() => {})
  }, [editing, draft])

  const ownVideo = assets.some((asset) => asset.role === 'as-is' && String(asset.type).startsWith('video'))
  const aiReel = format === 'Reel' && !ownVideo
  const generate = async () => {
    setStep(1); setGenerating(true); setVariants([]); setProgress({ percent: 6, label: aiReel ? t('Sending your prompt to Higgsfield…') : t('Reading your brief…') })
    try {
      const result = await generateContent(
        { prompt, format, platforms, assets: assets.filter((asset) => asset.id).map(({ id, role, note }) => ({ id, role, note })) },
        (status) => setProgress({ percent: status.percent, label: status.status === 'running' ? `${stepLabel(status.step_label)}…` : t('Ready') }),
      )
      setVariants(result.variants)
      setSuggestions(result.suggested_hashtags || [])
      result.warnings?.forEach((warning) => notify(warning, 'error'))
    } catch (failure) {
      // Back on the brief with the prompt kept; a failed reel never turns into a still image.
      notify(failure.message, 'error')
      setStep(0)
    } finally {
      setGenerating(false)
    }
  }
  const choose = (variant) => {
    setSelected(variant)
    setTitle(variant.title || '')
    setQuality(variant.quality ? { ...variant.quality, text_only: true } : null)
    setCaption(variant.caption)
    setHashtags(autoHashtags ? variant.hashtags : [])
    setSuggestions((current) => [...new Set([...variant.hashtags, ...current])])
    setStep(2)
  }
  const rewrite = async () => {
    setRewriting(true)
    try { setCaption(await rewriteCaption(caption, tone, format)); notify(t('Caption rewritten in your selected tone.')) } catch (failure) { notify(failure.message, 'error') } finally { setRewriting(false) }
  }
  const scheduledIso = () => zurichMoment(date, time).toISOString()
  const postBody = (action) => ({
    action, title: title.trim() || selected?.title, caption, hashtags, format, platforms,
    image: selected?.image || null, base_image: selected?.base_image || null, media: selected?.media || [],
    palette: selected?.palette, theme: selected?.theme, design: selected?.design || {}, source: draft?.source === 'Autopilot' ? 'Autopilot' : variants.length || draft?.source === 'AI' ? 'AI' : 'Manual',
    prompt, angle: selected?.angle, scheduled_at: action === 'schedule' ? scheduledIso() : undefined,
  })
  const saveDraft = async () => {
    setSaving(true)
    try {
      const saved = await savePost(postBody('draft'), postId)
      setPostId(saved.id)
      notify(t('Draft saved to the content library.'))
    } catch (failure) { notify(failure.message, 'error') } finally { setSaving(false) }
  }
  // The same check that runs before publishing, on what is in the editor now.
  const runCheck = async () => {
    setQualityBusy('check')
    try { setQuality(await checkDraftQuality(postBody('draft'))) } catch (failure) { notify(failure.message, 'error') } finally { setQualityBusy('') }
  }
  // Take the check's corrections: the caption here, the headline and slide texts re-rendered on the images.
  const applyFixes = async () => {
    const fixed = quality?.fixed || {}
    setQualityBusy('fix')
    try {
      let next = selected ? { ...selected, media: [...(selected.media || [])] } : null
      if (fixed.caption) setCaption(fixed.caption)
      if (fixed.theme && next) {
        if (next.base_image && next.image !== next.base_image) {
          const design = next.design || {}
          const rendered = await renderCreative({ base_image: next.base_image, theme: fixed.theme, palette: next.palette, font: design.font || 'Display serif', size: Number(design.size || 64), align: design.align || 'Left', format })
          next.media = next.media.map((item) => (item.url === next.image ? rendered.media_item : item))
          next.image = rendered.image
        }
        next.theme = fixed.theme
      }
      if (next) {
        const slidePositions = next.media.map((item, index) => (item.role === 'slide' ? index : -1)).filter((index) => index >= 0)
        for (const [number, position] of slidePositions.entries()) {
          const text = fixed[`slide_${number + 1}`]
          if (text) next.media[position] = await renderSlide({ text, palette: next.palette, index: position + 1 })
        }
        setSelected(next)
        setVariants((current) => current.map((item) => (item.id === next.id ? next : item)))
      }
      setQuality(null)
      notify(t('Corrections applied. Check the post again before publishing.'))
    } catch (failure) { notify(failure.message, 'error') } finally { setQualityBusy('') }
  }
  const commit = async () => {
    setSaving(true)
    try {
      const saved = await savePost(postBody(scheduleMode === 'now' ? 'publish' : 'schedule'), postId)
      setPostId(saved.id)
      setQuality(saved.quality || null)
      if (saved.status === 'failed') { notify(saved.error || t('Publishing failed.'), 'error'); return }
      setDone(saved)
      if (displayStatus(saved) === 'partial') { notify(partialMessage(saved), 'error'); return }
      notify(scheduleMode === 'now' ? (saved.status === 'published' ? t('Post published to your selected channels.') : t('Post sent to your selected channels.')) : t('Post added to the content calendar.'))
    } catch (failure) {
      const blocked = qualityFromError(failure)
      if (blocked) {
        // Nothing went out: the post is kept as a draft with every issue, back in the editor to fix.
        setQuality(blocked.quality)
        if (blocked.post?.id) setPostId(blocked.post.id)
        setReleased(false)
        setStep(2)
      }
      notify(failure.message, 'error')
    } finally { setSaving(false) }
  }
  const reset = () => {
    setStep(0); setPostId(null); setPrompt(''); setAssets([]); setVariants([]); setSelected(null); setCaption(''); setTitle(''); setQuality(null); setReleased(false); setHashtags([]); setSuggestions([]); setDone(null); setScheduleMode('schedule'); setDate(tomorrow()); setTime('18:00')
  }
  const previewVariant = selected || variants[0] || { palette: 'lime', theme: 'YOUR / MESSAGE' }
  const previewImage = selected?.image || assets.find((asset) => asset.id && !asset.type.startsWith('video'))?.url || draft?.image
  const mediaType = selected?.media?.[0]?.type || ''
  const previewProps = { caption, hashtags, platforms, palette: previewVariant.palette, theme: previewVariant.theme, format, imageUrl: mediaType.startsWith('video') ? selected.media[0].url : previewImage, mediaType, media: selected?.media }
  const tagChoices = [...new Set([...suggestions, ...hashtags])]
  const isReelResult = variants[0]?.kind === 'reel'

  return (
    <div className="db-page db-content-create">
      <PageIntro eyebrow={editing ? t('Edit post') : t('Content studio')} icon="create" title={editing ? t('Edit “{title}”.', { title: draft.title }) : step === 0 ? t('Create something worth stopping for.') : t('Create, refine, and share.')} description={editing ? t('Update the caption, creative, and schedule, then send it back to the library.') : t('From a loose brief to channel-ready creative, without losing your point of view.')} actions={step > 1 && !done ? <Button variant="secondary" icon="file" disabled={saving} onClick={saveDraft}>{saving ? t('Saving…') : t('Save draft')}</Button> : null} />
      <ContentStepper step={step} />

      {step === 0 && <BriefStep prompt={prompt} setPrompt={setPrompt} format={format} setFormat={setFormat} platforms={platforms} setPlatforms={setPlatforms} channels={channelList} assets={assets} setAssets={setAssets} onGenerate={generate} reelsEnabled={reelsEnabled} notify={notify} />}

      {step === 1 && <section className="db-generation-stage">
        {generating ? <Spinner label={progress.label} progress={progress.percent} detail={aiReel ? t('Higgsfield is rendering one 9:16 reel from your prompt. This can take a few minutes; you can stay on this page.') : t('Writing from your Knowledge Base and designing a visual for each direction.')} /> : <>
          {isReelResult
            ? <div className="db-center-heading"><Badge tone="blue">{t('1 reel')}</Badge><h2>{t('Your reel is ready.')}</h2><p>{t('Made from your prompt with Higgsfield. Keep it, or make another one from the same prompt.')}</p></div>
            : <div className="db-center-heading"><Badge tone="blue">{variants.length} {t('distinct direction')}{variants.length === 1 ? '' : 's'}</Badge><h2>{t('Choose an idea to refine.')}</h2><p>{t('Each route uses the same brief with a different visual and editorial angle.')}</p></div>}
          <div className="db-variant-grid">{variants.map((variant) => <article className={`db-card db-variant-card ${variant.kind === 'reel' ? 'reel' : ''}`} key={variant.id}>{variant.kind === 'reel' && variant.media?.[0]?.url ? <video className="db-variant-photo db-variant-video" src={variant.media[0].url} poster={variant.image || undefined} controls muted loop playsInline /> : variant.image ? <img className="db-variant-photo" src={variant.image} alt="" /> : <CreativeArt palette={variant.palette} theme={variant.theme} compact />}<div><Badge tone="blue">{variant.angle}</Badge>{format === 'Carousel' && variant.media?.length > 1 && <Badge tone="gray">{t('{n} slides', { n: variant.media.length })}</Badge>}{variant.quality && <QualityBadge quality={variant.quality} />}<p>{variant.caption}</p><div className="db-inline-tags">{variant.hashtags.map((tag) => <span key={tag}>#{tag}</span>)}</div><div className="db-library-logos">{platforms.map((platform) => <ChannelLogo platform={platform} key={platform} />)}</div><Button className="full" icon="arrow" onClick={() => choose(variant)}>{t('Refine this direction')}</Button></div></article>)}</div>
          <div className="db-flow-actions"><Button variant="ghost" icon="back" onClick={() => setStep(0)}>{t('Back to brief')}</Button><Button variant="secondary" icon="refresh" onClick={generate}>{isReelResult ? t('Make another reel') : t('Regenerate all')}</Button></div>
        </>}
      </section>}

      {step === 2 && <div className="db-refine-layout">
        <section className="db-card db-refine-panel">
          <div className="db-section-heading"><span><Icon name="edit" size={18} /></span><div><h2>{t('Refine the story')}</h2><p>{t('Keep what works and adjust the rest before scheduling.')}</p></div></div>
          <Field label={t('Title')} hint={t('Internal name in the library and calendar — not published.')}><input value={title} maxLength="120" onChange={(event) => setTitle(event.target.value)} /></Field>
          <Field label={t('Caption')} hint={t('Paragraph breaks are kept exactly as you write them.')}><textarea rows="9" value={caption} maxLength="2200" onChange={(event) => setCaption(event.target.value)} /><small className="db-count">{caption.length} / 2,200</small></Field>
          <div className="db-tone-row"><Field label={t('Tone')}><select value={tone} onChange={(event) => setTone(event.target.value)}>{TONES.map((item) => <option key={item} value={item}>{t(item)}</option>)}</select></Field><Button variant="soft" icon="spark" disabled={rewriting || !caption.trim()} onClick={rewrite}>{rewriting ? t('Rewriting…') : t('Rewrite with AI')}</Button></div>
          <Field label={t('Hashtag suggestions')}><div className="db-hashtag-editor">{tagChoices.length ? tagChoices.map((tag) => <button className={hashtags.includes(tag) ? 'active' : ''} onClick={() => setHashtags((current) => current.includes(tag) ? current.filter((item) => item !== tag) : [...current, tag])} key={tag}>#{tag}{hashtags.includes(tag) && ' ×'}</button>) : <small>{t('Suggestions appear after generation.')}</small>}</div></Field>
          {selected?.kind === 'reel'
            ? <div className="db-creative-edit-row"><video className="db-edit-shot" src={selected.media[0].url} poster={selected.image || undefined} controls muted loop playsInline /><div><h3>{t('Reel')}</h3><p>{t('The video stays with this post. For a different one, go back and make another reel from the same prompt.')}</p></div></div>
            : <div className="db-creative-edit-row">{previewImage ? <img className="db-edit-shot" src={previewImage} alt="" /> : <CreativeArt palette={previewVariant.palette} theme={previewVariant.theme} compact />}<div><h3>{t('Post creative')}</h3><p>{t('The image stays with this post. Open the editor if you want a new direction.')}</p><Button variant="secondary" icon="edit" disabled={!selected} onClick={() => setEditingDesign(true)}>{t('Open creative editor')}</Button></div></div>}
          {format === 'Carousel' && selected && selected.kind !== 'reel' && <SlideEditor media={selected.media} palette={selected.palette} notify={notify} onChange={(media) => { const next = { ...selected, media, image: media[0]?.url || selected.image }; setSelected(next); setVariants((current) => current.map((item) => (item.id === next.id ? next : item))); setQuality(null) }} />}
          <QualityPanel quality={quality} busy={qualityBusy} onCheck={selected ? runCheck : undefined} onApplyFixes={applyFixes} title={quality?.text_only ? t('Text check (images are checked before publishing)') : undefined} />
          <div className="db-flow-actions"><Button variant="ghost" icon="back" onClick={() => setStep(editing ? 0 : 1)}>{t('Back')}</Button><Button icon="arrow" disabled={!caption.trim() && format !== 'Story'} onClick={() => setStep(3)}>{t('Preview & schedule')}</Button></div>
        </section>
        <aside className="db-sticky-preview"><span className="db-eyebrow">{t('Live preview ·')} {format}</span><SocialPreview {...previewProps} /><p><Icon name="spark" size={14} /> {t('Crops and safe areas adapt per channel.')}</p></aside>
      </div>}

      {step === 3 && <div className="db-schedule-layout">
        <aside className="db-card db-final-preview"><span className="db-eyebrow">{t('Final preview')}</span><SocialPreview {...previewProps} /></aside>
        <section className="db-card db-schedule-panel"><span className="db-eyebrow"><Icon name="calendar" size={14} /> {t('Publishing')}</span><h2>{t('Choose your moment.')}</h2><p>{t('Publish immediately or add it to the calendar for the right time.')}</p>
          <div className="db-choice-grid two"><button className={scheduleMode === 'now' ? 'active' : ''} onClick={() => setScheduleMode('now')}><span><Icon name="send" size={18} /></span><b>{t('Publish now')}</b><small>{t('Send it to every selected channel')}</small>{scheduleMode === 'now' && <i><Icon name="check" size={13} /></i>}</button><button className={scheduleMode === 'schedule' ? 'active' : ''} onClick={() => setScheduleMode('schedule')}><span><Icon name="calendar" size={18} /></span><b>{t('Schedule for later')}</b><small>{bestTimes ? t('Your audience is most active {when}', { when: bestTimes }) : t('Pick the time your audience is most active')}</small>{scheduleMode === 'schedule' && <i><Icon name="check" size={13} /></i>}</button></div>
          {scheduleMode === 'schedule' && <><div className="db-form-grid two"><Field label={t('Date')}><input type="date" value={date} min={isoDay(new Date())} onChange={(event) => setDate(event.target.value)} /></Field><Field label={t('Time')}><input type="time" value={time} onChange={(event) => setTime(event.target.value)} /></Field></div><div className="db-recommended-times"><b>{t('Recommended:')}</b>{['10:00', '14:00', '18:00', '21:00'].map((slot) => <button className={time === slot ? 'active' : ''} onClick={() => setTime(slot)} key={slot}>{slot}</button>)}</div></>}
          <div className="db-publish-summary"><div><span>{t('Destinations')}</span><p>{platforms.map((platform) => <ChannelLogo platform={platform} key={platform} />)}</p></div><div><span>{t('Format')}</span><b>{format}</b></div><div><span>{t('Timing')}</span><b>{scheduleMode === 'now' ? t('Now') : `${date} · ${time}`}</b></div></div>
          <div className="db-flow-actions"><Button variant="ghost" icon="back" onClick={() => setStep(2)}>{t('Back to refine')}</Button><Button icon="arrow" disabled={!platforms.length || (scheduleMode === 'schedule' && zurichMoment(date, time) <= new Date())} onClick={() => setStep(4)}>{t('Review confirmation')}</Button></div>
        </section>
      </div>}

      {step === 4 && (done ? <section className="db-card db-confirm-card"><img className="db-success-mascot" src="/brand/mark-success.svg" alt="" /><h2>{displayStatus(done) === 'partial' ? t('Your post is only partly live.') : scheduleMode === 'now' ? (done.status === 'published' ? t('Your post is live.') : t('Your post is on its way.')) : t('Your post is scheduled.')}</h2><p>{displayStatus(done) === 'partial' ? partialMessage(done) : scheduleMode === 'now' ? (done.status === 'published' ? t('Publishing to {channels} is complete.', { channels: platforms.join(', ') }) : t('Publishing to {channels} now.', { channels: platforms.join(', ') })) : `${date} ${t('at')} ${time} · ${platforms.join(', ')}`}</p>{done.error && <p className="db-warning">{done.error}</p>}<div><Button variant="secondary" icon="plus" onClick={reset}>{t('Create another')}</Button><Button icon="content" onClick={() => onGo('content')}>{t('Open content library')}</Button></div></section> : <div className="db-confirm-layout"><aside className="db-card db-final-preview"><span className="db-eyebrow">{t('The post')}</span><SocialPreview {...previewProps} /></aside><section className="db-card db-confirm-card"><span className="db-confirm-icon"><Icon name="send" size={25} /></span><h2>{scheduleMode === 'now' ? t('Ready to publish?') : t('Ready to schedule?')}</h2><p>{scheduleMode === 'now' ? (platforms.length === 1 ? t('This sends the post to 1 connected channel now.') : t('This sends the post to {n} connected channels now.', { n: platforms.length })) : t('This schedules the post for {date} at {time}.', { date, time })} {t('You can still go back and make changes.')}</p><div className="db-confirm-details"><span><b>{t(format)}</b> {t('format')}</span><span><b>{platforms.length}</b> {t('destinations')}</span><span><b>{hashtags.length}</b> {t('hashtags')}</span></div><div className="db-library-logos db-confirm-logos">{platforms.map((platform) => <ChannelLogo platform={platform} key={platform} />)}</div><p className="db-helper"><Icon name="info" size={14} /> {t('Before it goes out, the text and every image are checked automatically. If the check finds a problem, nothing is published and you see what to fix.')}</p><label className="db-confirm-tick"><input type="checkbox" checked={released} onChange={(event) => setReleased(event.target.checked)} /> <span>{scheduleMode === 'now' ? t('I have checked the text and images and release this post for publishing on the real channels now.') : t('I have checked the text and images and release this post for publishing at the scheduled time.')}</span></label><div><Button variant="ghost" icon="back" onClick={() => setStep(3)}>{t('Back')}</Button><Button icon="check" disabled={saving || !released} onClick={commit}>{saving ? (scheduleMode === 'now' ? t('Publishing…') : t('Saving…')) : (scheduleMode === 'now' ? t('Confirm & publish') : t('Confirm & schedule'))}</Button></div></section></div>)}

      {editingDesign && selected && <DesignEditor variant={selected} format={format} brandColors={knowledge.data?.data?.visual?.colors || []} onClose={() => setEditingDesign(false)} onSave={(updated) => { setSelected(updated); setVariants((current) => current.map((item) => item.id === updated.id ? updated : item)); setEditingDesign(false); setQuality(null); notify(t('Creative edits applied.')) }} />}
    </div>
  )
}

const STATUS_LABELS = { all: 'All', review: 'Awaiting approval', draft: 'Draft', scheduled: 'Approved · scheduled', hold: 'Scheduled · waiting for manual publishing', published: 'Published', partial: 'Partially published', failed: 'Failed', blocked: 'Blocked by quality check', publishing: 'Publishing', claimed: 'Publishing' }
const statusLabel = (status) => t(STATUS_LABELS[status] || status)
const statusTone = (status) => status === 'published' ? 'lime' : status === 'scheduled' ? 'blue' : status === 'review' || status === 'partial' || status === 'hold' ? 'orange' : status === 'failed' || status === 'blocked' ? 'red' : 'gray'

// Move a planned post to another day and time, or cancel it (back to drafts). Never publishes anything.
function PlannedActions({ post, onUpdated, notify }) {
  const [day, setDay] = useState(post.date && post.date >= isoDay(new Date()) ? post.date : tomorrow())
  const [time, setTime] = useState(post.time24 || '18:00')
  const [busy, setBusy] = useState('')
  const [confirmCancel, setConfirmCancel] = useState(false)
  if (!['scheduled', 'review', 'draft'].includes(post.status)) return null
  const move = async () => {
    setBusy('move')
    try { onUpdated(toPostRecord(await reschedulePost(post.id, zurichMoment(day, time).toISOString()))); notify(t('Moved to {day} at {time}.', { day: formatDate(new Date(`${day}T12:00:00`), { day: 'numeric', month: 'long', year: 'numeric', timeZone: undefined }), time })) } catch (failure) { notify(failure.message, 'error') } finally { setBusy('') }
  }
  const cancel = async () => {
    setBusy('cancel')
    try { onUpdated(toPostRecord(await unschedulePost(post.id))); setConfirmCancel(false); notify(t('Cancelled. The post is back in your drafts and will not be published.')) } catch (failure) { notify(failure.message, 'error') } finally { setBusy('') }
  }
  return <div className="db-post-actions-row">
    <Field label={t('Date')}><input type="date" value={day} min={isoDay(new Date())} onChange={(event) => setDay(event.target.value)} /></Field>
    <Field label={t('Time')}><input type="time" value={time} onChange={(event) => setTime(event.target.value)} /></Field>
    <Button variant="secondary" icon="calendar" disabled={Boolean(busy) || zurichMoment(day, time) <= new Date()} onClick={move}>{busy === 'move' ? t('Moving…') : post.status === 'draft' ? t('Set date') : t('Move')}</Button>
    {post.status !== 'draft' && <Button variant="ghost" icon="close" disabled={Boolean(busy)} onClick={() => setConfirmCancel(true)}>{t('Cancel planned post')}</Button>}
    {confirmCancel && <ConfirmDialog title={t('Cancel this planned post?')} body={t('It goes back to your drafts and is not published. Nothing is deleted.')} confirmLabel={t('Cancel planned post')} busy={busy === 'cancel'} onConfirm={cancel} onClose={() => setConfirmCancel(false)} />}
  </div>
}

function ChannelResults({ post }) {
  return <dd className="db-detail-channels">{post.platforms.map((platform) => {
    const result = post.results?.[platform.toLowerCase()]
    const ok = result?.status === 'published'
    return <span className={`db-channel-result ${ok ? 'ok' : ''}`} key={platform}><span><img className="db-channel-logo" src={channelLogo(platform)} alt="" />{platform}{result ? ` · ${ok ? t('Published') : t('Failed')}` : ` · ${t('Not sent yet')}`}</span>{result && !ok && result.error && <small>{result.error}</small>}</span>
  })}</dd>
}
const channelLogo = (name) => `/social_logos/${String(name).toLowerCase().includes('facebook') ? 'facebook' : 'instagram'}.png`

export function ContentLibrary({ notify, onGo }) {
  const posts = useResource(() => listPosts().then((list) => list.map(toPostRecord)))
  const brand = useBrand()
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [detail, setDetail] = useState(null)
  const [busy, setBusy] = useState('')
  const [confirm, setConfirm] = useState('')
  const records = posts.data || []
  const has = (status) => filter === status || records.some((item) => displayStatus(item) === status)
  const filters = ['all', 'review', 'draft', 'scheduled', ...(has('hold') ? ['hold'] : []), 'published', ...(has('partial') ? ['partial'] : []), ...(has('blocked') ? ['blocked'] : []), 'failed']
  const replace = (updated) => { posts.setData((current) => current.map((item) => item.id === updated.id ? updated : item)); setDetail(updated) }
  // A refused publish / approval shows the check's findings on the post instead of a bare error.
  const showBlocked = (id, failure) => {
    const blocked = qualityFromError(failure)
    if (blocked?.post) replace(toPostRecord(blocked.post))
    else if (blocked) setDetail((current) => (current && current.id === id ? { ...current, quality: blocked.quality } : current))
    notify(failure.message, 'error')
  }
  const check = async (id) => {
    setBusy('check')
    try { const quality = await checkPostQuality(id); replace({ ...detail, quality, quality_current: true }) } catch (failure) { notify(failure.message, 'error') } finally { setBusy('') }
  }
  const fix = async (id) => {
    setBusy('fix')
    try { replace(toPostRecord(await applyQualityFixes(id))); notify(t('Corrections applied and checked again.')) } catch (failure) { notify(failure.message, 'error') } finally { setBusy('') }
  }
  const visible = records.filter((item) => (filter === 'all' || displayStatus(item) === filter) && `${item.title} ${item.caption}`.toLowerCase().includes(query.toLowerCase()))
  const remove = async (id) => {
    setBusy('delete')
    try { await deletePost(id); posts.setData((current) => current.filter((item) => item.id !== id)); setDetail(null); setConfirm(''); notify(t('Post deleted.')) } catch (failure) { notify(failure.message, 'error') } finally { setBusy('') }
  }
  const publish = async (id) => {
    setBusy('publish')
    try {
      const updated = toPostRecord(await publishPost(id))
      replace(updated)
      const partial = displayStatus(updated) === 'partial'
      notify(updated.status === 'failed' ? (updated.error || t('Publishing failed.')) : partial ? partialMessage(updated) : updated.status === 'published' ? t('Post published.') : t('Publishing started — this can take a minute for video.'), updated.status === 'failed' || partial ? 'error' : 'success')
    } catch (failure) { showBlocked(id, failure) } finally { setBusy(''); setConfirm('') }
  }
  const approve = async (id) => {
    setBusy('approve')
    try {
      const updated = toPostRecord(await approvePost(id))
      replace(updated)
      notify(t('Approved. It publishes at its scheduled time.'))
    } catch (failure) { showBlocked(id, failure) } finally { setBusy(''); setConfirm('') }
  }
  const edit = (item) => { setDetail(null); onGo('create', item) }
  const refresh = async () => { await posts.reload(); notify(t('Content library refreshed.')) }
  const links = detail ? Object.entries(detail.results || {}).filter(([, result]) => result.permalink) : []
  return (
    <div className="db-page">
      <PageIntro eyebrow={t('Content library')} icon="content" title={t('Every idea, in one place.')} description={t('Review drafts, scheduled posts, and published work across every connected channel.')} actions={<Button icon="plus" onClick={() => onGo('create')}>{t('Create post')}</Button>} />
      <div className="db-toolbar db-card"><div className="db-filter-pills">{filters.map((item) => <button className={filter === item ? 'active' : ''} onClick={() => setFilter(item)} key={item}>{statusLabel(item)}<span>{item === 'all' ? records.length : records.filter((record) => displayStatus(record) === item).length}</span></button>)}</div><label className="db-toolbar-search"><Icon name="search" size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('Search content…')} /></label><Button variant="ghost" icon="refresh" disabled={posts.loading} onClick={refresh}>{t('Refresh')}</Button></div>
      {posts.loading && !posts.data ? <LoadingState label={t('Loading your content…')} /> : posts.error && !posts.data ? <ErrorState error={posts.error} onRetry={posts.reload} /> : visible.length ? <div className="db-content-grid">{visible.map((item) => <article className="db-card db-content-card" key={item.id}>
        <button className="db-content-art" onClick={() => setDetail(item)}>
          {item.image ? <img className="db-library-shot" src={item.image} alt="" /> : <CreativeArt palette={item.palette} theme={item.theme || item.title.toUpperCase()} compact />}
          <Badge tone={statusTone(displayStatus(item))}>{statusLabel(displayStatus(item))}</Badge>
        </button>
        <div className="db-content-card-body">
          <div className="db-content-meta"><span>{item.format}</span><span>·</span><span>{item.source}</span></div>
          <h2>{item.title}</h2>
          <QualityBadge quality={item.quality} current={item.quality_current} />
          <p>{item.caption}</p>
          <div className="db-card-platforms">{item.platforms.map((platform) => <img className="db-channel-logo" src={channelLogo(platform)} alt={platform} key={platform} />)}{item.date && <span><Icon name="clock" size={14} /> {item.date} · {item.time}</span>}</div>
        </div>
        <footer>
          <Button variant="ghost" icon="eye" onClick={() => setDetail(item)}>{t('View')}</Button>
          <Button variant="ghost" icon="edit" onClick={() => edit(item)}>{t('Edit')}</Button>
        </footer>
      </article>)}</div> : <EmptyState icon="content" title={records.length ? t('No posts match this view') : t('No posts yet')} body={records.length ? t('Try another status or search phrase.') : t('Create your first post and it will appear here.')} action={records.length ? null : <Button icon="plus" onClick={() => onGo('create')}>{t('Create post')}</Button>} />}
      {detail && <Modal title={detail.title} onClose={() => setDetail(null)} wide footer={<><Button variant="ghost" icon="trash" disabled={Boolean(busy)} onClick={() => setConfirm('delete')}>{t('Delete')}</Button><Button variant="secondary" icon="edit" onClick={() => edit(detail)}>{t('Edit post')}</Button>{detail.status === 'review' && <Button icon="check" disabled={Boolean(busy) || detail.regenerating} onClick={() => setConfirm('approve')}>{t('Approve')}</Button>}{!['published', 'publishing', 'claimed', 'review'].includes(detail.status) && <Button icon="send" disabled={Boolean(busy)} onClick={() => setConfirm('publish')}>{t('Publish now')}</Button>}</>}>
        <div className="db-post-detail">
          <article className="db-library-preview">
            <header>
              <span className="db-preview-avatar">{brand.initials}</span>
              <div><b>{brand.name}</b><small>{detail.format} · {detail.platforms.join(' · ')}</small></div>
              <div className="db-library-logos">{detail.platforms.map((platform) => <img className="db-channel-logo" src={channelLogo(platform)} alt={platform} key={platform} />)}</div>
            </header>
            {detail.format === 'Carousel' && detail.media?.length > 1 ? <SlideShow key={detail.id} media={detail.media} className="db-library-preview-shot" /> : detail.image ? <img className="db-library-preview-shot" src={detail.image} alt="" /> : <CreativeArt palette={detail.palette} theme={detail.theme || detail.title.toUpperCase()} />}
            <p><b>{brand.handle}</b> {detail.caption}{detail.hashtags.length ? ` ${detail.hashtags.map((tag) => `#${tag}`).join(' ')}` : ''}</p>
          </article>
          <div>
            <Badge tone={statusTone(displayStatus(detail))}>{statusLabel(displayStatus(detail))}</Badge>
            <h3>{t('Post details')}</h3>
            <dl>
              <div><dt>{t('Format')}</dt><dd>{detail.format}</dd></div>
              <div><dt>{t('Created with')}</dt><dd>{detail.source}</dd></div>
              <div><dt>{t('Publishing')}</dt><dd>{detail.date ? `${detail.date} · ${detail.time}` : t('Not scheduled')}</dd></div>
              <div><dt>{t('Channels')}</dt><ChannelResults post={detail} /></div>
              {links.length > 0 && <div><dt>{t('Live')}</dt><dd className="db-detail-channels">{links.map(([platform, result]) => <a key={platform} href={result.permalink} target="_blank" rel="noreferrer">{platform === 'instagram' ? t('Instagram') : t('Facebook')} ↗</a>)}</dd></div>}
              {detail.error && <div><dt>{t('Last error')}</dt><dd>{t(detail.error)}</dd></div>}
            </dl>
            {displayStatus(detail) === 'review' && <p className="db-status-note">{t('Waiting for your approval. It is not published until you approve it.')}</p>}
            {displayStatus(detail) === 'hold' && <p className="db-status-note">{t('Approved for its slot, but automatic publishing is off: publish it here when you are ready.')}</p>}
            <QualityPanel quality={detail.quality} current={detail.quality_current} busy={busy} onCheck={['published', 'publishing', 'claimed'].includes(detail.status) ? undefined : () => check(detail.id)} onApplyFixes={['published', 'publishing', 'claimed'].includes(detail.status) ? undefined : () => fix(detail.id)} />
            <PlannedActions key={`${detail.id}-${detail.status}`} post={detail} notify={notify} onUpdated={replace} />
          </div>
        </div>
      </Modal>}
      {confirm === 'delete' && detail && <ConfirmDialog danger title={t('Delete this post?')} body={detail.status === 'published' ? t('It is removed from macher.ki only — the post stays on Facebook and Instagram.') : t('The post and its schedule are removed. This cannot be undone.')} confirmLabel={t('Delete')} busy={busy === 'delete'} onConfirm={() => remove(detail.id)} onClose={() => setConfirm('')} />}
      {confirm === 'approve' && detail && <ConfirmDialog title={t('Approve this post?')} body={t('It is checked once more and then published automatically on {when} to {channels}.', { when: detail.scheduled_at ? formatDateTime(detail.scheduled_at) : t('its slot'), channels: detail.platforms.join(', ') })} requireTick={t('I have checked the text and images and release this post.')} confirmLabel={t('Approve')} busy={busy === 'approve'} onConfirm={() => approve(detail.id)} onClose={() => setConfirm('')} />}
      {confirm === 'publish' && detail && <ConfirmDialog title={t('Publish now on the real channels?')} body={t('This posts it immediately to {channels}. The quality check runs first; if it finds a problem, nothing is published.', { channels: detail.platforms.join(', ') })} requireTick={t('I have checked the text and images and release this post for publishing now.')} confirmLabel={t('Publish now')} busy={busy === 'publish'} onConfirm={() => publish(detail.id)} onClose={() => setConfirm('')} />}
    </div>
  )
}

function monthCells(anchor) {
  const year = anchor.getFullYear(); const month = anchor.getMonth(); const first = new Date(year, month, 1); const count = new Date(year, month + 1, 0).getDate(); const prior = new Date(year, month, 0).getDate()
  return Array.from({ length: 42 }, (_, index) => {
    const offset = index - ((first.getDay() + 6) % 7) + 1
    if (offset < 1) return { date: new Date(year, month - 1, prior + offset), muted: true }
    if (offset > count) return { date: new Date(year, month + 1, offset - count), muted: true }
    return { date: new Date(year, month, offset), muted: false }
  })
}

const prettyDay = (value) => formatDate(new Date(`${value}T12:00:00`), { day: 'numeric', month: 'short', year: 'numeric', timeZone: undefined })
const thisMonth = () => { const now = new Date(); return new Date(now.getFullYear(), now.getMonth(), 1) }

export function ContentCalendar({ notify, onGo, adsConnected = false }) {
  const [anchor, setAnchor] = useState(thisMonth)
  const [selected, setSelected] = useState(null)
  const cells = useMemo(() => monthCells(anchor), [anchor])
  const range = useMemo(() => {
    const start = cells[0].date
    const end = new Date(cells[cells.length - 1].date)
    end.setDate(end.getDate() + 1)
    return { from: start.toISOString(), to: end.toISOString() }
  }, [cells])
  const posts = useResource(() => listPosts(range).then((list) => list.map(toPostRecord)), [range])
  const campaignTable = useResource(() => (adsConnected ? getCampaignTable({ datePreset: 'maximum' }).catch(() => null) : Promise.resolve(null)), [adsConnected])
  const liveCampaigns = (campaignTable.data?.rows || []).filter((campaign) => ['active', 'learning'].includes(campaign.status) && campaign.start)
  const currency = campaignTable.data?.currency || 'CHF'
  const campaignsOn = (dateKey) => liveCampaigns.filter((campaign) => dateKey >= campaign.start && (!campaign.end || dateKey <= campaign.end))
  const month = formatDate(anchor, { month: 'long', year: 'numeric', timeZone: undefined })
  const move = (amount) => setAnchor(new Date(anchor.getFullYear(), anchor.getMonth() + amount, 1))
  const campaignOpen = selected?.kind === 'campaign'
  const todayKey = isoDay(new Date())
  const [dragOver, setDragOver] = useState('')
  const movable = (post) => ['scheduled', 'review', 'draft'].includes(post.status)
  // Drag a planned post onto another (future) day: it keeps its time; approval and quality check stay as they are.
  const dropOn = async (dateKey, event) => {
    event.preventDefault(); setDragOver('')
    const id = event.dataTransfer.getData('text/post-id')
    const post = (posts.data || []).find((item) => item.id === id)
    if (!post || post.date === dateKey) return
    const when = zurichMoment(dateKey, post.time24 || '18:00')
    if (when <= new Date()) { notify(t('Pick a time in the future.'), 'error'); return }
    try {
      const updated = toPostRecord(await reschedulePost(post.id, when.toISOString()))
      posts.setData((current) => (current || []).map((item) => (item.id === updated.id ? updated : item)))
      notify(t('Moved to {day} at {time}.', { day: prettyDay(dateKey), time: post.time24 || '18:00' }))
    } catch (failure) { notify(failure.message, 'error') }
  }
  useEffect(() => { if (posts.error) notify(posts.error.message, 'error') }, [posts.error, notify])
  return (
    <div className="db-page">
      <PageIntro eyebrow={t('Content calendar')} icon="calendar" title={t('See the whole story.')} description={t('Posts and live campaigns sit on the days they run.')} actions={<Button icon="plus" onClick={() => onGo('create')}>{t('New post')}</Button>} />
      <section className="db-calendar db-card">
        <header>
          <div><button onClick={() => move(-1)} aria-label={t('Previous month')}><Icon name="back" size={17} /></button><button onClick={() => setAnchor(thisMonth())}>{t('Today')}</button><button onClick={() => move(1)} aria-label={t('Next month')}><Icon name="arrow" size={17} /></button></div>
          <h2>{month}{posts.loading ? t(' · loading…') : ''}</h2>
          <div className="db-calendar-legend"><span><i className="lime" />{t('Published')}</span><span><i className="blue" />{t('Approved · scheduled')}</span><span><i className="review" />{t('Awaiting approval')}</span><span><i className="partial" />{t('Partially published')}</span><span><i className="campaign" />{t('Live campaign')}</span></div>
        </header>
        <div className="db-weekdays">{weekdayShort().map((day) => <span key={day}>{day}</span>)}</div>
        <div className="db-month-grid">{cells.map(({ date: cellDate, muted }, index) => {
          const dateKey = isoDay(cellDate)
          const events = (posts.data || []).filter((item) => item.date === dateKey)
          const running = muted ? [] : campaignsOn(dateKey)
          const droppable = !muted && dateKey >= todayKey
          return <div className={`db-day ${muted ? 'muted' : ''} ${dateKey === todayKey ? 'today' : ''} ${dragOver === dateKey ? 'drop-target' : ''}`} key={`${dateKey}-${index}`}
            onDragOver={droppable ? (event) => { event.preventDefault(); setDragOver(dateKey) } : undefined}
            onDragLeave={droppable ? () => setDragOver((current) => (current === dateKey ? '' : current)) : undefined}
            onDrop={droppable ? (event) => dropOn(dateKey, event) : undefined}>
            <span>{cellDate.getDate()}</span>
            {events.map((event) => <button className={`db-cal-post ${displayStatus(event)}`} onClick={() => setSelected(event)} key={event.id}
              draggable={movable(event)} onDragStart={(drag) => { drag.dataTransfer.setData('text/post-id', event.id); drag.dataTransfer.effectAllowed = 'move' }}
              title={movable(event) ? t('Drag to another day to move it') : undefined}>
              {event.image ? <img src={event.image} alt="" /> : <CreativeArt compact palette={event.palette} theme={event.theme || event.title.toUpperCase()} />}
              <em><img src={channelLogo(event.platforms[0] || 'Instagram')} alt="" /><span><b>{event.title}</b><small>{event.time}</small></span></em>
            </button>)}
            {running.map((campaign) => <button className="db-cal-live" onClick={() => setSelected({ ...campaign, kind: 'campaign', title: campaign.name })} key={campaign.id}>{campaign.image ? <img src={campaign.image} alt="" /> : <i />}<b>{campaign.name}</b></button>)}
            {!muted && dateKey >= todayKey && <button className="db-day-add" onClick={() => onGo('create', { scheduleDate: dateKey })}><Icon name="plus" size={13} /> {t('Add')}</button>}
          </div>
        })}</div>
      </section>
      {selected && <Modal title={selected.title || selected.name} onClose={() => setSelected(null)} footer={<><Button variant="ghost" onClick={() => setSelected(null)}>{t('Close')}</Button>{campaignOpen ? <Button icon="arrow" onClick={() => { setSelected(null); onGo('campaigns') }}>{t('View campaign')}</Button> : <Button icon="edit" onClick={() => { setSelected(null); onGo('create', selected) }}>{t('Edit post')}</Button>}</>}>
        <div className="db-calendar-popover">
          {selected.image ? <img className="db-cal-modal-shot" src={selected.image} alt="" /> : <CreativeArt palette={selected.palette} theme={selected.theme || selected.title || selected.name} compact />}
          <Badge tone={campaignOpen ? 'blue' : statusTone(displayStatus(selected))}>{campaignOpen ? t(selected.delivery) : statusLabel(displayStatus(selected))}</Badge>
          {campaignOpen ? <p>{prettyDay(selected.start)} – {selected.end ? prettyDay(selected.end) : t('ongoing')} · {money(selected.budget, currency, 0)}{t('/day')} · {selected.leads} {t('leads')}</p> : <p>{prettyDay(selected.date)} {t('at')} {selected.time}{selected.format ? ` · ${t(selected.format)}` : ''}</p>}
          {!campaignOpen && <div>{selected.platforms.map((platform) => <span key={platform}><img src={channelLogo(platform)} alt="" /> {platform}</span>)}</div>}
          {!campaignOpen && <QualityBadge quality={selected.quality} current={selected.quality_current} />}
          {!campaignOpen && <PlannedActions key={`${selected.id}-${selected.status}`} post={selected} notify={notify} onUpdated={(updated) => { posts.setData((current) => (current || []).map((item) => (item.id === updated.id ? updated : item))); setSelected(updated) }} />}
        </div>
      </Modal>}
    </div>
  )
}
