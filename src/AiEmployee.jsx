// The AI employee: what the autopilot is doing, and the queue of finished work
// waiting for the user's approval. This is the main way of operating macher.ki;
// the manual studios are the override layer.
import { useEffect, useRef, useState } from 'react'
import { formatDate, formatDateTime, getLanguage, stepLabel, t } from './i18n.js'
import {
  applyQualityFixes, approvePost, getAutopilot, getInbox, redraftVacancy, regeneratePost, relativeTime, relaunchVacancy, runAutopilot,
  setAutopilot, toPostRecord, useResource,
} from './api.js'
import { Badge, Button, ChannelLogo, ConfirmDialog, CreativeArt, Icon, LoadingState, QualityBadge, Toggle } from './dashboardUI.jsx'

const firstProblem = (quality) => {
  const issue = (quality?.issues || []).find((item) => item.severity === 'error')
  if (!issue) return ''
  const message = getLanguage() === 'de' && issue.message_de ? issue.message_de : issue.message
  return issue.original ? `${message} («${issue.original}»)` : message
}
const excerpt = (text, length = 150) => (text && text.length > length ? `${text.slice(0, length).trimEnd()}…` : text || '')

function ContentLane({ status, onToggle, onRun, busy }) {
  const content = status.content
  const running = content.state.status === 'running'
  const last = content.state.last_result
  const missing = content.platforms.filter((platform) => !content.connected.includes(platform))
  return <article className="db-ai-lane">
    <header><span className="db-ai-icon"><Icon name="content" size={19} /></span><div><b>{t('Content autopilot')}</b><small>{t('{n} posts per week · {zone} · next {days} days planned ahead', { n: content.posts_per_week, zone: content.timezone, days: content.horizon_days })}</small></div><Toggle checked={content.enabled} onChange={onToggle} label={content.enabled ? t('On') : t('Off')} /></header>
    {running
      ? <p className="db-ai-working"><i /> {t('Planning the calendar and creating posts…')}</p>
      : <dl className="db-ai-facts"><div><dt>{t('Scheduled')}</dt><dd>{content.queue.scheduled}</dd></div><div><dt>{t('Awaiting approval')}</dt><dd>{content.queue.review}</dd></div><div><dt>{t('Next post')}</dt><dd>{content.next_post ? formatDateTime(content.next_post.scheduled_at) : '—'}</dd></div></dl>}
    <p className="db-helper">{content.state.last_run_at
      ? t('Last cycle {when}: {created} new posts. Next cycle {next}.', { when: relativeTime(content.state.last_run_at), created: last?.created ?? 0, next: content.enabled && content.state.next_run_at ? formatDateTime(content.state.next_run_at) : t('paused') })
      : t('The first cycle runs as soon as setup is complete.')}</p>
    {last?.errors?.length > 0 && <p className="db-warning is-error">{last.errors.slice(0, 2).join(' · ')}</p>}
    {missing.length > 0 && <p className="db-warning">{t('Connect {channels} in Connections so approved posts can publish.', { channels: missing.join(', ') })}</p>}
    <footer><span>{t('Every post waits for your approval and is checked for quality before it goes out.')}</span><Button variant="secondary" icon="refresh" disabled={running || busy === 'run' || !content.enabled} onClick={onRun}>{running ? t('Working…') : t('Run now')}</Button></footer>
  </article>
}

