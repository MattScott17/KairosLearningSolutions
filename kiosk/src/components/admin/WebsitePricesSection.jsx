import { textSize } from '../../styles/scale';
import { useRef, useState } from 'react';
import Button from '../ui/Button';
import useUnsaved from './useUnsaved';
import Notice from '../ui/Notice';
import { cardStyle, cardHeaderTitleStyle, helpTextStyle, errorTextStyle } from '../../styles/common';
import { PRICE_GROUPS, HOMESCHOOL_LEVELS, HOMESCHOOL_HOURS, updateWebsiteContent } from '../../services/websiteService';
import { getCallableErrorInfo } from '../../services/callableErrors';
import { colors } from '@shared/colors.mjs';
import MoneyInput from '../ui/MoneyInput';

// Admin > Website > Prices: every program price the website shows. One box
// per price (dollars), never free text, so an edit can't break a page.


const DollarInput = ({ label, value, onChange, error }) => (
  <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: textSize.body }}>
    <span style={{ fontWeight: 600 }}>{label}</span>
    <MoneyInput width="130px" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} invalid={Boolean(error)} />
    {error && <span role="alert" style={errorTextStyle}>{error}</span>}
  </label>
);

const WebsitePricesSection = ({ user, initialPrices, initiallySaved, unsavedRef, onSuccess }) => {
  const [prices, setPrices] = useState(initialPrices);
  const [saved, setSaved] = useState(initiallySaved);
  const [fieldErrors, setFieldErrors] = useState({});
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const seenRef = useRef(initialPrices); // as loaded or last saved
  const [justSaved, setJustSaved] = useState(false);
  useUnsaved('prices', prices, justSaved, unsavedRef);

  const set = (key, value) => {
    setJustSaved(false);
    setPrices((prev) => ({ ...prev, [key]: value }));
  };
  const setCell = (level, i, value) => {
    setJustSaved(false);
    setPrices((prev) => ({
      ...prev,
      homeschool: { ...prev.homeschool, [level]: prev.homeschool[level].map((v, j) => (j === i ? value : v)) }
    }));
  };

  const save = async () => {
    setSaving(true);
    setSaveError('');
    setFieldErrors({});
    try {
      await updateWebsiteContent({ prices }, user, { prices: seenRef.current });
      seenRef.current = prices;
      setSaved(true);
      setJustSaved(true);
      onSuccess?.('Prices saved. The website shows them within a few minutes.');
    } catch (error) {
      const info = getCallableErrorInfo(error);
      setFieldErrors(info.fields);
      setSaveError(Object.keys(info.fields).length > 0 ? 'Fix the prices marked below, then save again.' : info.message);
    } finally {
      setSaving(false);
    }
  };

  const tableErrors = Object.entries(fieldErrors).filter(([k]) => k.startsWith('homeschool.'));

  return (
    <section style={cardStyle} aria-labelledby="website-prices-title">
      <h2 id="website-prices-title" style={{ ...cardHeaderTitleStyle, margin: 0 }}>Prices</h2>
      <p style={{ ...helpTextStyle, fontSize: textSize.body, marginTop: '6px' }}>
        Every program price on the website. Class prices come from each class in the Classes tab.
        {!saved && ' The website is using its built-in prices until you save here.'}
      </p>

      {saveError && <Notice tone="error" style={{ marginTop: '12px' }}>{saveError}</Notice>}

      {PRICE_GROUPS.map((group) => (
        <fieldset key={group.title} style={{ border: 'none', borderTop: `1px solid ${colors.page}`, padding: '12px 0 4px', margin: '12px 0 0' }}>
          <legend style={{ fontWeight: 700, fontSize: textSize.roomy, padding: 0 }}>{group.title}</legend>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', marginTop: '8px' }}>
            {group.fields.map((f) => (
              <DollarInput key={f.key} label={f.label} value={prices[f.key]} onChange={(v) => set(f.key, v)} error={fieldErrors[f.key]} />
            ))}
          </div>
        </fieldset>
      ))}

      <fieldset style={{ border: 'none', borderTop: `1px solid ${colors.page}`, padding: '12px 0 4px', margin: '12px 0 0' }}>
        <legend style={{ fontWeight: 700, fontSize: textSize.roomy, padding: 0 }}>Homeschool Support, per month</legend>
        <div style={{ overflowX: 'auto', marginTop: '8px' }}>
          <table style={{ borderCollapse: 'collapse', fontSize: textSize.body }}>
            <thead>
              <tr>
                <th scope="col" style={{ textAlign: 'left', padding: '4px 8px', color: colors.textSoft }}>Hours a month</th>
                {HOMESCHOOL_LEVELS.map((level) => (
                  <th key={level} scope="col" style={{ textAlign: 'left', padding: '4px 8px', color: colors.textSoft }}>Level {level}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {HOMESCHOOL_HOURS.map((hours, i) => (
                <tr key={hours}>
                  <th scope="row" style={{ textAlign: 'left', padding: '4px 8px' }}>{hours} hours</th>
                  {HOMESCHOOL_LEVELS.map((level) => {
                    const bad = Boolean(fieldErrors[`homeschool.${level}.${i}`]);
                    return (
                      <td key={level} style={{ padding: '4px 8px' }}>
                        <MoneyInput
                          width="110px"
                          invalid={bad}
                            aria-label={`Level ${level}, ${hours} hours`}
                            aria-invalid={bad || undefined}
                            value={prices.homeschool[level][i] ?? ''}
                            onChange={(e) => setCell(level, i, e.target.value)}
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {tableErrors.map(([k, msg]) => <p key={k} role="alert" style={errorTextStyle}>{msg}</p>)}
      </fieldset>

      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '16px' }}>
        <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save prices'}</Button>
        {justSaved && <span role="status" style={{ color: colors.success, fontSize: textSize.body }}>Prices saved</span>}
      </div>
    </section>
  );
};

export default WebsitePricesSection;
