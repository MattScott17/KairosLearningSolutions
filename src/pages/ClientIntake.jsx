import { useState, useEffect, useCallback } from 'react';
import Modal from '../components/Modal';
import {
  listLeads,
  createLead,
  sendWaiverEmail,
  markLeadScheduled,
  markLeadTourScheduled,
  markLeadLost
} from '../services/leadsService';

const STATUS_LABELS = {
  new: 'New Lead',
  waiver_sent: 'Waiver Sent',
  scheduled: 'Scheduled',
  tour_scheduled: 'Tour Scheduled',
  lost: 'Lost'
};

const STATUS_ORDER = ['new', 'waiver_sent', 'scheduled', 'tour_scheduled', 'lost'];

const EMPTY_INTAKE_FORM = {
  contactName: '',
  contactPhone: '',
  contactEmail: '',
  studentName: '',
  studentAge: '',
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

const PHONE_SCRIPT = [
  'Greeting: "Thanks for calling [Center Name], this is [Your Name] — how can I help?"',
  'If asking about tutoring: "What subject is your student looking for help with — math, science, history, or something else?"',
  'Get the basics: student\'s name, age, and grade.',
  'Ask the reason for calling: "What brought you to look for tutoring right now?"',
  'Get availability: "What days and times generally work best for your family?"',
  'Get contact info: best phone number and email address.',
  'Set expectations: "I\'ll get you set up in our system, and if you\'re ready, I can find a tutor and get you scheduled today — or if you\'d rather see the space first, I can set up a tour right now."'
];

const ClientIntake = ({ user, onBack }) => {
  const [leads, setLeads] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [scriptOpen, setScriptOpen] = useState(true);

  const [showIntakeModal, setShowIntakeModal] = useState(false);
  const [intakeForm, setIntakeForm] = useState(EMPTY_INTAKE_FORM);
  const [savingIntake, setSavingIntake] = useState(false);

  const [tourLead, setTourLead] = useState(null);
  const [tourAt, setTourAt] = useState('');
  const [savingTour, setSavingTour] = useState(false);

  const [scheduleLead, setScheduleLead] = useState(null);
  const [scheduleTutor, setScheduleTutor] = useState('');
  const [scheduleAt, setScheduleAt] = useState('');
  const [savingSchedule, setSavingSchedule] = useState(false);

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
      setShowIntakeModal(false);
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
    setScheduleTutor('');
    setScheduleAt('');
  };

  const handleMarkScheduled = async (e) => {
    e.preventDefault();
    if (!scheduleTutor.trim() || !scheduleAt) {
      setError('Tutor name and session date/time are required.');
      return;
    }
    setSavingSchedule(true);
    try {
      await markLeadScheduled(scheduleLead.id, scheduleTutor.trim(), scheduleAt, user);
      setSuccess(`${scheduleLead.contactName} scheduled with ${scheduleTutor.trim()}.`);
      setScheduleLead(null);
      await refresh();
    } catch (err) {
      console.error('Failed to mark lead scheduled:', err);
      setError(err.message || 'Failed to schedule session.');
    } finally {
      setSavingSchedule(false);
    }
  };

  const leadsByStatus = STATUS_ORDER.reduce((acc, status) => {
    acc[status] = leads.filter((lead) => lead.status === status);
    return acc;
  }, {});

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#f3f4f6', padding: '24px' }}>
      <div style={{ maxWidth: '900px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '20px' }}>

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

        <div style={cardStyle}>
          <div
            onClick={() => setScriptOpen((v) => !v)}
            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}
          >
            <h3 style={{ fontSize: '16px', fontWeight: 700, margin: 0 }}>Phone Script</h3>
            <span style={{ fontSize: '13px', color: '#6b7280' }}>{scriptOpen ? 'Hide' : 'Show'}</span>
          </div>
          {scriptOpen && (
            <ol style={{ marginTop: '12px', paddingLeft: '20px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {PHONE_SCRIPT.map((line, idx) => (
                <li key={idx} style={{ fontSize: '14px', color: '#374151', lineHeight: 1.5 }}>{line}</li>
              ))}
            </ol>
          )}
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <button onClick={() => setShowIntakeModal(true)} style={primaryButtonStyle(false)}>
            + New Lead
          </button>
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
                        </>
                      )}
                      {status === 'waiver_sent' && (
                        <>
                          <button onClick={() => openScheduleModal(lead)} style={primaryButtonStyle(false)}>
                            Mark Scheduled
                          </button>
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

      {/* New Lead Modal */}
      <Modal isOpen={showIntakeModal} onClose={() => setShowIntakeModal(false)} title="New Lead" size="lg">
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
              <label style={labelStyle}>Student Age</label>
              <input style={inputStyle} value={intakeForm.studentAge} onChange={(e) => handleIntakeChange('studentAge', e.target.value)} />
            </div>
            <div>
              <label style={labelStyle}>Student Grade</label>
              <input style={inputStyle} value={intakeForm.studentGrade} onChange={(e) => handleIntakeChange('studentGrade', e.target.value)} />
            </div>
            <div>
              <label style={labelStyle}>Subject</label>
              <input style={inputStyle} placeholder="Math, Science, History…" value={intakeForm.subject} onChange={(e) => handleIntakeChange('subject', e.target.value)} />
            </div>
            <div>
              <label style={labelStyle}>Availability</label>
              <input style={inputStyle} placeholder="Tues/Thurs after 4pm" value={intakeForm.availability} onChange={(e) => handleIntakeChange('availability', e.target.value)} />
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              <label style={labelStyle}>Reason for Calling</label>
              <input style={inputStyle} value={intakeForm.reason} onChange={(e) => handleIntakeChange('reason', e.target.value)} />
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              <label style={labelStyle}>Notes</label>
              <textarea style={{ ...inputStyle, minHeight: '70px', resize: 'vertical' }} value={intakeForm.notes} onChange={(e) => handleIntakeChange('notes', e.target.value)} />
            </div>
          </div>
          <div style={{ display: 'flex', gap: '12px', marginTop: '20px' }}>
            <button type="button" onClick={() => setShowIntakeModal(false)} style={{ ...secondaryButtonStyle, flex: 1 }}>Cancel</button>
            <button type="submit" disabled={savingIntake} style={{ ...primaryButtonStyle(savingIntake), flex: 1 }}>
              {savingIntake ? 'Saving…' : 'Add Lead'}
            </button>
          </div>
        </form>
      </Modal>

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
        <form onSubmit={handleMarkScheduled}>
          <div style={{ marginBottom: '14px' }}>
            <label style={labelStyle}>Tutor Name</label>
            <input style={inputStyle} value={scheduleTutor} onChange={(e) => setScheduleTutor(e.target.value)} required />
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
