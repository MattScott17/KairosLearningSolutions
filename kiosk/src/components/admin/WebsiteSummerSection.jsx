import { textSize, radius } from '../../styles/scale';
import { useRef, useState } from 'react';
import Button from '../ui/Button';
import useUnsaved from './useUnsaved';
import Notice from '../ui/Notice';
import { cardStyle, cardHeaderTitleStyle, helpTextStyle, smallInputStyle, errorTextStyle } from '../../styles/common';
import { EMPTY_SUMMER_PROGRAM, MAX_SUMMER_PROGRAMS, updateWebsiteContent } from '../../services/websiteService';
import { getCallableErrorInfo } from '../../services/callableErrors';
import { colors } from '@shared/colors.mjs';

// Admin > Website > Summer programs: the camps on the website's /summer page.
// Each program has a name, dates, a short description, and rows of times and
// prices. With no programs, the website shows its own "details coming soon".

let nextKey = 0;
const key = () => `s${nextKey++}`;
const withKeys = (programs) =>
  programs.map((p) => ({
    ...EMPTY_SUMMER_PROGRAM,
    ...p,
    key: key(),
    times: (p.times || []).map((r) => ({ ...r, key: key() })),
    prices: (p.prices || []).map((r) => ({ ...r, key: key() }))
  }));

const fieldLabel = { display: 'flex', flexDirection: 'column', gap: '4px', fontWeight: 600, fontSize: textSize.body };
const pairGrid = { display: 'grid', gridTemplateColumns: 'minmax(140px, 1fr) minmax(120px, 1fr) 72px', gap: '8px', alignItems: 'center' };

/** Label/value rows (times or prices) inside one program. */
const Rows = ({ title, programName, rows, labelHint, valueHint, addLabel, onChange }) => (
  <fieldset style={{ border: 'none', padding: 0, margin: '12px 0 0', minWidth: 0 }}>
    <legend style={{ fontWeight: 600, fontSize: textSize.body, padding: 0 }}>{title}</legend>
    <ul style={{ listStyle: 'none', padding: 0, margin: '6px 0 0', display: 'grid', gap: '6px' }}>
      {rows.map((row, index) => (
        <li key={row.key} style={pairGrid}>
          <input
            aria-label={`${programName} ${title.toLowerCase()} ${index + 1}, label`}
            placeholder={labelHint}
            value={row.label}
            onChange={(e) => onChange(rows.map((r) => (r.key === row.key ? { ...r, label: e.target.value } : r)))}
            style={smallInputStyle}
          />
          <input
            aria-label={`${programName} ${title.toLowerCase()} ${index + 1}`}
            placeholder={valueHint}
            value={row.value}
            onChange={(e) => onChange(rows.map((r) => (r.key === row.key ? { ...r, value: e.target.value } : r)))}
            style={smallInputStyle}
          />
          <Button variant="ghost" size="sm" onClick={() => onChange(rows.filter((r) => r.key !== row.key))}>
            Remove
          </Button>
        </li>
      ))}
    </ul>
    <Button variant="ghost" size="sm" onClick={() => onChange([...rows, { label: '', value: '', key: key() }])} style={{ marginTop: '6px' }}>
      {addLabel}
    </Button>
  </fieldset>
);

