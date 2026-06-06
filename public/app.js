/* ── OpenCall AI Scheduling Agent — by fonio.ai ─────────────── */

const API = '';
let state = {
  jobs: [], activeJobId: null, slots: [], waitlist: [],
  metrics: null, pollTimer: null, pipelineStep: 0,
};

// ── Nav routing ────────────────────────────────────────────────
document.querySelectorAll('.nav-item').forEach(el => {
  el.addEventListener('click', e => {
    e.preventDefault();
    const view = el.dataset.view;
    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    el.classList.add('active');
    document.getElementById('view-' + view)?.classList.add('active');
    loadView(view);
  });
});
function loadView(v) {
  if (v === 'cockpit')  loadCockpit();
  if (v === 'slots')    loadSlots();
  if (v === 'waitlist') loadWaitlist();
  if (v === 'patients') loadPatients();
  if (v === 'tools')    loadTools();
  if (v === 'agent')    loadAgentStudio();
  if (v === 'history')  loadHistory();
  if (v === 'setup')    loadSetup();
}

// ── Init ────────────────────────────────────────────────────────
async function init() {
  await checkHealth();
  await loadCockpit();
  startPolling();
}

async function checkHealth() {
  try {
    const d = await fetch(API + '/health').then(r => r.json());
    const dot = document.getElementById('statusDot');
    const txt = document.getElementById('statusText');
    if (d.ok) {
      dot.className = 'status-dot ' + (d.callConfigured ? 'ok' : 'warn');
      txt.textContent = d.demoMode ? 'Demo mode' : (d.callConfigured ? 'Live calls' : 'No call config');
    } else {
      dot.className = 'status-dot error';
      txt.textContent = 'Offline';
    }

    // Update practice name in cockpit header + sidebar brand
    if (d.practice?.name) {
      const sub = document.getElementById('practiceSubtitle');
      if (sub) sub.textContent = d.practice.name;
      const brandSub = document.getElementById('brandSub');
      if (brandSub) brandSub.textContent = d.practice.specialty || 'AI Scheduling Agent';
    }

    // Update sidebar integration dots
    setCtxDot('ctxDotFonio',    d.fonioConnected,    'fonio inbound');
    setCtxDot('ctxDotOutbound', !!d.fonioFromNumber,  'Outbound calls');
    setCtxDot('ctxDotOpenAI',   d.openaiConfigured,  'AI enhance');

    // Localhost webhook warning
    if (d.isLocalhost && !d.demoMode) {
      const existing = document.getElementById('localhostWarn');
      if (!existing) {
        const warn = document.createElement('div');
        warn.id = 'localhostWarn';
        warn.style.cssText = 'background:rgba(245,158,11,.12);border:1px solid rgba(245,158,11,.3);border-radius:8px;padding:8px 12px;font-size:0.76rem;color:#b45309;margin:12px 0 0;line-height:1.5';
        warn.innerHTML = '⚠ Running on localhost — fonio webhooks won\'t reach this server. Use <strong>ngrok</strong> or deploy to expose a public URL.';
        document.getElementById('statusText')?.parentElement?.appendChild(warn);
      }
    }
  } catch {
    document.getElementById('statusDot').className = 'status-dot error';
    document.getElementById('statusText').textContent = 'Offline';
  }
}

function setCtxDot(id, active, label) {
  const el = document.getElementById(id);
  if (!el) return;
  el.className = 'ctx-dot ' + (active ? 'ctx-green' : 'ctx-amber');
  const span = el.nextElementSibling;
  if (span) span.textContent = label;
}

// ── Polling ─────────────────────────────────────────────────────
function startPolling() {
  clearInterval(state.pollTimer);
  state.pollTimer = setInterval(async () => {
    if (state.activeJobId) await loadCockpit();
  }, 3000);
}

// ── Pipeline strip management ───────────────────────────────────
function setPipelineStep(n, status = 'active') {
  // status: 'active' | 'done' | ''
  for (let i = 1; i <= 6; i++) {
    const el = document.getElementById('pf-' + i);
    if (!el) continue;
    if (i < n) el.className = 'pf-step done';
    else if (i === n) el.className = 'pf-step ' + status;
    else el.className = 'pf-step';
  }
  state.pipelineStep = n;
}
function resetPipeline() {
  for (let i = 1; i <= 6; i++) {
    const el = document.getElementById('pf-' + i);
    if (el) el.className = 'pf-step';
  }
  state.pipelineStep = 0;
}
function syncPipelineFromJob(job) {
  if (!job) { resetPipeline(); return; }
  const s = job.status;
  if (s === 'pending') { setPipelineStep(4, 'done'); setPipelineStep(5, 'active'); return; }
  if (s === 'calling') { setPipelineStep(5, 'active'); return; }
  if (s === 'booked')  { setPipelineStep(6, 'done'); return; }
  if (s === 'escalated' || s === 'failed') { setPipelineStep(5, 'done'); return; }
}

// ── Cockpit ─────────────────────────────────────────────────────
async function loadCockpit() {
  const [jobsRes, metricsRes] = await Promise.all([
    fetch(API + '/api/recovery-jobs').then(r => r.json()).catch(() => ({ jobs: [] })),
    fetch(API + '/api/metrics').then(r => r.json()).catch(() => null),
  ]);
  state.jobs    = jobsRes.jobs || [];
  state.metrics = metricsRes;
  renderMetrics(metricsRes);
  renderJobsTable(state.jobs);

  const active = state.jobs.find(j => j.status === 'calling' || j.status === 'pending');
  const show   = active || state.jobs[0] || null;
  if (show) {
    state.activeJobId = show.id;
    renderActiveJob(show);
    syncPipelineFromJob(show);
  } else {
    state.activeJobId = null;
    showJobIdle();
  }
}

function renderMetrics(m) {
  if (!m) return;
  const t = m.today, w = m.week, a = m.all_time;
  document.getElementById('mRefillToday').textContent = t.refill_rate + '%';
  document.getElementById('mSlotsToday').textContent  = t.slots_recovered + ' / ' + t.slots_cancelled + ' slots';
  document.getElementById('mRevenueWeek').textContent = '€' + w.revenue_recovered_euros.toFixed(0);
  document.getElementById('mWeekSlots').textContent   = w.slots_recovered + ' recovered';
  document.getElementById('mAvgAttempts').textContent = w.avg_attempts_per_recovery || '—';
  document.getElementById('mAllTime').textContent     = '€' + a.revenue_recovered_euros.toFixed(0);
  document.getElementById('mAllTimeSlots').textContent = a.slots_recovered + ' slots total';
}