function RecruitmentLane({ status, onGo }) {
  const recruitment = status.recruitment
  return <article className="db-ai-lane">
    <header><span className="db-ai-icon"><Icon name="ads" size={19} /></span><div><b>{t('Recruitment campaigns')}</b><small>{t('Every imported vacancy becomes a live Meta campaign.')}</small></div><Badge tone={recruitment.meta_connected ? 'lime' : 'orange'}>{recruitment.meta_connected ? t('Automatic') : t('Meta not connected')}</Badge></header>
    {recruitment.drafting > 0
      ? <p className="db-ai-working"><i /> {t('Building and launching {n} campaigns…', { n: recruitment.drafting })}</p>
      : <dl className="db-ai-facts"><div><dt>{t('In progress')}</dt><dd>{recruitment.drafting}</dd></div><div><dt>{t('Needs attention')}</dt><dd>{recruitment.needs_attention}</dd></div><div><dt>{t('Live in Meta')}</dt><dd>{recruitment.live}</dd></div></dl>}
    <p className="db-helper">{t('Paste a vacancy link and choose a campaign template: it is read, anonymised if it is a client’s, and prepared as a campaign for your review. You edit and launch it.')}</p>
    {!recruitment.meta_connected && <p className="db-warning">{t('Connect Meta Ads and the AI prepares a campaign for every imported vacancy, ready for your review.')}</p>}
    <footer><span>{t('Campaign, ad set, ads, creatives, lead form and budget.')}</span>{recruitment.meta_connected ? <Button variant="secondary" icon="link" onClick={() => onGo('vacancies')}>{t('Import vacancy')}</Button> : <Button variant="secondary" icon="link" onClick={() => onGo('connections')}>{t('Connect Meta')}</Button>}</footer>
  </article>
}

function PostRow({ post, onApprove, onEdit, onRegenerate, onFix, busy }) {
  const record = toPostRecord(post)
  const video = record.media?.[0]?.type?.startsWith('video')
  return <article className="db-review-row">
    <div className="db-review-thumb">{record.image ? <img src={record.image} alt="" /> : <CreativeArt compact palette={record.palette} theme={record.theme || record.title.toUpperCase()} />}{video && <i><Icon name="play" size={12} /></i>}</div>
    <div className="db-review-body">
      <span className="db-review-meta"><Badge tone="blue">{t(record.format)}</Badge>{record.scheduled_at ? formatDateTime(record.scheduled_at) : t('No slot')}{record.platforms.map((platform) => <ChannelLogo platform={platform} key={platform} />)}</span>
      <b>{record.title}</b>
      <QualityBadge quality={record.quality} current={record.quality_current} />
      <p>{post.regenerating ? t('Writing a fresh version…') : excerpt(record.caption)}</p>
      {record.quality && !record.quality.ok && <small className="db-warning is-error">{firstProblem(record.quality)}</small>}
      {record.error && <small className="db-warning is-error">{t(record.error)}</small>}
    </div>
    <div className="db-review-actions">
      {record.quality && !record.quality.ok && Object.keys(record.quality.fixed || {}).length > 0 && <Button variant="soft" icon="spark" disabled={Boolean(busy) || post.regenerating} onClick={onFix}>{busy === 'fix' ? t('Applying…') : t('Apply corrections')}</Button>}
      <Button icon="check" disabled={Boolean(busy) || post.regenerating || (record.quality && !record.quality.ok)} onClick={onApprove}>{busy === 'approve' ? t('Approving…') : t('Approve')}</Button>
      <Button variant="ghost" icon="edit" disabled={post.regenerating} onClick={onEdit}>{t('Edit')}</Button>
      <Button variant="ghost" icon="refresh" disabled={Boolean(busy) || post.regenerating} onClick={onRegenerate}>{post.regenerating ? t('Regenerating…') : t('Regenerate')}</Button>
    </div>
  </article>
}

