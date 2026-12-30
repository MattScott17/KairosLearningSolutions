import { useEffect, useRef, useState } from 'react';
import Modal from '../Modal';
import Button from '../ui/Button';
import Notice from '../ui/Notice';
import useConfirm from '../../hooks/useConfirm';
import useAdminLayout from '../admin/useAdminLayout';
import { autoFitGrid, helpTextStyle } from '../admin/adminStyles';
import { inputStyle, labelStyle } from '../../styles/common';
import { createClass, updateClass, previewClassBilling } from '../../services/classesService';
import { getCallableErrorInfo } from '../../services/callableErrors';
import { BOOKABLE_ROOMS, ROOMS } from '@shared/rooms.mjs';
import { WEEKDAYS } from '@shared/weekdays.mjs';
import {
  CLASS_STATUS,
  BILLING_TIMING_OPTIONS,
  PER_SESSION_FREQUENCY_OPTIONS
} from './statusLabels';
import { colors } from '@shared/colors.mjs';

const BRAND = colors.brand;
const ERROR_COLOR = colors.danger;
const DESCRIPTION_SOFT_LIMIT = 500;
const DESCRIPTION_HARD_LIMIT = 2000;

const MODEL_OPTIONS = [
  { value: 'flat', label: 'One price for the class', example: 'Example: a single invoice for the whole class.' },
  { value: 'per_session', label: 'Per session', example: 'Example: a set price for every class that meets.' },
  { value: 'monthly', label: 'Per month', example: 'Example: a set price for each month the class runs. If it starts or ends mid-month, that month costs less.' }
];

// Server error key -> draft key (and back). Anything not listed shows in the
// summary notice only.
const DRAFT_TO_ERROR_KEY = {
  weekdays: 'schedule.weekdays',
  startTime: 'schedule.startTime',
  endTime: 'schedule.endTime',
  model: 'pricing.model',
  amount: 'pricing.amount',
  frequency: 'billing.frequency',
  timing: 'billing.timing'
};
const ERROR_TO_DRAFT_KEY = Object.fromEntries(
  Object.entries(DRAFT_TO_ERROR_KEY).map(([draftKey, errorKey]) => [errorKey, draftKey])
);

// DOM order, used to focus the first invalid field.
const FIELD_ORDER = [
  'name', 'description', 'subject', 'gradeMin', 'gradeMax',
  'weekdays', 'startTime', 'endTime', 'startDate', 'endDate', 'roomId', 'instructorId',
  'capacity', 'status', 'term',
  'model', 'amount', 'frequency', 'timing', 'registrationFeeTier'
];

const fieldId = (key) => `class-form-${key}`;

const draftFromClass = (cls) => {
  if (!cls) {
    return {
      name: '', description: '', subject: '', gradeMin: '', gradeMax: '',
      weekdays: [], startTime: '', endTime: '', startDate: '', endDate: '',
      roomId: '', instructorId: '', capacity: '', status: 'draft', term: '',
      model: '', amount: '', frequency: 'weekly', timing: '', registrationFeeTier: ''
    };
  }
  return {
    name: cls.name || '',
    description: cls.description || '',
    subject: cls.subject || '',
    gradeMin: cls.gradeMin || '',
    gradeMax: cls.gradeMax || '',
    weekdays: [...(cls.schedule?.weekdays || [])].sort((a, b) => a - b),
    startTime: cls.schedule?.startTime || '',
    endTime: cls.schedule?.endTime || '',
    startDate: cls.startDate || '',
    endDate: cls.endDate || '',
    roomId: cls.roomId || '',
    instructorId: cls.instructorId || '',
    capacity: cls.capacity === null || cls.capacity === undefined ? '' : String(cls.capacity),
    status: cls.status || 'draft',
    term: cls.term || '',
    model: cls.pricing?.model || '',
    amount: cls.pricing?.amount?.input ?? '',
    frequency: cls.billing?.frequency || 'weekly',
    timing: cls.billing?.timing || '',
    registrationFeeTier: cls.registrationFeeTier || ''
  };
};