function renderActiveJob(job) {
  const isActive = job.status === 'calling' || job.status === 'pending';
  const banner   = document.getElementById('activeJobBanner');
  if (isActive) {
    banner.style.display = 'flex';
    const slot = job.slot;
    if (slot) document.getElementById('bannerSlotInfo').textContent =
      slot.appointment_type_name + ' · ' + fmtDT(slot.starts_at);
    document.getElementById('bannerStatus').textContent = job.status;
  } else {
    banner.style.display = 'none';
  }

  document.getElementById('jobEmpty').style.display  = 'none';
  document.getElementById('jobDetail').style.display = 'block';

  if (job.slot) {
    const s = job.slot;
    document.getElementById('slotType').textContent = s.appointment_type_name;
    document.getElementById('slotStatusBadge').textContent  = s.status;
    document.getElementById('slotStatusBadge').className    = 'slot-status-badge ' + s.status;
    document.getElementById('slotDateTime').textContent     = fmtDT(s.starts_at) + ' (' + s.appointment_type_duration + ' min)';
    document.getElementById('slotProvider').textContent     = s.provider_name + (s.provider_specialty ? ' — ' + s.provider_specialty : '');
    document.getElementById('slotRevenue').textContent      = '€' + s.appointment_type_revenue;
  }

  const badge = document.getElementById('jobBadge');
  badge.textContent = job.status;
  badge.className   = 'badge ' + job.status;
  document.getElementById('jobStatus').textContent       = job.status;
  document.getElementById('jobAttempts').textContent     = job.attempts + ' / ' + job.max_attempts;
  document.getElementById('jobCandidateIdx').textContent = (job.current_candidate_index + 1) + ' of ' + (job.parsed_candidates?.length || 0);

  const escalRow = document.getElementById('jobEscalatedRow');
  const bookedRow = document.getElementById('jobBookedRow');
  if (job.status === 'escalated') {
    escalRow.style.display = 'flex';
    document.getElementById('jobEscalatedReason').textContent = job.escalated_reason || '—';
  } else { escalRow.style.display = 'none'; }

  if (job.status === 'booked' && job.booked_by_patient_id) {
    bookedRow.style.display = 'flex';
    const c = job.parsed_candidates?.find(x => x.patient_id === job.booked_by_patient_id);
    document.getElementById('jobBookedBy').textContent = c ? c.patient_name : job.booked_by_patient_id;
  } else { bookedRow.style.display = 'none'; }

  document.getElementById('demoControls').style.display = isActive ? 'block' : 'none';
  renderCandidates(job);
  if (job.current_attempt)                                  renderCurrentCall(job.current_attempt, job);
  else if (job.all_attempts && job.all_attempts.length > 0) renderCurrentCall(job.all_attempts[0], job);
  else                                                      showCallIdle();
}

function showJobIdle() {
  document.getElementById('activeJobBanner').style.display = 'none';
  document.getElementById('jobEmpty').style.display  = 'flex';
  document.getElementById('jobDetail').style.display = 'none';
  document.getElementById('jobBadge').textContent = 'idle';
  document.getElementById('jobBadge').className   = 'badge';
  showCandidatesIdle();
  showCallIdle();
  resetPipeline();
}

// ── Candidate rendering with score stacks + breakdown ──────────
function renderCandidates(job) {
  const candidates = job.parsed_candidates || [];
  const el    = document.getElementById('candidateList');
  const empty = document.getElementById('candidatesEmpty');
  const badge = document.getElementById('candidateBadge');
  const legend = document.getElementById('scoreLegend');

  if (!candidates.length) {
    el.style.display = 'none'; empty.style.display = 'flex'; badge.textContent = '0'; legend.style.display = 'none'; return;
  }
  el.style.display = 'flex'; empty.style.display = 'none';
  badge.textContent = candidates.length; legend.style.display = 'flex';

  el.innerHTML = candidates.map((c, i) => {
    const isCurrent = i === job.current_candidate_index && (job.status === 'calling' || job.status === 'pending');
    const isBooked  = job.status === 'booked' && job.booked_by_patient_id === c.patient_id;
    let itemCls = 'candidate-item' + (isCurrent ? ' current' : '') + (isBooked ? ' booked' : '');
    let rankCls = 'cand-rank' + (isCurrent ? ' current' : '') + (isBooked ? ' booked' : '');

    const bd = c.score_breakdown || {};
    const total = Math.max(c.score, 1);

    // Stacked bar segments
    const segs = buildStackSegs(bd, total);
    const stackHtml = `<div class="score-stack">${segs}</div>`;

    // Expanded breakdown for current candidate
    const breakdownHtml = (isCurrent || isBooked) ? `
      <div class="cand-breakdown">
        ${sbRow('Treatment', bd.treatment_match, 40, 'treatment')}
        ${sbRow('Time', bd.time_match, 25, 'time')}
        ${sbRow('Day', bd.day_match, 15, 'day')}
        ${sbRow('Urgency', bd.urgency, 10, 'urgency')}
        ${sbRow('Wait', bd.wait_time, 10, 'wait')}
      </div>` : '';

    const lang = c.language || 'en';
    const flag = lang === 'de' ? '🇦🇹' : '🇬🇧';

    return `<div class="${itemCls}">
      <div class="cand-main">
        <div class="${rankCls}">${isBooked ? '✓' : i + 1}</div>
        <div class="cand-info">
          <div class="cand-name">${esc(c.patient_name)}</div>
          <div class="cand-meta">${flag} ${fmtType(c.appointment_type_id)}</div>
        </div>
        <div class="cand-score-wrap">
          <div class="cand-score-num">${c.score}</div>
          <div class="cand-score-label">/ 100</div>
          ${stackHtml}
        </div>
      </div>
      ${breakdownHtml}
    </div>`;
  }).join('');
}

function buildStackSegs(bd, total) {
  const parts = [
    ['ss-treatment', bd.treatment_match || 0],
    ['ss-time',      bd.time_match || 0],
    ['ss-day',       bd.day_match || 0],
    ['ss-urgency',   bd.urgency || 0],
    ['ss-wait',      bd.wait_time || 0],
  ];
  return parts.filter(([, v]) => v > 0).map(([cls, v]) => {
    return `<div class="ss-seg ${cls}" style="flex:${v}"></div>`;
  }).join('');
}

function sbRow(label, val, max, cls) {
  const pct = Math.round(((val || 0) / max) * 100);
  return `<div class="sb-row">
    <span class="sb-lbl">${label}</span>
    <div class="sb-bar"><div class="sb-fill ${cls}" style="width:${pct}%"></div></div>
    <span class="sb-val">${val || 0}/${max}</span>
  </div>`;
}

function showCandidatesIdle() {
  document.getElementById('candidateList').style.display  = 'none';
  document.getElementById('candidatesEmpty').style.display = 'flex';
  document.getElementById('candidateBadge').textContent   = '0';
  document.getElementById('scoreLegend').style.display    = 'none';
}