function CampaignRow({ vacancy, onRetry, onRelaunch, busy }) {
  const draft = vacancy.draft || {}
  const drafting = vacancy.status === 'drafting'
  const relaunch = vacancy.launch_failed || vacancy.status === 'in review'
  return <article className="db-review-row campaign">
    <div className="db-review-thumb"><span className="db-ai-icon"><Icon name="ads" size={20} /></span></div>
    <div className="db-review-body">
      <span className="db-review-meta"><Badge tone={drafting ? 'blue' : 'orange'}>{drafting ? t('Building & launching') : t('Needs attention')}</Badge>{vacancy.location}</span>
      <b>{vacancy.title}</b>
      <p>{drafting ? t('The AI is building the campaign · {step}', { step: draft.step_label ? stepLabel(draft.step_label) : t('Starting') }) : draft.error || t('The campaign is generated and ready to launch.')}</p>
      {!drafting && vacancy.launch_retry_at && <small className="db-helper">{t(vacancy.launch_needs_person ? 'Only this step needs you; the AI launches by itself once it is done (next check {when}).' : 'The AI is still fixing what Meta refused — next try {when}.', { when: formatDateTime(vacancy.launch_retry_at) })}</small>}
      {drafting && <div className="db-progress"><i style={{ width: `${draft.percent || 8}%` }} /></div>}
    </div>
    <div className="db-review-actions">
      {!drafting && relaunch && <Button icon="edit" disabled={busy} onClick={onRelaunch}>{busy ? t('Opening…') : t('Review & launch')}</Button>}
      {!drafting && !relaunch && <Button variant="secondary" icon="refresh" disabled={busy} onClick={onRetry}>{busy ? t('Starting…') : t('Try again')}</Button>}
    </div>
  </article>
}