const resolveFrequency = (model, frequency) => {
  if (model === 'flat') return 'once';
  if (model === 'monthly') return 'monthly';
  return PER_SESSION_FREQUENCY_OPTIONS.some((option) => option.value === frequency) ? frequency : 'weekly';
};

// Exactly the shape the server expects. The price goes out as typed.
const buildInput = (d) => ({
  name: d.name,
  description: d.description,
  subject: d.subject,
  gradeMin: d.gradeMin,
  gradeMax: d.gradeMax,
  instructorId: d.instructorId || null,
  roomId: d.roomId || null,
  schedule: { weekdays: d.weekdays, startTime: d.startTime, endTime: d.endTime },
  startDate: d.startDate,
  endDate: d.endDate,
  capacity: d.capacity.trim() === '' ? null : d.capacity.trim(),
  status: d.status,
  term: d.term,
  registrationFeeTier: d.registrationFeeTier || null,
  pricing: { model: d.model, amount: d.amount },
  billing: { frequency: resolveFrequency(d.model, d.frequency), timing: d.timing }
});

const withCurrent = (options, value, label) => (
  value && !options.some((option) => option.value === value)
    ? [{ value, label: label || value }, ...options]
    : options
);

const sectionTitleStyle = { fontSize: '16px', fontWeight: 700, color: colors.text, margin: '0 0 12px' };
const errorTextStyle = { fontSize: '13px', color: ERROR_COLOR, fontWeight: 600, margin: '6px 0 0' };

const Field = ({ id, label, error, hint, children }) => (
  <div style={{ minWidth: 0 }}>
    <label htmlFor={id} style={labelStyle}>{label}</label>
    {children}
    {hint && <div id={`${id}-hint`} style={helpTextStyle}>{hint}</div>}
    {error && <p id={`${id}-error`} style={errorTextStyle}>{error}</p>}
  </div>
);