// ── Call panel ──────────────────────────────────────────────────
function renderCurrentCall(attempt, job) {
  document.getElementById('callEmpty').style.display  = 'none';
  document.getElementById('callDetail').style.display = 'block';
  const isLive = attempt.status === 'initiated';
  const ind    = document.getElementById('callIndicator');
  const lbl    = document.getElementById('callIndicatorLabel');
  ind.className = 'call-indicator' + (isLive ? ' live' : '');
  lbl.textContent = isLive ? 'Live' : '';

  const candidate = job.parsed_candidates?.find(c => c.patient_id === attempt.patient_id);
  document.getElementById('callPatient').textContent   = candidate?.patient_name || '—';
  document.getElementById('callPhone').textContent     = candidate?.patient_phone || '—';
  document.getElementById('callStatusLine').textContent =
    'Status: ' + attempt.status +
    (attempt.initiated_at ? ' · ' + fmtDT(attempt.initiated_at) : '') +
    (attempt.duration_secs ? ' · ' + attempt.duration_secs + 's' : '');

  const tb = document.getElementById('transcriptBox');
  let transcript = [];
  if (attempt.transcript) { try { transcript = JSON.parse(attempt.transcript); } catch {} }
  if (Array.isArray(transcript) && transcript.length > 0) {
    tb.innerHTML = transcript.map(t => `<div class="t-turn">
      <span class="t-role ${t.role}">${t.role === 'agent' ? 'fonio' : 'patient'}</span>
      <span class="t-msg">${esc(t.message || '')}</span>
    </div>`).join('');
    tb.scrollTop = tb.scrollHeight;
  } else {
    tb.innerHTML = '<div style="color:var(--muted);font-size:12px;padding:12px 0;text-align:center">' +
      (isLive ? 'Call in progress via fonio…' : 'No transcript available') + '</div>';
  }

  const oc = document.getElementById('callOutcomeCard');
  if (attempt.outcome) {
    oc.style.display = 'block';
    const ov = document.getElementById('outcomeValue');
    ov.textContent = fmtOutcome(attempt.outcome);
    ov.className   = 'outcome-value ' + attempt.outcome;
    document.getElementById('outcomeSummary').textContent = attempt.summary || '';
  } else { oc.style.display = 'none'; }
}

function showCallIdle() {
  document.getElementById('callEmpty').style.display  = 'flex';
  document.getElementById('callDetail').style.display = 'none';
  document.getElementById('callIndicator').className  = 'call-indicator';
  document.getElementById('callIndicatorLabel').textContent = '';
}

// ── Jobs history table ──────────────────────────────────────────
function renderJobsTable(jobs) {
  const tbody = document.getElementById('jobsTableBody');
  if (!jobs.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="table-empty">No recovery jobs yet — click <strong>Trigger via fonio</strong> to start the demo.</td></tr>';
    return;
  }
  tbody.innerHTML = jobs.map(j => {
    const s = j.slot;
    const c = j.parsed_candidates?.find(x => x.patient_id === j.booked_by_patient_id);
    return `<tr>
      <td><span class="mono" style="font-size:11px;color:var(--muted)">${j.slot_id.slice(0,8)}</span></td>
      <td>${s ? fmtDT(s.starts_at) : '—'}</td>
      <td>${s ? esc(s.appointment_type_name) : '—'}</td>
      <td><span class="pill ${j.status}">${j.status}</span></td>
      <td>${j.attempts} / ${j.max_attempts}</td>
      <td>${c ? esc(c.patient_name) : (j.status === 'booked' ? '—' : '—')}</td>
      <td>${s && j.status === 'booked' ? '<strong class="green">€' + s.appointment_type_revenue + '</strong>' : '—'}</td>
    </tr>`;
  }).join('');
}

// ── Slots view ──────────────────────────────────────────────────
async function loadSlots() {
  const { slots } = await fetch(API + '/api/slots').then(r => r.json()).catch(() => ({ slots: [] }));
  state.slots = slots;
  const tbody = document.getElementById('slotsTableBody');
  if (!slots.length) { tbody.innerHTML = '<tr><td colspan="8" class="table-empty">No slots</td></tr>'; return; }
  tbody.innerHTML = slots.map(s => `<tr>
    <td><span class="mono" style="font-size:11px;color:var(--muted)">${s.id}</span></td>
    <td>${fmtDT(s.starts_at)}</td>
    <td>${esc(s.provider_name)}</td>
    <td>${esc(s.appointment_type_name)}</td>
    <td>${s.appointment_type_duration} min</td>
    <td><span class="pill ${s.status}">${s.status}</span></td>
    <td>€${s.appointment_type_revenue}</td>
    <td>${s.status === 'booked'
      ? `<button class="btn btn-fonio btn-xs" onclick="cancelSlot('${s.id}')">🔔 Cancel &amp; Recover</button>`
      : '—'}</td>
  </tr>`).join('');
}

async function cancelSlot(slotId) {
  if (!confirm('Simulate a cancellation for this slot and start recovery?')) return;
  try {
    const r = await fetch(API + '/api/demo/simulate-cancellation', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ slot_id: slotId, reason: 'Patient cancelled' })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Failed');
    toast('Recovery job started: ' + d.job_id.slice(0,8), 'success');
    document.querySelector('[data-view="cockpit"]').click();
  } catch (e) { toast(e.message, 'error'); }
}

// ── Waitlist view (full management) ────────────────────────────
let waitlistFilter = 'waiting';

document.getElementById('waitlistFilter')?.addEventListener('click', e => {
  const btn = e.target.closest('.tab-btn');
  if (!btn) return;
  document.querySelectorAll('#waitlistFilter .tab-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  waitlistFilter = btn.dataset.filter;
  loadWaitlist();
});

document.getElementById('btnAddWaitlist')?.addEventListener('click', () => openWaitlistModal());

async function loadWaitlist() {
  const url = waitlistFilter === 'all' ? '/api/waitlist/all' : '/api/waitlist';
  const { waitlist } = await fetch(API + url).then(r => r.json()).catch(() => ({ waitlist: [] }));
  state.waitlist = waitlist;
  const tbody = document.getElementById('waitlistTableBody');
  const cols = 10;
  if (!waitlist.length) { tbody.innerHTML = `<tr><td colspan="${cols}" class="table-empty">Waitlist is empty</td></tr>`; return; }
  tbody.innerHTML = waitlist.map((w, i) => {
    const urgCls = `urg-${w.urgency}`;
    const urgLabel = w.urgency <= 2 ? 'Critical' : w.urgency <= 4 ? 'High' : w.urgency <= 6 ? 'Normal' : w.urgency <= 8 ? 'Low' : 'Flexible';
    return `<tr>
      <td style="color:var(--muted);font-size:12px;width:28px">${i+1}</td>
      <td><strong>${esc(w.patient_name)}</strong><br><span class="mono" style="font-size:11px;color:var(--muted)">${esc(w.patient_phone)}</span></td>
      <td>${esc(w.appointment_type_name)}</td>
      <td>
        <span class="urgency-badge ${urgCls}">${w.urgency} · ${urgLabel}</span>
      </td>
      <td class="mono" style="font-size:12px">${w.preferred_time_from || '—'}–${w.preferred_time_to || '—'}</td>
      <td>${fmtAgo(w.added_at)}</td>
      <td>${w.patient_language === 'de' ? '🇦🇹' : '🇬🇧'}</td>
      <td><span class="${w.outbound_consent ? 'consent-yes' : 'consent-no'}">${w.outbound_consent ? '✓' : '✗'}</span></td>
      <td><span class="status-badge status-${w.status}">${w.status}</span></td>
      <td style="white-space:nowrap">
        <button class="btn-icon" onclick="editWaitlistUrgency('${w.id}', ${w.urgency})" title="Change urgency">✏</button>
        <button class="btn-icon danger" onclick="removeFromWaitlist('${w.id}', '${esc(w.patient_name)}')" title="Remove">✕</button>
      </td>
    </tr>`;
  }).join('');
}

async function editWaitlistUrgency(id, current) {
  const val = prompt(`Set urgency for this entry (1=Critical, 10=Flexible).\nCurrent: ${current}`, current);
  if (val === null) return;
  const n = parseInt(val, 10);
  if (isNaN(n) || n < 1 || n > 10) { toast('Urgency must be 1–10', 'error'); return; }
  try {
    const r = await fetch(API + `/api/waitlist/${id}`, {
      method: 'PATCH', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ urgency: n })
    });
    if (!r.ok) throw new Error((await r.json()).error || 'Failed');
    toast('Urgency updated', 'success');
    loadWaitlist();
  } catch (e) { toast(e.message, 'error'); }
}

