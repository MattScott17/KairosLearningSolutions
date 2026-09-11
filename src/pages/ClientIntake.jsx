import { useState, useEffect, useCallback, useMemo } from 'react';
import Modal from '../components/Modal';
import { getSettings, updateSettings, subscribeToSettings, DEFAULT_LEAD_PHONE_SCRIPT } from '../services/settingsService';
import { getAllTutorAvailability } from '../services/tutorAvailabilityService';
import { getAllAccounts } from '../services/authService';
import { formatHourLabel } from '../services/roomsService';
import { GRADE_LEVELS } from '../constants/gradeLevels';
import { matchesTutor } from '../utils/tutorMatching';
import {
  listLeads,
  createLead,
  sendWaiverEmail,
  markLeadScheduled,
  markLeadTourScheduled,
  markLeadLost,
  markWaiverSigned,
  addLeadToSystemOnly
} from '../services/leadsService';

const STATUS_LABELS = {
  new: 'New Lead',
  waiver_sent: 'Waiver Sent',
  scheduled: 'Scheduled',
  tour_scheduled: 'Tour Scheduled',
  lost: 'Lost'
};

const STATUS_ORDER = ['new', 'waiver_sent', 'scheduled', 'tour_scheduled', 'lost'];

const DAYS = [
  { key: 'mon', label: 'Mon' },
  { key: 'tue', label: 'Tue' },
  { key: 'wed', label: 'Wed' },
  { key: 'thu', label: 'Thu' },
  { key: 'fri', label: 'Fri' },
  { key: 'sat', label: 'Sat' },
  { key: 'sun', label: 'Sun' }
];

const HOURS = Array.from({ length: 12 }, (_, i) => 8 + i); // 8am - 7pm start times

// Subjects where "Math"/"Other" alone doesn't say enough to schedule the
// right tutor — the exact course (e.g. "Algebra 2", not grade-level math)
// or the specific need (for "Other") has to go in Notes instead.
const SUBJECTS_NEEDING_NOTES_DETAIL = ['Math', 'Other'];

const OPERATIONS_CHECKLIST = [
  'Fill out the form with them while you\'re on the phone.',
  'While still on the phone, check tutor availability for the subject and find the right match.',
  'Tell the client they\'ll be booked in that slot, conditional on you confirming with the tutor and them filling out the form that gets emailed to them.',
  'Submit the New Lead form.',
  'Call the tutor to confirm the time.',
  'Schedule the student with that tutor.',
  'If they haven\'t filled out the emailed form after 24 hours, they\'ll get an automatic reminder. If it\'s still not filled out 24 hours after that, they\'ll get one more reminder — and if it\'s still not done, their session is automatically canceled.'
];

const EMPTY_INTAKE_FORM = {
  contactName: '',
  contactPhone: '',
  contactEmail: '',
  studentName: '',
  studentDob: '',
  studentGrade: '',
  subject: '',
  reason: '',
  availability: '',
  notes: ''
};

const cardStyle = {
  backgroundColor: 'white',
  borderRadius: '12px',
  padding: '20px',
  boxShadow: '0 1px 3px rgba(0,0,0,0.1)'
};

const inputStyle = {
  width: '100%',
  padding: '10px 12px',
  border: '1px solid #d1d5db',
  borderRadius: '8px',
  fontSize: '15px',
  boxSizing: 'border-box',
  outline: 'none'
};

const labelStyle = {
  display: 'block',
  fontSize: '13px',
  fontWeight: 600,
  color: '#374151',
  marginBottom: '6px'
};

const primaryButtonStyle = (disabled) => ({
  padding: '10px 16px',
  borderRadius: '8px',
  border: 'none',
  fontSize: '14px',
  fontWeight: 600,
  cursor: disabled ? 'default' : 'pointer',
  backgroundColor: '#4e6b35',
  color: 'white',
  opacity: disabled ? 0.6 : 1
});

