import { textSize } from '../../styles/scale';
import { useRef, useState } from 'react';
import Button from '../ui/Button';
import useUnsaved from './useUnsaved';
import Notice from '../ui/Notice';
import { cardStyle, cardHeaderTitleStyle, helpTextStyle, smallInputStyle, errorTextStyle } from '../../styles/common';
import { CALENDAR_KINDS, updateWebsiteContent } from '../../services/websiteService';
import { getCallableErrorInfo } from '../../services/callableErrors';
import { colors } from '@shared/colors.mjs';

// Admin > Website > School calendar: the dates on the website's contact page
// calendar (first day, holidays, breaks, last day). Its own list, kept apart
// from the staff calendar, which holds tours and families' names.

let nextKey = 0;
const withKeys = (events) => events.map((e) => ({ ...e, end: e.end || '', key: `row${nextKey++}` }));

// One row per date. The list scrolls sideways on a narrow screen rather than stacking, so the
// columns always line up under their headings.
const rowGrid = {
  display: 'grid',
  gridTemplateColumns: 'minmax(160px, 2fr) minmax(140px, 1.2fr) minmax(130px, 1fr) minmax(130px, 1fr) 72px',
  gap: '8px',
  alignItems: 'center'
};
const columnHead = { fontSize: textSize.small, fontWeight: 600, color: colors.textSoft, textAlign: 'left' };

const WebsiteCalendarSection = ({ user, initialCalendar, initiallySaved, unsavedRef, onSuccess }) => {
  const [label, setLabel] = useState(initialCalendar.label);
  const [firstMonth, setFirstMonth] = useState(initialCalendar.firstMonth);
  const [rows, setRows] = useState(() => withKeys(initialCalendar.events));
  const [saved, setSaved] = useState(initiallySaved);
  const [fieldErrors, setFieldErrors] = useState({});
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const seenRef = useRef(initialCalendar); // as loaded or last saved
  const [justSaved, setJustSaved] = useState(false);
  useUnsaved('calendar', { label, firstMonth, rows }, justSaved, unsavedRef);

  const touch = () => setJustSaved(false);
  const change = (key, patch) => {
    touch();
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };
  const remove = (key) => {
    touch();
    setRows((prev) => prev.filter((r) => r.key !== key));
  };
  const add = () => {
    touch();
    setRows((prev) => [...prev, ...withKeys([{ start: '', end: '', label: '', kind: 'holiday' }])]);
  };

  const save = async () => {
    setSaving(true);
    setSaveError('');
    setFieldErrors({});
    try {
      const events = rows.map(({ start, end, label: name, kind }) => ({ start, end: end || null, label: name, kind }));
      const calendar = { label, firstMonth, events };
      await updateWebsiteContent({ calendar }, user, { calendar: seenRef.current });
      seenRef.current = calendar;
      // The server sorts by date; show the same order.
      setRows((prev) => [...prev].sort((a, b) => (a.start === b.start ? a.label.localeCompare(b.label) : (a.start < b.start ? -1 : 1))));
      setSaved(true);
      setJustSaved(true);
      onSuccess?.('School calendar saved. The website shows it within a few minutes.');
    } catch (error) {
      const info = getCallableErrorInfo(error);
      setFieldErrors(info.fields);
      setSaveError(Object.keys(info.fields).length > 0 ? 'Fix the dates marked below, then save again.' : info.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section style={cardStyle} aria-labelledby="website-calendar-title">
      <h2 id="website-calendar-title" style={{ ...cardHeaderTitleStyle, margin: 0 }}>School calendar</h2>
      <p style={{ ...helpTextStyle, fontSize: textSize.body, marginTop: '6px' }}>
        The first day, holidays, breaks and last day on the website&apos;s contact page. Leave the end date empty for a
        single day.
        {!saved && ' The website is using its built-in calendar until you save here.'}
      </p>

      {saveError && <Notice tone="error" style={{ marginTop: '12px' }}>{saveError}</Notice>}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', marginTop: '12px' }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontWeight: 600, fontSize: textSize.body }}>
          School year
          <input value={label} onChange={(e) => { touch(); setLabel(e.target.value); }} style={{ ...smallInputStyle, width: '180px' }} />
          {fieldErrors.label && <span role="alert" style={errorTextStyle}>{fieldErrors.label}</span>}
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontWeight: 600, fontSize: textSize.body }}>
          First month shown
          <input type="month" value={firstMonth} onChange={(e) => { touch(); setFirstMonth(e.target.value); }} style={{ ...smallInputStyle, width: '180px' }} />
          {fieldErrors.firstMonth && <span role="alert" style={errorTextStyle}>{fieldErrors.firstMonth}</span>}
        </label>
      </div>

      <div style={{ overflowX: 'auto', marginTop: '16px' }}>
      <div style={{ minWidth: '680px' }}>
      <div style={{ ...rowGrid, paddingBottom: '6px' }} aria-hidden="true">
        <span style={columnHead}>Name</span>
        <span style={columnHead}>Type</span>
        <span style={columnHead}>Starts</span>
        <span style={columnHead}>Ends (if longer)</span>
        <span />
      </div>
      <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        {rows.map((row, index) => {
          const error = fieldErrors[`events.${index}`];
          const name = row.label.trim() || `Date ${index + 1}`;
          return (
            <li key={row.key} aria-label={name} style={{ borderTop: `1px solid ${colors.page}`, padding: '8px 0' }}>
              <div style={rowGrid}>
                <input aria-label={`Name of ${name}`} placeholder="Name, like Winter break" value={row.label} onChange={(e) => change(row.key, { label: e.target.value })} style={smallInputStyle} />
                <select aria-label={`Type of ${name}`} value={row.kind} onChange={(e) => change(row.key, { kind: e.target.value })} style={smallInputStyle}>
                  {CALENDAR_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
                </select>
                <input type="date" aria-label={`Start of ${name}`} value={row.start} onChange={(e) => change(row.key, { start: e.target.value })} style={smallInputStyle} />
                <input type="date" aria-label={`End of ${name}`} value={row.end} onChange={(e) => change(row.key, { end: e.target.value })} style={smallInputStyle} />
                <Button variant="ghost" size="sm" onClick={() => remove(row.key)} aria-label={`Remove ${name}`}>Remove</Button>
              </div>
              {error && <p role="alert" style={errorTextStyle}>{error}</p>}
            </li>
          );
        })}
      </ul>
      </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '12px', flexWrap: 'wrap' }}>
        <Button variant="secondary" onClick={add}>Add a date</Button>
        <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save calendar'}</Button>
        {justSaved && <span role="status" style={{ color: colors.success, fontSize: textSize.body }}>Calendar saved</span>}
      </div>
    </section>
  );
};

export default WebsiteCalendarSection;