async function removeFromWaitlist(id, name) {
  if (!confirm(`Remove ${name} from the waitlist?`)) return;
  try {
    const r = await fetch(API + `/api/waitlist/${id}`, { method: 'DELETE' });
    if (!r.ok) throw new Error((await r.json()).error || 'Failed');
    toast(`${name} removed from waitlist`, 'success');
    loadWaitlist();
  } catch (e) { toast(e.message, 'error'); }
}

async function openWaitlistModal() {
  // Populate patient dropdown
  const { patients } = await fetch(API + '/api/patients').then(r => r.json()).catch(() => ({ patients: [] }));
  const pracResp = await fetch(API + '/api/practice').then(r => r.json()).catch(() => ({}));
  const appointment_types = pracResp.appointmentTypes || [];
  const ps = document.getElementById('wPatient');
  const ts = document.getElementById('wTreatment');
  ps.innerHTML = patients.map(p => `<option value="${p.id}">${esc(p.name)} (${esc(p.phone)})</option>`).join('');
  ts.innerHTML = appointment_types.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('');
  document.getElementById('wUrgency').value = 5;
  document.getElementById('urgencyLabel').textContent = 5;
  document.getElementById('urgencyDesc').textContent = 'Normal';
  document.getElementById('wNotes').value = '';
  openModal('modalWaitlist');
}