const describedBy = (id, error, hint) => (
  [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(' ') || undefined
);

const ClassFormInner = ({ onClose, user, config, tutors, existingClass, isMobile, onSaved }) => {
  const confirm = useConfirm();
  const { touch } = useAdminLayout();
  const [initialJson] = useState(() => JSON.stringify(draftFromClass(existingClass)));
  const [draft, setDraft] = useState(() => draftFromClass(existingClass));
  const [errors, setErrors] = useState({});
  const [summary, setSummary] = useState('');
  const [busy, setBusy] = useState(false);
  const [focusRequest, setFocusRequest] = useState(null);
  const [preview, setPreview] = useState(null);
  const [checkingKey, setCheckingKey] = useState('');
  const [weekdaysFocused, setWeekdaysFocused] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const summaryRef = useRef(null);

  const locked = Boolean(existingClass?.billingLocked);
  const dirty = JSON.stringify(draft) !== initialJson;
  const grid = isMobile ? { display: 'grid', gridTemplateColumns: '1fr', gap: '12px' } : autoFitGrid;

  const setField = (key, value) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const requestClose = async () => {
    if (busy) return;
    if (dirty && !(await confirm({
      title: 'Discard changes?',
      message: 'Discard your changes to this class?',
      tone: 'discard'
    }))) {
      return;
    }
    onClose();
  };

  // Focus the first invalid field (or the summary) after a failed submit.
  useEffect(() => {
    if (!focusRequest) return;
    const el = focusRequest.key ? document.getElementById(fieldId(focusRequest.key)) : summaryRef.current;
    if (el) {
      el.scrollIntoView({ block: 'center' });
      el.focus({ preventScroll: true });
    }
  }, [focusRequest]);

  // Live server-computed preview (debounced, stale responses ignored).
  const previewInput = {
    ...buildInput(draft),
    name: 'Preview',
    description: '',
    subject: '',
    gradeMin: '',
    gradeMax: '',
    roomId: null,
    instructorId: null,
    term: '',
    capacity: null,
    registrationFeeTier: null,
    status: 'draft'
  };
  const previewReady = Boolean(
    draft.model && draft.weekdays.length > 0 && draft.startTime && draft.endTime
    && draft.startDate && draft.endDate && draft.amount.trim() !== '' && draft.timing
  );
  const previewKey = previewReady ? JSON.stringify(previewInput) : '';

  useEffect(() => {
    if (!previewKey) return undefined;
    let cancelled = false;
    // Only show "Checking…" if the answer takes a noticeable moment.
    const checkingTimer = setTimeout(() => {
      if (!cancelled) setCheckingKey(previewKey);
    }, 300);
    const timer = setTimeout(async () => {
      let result = null;
      try {
        const response = await previewClassBilling(JSON.parse(previewKey), user);
        result = response && response.valid ? response : null;
      } catch {
        result = null;
      }
      if (!cancelled) setPreview({ key: previewKey, result });
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      clearTimeout(checkingTimer);
    };
  }, [previewKey, user]);

  const previewLoading = Boolean(previewKey) && (!preview || preview.key !== previewKey);
  const previewSettled = Boolean(previewKey) && Boolean(preview) && preview.key === previewKey;
  const previewResult = previewSettled ? preview.result : null;
  const previewFailed = previewSettled && !previewResult;
  const previewChecking = previewLoading && checkingKey === previewKey;
  // Before a submit attempt, an unavailable preview just means something is
  // still missing; only after an attempt do we point at highlighted fields.
  const previewMissing = !previewReady;
  const previewUnavailableNotice = previewFailed && attempted;
  const previewHasContent = Boolean(previewResult) || previewFailed || previewChecking || previewMissing;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setAttempted(true);
    setBusy(true);
    setErrors({});
    setSummary('');
    try {
      const input = buildInput(draft);
      const saved = existingClass
        ? await updateClass(existingClass.id, input, user)
        : await createClass(input, user);
      onSaved(saved);
      onClose();
    } catch (err) {
      const info = getCallableErrorInfo(err);
      const mapped = {};
      const unmapped = [];
      Object.entries(info.fields).forEach(([key, message]) => {
        const draftKey = ERROR_TO_DRAFT_KEY[key] || (FIELD_ORDER.includes(key) ? key : null);
        if (draftKey) mapped[draftKey] = String(message);
        else unmapped.push(String(message));
      });
      setErrors(mapped);
      const count = Object.keys(mapped).length;
      if (count > 0) {
        setSummary(`The class was not saved. Please fix ${count === 1 ? 'the highlighted field' : `the ${count} highlighted fields`}.${unmapped.length ? ` ${unmapped.join(' ')}` : ''}`);
      } else {
        setSummary(unmapped.length ? unmapped.join(' ') : info.message);
      }
      setFocusRequest({ key: FIELD_ORDER.find((key) => mapped[key]) || null });
    } finally {
      setBusy(false);
    }
  };

  // ----- option lists
  const subjectOptions = withCurrent(
    (config?.subjects || []).map((subject) => ({ value: subject, label: subject })),
    draft.subject
  );
  const gradeOptions = (config?.gradeLevels || []).map((grade) => ({ value: grade, label: grade }));
  const roomIds = config?.roomIds || [];
  const roomOptions = withCurrent(
    BOOKABLE_ROOMS.filter((room) => roomIds.includes(room.id)).map((room) => ({ value: room.id, label: room.label })),
    draft.roomId,
    ROOMS.find((room) => room.id === draft.roomId)?.label || 'Current room'
  );
  const instructorOptions = withCurrent(
    (tutors || []).filter((tutor) => tutor.isTutor && tutor.isActive).map((tutor) => ({ value: tutor.id, label: tutor.name })),
    draft.instructorId,
    existingClass?.instructorName || 'Current instructor'
  );
  const tiers = config?.tiers || [];
  const defaultTier = tiers.find((tier) => tier.id === config?.defaultRegistrationFeeTier);
  const defaultTierLabel = defaultTier
    ? `Use the studio default (${defaultTier.label} ${defaultTier.amount.display})`
    : 'Use the studio default';

  const timingOptions = draft.model ? BILLING_TIMING_OPTIONS[draft.model] : [];

  const selectStyle = (key) => ({
    ...inputStyle,
    backgroundColor: 'white',
    ...(errors[key] ? { border: `1px solid ${colors.danger}` } : null)
  });
  const inputProps = (key, { hint = false, disabled = false } = {}) => ({
    id: fieldId(key),
    value: draft[key],
    disabled: disabled || busy,
    'aria-invalid': errors[key] ? 'true' : undefined,
    'aria-describedby': describedBy(fieldId(key), errors[key], hint),
    style: {
      ...selectStyle(key),
      ...(disabled ? { backgroundColor: colors.page, color: colors.textSoft } : null)
    }
  });
  const text = (key) => (e) => setField(key, e.target.value);

  const descriptionLength = draft.description.length;
  const touchHeight = touch ? '44px' : '40px';

  const radioCardStyle = (selected, disabled) => ({
    display: 'flex',
    alignItems: 'flex-start',
    gap: '12px',
    minHeight: '44px',
    padding: '10px 14px',
    border: selected ? `2px solid ${BRAND}` : `1px solid ${colors.border}`,
    backgroundColor: selected ? colors.brandTint : 'white',
    borderRadius: '8px',
    fontSize: '15px',
    color: colors.textBody,
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.7 : 1
  });

  const footer = (
    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', flexWrap: 'wrap' }}>
      <Button variant="secondary" size="md" onClick={requestClose} disabled={busy}>Cancel</Button>
      <Button type="submit" form="class-form" variant="primary" size="md" disabled={busy}>
        {busy ? 'Saving…' : (existingClass ? 'Save changes' : 'Create class')}
      </Button>
    </div>
  );

  return (
    <Modal
      isOpen
      onClose={requestClose}
      title={existingClass ? 'Edit class' : 'New class'}
      size="xl"
      footer={footer}
    >
      <form id="class-form" onSubmit={handleSubmit} noValidate>
        {summary && (
          <div ref={summaryRef} tabIndex={-1} style={{ marginBottom: '16px', outline: 'none' }}>
            <Notice tone="error">{summary}</Notice>
          </div>
        )}
        {locked && (
          <Notice tone="info" style={{ marginBottom: '16px' }}>
            Prices and schedule are locked because invoices have been created. You can still change seats, room and instructor, and cancel a session.
          </Notice>
        )}

        {/* ---- Basics */}
        <section style={{ marginBottom: '24px' }}>
          <h3 style={sectionTitleStyle}>Basics</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <Field id={fieldId('name')} label="Class name" error={errors.name}>
              <input type="text" {...inputProps('name')} onChange={text('name')} autoComplete="off" maxLength={100} />
            </Field>
            <Field
              id={fieldId('description')}
              label="Description (optional)"
              error={errors.description}
              hint={(
                <span style={descriptionLength > DESCRIPTION_SOFT_LIMIT ? { color: colors.warning, fontWeight: 600 } : undefined}>
                  {descriptionLength} / {DESCRIPTION_SOFT_LIMIT}
                </span>
              )}
            >
              <textarea
                {...inputProps('description', { hint: true })}
                onChange={text('description')}
                rows={4}
                maxLength={DESCRIPTION_HARD_LIMIT}
                style={{ ...selectStyle('description'), fontFamily: 'inherit', resize: 'vertical' }}
              />
            </Field>
            <div style={grid}>
              <Field id={fieldId('subject')} label="Subject" error={errors.subject}>
                <select {...inputProps('subject')} onChange={text('subject')}>
                  <option value="">Choose a subject</option>
                  {subjectOptions.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </Field>
              <div style={{ minWidth: 0 }}>
                <span style={labelStyle} id="class-form-grades-label">Grades</span>
                <div role="group" aria-labelledby="class-form-grades-label" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <select
                    {...inputProps('gradeMin')}
                    aria-label="Lowest grade"
                    onChange={text('gradeMin')}
                  >
                    <option value="">Any grade</option>
                    {gradeOptions.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                  <span style={{ fontSize: '14px', color: colors.textMuted }}>to</span>
                  <select
                    {...inputProps('gradeMax')}
                    aria-label="Highest grade"
                    onChange={text('gradeMax')}
                  >
                    <option value="">Any grade</option>
                    {gradeOptions.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                </div>
                {errors.gradeMin && <p id={`${fieldId('gradeMin')}-error`} style={errorTextStyle}>{errors.gradeMin}</p>}
                {errors.gradeMax && <p id={`${fieldId('gradeMax')}-error`} style={errorTextStyle}>{errors.gradeMax}</p>}
              </div>
            </div>
          </div>
        </section>

        {/* ---- Schedule */}
        <section style={{ marginBottom: '24px' }}>
          <h3 style={sectionTitleStyle}>Schedule</h3>
          <div style={{ marginBottom: '12px' }}>
            <span style={labelStyle} id="class-form-weekdays-label">Meeting days</span>
            <div
              id={fieldId('weekdays')}
              role="group"
              aria-labelledby="class-form-weekdays-label"
              aria-invalid={errors.weekdays ? 'true' : undefined}
              aria-describedby={errors.weekdays ? `${fieldId('weekdays')}-error` : undefined}
              tabIndex={-1}
              onFocus={(e) => { if (e.target === e.currentTarget) setWeekdaysFocused(true); }}
              onBlur={(e) => { if (e.target === e.currentTarget) setWeekdaysFocused(false); }}
              style={{
                display: 'flex',
                gap: '8px',
                flexWrap: 'wrap',
                outline: 'none',
                padding: '4px',
                margin: '-4px',
                borderRadius: '10px',
                boxShadow: weekdaysFocused ? `0 0 0 2px ${BRAND}` : errors.weekdays ? `0 0 0 1px ${colors.danger}` : 'none'
              }}
            >
              {WEEKDAYS.map((day) => {
                const selected = draft.weekdays.includes(day.iso);
                const disabled = locked || busy;
                return (
                  <button
                    key={day.iso}
                    type="button"
                    aria-pressed={selected}
                    aria-label={day.long}
                    disabled={disabled}
                    onClick={() => setField(
                      'weekdays',
                      selected
                        ? draft.weekdays.filter((value) => value !== day.iso)
                        : [...draft.weekdays, day.iso].sort((a, b) => a - b)
                    )}
                    style={{
                      padding: '6px 12px',
                      minWidth: '52px',
                      minHeight: touch ? '44px' : '36px',
                      borderRadius: '8px',
                      border: selected ? `1px solid ${BRAND}` : `1px solid ${colors.border}`,
                      fontSize: '14px',
                      fontWeight: 600,
                      fontFamily: 'inherit',
                      cursor: disabled ? 'not-allowed' : 'pointer',
                      backgroundColor: selected ? BRAND : colors.page,
                      color: selected ? 'white' : colors.textMuted,
                      opacity: disabled && !selected ? 0.7 : 1
                    }}
                  >
                    {day.short}
                  </button>
                );
              })}
            </div>
            {errors.weekdays && <p id={`${fieldId('weekdays')}-error`} style={errorTextStyle}>{errors.weekdays}</p>}
          </div>
          <div style={{ ...grid, marginBottom: '12px' }}>
            <Field id={fieldId('startTime')} label="Start time" error={errors.startTime}>
              <input type="time" {...inputProps('startTime', { disabled: locked })} onChange={text('startTime')} />
            </Field>
            <Field id={fieldId('endTime')} label="End time" error={errors.endTime}>
              <input type="time" {...inputProps('endTime', { disabled: locked })} onChange={text('endTime')} />
            </Field>
          </div>
          <div style={{ ...grid, marginBottom: '12px' }}>
            <Field id={fieldId('startDate')} label="First class date" error={errors.startDate}>
              <input type="date" {...inputProps('startDate', { disabled: locked })} onChange={text('startDate')} />
            </Field>
            <Field id={fieldId('endDate')} label="Last class date" error={errors.endDate}>
              <input type="date" {...inputProps('endDate', { disabled: locked })} onChange={text('endDate')} />
            </Field>
          </div>
          <div style={grid}>
            <Field id={fieldId('roomId')} label="Room" error={errors.roomId}>
              <select {...inputProps('roomId')} onChange={text('roomId')}>
                <option value="">No room</option>
                {roomOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </Field>
            <Field id={fieldId('instructorId')} label="Instructor" error={errors.instructorId}>
              <select {...inputProps('instructorId')} onChange={text('instructorId')}>
                <option value="">No instructor</option>
                {instructorOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </Field>
          </div>
        </section>

        {/* ---- Seats */}
        <section style={{ marginBottom: '24px' }}>
          <h3 style={sectionTitleStyle}>Seats</h3>
          <div style={grid}>
            <Field
              id={fieldId('capacity')}
              label="Number of seats"
              error={errors.capacity}
              hint="Leave blank for unlimited"
            >
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={500}
                step={1}
                {...inputProps('capacity', { hint: true })}
                onChange={text('capacity')}
              />
            </Field>
            <Field id={fieldId('status')} label="Status" error={errors.status}>
              <select {...inputProps('status')} onChange={text('status')}>
                {Object.entries(CLASS_STATUS).map(([value, { label }]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </Field>
            <Field id={fieldId('term')} label="Term (optional)" error={errors.term}>
              <input type="text" {...inputProps('term')} onChange={text('term')} autoComplete="off" maxLength={60} />
            </Field>
          </div>
        </section>

        {/* ---- Pricing & invoicing */}
        <section style={{ marginBottom: '8px' }}>
          <h3 style={sectionTitleStyle}>Pricing &amp; invoicing</h3>

          <fieldset
            style={{ border: 'none', margin: '0 0 16px', padding: 0, minWidth: 0 }}
            aria-describedby={errors.model ? `${fieldId('model')}-error` : undefined}
          >
            <legend style={{ ...labelStyle, padding: 0 }}>How is it priced?</legend>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {MODEL_OPTIONS.map((option, index) => {
                const selected = draft.model === option.value;
                const disabled = locked || busy;
                return (
                  <label key={option.value} style={radioCardStyle(selected, disabled)}>
                    <input
                      type="radio"
                      name="class-pricing-model"
                      id={index === 0 ? fieldId('model') : undefined}
                      value={option.value}
                      checked={selected}
                      disabled={disabled}
                      aria-invalid={errors.model ? 'true' : undefined}
                      onChange={() => {
                        setField('model', option.value);
                        if (!draft.timing) setField('timing', 'advance');
                      }}
                      style={{ width: '20px', height: '20px', margin: '2px 0 0', accentColor: BRAND, flexShrink: 0 }}
                    />
                    <span>
                      <span style={{ display: 'block', fontWeight: 600 }}>{option.label}</span>
                      <span style={{ display: 'block', fontSize: '13px', color: colors.textSoft }}>{option.example}</span>
                    </span>
                  </label>
                );
              })}
            </div>
            {errors.model && <p id={`${fieldId('model')}-error`} style={errorTextStyle}>{errors.model}</p>}
          </fieldset>

          <div style={{ marginBottom: '16px', maxWidth: isMobile ? 'none' : '320px' }}>
            <Field
              id={fieldId('amount')}
              label={{ flat: 'Price for the class', per_session: 'Price per session', monthly: 'Price per month' }[draft.model] || 'Price'}
              error={errors.amount}
            >
              <div style={{ position: 'relative' }}>
                <span
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    left: '14px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    fontSize: '16px',
                    color: colors.textMuted
                  }}
                >
                  $
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="0.00"
                  {...inputProps('amount', { disabled: locked })}
                  onChange={text('amount')}
                  style={{ ...inputProps('amount', { disabled: locked }).style, paddingLeft: '30px' }}
                />
              </div>
            </Field>
          </div>

          {draft.model ? (
            <div style={{ ...grid, marginBottom: '16px' }}>
              {draft.model === 'per_session' && (
                <Field id={fieldId('frequency')} label="How often to invoice" error={errors.frequency}>
                  <select
                    {...inputProps('frequency', { disabled: locked })}
                    value={resolveFrequency('per_session', draft.frequency)}
                    onChange={text('frequency')}
                  >
                    {PER_SESSION_FREQUENCY_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                </Field>
              )}
              <Field
                id={fieldId('timing')}
                label={draft.model === 'per_session' ? 'When to invoice' : 'Invoice'}
                error={errors.timing}
              >
                <select {...inputProps('timing', { disabled: locked })} onChange={text('timing')}>
                  {!draft.timing && <option value="">Choose when to invoice</option>}
                  {timingOptions.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </Field>
            </div>
          ) : (
            <p style={{ ...helpTextStyle, marginBottom: '16px' }}>Choose how the class is priced to set when families are invoiced.</p>
          )}

          <div style={{ marginBottom: '16px', maxWidth: isMobile ? 'none' : '420px' }}>
            <Field id={fieldId('registrationFeeTier')} label="Registration fee level" error={errors.registrationFeeTier}>
              <select {...inputProps('registrationFeeTier')} onChange={text('registrationFeeTier')}>
                <option value="">{defaultTierLabel}</option>
                {tiers.map((tier) => (
                  <option key={tier.id} value={tier.id}>{`${tier.label} · ${tier.amount.display}`}</option>
                ))}
              </select>
            </Field>
          </div>

          <div
            role="status"
            style={previewHasContent ? {
              padding: '12px 14px',
              border: `1px solid ${colors.line}`,
              backgroundColor: colors.panel,
              borderRadius: '8px',
              fontSize: '14px',
              color: colors.textBody,
              lineHeight: 1.5,
              minHeight: touchHeight
            } : undefined}
          >
            {previewResult && (
              <>
                {previewResult.sessions && <div style={{ fontWeight: 600 }}>{previewResult.sessions}</div>}
                {previewResult.sentence && <div>{previewResult.sentence}</div>}
                {previewResult.firstInvoice && <div style={{ color: colors.textSoft }}>{previewResult.firstInvoice}</div>}
              </>
            )}
            {previewMissing && (
              <span style={{ color: colors.textSoft }}>Choose meeting days, times, dates and a price to see a preview.</span>
            )}
            {previewFailed && (
              <span style={{ color: colors.textSoft }}>
                {previewUnavailableNotice
                  ? 'Preview unavailable until the highlighted fields are fixed.'
                  : 'Choose meeting days, times, dates and a price to see a preview.'}
              </span>
            )}
            {!previewResult && !previewFailed && previewChecking && (
              <span style={{ color: colors.textSoft }}>Checking…</span>
            )}
          </div>
        </section>
      </form>
    </Modal>
  );
};

const ClassFormModal = ({ isOpen, onClose, user, config, tutors, existingClass, isMobile, onSaved }) => {
  if (!isOpen) return null;
  return (
    <ClassFormInner
      key={existingClass?.id || 'new'}
      onClose={onClose}
      user={user}
      config={config}
      tutors={tutors}
      existingClass={existingClass || null}
      isMobile={isMobile}
      onSaved={onSaved}
    />
  );
};

export default ClassFormModal;