export function AiEmployee({ onGo, notify }) {
  const autopilot = useResource(getAutopilot)
  const inbox = useResource(getInbox)
  const [busy, setBusy] = useState('')
  const { reload: reloadStatus } = autopilot
  const { reload: reloadInbox } = inbox
  const running = autopilot.data?.content?.state?.status === 'running'
  const working = running || (inbox.data?.campaigns || []).some((item) => item.status === 'drafting') || (inbox.data?.posts || []).some((item) => item.regenerating)
  const wasWorking = useRef(false)

  // While the AI works, follow along; refresh once more when it finishes.
  useEffect(() => {
    if (!working) {
      if (wasWorking.current) { wasWorking.current = false; reloadInbox(); reloadStatus() }
      return undefined
    }
    wasWorking.current = true
    const timer = window.setInterval(() => { reloadStatus(); reloadInbox() }, 4000)
    return () => window.clearInterval(timer)
  }, [working, reloadStatus, reloadInbox])

  const act = async (key, work, message) => {
    setBusy(key)
    try {
      const result = await work()
      if (message) notify(typeof message === 'function' ? message(result) : message)
      return result
    } catch (failure) {
      notify(failure.message, 'error')
      return undefined
    } finally {
      setBusy('')
    }
  }
  const toggle = (enabled) => act('toggle', async () => autopilot.setData(await setAutopilot(enabled)), enabled ? t('Content autopilot is on. The first cycle is running.') : t('Content autopilot paused.'))
  const run = () => act('run', async () => autopilot.setData(await runAutopilot()), t('The AI is planning and creating your next posts.'))
  const [confirmPost, setConfirmPost] = useState(null)
  const replacePost = (updated) => inbox.setData((current) => ({ ...current, posts: current.posts.map((item) => (item.id === updated.id ? updated : item)) }))
  // Approval is explicit, one post at a time, after the quality check: a refused approval shows why on the row.
  const approve = async (post) => {
    setBusy(`approve-${post.id}`)
    try {
      await approvePost(post.id)
      inbox.setData((current) => ({ ...current, posts: current.posts.filter((item) => item.id !== post.id) }))
      reloadStatus()
      notify(t('Approved. It publishes at its scheduled time.'))
    } catch (failure) {
      if (failure.status === 422 && failure.detail?.post) replacePost(failure.detail.post)
      notify(failure.message, 'error')
    } finally {
      setBusy(''); setConfirmPost(null)
    }
  }
  const fix = (post) => act(`fix-${post.id}`, async () => replacePost(await applyQualityFixes(post.id)), t('Corrections applied and checked again.'))
  const regenerate = (post) => act(`regen-${post.id}`, async () => {
    const updated = await regeneratePost(post.id)
    inbox.setData((current) => ({ ...current, posts: current.posts.map((item) => (item.id === post.id ? updated : item)) }))
  })
  const retry = (vacancy) => act(`draft-${vacancy.id}`, async () => { await redraftVacancy(vacancy.id); await Promise.all([reloadInbox(), reloadStatus()]) }, t('The AI is building the campaign again.'))
  // MA-09: a prepared campaign opens in the review screen; it is launched from there.
  const relaunch = (vacancy) => act(`draft-${vacancy.id}`, async () => { const updated = await relaunchVacancy(vacancy.id); const jobId = updated.automation?.job_id || vacancy.draft?.job_id; if (jobId) onGo('adstudio', { jobId, vacancyId: vacancy.id }); else await Promise.all([reloadInbox(), reloadStatus()]) }, null)

  if (!autopilot.data || !inbox.data) return <LoadingState label={t('Checking what the AI has prepared…')} />
  const { posts, campaigns, failed_posts: failed } = inbox.data
  const waiting = posts.length + campaigns.filter((item) => item.status !== 'drafting').length + failed.length

  return <>
    <section className="db-card db-ai-employee">
      <header><div><span className="db-eyebrow"><Icon name="spark" size={14} /> {t('Your AI employee')}</span><h2>{t('Set up once. The work runs in the background.')}</h2><p>{t('macher.ki plans the calendar, creates and schedules posts, and turns every imported vacancy into a live Meta campaign. You approve posts and handle exceptions.')}</p></div></header>
      <div className="db-ai-lanes"><ContentLane status={autopilot.data} onToggle={toggle} onRun={run} busy={busy} /><RecruitmentLane status={autopilot.data} onGo={onGo} /></div>
    </section>
    <section className="db-card db-review-queue">
      <header><div><span className="db-eyebrow">{t('Review queue')}</span><h2>{t('Needs your approval')}</h2></div><div>{waiting > 0 && <Badge tone="blue">{t('{n} waiting', { n: waiting })}</Badge>}</div></header>
      {campaigns.map((vacancy) => <CampaignRow key={vacancy.id} vacancy={vacancy} onRetry={() => retry(vacancy)} onRelaunch={() => relaunch(vacancy)} busy={busy === `draft-${vacancy.id}`} />)}
      {posts.map((post) => <PostRow key={post.id} post={post} busy={busy === `approve-${post.id}` ? 'approve' : busy === `regen-${post.id}` ? 'regen' : busy === `fix-${post.id}` ? 'fix' : ''} onApprove={() => setConfirmPost(post)} onFix={() => fix(post)} onEdit={() => onGo('create', toPostRecord(post))} onRegenerate={() => regenerate(post)} />)}
      {failed.map((post) => <article className="db-review-row" key={post.id}><div className="db-review-thumb">{post.image ? <img src={post.image} alt="" /> : <CreativeArt compact palette={post.palette} theme={post.theme || post.title} />}</div><div className="db-review-body"><span className="db-review-meta"><Badge tone="red">{t('Publishing failed')}</Badge>{formatDate(post.updated_at)}</span><b>{post.title}</b><small className="db-warning">{t(post.error)}</small></div><div className="db-review-actions"><Button variant="secondary" icon="edit" onClick={() => onGo('create', toPostRecord(post))}>{t('Fix & publish')}</Button></div></article>)}
      {confirmPost && <ConfirmDialog title={t('Approve this post?')} body={t('It is checked once more and then published automatically on {when} to {channels}.', { when: confirmPost.scheduled_at ? formatDateTime(confirmPost.scheduled_at) : t('its slot'), channels: (confirmPost.platforms || []).join(', ') })} requireTick={t('I have checked the text and images and release this post.')} confirmLabel={t('Approve')} busy={busy === `approve-${confirmPost.id}`} onConfirm={() => approve(confirmPost)} onClose={() => setConfirmPost(null)} />}
      {!campaigns.length && !posts.length && !failed.length && <p className="db-helper db-review-empty"><Icon name="check" size={15} /> {t('All caught up. New posts for approval and campaigns that need you appear here.')}</p>}
    </section>
  </>
}