document.getElementById('formWaitlist')?.addEventListener('submit', async e => {
  e.preventDefault();
  const body = {
    patient_id: document.getElementById('wPatient').value,
    appointment_type_id: document.getElementById('wTreatment').value,
    urgency: parseInt(document.getElementById('wUrgency').value, 10),
    notes: document.getElementById('wNotes').value || null,
  };
  try {
    const r = await fetch(API + '/api/waitlist', {
      method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body)
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Failed');
    toast('Added to waitlist', 'success');
    closeModal('modalWaitlist');
    loadWaitlist();
  } catch (e) { toast(e.message, 'error'); }
});

function updateUrgencyLabel(val) {
  document.getElementById('urgencyLabel').textContent = val;
  const desc = val <= 2 ? 'Critical' : val <= 4 ? 'High' : val <= 6 ? 'Normal' : val <= 8 ? 'Low' : 'Flexible';
  document.getElementById('urgencyDesc').textContent = desc;
}

// ── Patients view ───────────────────────────────────────────────
document.getElementById('btnAddPatient')?.addEventListener('click', () => openPatientModal());

async function loadPatients() {
  const { patients } = await fetch(API + '/api/patients').then(r => r.json()).catch(() => ({ patients: [] }));
  const tbody = document.getElementById('patientsTableBody');
  if (!patients.length) { tbody.innerHTML = '<tr><td colspan="7" class="table-empty">No patients registered</td></tr>'; return; }
  tbody.innerHTML = patients.map(p => `<tr>
    <td><strong>${esc(p.name)}</strong></td>
    <td class="mono" style="font-size:12.5px">${esc(p.phone)}</td>
    <td style="font-size:12.5px;color:var(--muted)">${esc(p.email || '—')}</td>
    <td>${p.language === 'de' ? '🇦🇹 DE' : '🇬🇧 EN'}</td>
    <td class="mono" style="font-size:12px">${p.preferred_time_from || '—'}–${p.preferred_time_to || '—'}</td>
    <td><span class="${p.outbound_consent ? 'consent-yes' : 'consent-no'}">${p.outbound_consent ? '✓ Yes' : '✗ No'}</span></td>
    <td style="white-space:nowrap">
      <button class="btn-icon" onclick="openPatientModal(${JSON.stringify(p).replace(/"/g,'&quot;')})">✏ Edit</button>
      <button class="btn-icon" onclick="addPatientToWaitlist('${p.id}', '${esc(p.name)}')" title="Add to waitlist">+ Waitlist</button>
    </td>
  </tr>`).join('');
}

function openPatientModal(p) {
  document.getElementById('modalPatientTitle').textContent = p ? 'Edit Patient' : 'Add Patient';
  document.getElementById('pId').value      = p?.id || '';
  document.getElementById('pName').value    = p?.name || '';
  document.getElementById('pPhone').value   = p?.phone || '';
  document.getElementById('pEmail').value   = p?.email || '';
  document.getElementById('pLanguage').value= p?.language || 'de';
  document.getElementById('pConsent').value = String(p?.outbound_consent ?? 1);
  document.getElementById('pTimeFrom').value= p?.preferred_time_from || '08:00';
  document.getElementById('pTimeTo').value  = p?.preferred_time_to   || '18:00';
  document.getElementById('btnSavePatient').textContent = p ? 'Save Changes' : 'Save Patient';
  openModal('modalPatient');
}

document.getElementById('formPatient')?.addEventListener('submit', async e => {
  e.preventDefault();
  const id = document.getElementById('pId').value;
  const body = {
    name:                document.getElementById('pName').value,
    phone:               document.getElementById('pPhone').value,
    email:               document.getElementById('pEmail').value || null,
    language:            document.getElementById('pLanguage').value,
    outbound_consent:    parseInt(document.getElementById('pConsent').value, 10),
    preferred_time_from: document.getElementById('pTimeFrom').value,
    preferred_time_to:   document.getElementById('pTimeTo').value,
  };
  try {
    const url = id ? `/api/patients/${id}` : '/api/patients';
    const method = id ? 'PATCH' : 'POST';
    const r = await fetch(API + url, { method, headers: {'Content-Type':'application/json'}, body: JSON.stringify(body) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Failed');
    toast(id ? 'Patient updated' : 'Patient added', 'success');
    closeModal('modalPatient');
    loadPatients();
  } catch (e) { toast(e.message, 'error'); }
});

async function addPatientToWaitlist(patientId, name) {
  // Pre-fill patient in waitlist modal
  const pracResp2 = await fetch(API + '/api/practice').then(r => r.json()).catch(() => ({}));
  const appointment_types = pracResp2.appointmentTypes || [];
  const ts = document.getElementById('wTreatment');
  ts.innerHTML = appointment_types.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('');
  const ps = document.getElementById('wPatient');
  // Just show the one patient
  const { patients } = await fetch(API + '/api/patients').then(r => r.json()).catch(() => ({ patients: [] }));
  ps.innerHTML = patients.map(p => `<option value="${p.id}"${p.id===patientId?' selected':''}>${esc(p.name)} (${esc(p.phone)})</option>`).join('');
  document.getElementById('wUrgency').value = 5;
  document.getElementById('urgencyLabel').textContent = 5;
  document.getElementById('urgencyDesc').textContent = 'Normal';
  document.getElementById('wNotes').value = '';
  openModal('modalWaitlist');
}

// ── fonio Tools view ────────────────────────────────────────────
async function loadTools() {
  // Show the base URL dynamically
  const baseEl = document.getElementById('toolsBaseUrl');
  if (baseEl) baseEl.textContent = window.location.origin;
}

// ── Agent Studio ─────────────────────────────────────────────────
const TOOL_DEFS = [
  { name: 'lookup_patient',    method: 'GET',  path: '/api/tools/patient?phone={E164}', desc: 'Identify a caller by phone number when a call starts.' },
  { name: 'register_patient',  method: 'POST', path: '/api/tools/patient',              desc: 'Register a new patient during the call.' },
  { name: 'add_to_waitlist',   method: 'POST', path: '/api/tools/waitlist',             desc: 'Add caller to the waitlist for a specific treatment.' },
  { name: 'available_slots',   method: 'GET',  path: '/api/tools/slots?type={name}',   desc: 'Return open slots, optionally filtered by treatment type.' },
  { name: 'cancel_appointment',method: 'POST', path: '/api/tools/cancel',              desc: 'Cancel a booked slot and trigger OpenCall recovery.' },
];

let agentConfig = null;
let activityPollTimer = null;

async function loadAgentStudio() {
  // Load config + tool calls in parallel
  const [configResp, activityResp] = await Promise.all([
    fetch(API + '/api/agent/config').then(r => r.json()).catch(() => ({})),
    fetch(API + '/api/agent/tool-calls?limit=30').then(r => r.json()).catch(() => ({ logs: [] })),
  ]);
  agentConfig = configResp.config;
  if (!agentConfig) return;

  // Render prompt editor
  const editor = document.getElementById('agentPromptEditor');
  if (editor) {
    editor.value = agentConfig.prompt_template;
    updatePromptMeta(agentConfig.prompt_template, agentConfig.updated_at);
    editor.addEventListener('input', () => updatePromptMeta(editor.value, null));
  }

  // Var chips: click to insert at cursor
  document.querySelectorAll('.var-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      const ta = document.getElementById('agentPromptEditor');
      if (!ta) return;
      const start = ta.selectionStart, end = ta.selectionEnd;
      const val = ta.value;
      ta.value = val.slice(0, start) + chip.textContent + val.slice(end);
      ta.selectionStart = ta.selectionEnd = start + chip.textContent.length;
      ta.focus();
      updatePromptMeta(ta.value, null);
    });
  });

  // Render tool cards
  renderToolCards(JSON.parse(agentConfig.enabled_tools || '[]'));

  // Render activity
  renderActivityFeed(activityResp.logs || []);

  // Start polling activity
  clearInterval(activityPollTimer);
  activityPollTimer = setInterval(pollActivity, 4000);

  // Save button
  document.getElementById('btnAgentSave')?.addEventListener('click', saveAgentConfig);
  document.getElementById('btnAgentReset')?.addEventListener('click', resetAgentPrompt);
  document.getElementById('btnAgentEnhance')?.addEventListener('click', enhancePromptWithAI);
  document.getElementById('btnRefreshActivity')?.addEventListener('click', pollActivity);

  // Test tool
  document.getElementById('testToolSelect')?.addEventListener('change', function () {
    document.getElementById('testParamsLookup').style.display = this.value === 'lookup_patient' ? '' : 'none';
    document.getElementById('testParamsSlots').style.display = this.value === 'available_slots' ? '' : 'none';
  });
  document.getElementById('btnTestTool')?.addEventListener('click', runTestTool);
}

function updatePromptMeta(text, savedAt) {
  const cc = document.getElementById('promptCharCount');
  const ps = document.getElementById('promptSavedAt');
  if (cc) cc.textContent = text.length.toLocaleString() + ' chars';
  if (ps) ps.textContent = savedAt ? '✓ Saved ' + fmtAgo(savedAt) : '';
}

function renderToolCards(enabled) {
  const el = document.getElementById('agentToolCards');
  if (!el) return;
  el.innerHTML = TOOL_DEFS.map(t => {
    const on = enabled.includes(t.name);
    const methodCls = t.method === 'GET' ? 'badge-get' : 'badge-post';
    return `<div class="agent-tool-row">
      <div class="agent-tool-toggle">
        <input type="checkbox" class="tool-toggle-input" id="toggle_${t.name}" ${on ? 'checked' : ''}
          onchange="toggleTool('${t.name}', this.checked)" />
        <label for="toggle_${t.name}" class="tool-toggle-label">
          <span class="tool-toggle-track"><span class="tool-toggle-thumb"></span></span>
        </label>
      </div>
      <div class="agent-tool-info">
        <div class="agent-tool-name">${t.name.replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase())}</div>
        <div class="agent-tool-path">${t.path}</div>
        <div class="agent-tool-last">${t.desc}</div>
      </div>
      <span class="tool-method-badge ${methodCls}">${t.method}</span>
    </div>`;
  }).join('');
}

async function toggleTool(name, enabled) {
  if (!agentConfig) return;
  let tools = JSON.parse(agentConfig.enabled_tools || '[]');
  if (enabled) { if (!tools.includes(name)) tools.push(name); }
  else { tools = tools.filter(t => t !== name); }
  agentConfig.enabled_tools = JSON.stringify(tools);
  // Auto-save tools immediately
  try {
    const r = await fetch(API + '/api/agent/config', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled_tools: tools })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Failed');
    agentConfig = d.config;
    toast(enabled ? `✓ ${name} enabled` : `${name} disabled`, 'success');
  } catch (e) { toast(e.message, 'error'); }
}