const WebsiteSummerSection = ({ user, initialSummer, unsavedRef, onSuccess }) => {
  const [year, setYear] = useState(String(initialSummer.year));
  const [intro, setIntro] = useState(initialSummer.intro || '');
  const [programs, setPrograms] = useState(() => withKeys(initialSummer.programs));
  const [fieldErrors, setFieldErrors] = useState({});
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const seenRef = useRef(initialSummer); // as loaded or last saved
  const [justSaved, setJustSaved] = useState(false);
  useUnsaved('summer', { year, intro, programs }, justSaved, unsavedRef);

  const touch = () => setJustSaved(false);
  const change = (programKey, patch) => {
    touch();
    setPrograms((prev) => prev.map((p) => (p.key === programKey ? { ...p, ...patch } : p)));
  };
  const remove = (programKey) => {
    touch();
    setPrograms((prev) => prev.filter((p) => p.key !== programKey));
  };
  const add = () => {
    touch();
    setPrograms((prev) => [...prev, ...withKeys([EMPTY_SUMMER_PROGRAM])]);
  };

  const save = async () => {
    setSaving(true);
    setSaveError('');
    setFieldErrors({});
    try {
      const strip = (rows) => rows.map(({ label, value }) => ({ label, value }));
      const summer = {
        year,
        intro,
        programs: programs.map(({ title, dates, description, times, prices, note }) => ({
          title, dates, description, note, times: strip(times), prices: strip(prices)
        }))
      };
      await updateWebsiteContent({ summer }, user, { summer: seenRef.current });
      seenRef.current = summer;
      // The server drops blank time and price rows; show the same.
      setPrograms((prev) => prev.map((p) => ({
        ...p,
        times: p.times.filter((r) => r.label.trim() || r.value.trim()),
        prices: p.prices.filter((r) => r.label.trim() || r.value.trim())
      })));
      setJustSaved(true);
      onSuccess?.('Summer programs saved. The website shows them within a few minutes.');
    } catch (error) {
      const info = getCallableErrorInfo(error);
      setFieldErrors(info.fields);
      setSaveError(Object.keys(info.fields).length > 0 ? 'Fix the programs marked below, then save again.' : info.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section style={cardStyle} aria-labelledby="website-summer-title">
      <h2 id="website-summer-title" style={{ ...cardHeaderTitleStyle, margin: 0 }}>Summer programs</h2>
      <p style={{ ...helpTextStyle, fontSize: textSize.body, marginTop: '6px' }}>
        The camps on the website&apos;s Summer page. With no programs here, the page says details are coming soon.
      </p>

      {saveError && <Notice tone="error" style={{ marginTop: '12px' }}>{saveError}</Notice>}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', marginTop: '12px' }}>
        <label style={fieldLabel}>
          Summer of
          <input inputMode="numeric" value={year} onChange={(e) => { touch(); setYear(e.target.value); }} style={{ ...smallInputStyle, width: '120px' }} />
          {fieldErrors.year && <span role="alert" style={errorTextStyle}>{fieldErrors.year}</span>}
        </label>
        <label style={{ ...fieldLabel, flex: '1 1 320px' }}>
          Intro (optional)
          <input value={intro} placeholder="One or two sentences above the programs" onChange={(e) => { touch(); setIntro(e.target.value); }} style={smallInputStyle} />
          {fieldErrors.intro && <span role="alert" style={errorTextStyle}>{fieldErrors.intro}</span>}
        </label>
      </div>

      <ol style={{ listStyle: 'none', padding: 0, margin: '16px 0 0', display: 'grid', gap: '12px' }}>
        {programs.map((program, index) => {
          const name = program.title.trim() || `Program ${index + 1}`;
          const error = fieldErrors[`programs.${index}`];
          return (
            <li key={program.key} aria-label={name} style={{ border: `1px solid ${colors.line}`, borderRadius: radius.box, padding: '14px' }}>
              {error && <p role="alert" style={errorTextStyle}>{error}</p>}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
                <label style={{ ...fieldLabel, flex: '1 1 240px' }}>
                  Name
                  <input aria-label={`Name of ${name}`} placeholder="Back-to-School Boot Camp" value={program.title} onChange={(e) => change(program.key, { title: e.target.value })} style={smallInputStyle} />
                </label>
                <label style={{ ...fieldLabel, flex: '1 1 240px' }}>
                  Dates
                  <input aria-label={`Dates of ${name}`} placeholder="July 19 to 23 and July 26 to 30" value={program.dates} onChange={(e) => change(program.key, { dates: e.target.value })} style={smallInputStyle} />
                </label>
              </div>
              <label style={{ ...fieldLabel, marginTop: '12px' }}>
                What it is
                <textarea aria-label={`Description of ${name}`} rows={2} value={program.description} onChange={(e) => change(program.key, { description: e.target.value })} style={{ ...smallInputStyle, resize: 'vertical', fontFamily: 'inherit' }} />
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '12px' }}>
                <Rows
                  title="Times"
                  programName={name}
                  rows={program.times}
                  labelHint="Morning session"
                  valueHint="9:30 AM to noon"
                  addLabel="Add a time"
                  onChange={(times) => change(program.key, { times })}
                />
                <Rows
                  title="Prices"
                  programName={name}
                  rows={program.prices}
                  labelHint="One week"
                  valueHint="$185"
                  addLabel="Add a price"
                  onChange={(prices) => change(program.key, { prices })}
                />
              </div>
              <label style={{ ...fieldLabel, marginTop: '12px' }}>
                Note (optional)
                <input aria-label={`Note for ${name}`} placeholder="Spots are limited. Call to reserve one." value={program.note} onChange={(e) => change(program.key, { note: e.target.value })} style={smallInputStyle} />
              </label>
              <Button variant="ghost" size="sm" onClick={() => remove(program.key)} aria-label={`Remove ${name}`} style={{ marginTop: '10px' }}>
                Remove program
              </Button>
            </li>
          );
        })}
      </ol>

      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '12px', flexWrap: 'wrap' }}>
        <Button variant="secondary" onClick={add} disabled={programs.length >= MAX_SUMMER_PROGRAMS}>Add a program</Button>
        <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save summer programs'}</Button>
        {justSaved && <span role="status" style={{ color: colors.success, fontSize: textSize.body }}>Summer programs saved</span>}
      </div>
    </section>
  );
};

export default WebsiteSummerSection;