const secondaryButtonStyle = {
  padding: '8px 14px',
  borderRadius: '8px',
  border: '1px solid #d1d5db',
  background: 'white',
  fontSize: '13px',
  fontWeight: 600,
  cursor: 'pointer',
  color: '#374151'
};

const dangerButtonStyle = {
  padding: '8px 14px',
  borderRadius: '8px',
  border: 'none',
  background: '#dc2626',
  color: 'white',
  fontSize: '13px',
  fontWeight: 600,
  cursor: 'pointer'
};

const ClientIntake = ({ user, onBack }) => {
  const [leads, setLeads] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [phoneScript, setPhoneScript] = useState(DEFAULT_LEAD_PHONE_SCRIPT);
  const [editingScript, setEditingScript] = useState(false);
  const [scriptDraft, setScriptDraft] = useState('');
  const [savingScript, setSavingScript] = useState(false);

  const [tutorSubjects, setTutorSubjects] = useState([]);
  const [activeTutors, setActiveTutors] = useState([]);
  const [tutorAvailability, setTutorAvailability] = useState([]);

  const [intakeForm, setIntakeForm] = useState(EMPTY_INTAKE_FORM);
  const [savingIntake, setSavingIntake] = useState(false);

  const [tourLead, setTourLead] = useState(null);
  const [tourAt, setTourAt] = useState('');
  const [savingTour, setSavingTour] = useState(false);

  const [scheduleLead, setScheduleLead] = useState(null);
  const [scheduleTutorId, setScheduleTutorId] = useState('');
  const [scheduleAt, setScheduleAt] = useState('');
  const [savingSchedule, setSavingSchedule] = useState(false);

  const [findSubject, setFindSubject] = useState('');
  const [findDay, setFindDay] = useState('');
  const [findHour, setFindHour] = useState('');

  const [actionLeadId, setActionLeadId] = useState(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const data = await listLeads(user);
      setLeads(data);
    } catch (err) {
      console.error('Failed to load leads:', err);
      setError('Failed to load leads.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    let mounted = true;
    getSettings().then((data) => {
      if (mounted) setPhoneScript(data.leadPhoneScript || DEFAULT_LEAD_PHONE_SCRIPT);
    });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeToSettings((data) => setTutorSubjects(data.tutorSubjects || []));
    return unsubscribe;
  }, []);

  const loadTutorRoster = useCallback(async () => {
    try {
      const [accounts, availability] = await Promise.all([getAllAccounts(), getAllTutorAvailability()]);
      setActiveTutors(accounts.filter((account) => account.isTutor && account.isActive !== false));
      setTutorAvailability(availability);
    } catch (err) {
      console.error('Failed to load tutor roster:', err);
    }
  }, []);

  useEffect(() => {
    loadTutorRoster();
  }, [loadTutorRoster]);

  useEffect(() => {
    if (!success && !error) return undefined;
    const timeout = setTimeout(() => {
      setSuccess('');
      setError('');
    }, 4000);
    return () => clearTimeout(timeout);
  }, [success, error]);

  const handleIntakeChange = (field, value) => {
    setIntakeForm((prev) => ({ ...prev, [field]: value }));
  };

  const startEditingScript = () => {
    setScriptDraft(phoneScript);
    setEditingScript(true);
  };

  const handleSaveScript = async () => {
    setSavingScript(true);
    try {
      await updateSettings({ leadPhoneScript: scriptDraft });
      setPhoneScript(scriptDraft);
      setEditingScript(false);
      setSuccess('Phone script updated.');
    } catch (err) {
      console.error('Failed to save phone script:', err);
      setError('Failed to save phone script.');
    } finally {
      setSavingScript(false);
    }
  };

  const handleCreateLead = async (e) => {
    e.preventDefault();
    if (!intakeForm.contactName.trim() || !intakeForm.contactEmail.trim() || !intakeForm.studentName.trim()) {
      setError('Contact name, contact email, and student name are required.');
      return;
    }
    setSavingIntake(true);
    try {
      await createLead(intakeForm, user);
      setIntakeForm(EMPTY_INTAKE_FORM);
      setSuccess('Lead added.');
      await refresh();
    } catch (err) {
      console.error('Failed to create lead:', err);
      setError(err.message || 'Failed to create lead.');
    } finally {
      setSavingIntake(false);
    }
  };

  const handleSendWaiver = async (lead) => {
    setActionLeadId(lead.id);
    setError('');
    try {
      await sendWaiverEmail(lead.id, user);
      setSuccess(`Waiver email sent to ${lead.contactName}.`);
      await refresh();
    } catch (err) {
      console.error('Failed to send waiver email:', err);
      setError(err.message || 'Failed to send waiver email.');
    } finally {
      setActionLeadId(null);
    }
  };

  const handleMarkLost = async (lead) => {
    setActionLeadId(lead.id);
    setError('');
    try {
      await markLeadLost(lead.id, user);
      setSuccess(`${lead.contactName} marked as lost.`);
      await refresh();
    } catch (err) {
      console.error('Failed to mark lead lost:', err);
      setError(err.message || 'Failed to update lead.');
    } finally {
      setActionLeadId(null);
    }
  };

  const handleAddToSystemOnly = async (lead) => {
    setActionLeadId(lead.id);
    setError('');
    try {
      await addLeadToSystemOnly(lead.id, user);
      setSuccess(`${lead.studentName} added to the system — no waiver sent yet.`);
      await refresh();
    } catch (err) {
      console.error('Failed to add lead to system:', err);
      setError(err.message || 'Failed to add lead to system.');
    } finally {
      setActionLeadId(null);
    }
  };

  const handleMarkWaiverSigned = async (lead) => {
    setActionLeadId(lead.id);
    setError('');
    try {
      await markWaiverSigned(lead.id, user);
      setSuccess(`${lead.contactName}'s waiver marked signed.`);
      await refresh();
    } catch (err) {
      console.error('Failed to mark waiver signed:', err);
      setError(err.message || 'Failed to update lead.');
    } finally {
      setActionLeadId(null);
    }
  };

  const openTourModal = (lead) => {
    setTourLead(lead);
    setTourAt('');
  };

  const handleScheduleTour = async (e) => {
    e.preventDefault();
    if (!tourAt) {
      setError('Pick a tour date/time.');
      return;
    }
    setSavingTour(true);
    try {
      await markLeadTourScheduled(tourLead.id, tourAt, user);
      setSuccess(`Tour scheduled for ${tourLead.contactName}.`);
      setTourLead(null);
      await refresh();
    } catch (err) {
      console.error('Failed to schedule tour:', err);
      setError(err.message || 'Failed to schedule tour.');
    } finally {
      setSavingTour(false);
    }
  };

  const openScheduleModal = (lead) => {
    setScheduleLead(lead);
    setScheduleTutorId('');
    setScheduleAt('');
  };

  // Derives { dayKey, hour } from a datetime-local value's actual local
  // day-of-week/hour, for matching against weeklyAvailability.
  const scheduleAtDayHour = useMemo(() => {
    if (!scheduleAt) return { day: '', hour: null };
    const dt = new Date(scheduleAt);
    if (Number.isNaN(dt.getTime())) return { day: '', hour: null };
    const dayKey = DAYS[(dt.getDay() + 6) % 7].key; // getDay(): 0=Sun; DAYS starts Mon
    return { day: dayKey, hour: dt.getHours() };
  }, [scheduleAt]);

  const sortedTutorOptions = useMemo(() => {
    const withMatch = activeTutors.map((tutor) => {
      const availability = tutorAvailability.find((a) => a.employeeId === tutor.id);
      const match = matchesTutor({
        availability,
        subject: scheduleLead?.subject || '',
        gradeLevel: scheduleLead?.studentGrade || '',
        day: scheduleAtDayHour.day,
        hour: scheduleAtDayHour.hour
      });
      return { tutor, availability, match };
    });
    return withMatch.sort((a, b) => (b.match.isMatch ? 1 : 0) - (a.match.isMatch ? 1 : 0));
  }, [activeTutors, tutorAvailability, scheduleLead, scheduleAtDayHour]);

  const selectedTutorOption = sortedTutorOptions.find((opt) => opt.tutor.id === scheduleTutorId);
  const scheduleTimeWarning = scheduleTutorId && scheduleAt && selectedTutorOption && !selectedTutorOption.match.timeMatch;

  const handleMarkScheduled = async (e) => {
    e.preventDefault();
    if (!scheduleTutorId || !scheduleAt) {
      setError('Tutor and session date/time are required.');
      return;
    }
    const tutorName = selectedTutorOption?.tutor.name || '';
    setSavingSchedule(true);
    try {
      await markLeadScheduled(scheduleLead.id, tutorName, scheduleAt, user);
      setSuccess(`${scheduleLead.contactName} scheduled with ${tutorName}.`);
      setScheduleLead(null);
      await refresh();
    } catch (err) {
      console.error('Failed to mark lead scheduled:', err);
      setError(err.message || 'Failed to schedule session.');
    } finally {
      setSavingSchedule(false);
    }
  };

  const findTutorResults = useMemo(() => {
    if (!findSubject && !findDay) return [];
    return activeTutors
      .map((tutor) => {
        const availability = tutorAvailability.find((a) => a.employeeId === tutor.id);
        const match = matchesTutor({
          availability,
          subject: findSubject,
          gradeLevel: '',
          day: findDay,
          hour: findHour === '' ? null : Number(findHour)
        });
        return { tutor, availability, match };
      })
      .filter((entry) => entry.match.isMatch);
  }, [activeTutors, tutorAvailability, findSubject, findDay, findHour]);

  const leadsByStatus = STATUS_ORDER.reduce((acc, status) => {
    acc[status] = leads.filter((lead) => lead.status === status);
    return acc;
  }, {});

  const scriptLines = phoneScript.split('\n').filter((line) => line.trim());

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#f3f4f6', padding: '24px' }}>
      <div style={{ maxWidth: '1100px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '20px' }}>

        <div style={{
          backgroundColor: '#4e6b35',
          color: 'white',
          padding: '20px 24px',
          borderRadius: '12px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '12px'
        }}>
          <div>
            <h2 style={{ fontSize: '20px', fontWeight: 700, margin: '0 0 4px' }}>Client Intake</h2>
            <p style={{ fontSize: '14px', opacity: 0.85, margin: 0 }}>Turn a phone call into a scheduled tutoring session</p>
          </div>
          <button onClick={onBack} style={{ ...secondaryButtonStyle, backgroundColor: 'rgba(255,255,255,0.15)', color: 'white', border: 'none' }}>
            Back to Dashboard
          </button>
        </div>

        {(error || success) && (
          <div style={{
            padding: '12px 16px',
            borderRadius: '8px',
            backgroundColor: error ? '#fef2f2' : '#f0fdf4',
            color: error ? '#dc2626' : '#16a34a',
            fontSize: '14px',
            fontWeight: 600
          }}>
            {error || success}
          </div>
        )}

        {/* Script + operations checklist (left) + New Lead form (right), side by side so
            staff can read the script/steps while filling out the form during the call. */}
        <div style={{ display: 'flex', gap: '20px', flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <div style={{ flex: '1 1 380px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div style={cardStyle}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                <h3 style={{ fontSize: '16px', fontWeight: 700, margin: 0 }}>Phone Script</h3>
                {!editingScript && (
                  <button onClick={startEditingScript} style={secondaryButtonStyle}>Edit</button>
                )}
              </div>

              {editingScript ? (
                <div>
                  <textarea
                    style={{ ...inputStyle, minHeight: '260px', resize: 'vertical', fontFamily: 'inherit' }}
                    value={scriptDraft}
                    onChange={(e) => setScriptDraft(e.target.value)}
                  />
                  <p style={{ fontSize: '12px', color: '#9ca3af', margin: '6px 0 0' }}>One step per line.</p>
                  <div style={{ display: 'flex', gap: '10px', marginTop: '12px' }}>
                    <button type="button" onClick={() => setEditingScript(false)} style={secondaryButtonStyle}>Cancel</button>
                    <button type="button" onClick={handleSaveScript} disabled={savingScript} style={primaryButtonStyle(savingScript)}>
                      {savingScript ? 'Saving…' : 'Save Script'}
                    </button>
                  </div>
                </div>
              ) : (
                <ol style={{ margin: 0, paddingLeft: '20px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {scriptLines.map((line, idx) => (
                    <li key={idx} style={{ fontSize: '14px', color: '#374151', lineHeight: 1.5 }}>{line}</li>
                  ))}
                </ol>
              )}
            </div>

            <div style={cardStyle}>
              <h3 style={{ fontSize: '16px', fontWeight: 700, margin: '0 0 12px' }}>What To Do</h3>
              <ol style={{ margin: 0, paddingLeft: '20px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {OPERATIONS_CHECKLIST.map((step, idx) => (
                  <li key={idx} style={{ fontSize: '14px', color: '#374151', lineHeight: 1.5 }}>{step}</li>
                ))}
              </ol>
            </div>

            <div style={cardStyle}>
              <h3 style={{ fontSize: '16px', fontWeight: 700, margin: '0 0 12px' }}>Find a Tutor</h3>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '12px' }}>
                <select style={inputStyle} value={findSubject} onChange={(e) => setFindSubject(e.target.value)}>
                  <option value="">Any subject</option>
                  {tutorSubjects.map((option) => (
                    <option key={option} value={option}>{option}</option>
                  ))}
                </select>
                <select style={inputStyle} value={findDay} onChange={(e) => setFindDay(e.target.value)}>
                  <option value="">Any day</option>
                  {DAYS.map((d) => (
                    <option key={d.key} value={d.key}>{d.label}</option>
                  ))}
                </select>
                <select style={{ ...inputStyle, gridColumn: '1 / -1' }} value={findHour} onChange={(e) => setFindHour(e.target.value)}>
                  <option value="">Any time</option>
                  {HOURS.map((h) => (
                    <option key={h} value={h}>{formatHourLabel(h)}</option>
                  ))}
                </select>
              </div>
              {!findSubject && !findDay ? (
                <p style={{ fontSize: '13px', color: '#9ca3af', margin: 0 }}>Pick a subject or day to search.</p>
              ) : findTutorResults.length === 0 ? (
                <p style={{ fontSize: '13px', color: '#9ca3af', margin: 0 }}>No tutors match. Try broadening the search.</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {findTutorResults.map(({ tutor, availability }) => (
                    <div key={tutor.id} style={{ border: '1px solid #e5e7eb', borderRadius: '8px', padding: '10px 12px' }}>
                      <div style={{ fontSize: '14px', fontWeight: 600 }}>{tutor.name}</div>
                      <div style={{ fontSize: '12px', color: '#6b7280', marginTop: '2px' }}>
                        {(availability?.subjects || []).map((row) => `${row.subject} (${row.gradeMin}–${row.gradeMax})`).join(', ') || 'No subjects set'}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div style={{ ...cardStyle, flex: '1 1 420px' }}>
            <h3 style={{ fontSize: '16px', fontWeight: 700, margin: '0 0 12px' }}>New Lead</h3>
            <form onSubmit={handleCreateLead}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
                <div>
                  <label style={labelStyle}>Contact Name *</label>
                  <input style={inputStyle} value={intakeForm.contactName} onChange={(e) => handleIntakeChange('contactName', e.target.value)} required />
                </div>
                <div>
                  <label style={labelStyle}>Contact Phone</label>
                  <input style={inputStyle} value={intakeForm.contactPhone} onChange={(e) => handleIntakeChange('contactPhone', e.target.value)} />
                </div>
                <div>
                  <label style={labelStyle}>Contact Email *</label>
                  <input type="email" style={inputStyle} value={intakeForm.contactEmail} onChange={(e) => handleIntakeChange('contactEmail', e.target.value)} required />
                </div>
                <div>
                  <label style={labelStyle}>Student Name *</label>
                  <input style={inputStyle} value={intakeForm.studentName} onChange={(e) => handleIntakeChange('studentName', e.target.value)} required />
                </div>
                <div>
                  <label style={labelStyle}>Date of Birth</label>
                  <input type="date" style={inputStyle} value={intakeForm.studentDob} onChange={(e) => handleIntakeChange('studentDob', e.target.value)} />
                </div>
                <div>
                  <label style={labelStyle}>Student Grade</label>
                  <input
                    style={inputStyle}
                    list="grade-levels-list"
                    value={intakeForm.studentGrade}
                    onChange={(e) => handleIntakeChange('studentGrade', e.target.value)}
                    placeholder="Type to search…"
                  />
                  <datalist id="grade-levels-list">
                    {GRADE_LEVELS.map((grade) => (
                      <option key={grade} value={grade} />
                    ))}
                  </datalist>
                </div>
                <div style={{ gridColumn: '1 / -1' }}>
                  <label style={labelStyle}>Subject</label>
                  <select style={inputStyle} value={intakeForm.subject} onChange={(e) => handleIntakeChange('subject', e.target.value)}>
                    <option value="">Select a subject…</option>
                    {tutorSubjects.map((option) => (
                      <option key={option} value={option}>{option}</option>
                    ))}
                  </select>
                  {SUBJECTS_NEEDING_NOTES_DETAIL.includes(intakeForm.subject) && (
                    <p style={{ fontSize: '12px', color: '#d97706', fontWeight: 600, margin: '6px 0 0' }}>
                      {intakeForm.subject === 'Math'
                        ? 'If this isn\'t grade-level math, name the exact course (e.g. "Algebra 2", "Pre-Calc") in Notes below.'
                        : 'Since you selected "Other," specify exactly what\'s needed in Notes below.'}
                    </p>
                  )}
                </div>
                <div>
                  <label style={labelStyle}>Availability</label>
                  <input style={inputStyle} placeholder="Tues/Thurs after 4pm" value={intakeForm.availability} onChange={(e) => handleIntakeChange('availability', e.target.value)} />
                </div>
                <div>
                  <label style={labelStyle}>Reason for Calling</label>
                  <input style={inputStyle} value={intakeForm.reason} onChange={(e) => handleIntakeChange('reason', e.target.value)} />
                </div>
                <div style={{ gridColumn: '1 / -1' }}>
                  <label style={labelStyle}>
                    Notes
                    {SUBJECTS_NEEDING_NOTES_DETAIL.includes(intakeForm.subject) && (
                      <span style={{ color: '#d97706' }}> — specify the {intakeForm.subject === 'Math' ? 'exact math course' : 'specific subject/need'} here</span>
                    )}
                  </label>
                  <textarea
                    style={{
                      ...inputStyle,
                      minHeight: '70px',
                      resize: 'vertical',
                      border: SUBJECTS_NEEDING_NOTES_DETAIL.includes(intakeForm.subject) && !intakeForm.notes.trim()
                        ? '1px solid #d97706'
                        : inputStyle.border
                    }}
                    value={intakeForm.notes}
                    onChange={(e) => handleIntakeChange('notes', e.target.value)}
                    placeholder={
                      intakeForm.subject === 'Math'
                        ? 'e.g. "Algebra 2" — leave blank only if this is grade-level math'
                        : intakeForm.subject === 'Other'
                          ? 'What does the student need help with?'
                          : ''
                    }
                  />
                </div>
              </div>
              <button type="submit" disabled={savingIntake} style={{ ...primaryButtonStyle(savingIntake), width: '100%', marginTop: '16px' }}>
                {savingIntake ? 'Saving…' : 'Add Lead'}
              </button>
            </form>
          </div>
        </div>

        <div>
          <button onClick={refresh} style={secondaryButtonStyle} disabled={loading}>
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>

        {STATUS_ORDER.map((status) => (
          <div key={status} style={cardStyle}>
            <h3 style={{ fontSize: '15px', fontWeight: 700, margin: '0 0 12px', color: '#111827' }}>
              {STATUS_LABELS[status]} ({leadsByStatus[status].length})
            </h3>
            {leadsByStatus[status].length === 0 ? (
              <p style={{ fontSize: '13px', color: '#9ca3af', margin: 0 }}>No leads in this stage.</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {leadsByStatus[status].map((lead) => (
                  <div key={lead.id} style={{
                    border: '1px solid #e5e7eb',
                    borderRadius: '10px',
                    padding: '14px 16px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '10px'
                  }}>
                    <div>
                      <div style={{ fontSize: '15px', fontWeight: 600 }}>{lead.studentName} — {lead.subject || 'Subject not set'}</div>
                      <div style={{ fontSize: '13px', color: '#6b7280', marginTop: '2px' }}>
                        {lead.contactName} · {lead.contactPhone} · {lead.contactEmail}
                      </div>
                      {lead.availability && (
                        <div style={{ fontSize: '12px', color: '#9ca3af', marginTop: '2px' }}>Availability: {lead.availability}</div>
                      )}
                      {status === 'scheduled' && (
                        <div style={{ fontSize: '12px', color: '#16a34a', marginTop: '4px', fontWeight: 600 }}>
                          Tutor: {lead.scheduledTutor} · {lead.scheduledAt}
                        </div>
                      )}
                      {status === 'tour_scheduled' && (
                        <div style={{ fontSize: '12px', color: '#2563eb', marginTop: '4px', fontWeight: 600 }}>
                          Tour: {lead.tourAt}
                        </div>
                      )}
                      {status === 'waiver_sent' && (
                        <div style={{ fontSize: '12px', color: '#d97706', marginTop: '4px' }}>
                          Reminders sent: {lead.reminderCount || 0}
                        </div>
                      )}
                      {lead.addedToSystemAt && (
                        <div style={{ fontSize: '12px', color: '#9ca3af', marginTop: '2px' }}>
                          Added to system {new Date(lead.addedToSystemAt).toLocaleDateString()}
                        </div>
                      )}
                      {!lead.waiverSigned && (
                        <div style={{
                          display: 'inline-block',
                          marginTop: '6px',
                          padding: '3px 10px',
                          borderRadius: '999px',
                          backgroundColor: '#fef2f2',
                          color: '#dc2626',
                          fontSize: '12px',
                          fontWeight: 700
                        }}>
                          ⚠ Waiver Not Signed
                        </div>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                      {status === 'new' && (
                        <>
                          <button
                            onClick={() => handleSendWaiver(lead)}
                            disabled={actionLeadId === lead.id}
                            style={primaryButtonStyle(actionLeadId === lead.id)}
                          >
                            Send Waiver
                          </button>
                          <button onClick={() => openTourModal(lead)} style={secondaryButtonStyle}>
                            Schedule Tour
                          </button>
                          <button
                            onClick={() => handleAddToSystemOnly(lead)}
                            disabled={actionLeadId === lead.id || !!lead.addedToSystemAt}
                            style={secondaryButtonStyle}
                          >
                            {lead.addedToSystemAt ? 'Added to System' : 'Add to System Only'}
                          </button>
                        </>
                      )}
                      {status === 'waiver_sent' && (
                        <>
                          <button onClick={() => openScheduleModal(lead)} style={primaryButtonStyle(false)}>
                            Mark Scheduled
                          </button>
                          {!lead.waiverSigned && (
                            <button
                              onClick={() => handleMarkWaiverSigned(lead)}
                              disabled={actionLeadId === lead.id}
                              style={secondaryButtonStyle}
                            >
                              Mark Waiver Signed
                            </button>
                          )}
                          <button
                            onClick={() => handleMarkLost(lead)}
                            disabled={actionLeadId === lead.id}
                            style={dangerButtonStyle}
                          >
                            Mark Lost
                          </button>
                        </>
                      )}
                      {status === 'tour_scheduled' && (
                        <>
                          <button onClick={() => openScheduleModal(lead)} style={primaryButtonStyle(false)}>
                            Mark Scheduled
                          </button>
                          {!lead.waiverSigned && (
                            <button
                              onClick={() => handleMarkWaiverSigned(lead)}
                              disabled={actionLeadId === lead.id}
                              style={secondaryButtonStyle}
                            >
                              Mark Waiver Signed
                            </button>
                          )}
                          <button
                            onClick={() => handleMarkLost(lead)}
                            disabled={actionLeadId === lead.id}
                            style={dangerButtonStyle}
                          >
                            Mark Lost
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Schedule Tour Modal */}
      <Modal isOpen={!!tourLead} onClose={() => setTourLead(null)} title="Schedule Tour" size="sm">
        <form onSubmit={handleScheduleTour}>
          <label style={labelStyle}>Tour Date &amp; Time</label>
          <input
            type="datetime-local"
            style={inputStyle}
            value={tourAt}
            onChange={(e) => setTourAt(e.target.value)}
            required
          />
          <div style={{ display: 'flex', gap: '12px', marginTop: '20px' }}>
            <button type="button" onClick={() => setTourLead(null)} style={{ ...secondaryButtonStyle, flex: 1 }}>Cancel</button>
            <button type="submit" disabled={savingTour} style={{ ...primaryButtonStyle(savingTour), flex: 1 }}>
              {savingTour ? 'Saving…' : 'Schedule Tour'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Mark Scheduled Modal */}
      <Modal isOpen={!!scheduleLead} onClose={() => setScheduleLead(null)} title="Mark Scheduled" size="sm">
        {scheduleLead && !scheduleLead.waiverSigned && (
          <div style={{
            padding: '12px 14px',
            borderRadius: '8px',
            backgroundColor: '#fef2f2',
            border: '2px solid #dc2626',
            color: '#dc2626',
            fontSize: '14px',
            fontWeight: 700,
            marginBottom: '16px'
          }}>
            ⚠ This family's waiver has NOT been marked signed yet.
          </div>
        )}
        <form onSubmit={handleMarkScheduled}>
          <div style={{ marginBottom: '14px' }}>
            <label style={labelStyle}>Tutor</label>
            <select style={inputStyle} value={scheduleTutorId} onChange={(e) => setScheduleTutorId(e.target.value)} required>
              <option value="">Select a tutor…</option>
              {sortedTutorOptions.map(({ tutor, match }) => (
                <option key={tutor.id} value={tutor.id}>
                  {match.isMatch ? '✓ ' : ''}{tutor.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label style={labelStyle}>Session Date &amp; Time</label>
            <input
              type="datetime-local"
              style={inputStyle}
              value={scheduleAt}
              onChange={(e) => setScheduleAt(e.target.value)}
              required
            />
          </div>
          {scheduleTimeWarning && (
            <p style={{ fontSize: '12px', color: '#d97706', fontWeight: 600, margin: '8px 0 0' }}>
              This tutor's stored availability doesn't cover the chosen time — you can still schedule if you've confirmed with them by phone.
            </p>
          )}
          <div style={{ display: 'flex', gap: '12px', marginTop: '20px' }}>
            <button type="button" onClick={() => setScheduleLead(null)} style={{ ...secondaryButtonStyle, flex: 1 }}>Cancel</button>
            <button type="submit" disabled={savingSchedule} style={{ ...primaryButtonStyle(savingSchedule), flex: 1 }}>
              {savingSchedule ? 'Saving…' : 'Mark Scheduled'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default ClientIntake;