async function saveAgentConfig() {
  const editor = document.getElementById('agentPromptEditor');
  if (!editor || !agentConfig) return;
  const prompt = editor.value.trim();
  if (!prompt) { toast('Prompt cannot be empty', 'error'); return; }
  const btn = document.getElementById('btnAgentSave');
  if (btn) { btn.textContent = 'Saving…'; btn.disabled = true; }
  try {
    const tools = JSON.parse(agentConfig.enabled_tools || '[]');
    const r = await fetch(API + '/api/agent/config', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt_template: prompt, enabled_tools: tools })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Failed');
    agentConfig = d.config;
    updatePromptMeta(d.config.prompt_template, d.config.updated_at);
    toast('Agent config saved', 'success');
  } catch (e) { toast(e.message, 'error'); }
  finally { if (btn) { btn.textContent = 'Save Agent Config'; btn.disabled = false; } }
}

async function resetAgentPrompt() {
  if (!confirm('Reset the prompt to the built-in default?')) return;
  // Reload config fresh (server always has the default seeded)
  try {
    const d = await fetch(API + '/api/agent/config').then(r => r.json());
    agentConfig = d.config;
    const editor = document.getElementById('agentPromptEditor');
    if (editor) editor.value = agentConfig.prompt_template;
    updatePromptMeta(agentConfig.prompt_template, agentConfig.updated_at);
    toast('Prompt reset', 'success');
  } catch (e) { toast(e.message, 'error'); }
}

async function enhancePromptWithAI() {
  const editor = document.getElementById('agentPromptEditor');
  if (!editor) return;
  const prompt = editor.value.trim();
  if (!prompt) { toast('Write a prompt first', 'error'); return; }
  const btn = document.getElementById('btnAgentEnhance');
  if (btn) { btn.textContent = '✨ Enhancing…'; btn.disabled = true; }
  try {
    const r = await fetch(API + '/api/agent/enhance-prompt', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt })
    });
    const d = await r.json();
    if (!r.ok) {
      if (r.status === 503) throw new Error('Add OPENAI_API_KEY to .env to enable AI enhancement');
      throw new Error(d.error || 'Enhancement failed');
    }
    editor.value = d.enhanced;
    updatePromptMeta(d.enhanced, null);
    toast(`✨ Enhanced with ${d.model} (${d.tokens} tokens)`, 'success');
  } catch (e) { toast(e.message, 'error'); }
  finally { if (btn) { btn.textContent = '✨ Enhance with AI'; btn.disabled = false; } }
}

async function pollActivity() {
  const d = await fetch(API + '/api/agent/tool-calls?limit=30').then(r => r.json()).catch(() => ({ logs: [] }));
  renderActivityFeed(d.logs || []);
}

function renderActivityFeed(logs) {
  const el = document.getElementById('activityFeed');
  const countEl = document.getElementById('activityCount');
  if (!el) return;
  if (countEl) countEl.textContent = `${logs.length} call${logs.length !== 1 ? 's' : ''} logged`;
  if (!logs.length) {
    el.innerHTML = '<div class="activity-empty">No tool calls yet — trigger a demo or configure fonio to use the tool API.</div>';
    return;
  }
  el.innerHTML = logs.map(log => {
    const ok = (log.status_code ?? 200) < 400;
    let preview = '';
    try {
      const r = JSON.parse(log.response || '{}');
      preview = JSON.stringify(r, null, 0).slice(0, 120);
    } catch { preview = (log.response || '').slice(0, 120); }
    return `<div class="activity-row">
      <span class="act-method ${log.method}">${log.method}</span>
      <div class="act-body">
        <div class="act-tool">${log.tool_name.replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase())}</div>
        <div class="act-path">${log.path}</div>
        <div class="act-meta">
          <span class="act-status ${ok?'ok':'err'}">${log.status_code ?? '—'}</span>
          ${log.duration_ms != null ? `<span class="act-dur">${log.duration_ms}ms</span>` : ''}
          <span class="act-time">${fmtAgo(log.called_at)}</span>
        </div>
        ${preview ? `<div class="act-preview">${esc(preview)}</div>` : ''}
      </div>
    </div>`;
  }).join('');
}

async function runTestTool() {
  const tool = document.getElementById('testToolSelect')?.value;
  const resultEl = document.getElementById('testResult');
  const btn = document.getElementById('btnTestTool');
  if (!tool || !resultEl || !btn) return;
  let params = {};
  if (tool === 'lookup_patient') params = { phone: document.getElementById('testPhone')?.value || '' };
  if (tool === 'available_slots') params = { type: document.getElementById('testType')?.value || '' };
  btn.textContent = '…'; btn.disabled = true;
  try {
    const r = await fetch(API + '/api/agent/test-tool', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool, params })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Failed');
    resultEl.style.display = 'block';
    resultEl.textContent = JSON.stringify(d.result, null, 2) + `\n\n// ${d.duration_ms}ms`;
    await pollActivity();
  } catch (e) {
    resultEl.style.display = 'block';
    resultEl.textContent = '⚠ Error: ' + e.message;
  }
  finally { btn.textContent = 'Run →'; btn.disabled = false; }
}

// Stop polling when leaving agent view
document.querySelectorAll('.nav-item').forEach(el => {
  el.addEventListener('click', () => {
    if (el.dataset.view !== 'agent') { clearInterval(activityPollTimer); activityPollTimer = null; }
  });
});

// ── Modal helpers ───────────────────────────────────────────────
function openModal(id) {
  const el = document.getElementById(id);
  if (el) { el.style.display = 'flex'; document.body.style.overflow = 'hidden'; }
}
function closeModal(id) {
  const el = document.getElementById(id);
  if (el) { el.style.display = 'none'; document.body.style.overflow = ''; }
}
// Close on backdrop click
document.querySelectorAll('.modal-overlay').forEach(o => {
  o.addEventListener('click', e => { if (e.target === o) closeModal(o.id); });
});



// ── History view ────────────────────────────────────────────────
async function loadHistory() {
  const { jobs } = await fetch(API + '/api/recovery-jobs').then(r => r.json()).catch(() => ({ jobs: [] }));
  const attempts = [];
  for (const j of (jobs || [])) for (const a of (j.all_attempts || [])) attempts.push({ ...a, _job: j });
  const tbody = document.getElementById('historyTableBody');
  if (!attempts.length) { tbody.innerHTML = '<tr><td colspan="7" class="table-empty">No call history</td></tr>'; return; }
  tbody.innerHTML = attempts.map(a => {
    const c = a._job?.parsed_candidates?.find(x => x.patient_id === a.patient_id);
    return `<tr>
      <td><strong>${c ? esc(c.patient_name) : '—'}</strong><br><span class="mono" style="font-size:11px;color:var(--muted)">${c?.patient_phone || ''}</span></td>
      <td><span class="mono" style="font-size:11px;color:var(--muted)">${a.recovery_job_id.slice(0,8)}</span></td>
      <td>${fmtDT(a.initiated_at)}</td>
      <td><span class="pill ${a.status}">${a.status}</span></td>
      <td>${a.outcome ? `<span class="pill ${a.outcome}">${fmtOutcome(a.outcome)}</span>` : '—'}</td>
      <td>${a.duration_secs ? a.duration_secs + 's' : '—'}</td>
      <td style="max-width:200px;white-space:normal;font-size:12px;color:var(--muted)">${esc(a.summary || '—')}</td>
    </tr>`;
  }).join('');
}

