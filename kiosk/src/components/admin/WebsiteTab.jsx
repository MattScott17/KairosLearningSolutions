import { textSize } from '../../styles/scale';
import { useEffect, useRef, useState } from 'react';
import Button from '../ui/Button';
import useUnsaved from './useUnsaved';
import Notice from '../ui/Notice';
import { cardStyle, cardHeaderTitleStyle, inputStyle, helpTextStyle } from '../../styles/common';
import { WEEKDAYS } from '@shared/weekdays.mjs';
import { getWebsiteContent, updateWebsiteContent } from '../../services/websiteService';
import { getCallableErrorInfo } from '../../services/callableErrors';
import WebsiteCalendarSection from './WebsiteCalendarSection';
import WebsitePricesSection from './WebsitePricesSection';
import WebsiteSummerSection from './WebsiteSummerSection';
import { colors } from '@shared/colors.mjs';

// Admin > Website: what kairoslearningsolutions.com shows from the kiosk.
// Business hours (footer, contact page, Google listing data) and the school
// calendar (contact page, APEX breaks answer), program prices and the
// summer programs page.
// Classes need nothing here: the site already lists every open class from
// the Classes tab.

const STATUS_OPTIONS = [
  { value: 'open', label: 'Open' },
  { value: 'appointment', label: 'By appointment' },
  { value: 'closed', label: 'Closed' }
];

const rowStyle = {
  display: 'grid',
  gridTemplateColumns: 'minmax(96px, 120px) minmax(150px, 180px) 1fr',
  alignItems: 'center',
  gap: '12px',
  padding: '12px 0',
  borderTop: `1px solid ${colors.page}`,
  margin: 0,
  minWidth: 0
};

const WebsiteTab = ({ user, unsavedRef, onSuccess }) => {
  const [hours, setHours] = useState(null);
  const [calendar, setCalendar] = useState(null);
  const [saved, setSaved] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const seenRef = useRef(null); // as loaded or last saved
  const [justSaved, setJustSaved] = useState(false);
  useUnsaved('hours', hours, justSaved, unsavedRef);

  const load = async () => {
    setLoadError('');
    try {
      const content = await getWebsiteContent();
      const loaded = content.hours.map((h) => ({ ...h, opens: h.opens || '09:00', closes: h.closes || '18:00' }));
      setHours(loaded);
      seenRef.current = loaded;
      setSaved(content.hoursSaved);
      setCalendar(content);
    } catch (error) {
      console.error('Error loading website content:', error);
      setLoadError('The website settings could not be loaded.');
    }
  };

  useEffect(() => {
    // Reads Firestore once on open; load() only sets state after the read.
    void load();
  }, []);

  const change = (day, patch) => {
    setJustSaved(false);
    setHours((prev) => prev.map((h) => (h.day === day ? { ...h, ...patch } : h)));
    setFieldErrors((prev) => {
      if (!prev[day]) return prev;
      const next = { ...prev };
      delete next[day];
      return next;
    });
  };

  const save = async () => {
    setSaving(true);
    setSaveError('');
    setFieldErrors({});
    try {
      await updateWebsiteContent({ hours }, user, { hours: seenRef.current });
      seenRef.current = hours;
      setSaved(true);
      setJustSaved(true);
      onSuccess?.('Hours saved. The website shows them within a few minutes.');
    } catch (error) {
      const info = getCallableErrorInfo(error);
      setFieldErrors(info.fields);
      setSaveError(Object.keys(info.fields).length > 0 ? 'Fix the days marked below, then save again.' : info.message);
    } finally {
      setSaving(false);
    }
  };

  if (loadError) {
    return <Notice tone="error" onRetry={load}>{loadError}</Notice>;
  }
  if (!hours) {
    return <p role="status" style={{ color: colors.textMuted }}>Loading…</p>;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', maxWidth: '960px' }}>
      <section style={cardStyle} aria-labelledby="website-hours-title">
        <h2 id="website-hours-title" style={{ ...cardHeaderTitleStyle, margin: 0 }}>Business hours</h2>
        <p style={{ ...helpTextStyle, fontSize: textSize.body, marginTop: '6px' }}>
          Shown on the website footer and contact page, and to Google. Changes show on the website within a few minutes.
          {!saved && ' The website is using its built-in hours until you save here.'}
        </p>

        {saveError && <Notice tone="error" style={{ marginTop: '12px' }}>{saveError}</Notice>}

        <div style={{ marginTop: '12px' }}>
          {WEEKDAYS.map(({ key: day, long: name }) => {
            const h = hours.find((row) => row.day === day);
            const error = fieldErrors[day];
            return (
              <fieldset key={day} aria-label={name} style={{ ...rowStyle, border: 'none', borderTop: rowStyle.borderTop }}>
                <span style={{ fontWeight: 600 }}>{name}</span>
                <select
                  aria-label={`${name} status`}
                  value={h.status}
                  onChange={(e) => change(day, { status: e.target.value })}
                  style={inputStyle}
                >
                  {STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
                <span style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  {h.status === 'open' && (
                    <>
                      <input
                        type="time"
                        aria-label={`${name} opens`}
                        value={h.opens || ''}
                        onChange={(e) => change(day, { opens: e.target.value })}
                        style={{ ...inputStyle, width: 'auto' }}
                      />
                      <span aria-hidden="true">to</span>
                      <input
                        type="time"
                        aria-label={`${name} closes`}
                        value={h.closes || ''}
                        onChange={(e) => change(day, { closes: e.target.value })}
                        style={{ ...inputStyle, width: 'auto' }}
                      />
                    </>
                  )}
                </span>
                {error && (
                  <span role="alert" style={{ gridColumn: '1 / -1', color: colors.danger, fontSize: textSize.note }}>{error}</span>
                )}
              </fieldset>
            );
          })}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '16px' }}>
          <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save hours'}</Button>
          {justSaved && <span role="status" style={{ color: colors.success, fontSize: textSize.body }}>Hours saved</span>}
        </div>
      </section>

      {calendar && (
        <WebsiteCalendarSection
          user={user}
          unsavedRef={unsavedRef}
          initialCalendar={calendar.calendar}
          initiallySaved={calendar.calendarSaved}
          onSuccess={onSuccess}
        />
      )}

      {calendar && (
        <WebsitePricesSection
          user={user}
          unsavedRef={unsavedRef}
          initialPrices={calendar.prices}
          initiallySaved={calendar.pricesSaved}
          onSuccess={onSuccess}
        />
      )}

      {calendar && (
        <WebsiteSummerSection
          user={user}
          unsavedRef={unsavedRef}
          initialSummer={calendar.summer}
          onSuccess={onSuccess}
        />
      )}
    </div>
  );
};

export default WebsiteTab;