// ── "Trigger via fonio" — animated pipeline demo ────────────────
document.getElementById('btnFonioTrigger')?.addEventListener('click', async () => {
  const btn = document.getElementById('btnFonioTrigger');
  btn.disabled = true; btn.textContent = 'Triggering…';
  try {
    // Animate pipeline steps 1→2→3 before API call
    setPipelineStep(1, 'active');
    await delay(500);
    setPipelineStep(2, 'active');
    await delay(500);
    setPipelineStep(3, 'active');
    await delay(600);

    // Fire the actual fonio trigger
    const r = await fetch(API + '/api/demo/simulate-fonio-trigger', {
      method: 'POST', headers: {'Content-Type':'application/json'}, body: '{}'
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Failed');

    // Show scoring step
    setPipelineStep(4, 'active');
    await delay(700);

    state.activeJobId = d.job_id;
    await loadCockpit();

    toast('📞 fonio detected a cancellation — recovery in progress', 'success');
  } catch (e) {
    resetPipeline();
    toast(e.message, 'error');
  } finally {
    btn.disabled = false; btn.textContent = 'Trigger via fonio';
  }
});

// ── "Direct Cancel" button ──────────────────────────────────────
document.getElementById('btnSimulate')?.addEventListener('click', async () => {
  const btn = document.getElementById('btnSimulate');
  btn.disabled = true; btn.textContent = 'Starting…';
  try {
    const r = await fetch(API + '/api/demo/simulate-cancellation', {
      method: 'POST', headers: {'Content-Type':'application/json'}, body: '{}'
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Failed');
    state.activeJobId = d.job_id;
    await loadCockpit();
    toast('⚡ Recovery job started: ' + d.job_id.slice(0,8), 'success');
  } catch (e) { toast(e.message, 'error'); }
  finally { btn.disabled = false; btn.textContent = '⚡ Direct Cancel'; }
});

// ── Demo outcome buttons ────────────────────────────────────────
document.getElementById('demoControls')?.addEventListener('click', async e => {
  const btn = e.target.closest('[data-outcome]');
  if (!btn || !state.activeJobId) return;
  const outcome = btn.dataset.outcome;
  try {
    const r = await fetch(API + '/api/demo/simulate-call-outcome', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ job_id: state.activeJobId, outcome })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Failed');
    toast(d.message, 'success');
    await loadCockpit();
  } catch (e) { toast(e.message, 'error'); }
});

// ── Refresh ────────────────────────────────────────────────────
document.getElementById('btnRefresh')?.addEventListener('click', async () => {
  await loadCockpit();
  toast('Refreshed', 'success');
});

// ── Reset demo ─────────────────────────────────────────────────
document.getElementById('btnResetDemo')?.addEventListener('click', async () => {
  if (!confirm('Reset the demo? This wipes all slots, waitlist, jobs and call history and restores the original demo data.')) return;
  const btn = document.getElementById('btnResetDemo');
  btn.disabled = true; btn.textContent = 'Resetting…';
  try {
    const r = await fetch(API + '/api/demo/reset', { method: 'POST' });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Failed');
    state.activeJobId = null;
    await loadCockpit();
    toast('↺ ' + d.message, 'success');
  } catch (e) { toast(e.message, 'error'); }
  finally { btn.disabled = false; btn.textContent = '↺ Reset demo'; }
});

// ── Helpers ────────────────────────────────────────────────────
function fmtDT(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}
function fmtAgo(iso) {
  if (!iso) return '—';
  const diff = Date.now() - new Date(iso).getTime();
  const d = Math.floor(diff / 86400000);
  if (d < 1) return 'Today';
  if (d === 1) return 'Yesterday';
  return d + 'd ago';
}
function fmtOutcome(o) {
  const m = { booked: '✓ Booked', declined_time: '✗ Declined (time)', declined_service: '✗ Declined (service)',
    callback_requested: '↩ Callback', voicemail_left: '📳 Voicemail', no_answer: '📵 No answer', error: '⚠ Error' };
  return m[o] || o;
}
function fmtType(id) {
  return (id || '').replace(/^at_/, '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}
function esc(s) {
  return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function delay(ms) { return new Promise(r => setTimeout(r, ms)); }
function toast(msg, type = 'success') {
  const c = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = 'toast-item ' + type;
  el.textContent = msg;
  c.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

function copyText(elementId) {
  const el = document.getElementById(elementId);
  if (!el) return;
  const text = el.tagName === 'PRE' ? el.textContent : el.textContent;
  navigator.clipboard.writeText(text).then(() => toast('Copied!', 'success')).catch(() => toast('Copy failed', 'error'));
}

// ── Setup / Connect view ─────────────────────────────────────────────────────
let setupData = null;

async function loadSetup() {
  try {
    const d = await fetch(API + '/api/settings').then(r => r.json());
    setupData = d;
    const { practice, fonio, integration, env } = d;

    // Fill practice form
    if (practice) {
      document.getElementById('setupName').value     = practice.name     || '';
      document.getElementById('setupSpecialty').value = practice.specialty || '';
      document.getElementById('setupPhone').value    = practice.phone    || '';
      document.getElementById('setupAddress').value  = practice.address  || '';
      document.getElementById('setupWebsite').value  = practice.website  || '';
    }

    // fonio status badges
    setStatusBadge('setupFonioKeyStatus', fonio.connected, fonio.connected ? 'Connected' : 'Not set');
    setStatusBadge('setupFonioFromStatus', !!fonio.from_number, fonio.from_number || 'Not set');
    setStatusBadge('setupOpenAIStatus', env.has_openai, env.has_openai ? 'Connected' : 'Optional', !env.has_openai);

    // Integration URLs
    document.getElementById('setupWebhookUrl').textContent  = integration.webhook_url;
    document.getElementById('setupToolApiBase').textContent = integration.tool_api_base;
    document.getElementById('setupSnippet').textContent     = integration.assistant_snippet;

    // Checklist
    updateSetupChecklist(practice, fonio);

    // Providers + appointment types
    loadProvidersAndTypes();

    // Wire buttons once (loadSetup runs on every nav to the Setup view)
    const saveBtn = document.getElementById('btnSaveSetup');
    if (saveBtn && !saveBtn.dataset.bound) {
      saveBtn.dataset.bound = '1';
      saveBtn.addEventListener('click', saveSetup);
      document.getElementById('btnTestFonio')?.addEventListener('click', testFonioConnection);
      document.getElementById('btnAddProvider')?.addEventListener('click', addProvider);
      document.getElementById('btnAddApptType')?.addEventListener('click', addApptType);
    }
  } catch (e) { toast('Failed to load settings: ' + e.message, 'error'); }
}

// ── Providers + Appointment Types CRUD ────────────────────────────────────────
async function loadProvidersAndTypes() {
  try {
    const d = await fetch(API + '/api/practice').then(r => r.json());
    renderProviderList(d.providers || []);
    renderApptTypeList(d.appointmentTypes || []);
  } catch {
    const pl = document.getElementById('providerList');
    const al = document.getElementById('apptTypeList');
    if (pl) pl.innerHTML = '<div class="setup-list-empty">Failed to load.</div>';
    if (al) al.innerHTML = '<div class="setup-list-empty">Failed to load.</div>';
  }
}

function renderProviderList(providers) {
  const el = document.getElementById('providerList');
  if (!el) return;
  if (!providers.length) { el.innerHTML = '<div class="setup-list-empty">No providers yet — add one below.</div>'; return; }
  el.innerHTML = providers.map(p =>
    `<div class="setup-list-item"><span>${esc(p.name)}${p.specialty ? ` <span class="sli-meta">· ${esc(p.specialty)}</span>` : ''}</span>` +
    `<button class="sli-del" title="Remove" data-id="${esc(p.id)}" data-kind="provider">×</button></div>`
  ).join('');
  el.querySelectorAll('.sli-del').forEach(b => b.addEventListener('click', onDeleteListItem));
}

function renderApptTypeList(types) {
  const el = document.getElementById('apptTypeList');
  if (!el) return;
  if (!types.length) { el.innerHTML = '<div class="setup-list-empty">No appointment types yet — add one below.</div>'; return; }
  el.innerHTML = types.map(t =>
    `<div class="setup-list-item"><span>${esc(t.name)} <span class="sli-meta">· ${t.duration_minutes} min · €${t.revenue_euros}</span></span>` +
    `<button class="sli-del" title="Remove" data-id="${esc(t.id)}" data-kind="type">×</button></div>`
  ).join('');
  el.querySelectorAll('.sli-del').forEach(b => b.addEventListener('click', onDeleteListItem));
}

async function onDeleteListItem(e) {
  const btn = e.currentTarget;
  const { id, kind } = btn.dataset;
  const url = kind === 'provider' ? `/api/settings/providers/${id}` : `/api/settings/appointment-types/${id}`;
  try {
    const r = await fetch(API + url, { method: 'DELETE' });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Delete failed');
    toast('Removed', 'success');
    loadProvidersAndTypes();
  } catch (err) { toast(err.message, 'error'); }
}

async function addProvider() {
  const nameEl = document.getElementById('newProviderName');
  const specEl = document.getElementById('newProviderSpecialty');
  const name = nameEl.value.trim();
  if (!name) { toast('Provider name is required', 'error'); return; }
  try {
    const r = await fetch(API + '/api/settings/providers', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, specialty: specEl.value.trim() || undefined })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Failed');
    nameEl.value = ''; specEl.value = '';
    toast('✓ Provider added', 'success');
    loadProvidersAndTypes();
  } catch (e) { toast(e.message, 'error'); }
}

async function addApptType() {
  const nameEl = document.getElementById('newTypeName');
  const durEl = document.getElementById('newTypeDuration');
  const revEl = document.getElementById('newTypeRevenue');
  const name = nameEl.value.trim();
  const duration_minutes = parseInt(durEl.value, 10);
  const revenue_euros = parseFloat(revEl.value);
  if (!name) { toast('Type name is required', 'error'); return; }
  if (!duration_minutes || duration_minutes < 5) { toast('Enter a duration of at least 5 minutes', 'error'); return; }
  if (isNaN(revenue_euros) || revenue_euros < 0) { toast('Enter a valid revenue amount', 'error'); return; }
  try {
    const r = await fetch(API + '/api/settings/appointment-types', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, duration_minutes, revenue_euros })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Failed');
    nameEl.value = ''; durEl.value = ''; revEl.value = '';
    toast('✓ Appointment type added', 'success');
    loadProvidersAndTypes();
  } catch (e) { toast(e.message, 'error'); }
}

function setStatusBadge(id, ok, label, isGray = false) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = label;
  el.className = 'setup-badge ' + (isGray ? 'setup-badge-gray' : ok ? 'setup-badge-ok' : 'setup-badge-warn');
}

function updateSetupChecklist(practice, fonio) {
  const hasPractice = practice && practice.name && practice.name !== 'Your Practice';
  const hasFonio = fonio.connected;
  const hasFrom = !!fonio.from_number;
  setCheckItem('chk-practice', hasPractice);
  setCheckItem('chk-fonio', hasFonio);
  setCheckItem('chk-from', hasFrom);
}

function setCheckItem(id, done) {
  const el = document.getElementById(id);
  if (!el) return;
  el.className = 'setup-check-item' + (done ? ' done' : '');
  el.querySelector('.check-icon').textContent = done ? '✓' : '○';
}

async function saveSetup() {
  const btn = document.getElementById('btnSaveSetup');
  if (btn) { btn.textContent = 'Saving…'; btn.disabled = true; }
  try {
    const body = {
      name:      document.getElementById('setupName').value.trim(),
      specialty: document.getElementById('setupSpecialty').value.trim(),
      phone:     document.getElementById('setupPhone').value.trim(),
      address:   document.getElementById('setupAddress').value.trim(),
      website:   document.getElementById('setupWebsite').value.trim(),
    };
    if (!body.name) { toast('Practice name is required', 'error'); return; }
    const r = await fetch(API + '/api/settings', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Failed');
    // Update subtitle in cockpit
    const sub = document.getElementById('practiceSubtitle');
    if (sub) sub.textContent = d.practice.name;
    // Refresh checklist
    if (setupData) updateSetupChecklist(d.practice, setupData.fonio);
    toast('✓ Practice info saved', 'success');
  } catch (e) { toast(e.message, 'error'); }
  finally { if (btn) { btn.textContent = 'Save Practice Info'; btn.disabled = false; } }
}

async function testFonioConnection() {
  const btn = document.getElementById('btnTestFonio');
  const result = document.getElementById('fonioTestResult');
  if (btn) { btn.textContent = 'Testing…'; btn.disabled = true; }
  if (result) result.textContent = '';
  try {
    const r = await fetch(API + '/api/settings/test-fonio', { method: 'POST' });
    const d = await r.json();
    if (d.ok) {
      if (result) result.innerHTML = '<span style="color:var(--green)">✓ ' + esc(d.message) + '</span>';
      setStatusBadge('setupFonioKeyStatus', true, 'Connected');
      setCheckItem('chk-fonio', true);
      toast('fonio API key is valid', 'success');
    } else {
      if (result) result.innerHTML = '<span style="color:var(--red,#ef4444)">✗ ' + esc(d.error) + '</span>';
      toast(d.error, 'error');
    }
  } catch (e) { toast(e.message, 'error'); }
  finally { if (btn) { btn.textContent = '✓ Test fonio connection'; btn.disabled = false; } }
}
