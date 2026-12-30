import { useState, useEffect, useCallback, useMemo } from 'react';
import { formatDistanceToNow, format } from 'date-fns';
import Modal from '../components/Modal';
import { getSettings, updateSettings, subscribeToSettings, DEFAULT_LEAD_PHONE_SCRIPT } from '../services/settingsService';
import { getAllTutorAvailability } from '../services/tutorAvailabilityService';
import { getAllAccounts } from '../services/authService';
import { formatHourLabel } from '../services/roomsService';
import { GRADE_LEVELS } from '../constants/gradeLevels';
import { AVAILABILITY_DAYS as DAYS, AVAILABILITY_HOURS as HOURS } from '../constants/schedule';
import { matchesTutor } from '../utils/tutorMatching';
import {
  listLeads,
  createLead,
  updateLead,
  sendWaiverEmail,
  markLeadScheduled,
  markLeadTourScheduled,
  markLeadLost,
  reactivateLead,
  confirmLeadScheduling
} from '../services/leadsService';
import {
  getFamilyPaymentStatus,
  attachPaymentMethodForLead,
  logAlternatePaymentMethod,
  resendPaymentMethodLink
} from '../services/paymentMethodService';
import PaymentMethodFields from '../components/PaymentMethodFields';
import useConfirm from '../hooks/useConfirm';
import useBreakpoint from '../hooks/useBreakpoint';
import Button from '../components/ui/Button';
import Notice from '../components/ui/Notice';
import EmptyState from '../components/ui/EmptyState';
import { cardStyle, inputStyle, labelStyle } from '../styles/common';

const STATUS_LABELS = {
  new: 'New Lead',
  waiver_sent: 'Waiver Sent',
  scheduled: 'Scheduled',
  tour_scheduled: 'Tour Scheduled',
  lost: 'Lost',
  canceled: 'Canceled'
};

const STATUS_ORDER = ['new', 'waiver_sent', 'scheduled', 'tour_scheduled', 'lost', 'canceled'];

// For displaying raw external error text (e.g. lastPaymentError, up to 500
// chars from a QuickBooks/Resend API response) in a small badge subtext
// without ballooning the card's height.
const truncate = (value, maxLength) => {
  const str = String(value || '');
  return str.length > maxLength ? `${str.slice(0, maxLength)}…` : str;
};


// Same Mon-first day remap `scheduleAtDayHour` uses (getDay(): 0=Sun), applied
// in reverse: given a day-of-week key and an hour, find the next upcoming
// occurrence and format it as a datetime-local string. If that day/hour is
// still ahead of now today, use today — the hour is only considered "passed"
// once the current hour has reached or gone past it (strict "still open"
// check: now.getHours() < hour), never on an inclusive <= comparison, so the
// hour currently in progress isn't mistaken for one already passed.
// Display-only formatting of a datetime-local string. Safe to parse via
// `new Date(...)` here (unlike the server-side equivalent) because this
// runs in the same browser that produced the string — no timezone
// reinterpretation risk.
const formatDateTimeLabel = (value) => {
  if (!value) return '';
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return value;
  return dt.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};

const getNextWeekdayOccurrence = (dayKey, hour) => {
  const targetIndex = DAYS.findIndex((d) => d.key === dayKey);
  if (targetIndex === -1 || hour === '' || hour === null || hour === undefined) return '';

  const now = new Date();
  const nowIndex = (now.getDay() + 6) % 7;
  const targetHour = Number(hour);
  let daysUntil = (targetIndex - nowIndex + 7) % 7;
  if (daysUntil === 0 && !(now.getHours() < targetHour)) {
    daysUntil = 7;
  }

  const result = new Date(now);
  result.setDate(now.getDate() + daysUntil);
  result.setHours(targetHour, 0, 0, 0);

  const pad = (n) => String(n).padStart(2, '0');
  return `${result.getFullYear()}-${pad(result.getMonth() + 1)}-${pad(result.getDate())}T${pad(result.getHours())}:00`;
};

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

// updateLead only accepts the intake-editable fields (not subject/reason/
// availability/notes, which aren't part of the editable set it exposes).
const EMPTY_EDIT_FORM = {
  contactName: '',
  contactPhone: '',
  contactEmail: '',
  studentName: '',
  studentDob: '',
  studentGrade: ''
};

// The New Lead form is filled out live on a phone call, so losing it to
// something the staffer didn't choose — the tab getting backgrounded long
// enough for the browser/OS to discard and later reload it, or this
// component remounting mid-call — would throw away real intake data with no
// warning at all (the beforeunload guard below only covers a deliberate
// close/navigate). Persisting to localStorage on every change lets the form
// restore itself the moment the component mounts again.
const INTAKE_DRAFT_STORAGE_KEY = 'timekiosk_newLeadDraft';

const loadIntakeDraft = () => {
  try {
    const raw = localStorage.getItem(INTAKE_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    // Only pull in known fields — never trust arbitrary stored keys into state.
    const restored = { ...EMPTY_INTAKE_FORM };
    Object.keys(EMPTY_INTAKE_FORM).forEach((field) => {
      if (typeof parsed[field] === 'string') restored[field] = parsed[field];
    });
    return restored;
  } catch {
    return null;
  }
};

const ClientIntake = ({ user, onBack }) => {
  const confirm = useConfirm();
  const { isMobile, isTablet } = useBreakpoint();
  // Touch targets: shared Button md (44px) on tablets/phones, sm on desktop.
  const btnSize = isTablet ? 'md' : 'sm';
  // On desktop the two script cards share one sticky card container, so they
  // drop their own chrome (the container supplies radius/shadow/background).
  const stickyCard = isTablet ? cardStyle : { ...cardStyle, border: 'none', boxShadow: 'none', borderRadius: 0, backgroundColor: 'transparent' };
  // Phones show one pipeline status at a time; the phone script can collapse.
  const [statusView, setStatusView] = useState('new');
  const [scriptOpen, setScriptOpen] = useState(true);
  const [loadError, setLoadError] = useState('');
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

  const [intakeForm, setIntakeForm] = useState(() => loadIntakeDraft() || EMPTY_INTAKE_FORM);
  const [savingIntake, setSavingIntake] = useState(false);
  // Whether the initial state above actually came from a restored draft —
  // captured once at mount so the notice below doesn't reappear as the user
  // types (intakeForm changes on every keystroke).
  const [restoredIntakeDraft] = useState(() => Boolean(loadIntakeDraft()));

  const [tourLead, setTourLead] = useState(null);
  const [tourAt, setTourAt] = useState('');
  const [savingTour, setSavingTour] = useState(false);

  const [scheduleLead, setScheduleLead] = useState(null);
  const [scheduleTutorId, setScheduleTutorId] = useState('');
  const [scheduleAt, setScheduleAt] = useState('');
  const [savingSchedule, setSavingSchedule] = useState(false);

  const [availabilityDay, setAvailabilityDay] = useState('');
  const [availabilityHour, setAvailabilityHour] = useState('');
  const [pickedTutor, setPickedTutor] = useState(null);
  const [pickedAt, setPickedAt] = useState('');

  // Errors for the Schedule Tour / Mark Scheduled modals render inside
  // them — the page-level banner sits behind the modal overlay.
  const [tourError, setTourError] = useState('');
  const [scheduleError, setScheduleError] = useState('');

  const [confirmLead, setConfirmLead] = useState(null);
  const [confirmTutorId, setConfirmTutorId] = useState('');
  const [confirmAt, setConfirmAt] = useState('');
  const [confirmBaseline, setConfirmBaseline] = useState(null);
  const [confirmEditing, setConfirmEditing] = useState(false);
  const [savingConfirm, setSavingConfirm] = useState(false);
  const [confirmError, setConfirmError] = useState('');

  const [actionLeadId, setActionLeadId] = useState(null);

  const [editLead, setEditLead] = useState(null);
  const [editForm, setEditForm] = useState(EMPTY_EDIT_FORM);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState('');

  const [paymentStatuses, setPaymentStatuses] = useState({});

  const [phoneEntryLead, setPhoneEntryLead] = useState(null);
  const [phoneEntryType, setPhoneEntryType] = useState('card');
  const [phoneAccountName, setPhoneAccountName] = useState('');
  const [phoneAccountType, setPhoneAccountType] = useState('checking');
  const [phoneEntryBaseline, setPhoneEntryBaseline] = useState(null);
  const [phoneFieldsHandle, setPhoneFieldsHandle] = useState(null);
  const [savingPhoneEntry, setSavingPhoneEntry] = useState(false);
  const [phoneEntryError, setPhoneEntryError] = useState('');

  const [altPaymentLead, setAltPaymentLead] = useState(null);
  const [altPaymentNote, setAltPaymentNote] = useState('');
  const [savingAltPayment, setSavingAltPayment] = useState(false);
  const [altPaymentError, setAltPaymentError] = useState('');

  // Lets staff triage the Scheduled list by payment status — most useful
  // right after running the "Ask Existing Scheduled Families" backfill,
  // when many families can flip to "needs a payment method" at once with
  // no other way to isolate just those from the rest of the (otherwise
  // unfiltered/unsorted) scheduled list.
  const [paymentStatusFilter, setPaymentStatusFilter] = useState('all');
  const [leadSearch, setLeadSearch] = useState('');
  const [activeTab, setActiveTab] = useState('newLead');

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const data = await listLeads(user);
      setLoadError('');

      // Payment-on-file status lives per-family (keyed by contact email),
      // not per-lead — a batch lookup mirrors getStudentWaiverFlags's shape
      // rather than one read per lead card. Fetched BEFORE setLeads (rather
      // than setLeads immediately followed by an awaited fetch) so both
      // states update together in one render on the happy path — otherwise
      // a family that genuinely has a payment method on file would briefly
      // flash "No Payment Method on File" on every load/refresh, using the
      // default fallback status while this second fetch was still in
      // flight. This fetch has its OWN try/catch, though: if it fails, that
      // must not also prevent the lead list itself from updating (which
      // already succeeded) or surface a misleading "Failed to load leads"
      // error — only the payment badges would be stale, same as before
      // this call existed.
      const scheduledEmails = data
        .filter((lead) => lead.status === 'scheduled')
        .map((lead) => lead.contactEmail)
        .filter(Boolean);
      let statuses = null;
      if (scheduledEmails.length) {
        try {
          statuses = await getFamilyPaymentStatus(scheduledEmails, user);
        } catch (statusError) {
          console.error('Failed to load payment statuses (lead list will still update):', statusError);
        }
      }

      setLeads(data);
      if (statuses) setPaymentStatuses(statuses);
    } catch (err) {
      console.error('Failed to load leads:', err);
      setLoadError('Failed to load leads.');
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

  useEffect(() => {
    if (restoredIntakeDraft) {
      setSuccess('Restored your in-progress New Lead form from before this page reloaded.');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadTutorRoster = useCallback(async () => {
    try {
      const [accounts, availability] = await Promise.all([getAllAccounts(user), getAllTutorAvailability()]);
      setActiveTutors(accounts.filter((account) => account.isTutor && account.isActive !== false));
      setTutorAvailability(availability);
    } catch (err) {
      console.error('Failed to load tutor roster:', err);
    }
  }, [user]);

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

  // The New Lead form is filled out live, on the phone with a prospective
  // client, and isn't persisted anywhere until "Submit New Lead" is
  // clicked — so leaving this page (or closing the tab) silently throws
  // away everything the staffer just took down. Warn before either happens.
  const hasUnsavedIntakeForm = Object.entries(intakeForm).some(
    ([field, value]) => value !== EMPTY_INTAKE_FORM[field]
  );

  useEffect(() => {
    if (!hasUnsavedIntakeForm) return undefined;
    const handleBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedIntakeForm]);

  // Keep the draft in localStorage in sync so a background-discarded tab (or
  // this component remounting) can restore exactly what was typed — see
  // loadIntakeDraft's comment above.
  useEffect(() => {
    try {
      if (hasUnsavedIntakeForm) {
        localStorage.setItem(INTAKE_DRAFT_STORAGE_KEY, JSON.stringify(intakeForm));
      } else {
        localStorage.removeItem(INTAKE_DRAFT_STORAGE_KEY);
      }
    } catch {
      // Private-browsing/quota errors here shouldn't break the form itself.
    }
  }, [intakeForm, hasUnsavedIntakeForm]);

  const handleBackClick = async () => {
    if (hasUnsavedIntakeForm && !(await confirm({
      title: 'Discard new lead?',
      message: 'You have an unsaved New Lead form. Leave this page and discard it?',
      confirmLabel: 'Discard',
      tone: 'discard'
    }))) {
      return;
    }
    try {
      localStorage.removeItem(INTAKE_DRAFT_STORAGE_KEY);
    } catch {
      // Ignore — nothing user-visible depends on this succeeding.
    }
    onBack();
  };

  const startEditingScript = () => {
    setScriptDraft(phoneScript);
    setEditingScript(true);
  };

  const handleSaveScript = async () => {
    setSavingScript(true);
    try {
      await updateSettings({ leadPhoneScript: scriptDraft }, user);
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
      const fields = { ...intakeForm };
      if (pickedTutor && pickedAt) {
        fields.tentativeTutor = pickedTutor.name;
        fields.tentativeAt = pickedAt;
      }

      const createdLead = await createLead(fields, user);
      const newLeadId = createdLead?.id;
      const pickedTutorForConfirm = pickedTutor;
      const pickedAtForConfirm = pickedAt;

      setIntakeForm(EMPTY_INTAKE_FORM);
      setAvailabilityDay('');
      setAvailabilityHour('');
      setPickedTutor(null);
      setPickedAt('');
      await refresh();

      if (pickedTutorForConfirm && pickedAtForConfirm && newLeadId) {
        let waiverSent = true;
        try {
          await sendWaiverEmail(newLeadId, user);
        } catch (waiverErr) {
          console.error('Failed to send waiver email for new lead:', waiverErr);
          waiverSent = false;
        }
        setConfirmLead({
          id: newLeadId,
          contactName: fields.contactName,
          contactEmail: fields.contactEmail,
          studentName: fields.studentName,
          studentGrade: fields.studentGrade,
          subject: fields.subject
        });
        setConfirmTutorId(pickedTutorForConfirm.id);
        setConfirmAt(pickedAtForConfirm);
        setConfirmBaseline({ tutorId: pickedTutorForConfirm.id, at: pickedAtForConfirm });
        setConfirmEditing(false);
        setConfirmError('');
        if (waiverSent) {
          setSuccess(`Lead added and waiver sent — confirm the session with ${pickedTutorForConfirm.name}.`);
        } else {
          // The Confirm Session modal opens in this same tick — a page-level
          // banner would render underneath its full-viewport overlay and be
          // completely invisible for as long as the modal is open (same
          // reasoning as the alt-payment/edit-lead modals' in-modal error
          // state). Use confirmError, which actually renders inside it.
          setConfirmError('Lead added, but the waiver email failed to send — send it manually, then confirm the session below.');
        }
      } else {
        setSuccess('Lead added.');
      }
    } catch (err) {
      console.error('Failed to create lead:', err);
      setError(err.message || 'Failed to create lead.');
    } finally {
      setSavingIntake(false);
    }
  };

  // Backdrop click, Escape, the header ×, and the explicit "Close (leave
  // unconfirmed)" button all route through this — the button's own label
  // already tells the owner the lead stays unconfirmed, but if they've
  // edited the tutor/time away from what was picked, silently dropping
  // that edited selection on a stray tap deserves the same guard as the
  // other confirm modals in this file.
  const closeConfirmModal = async () => {
    const isDirty = confirmBaseline && (
      confirmTutorId !== confirmBaseline.tutorId
      || confirmAt !== confirmBaseline.at
    );
    if (isDirty && !(await confirm({ title: 'Discard changes?', message: 'Discard the edited tutor and/or time?', tone: 'discard' }))) {
      return;
    }
    setConfirmLead(null);
  };

  const handleConfirmScheduling = async () => {
    if (!confirmTutorId || !confirmAt) {
      setConfirmError('Tutor and session date/time are required.');
      return;
    }
    const tutor = activeTutors.find((t) => t.id === confirmTutorId);
    // Same reasoning as handleMarkScheduled's justScheduledLead capture.
    const justConfirmedLead = confirmLead;
    setSavingConfirm(true);
    setConfirmError('');
    try {
      const result = await confirmLeadScheduling(confirmLead.id, tutor?.name || '', tutor?.id || '', tutor?.email || '', confirmAt, user);
      setConfirmLead(null);
      if (result?.tutorNotified === false) {
        const reason = tutor?.email ? 'the tutor email failed to send' : 'this tutor has no email on file';
        setSuccess(`Session confirmed with ${tutor?.name || 'the tutor'}, but ${reason} — notify them directly.`);
      } else {
        setSuccess(`Session confirmed with ${tutor?.name || 'the tutor'}.`);
      }
      await refresh();
      // Straight into card capture — see handleMarkScheduled's comment.
      openPhoneEntryModal(justConfirmedLead);
    } catch (err) {
      console.error('Failed to confirm lead scheduling:', err);
      setConfirmError(err.message || 'Failed to confirm scheduling. You can retry.');
    } finally {
      setSavingConfirm(false);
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
    // Once marked lost, this lead shows no further action buttons in the
    // list (there's no "reactivate" control), so a misclick here is a dead
    // end short of asking an admin to fix it in Firestore directly.
    if (!(await confirm({
      title: 'Mark lead as lost?',
      message: `Mark ${lead.contactName} as lost? This lead will no longer show any follow-up actions.`,
      confirmLabel: 'Mark as lost',
      tone: 'danger'
    }))) {
      return;
    }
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

  const openEditModal = (lead) => {
    setEditLead(lead);
    setEditForm({
      contactName: lead.contactName || '',
      contactPhone: lead.contactPhone || '',
      contactEmail: lead.contactEmail || '',
      studentName: lead.studentName || '',
      studentDob: lead.studentDob || '',
      studentGrade: lead.studentGrade || ''
    });
    setEditError('');
  };

  // Backdrop click, Escape, and Cancel all route here — same discard-guard
  // pattern round 33 added to closeTourModal/closeScheduleModal in this
  // file. No lead data is lost (the underlying record is untouched), but a
  // staffer's just-typed correction (a re-heard phone number, a fixed
  // typo) would otherwise vanish silently on a stray tap outside the modal.
  const closeEditModal = async () => {
    if (savingEdit) return;
    const hasUnsavedEdits = editLead && (
      editForm.contactName !== (editLead.contactName || '')
      || editForm.contactPhone !== (editLead.contactPhone || '')
      || editForm.contactEmail !== (editLead.contactEmail || '')
      || editForm.studentName !== (editLead.studentName || '')
      || editForm.studentDob !== (editLead.studentDob || '')
      || editForm.studentGrade !== (editLead.studentGrade || '')
    );
    if (hasUnsavedEdits && !(await confirm({ title: 'Discard changes?', message: 'Discard these changes?', tone: 'discard' }))) {
      return;
    }
    setEditLead(null);
  };

  const handleEditChange = (field, value) => {
    setEditForm((prev) => ({ ...prev, [field]: value }));
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!editForm.contactName.trim() || !editForm.contactEmail.trim() || !editForm.studentName.trim()) {
      setEditError('Contact name, contact email, and student name are required.');
      return;
    }
    setSavingEdit(true);
    setEditError('');
    try {
      await updateLead(editLead.id, editForm, user);
      setSuccess(`${editForm.contactName}'s info updated.`);
      setEditLead(null);
      await refresh();
    } catch (err) {
      console.error('Failed to update lead:', err);
      // Shown inside the modal, same reasoning as the alt-payment modal
      // above — this modal sits on a full-viewport overlay, so a
      // page-level banner underneath it would be invisible while open.
      setEditError(err.message || 'Failed to save changes.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleReactivate = async (lead) => {
    if (!(await confirm({
      title: 'Reactivate lead?',
      message: `Reactivate ${lead.contactName}? This moves the lead back to "New Lead" so it can be worked again.`,
      confirmLabel: 'Reactivate'
    }))) {
      return;
    }
    setActionLeadId(lead.id);
    setError('');
    try {
      await reactivateLead(lead.id, user);
      setSuccess(`${lead.contactName} reactivated.`);
      await refresh();
    } catch (err) {
      console.error('Failed to reactivate lead:', err);
      setError(err.message || 'Failed to reactivate lead.');
    } finally {
      setActionLeadId(null);
    }
  };

  const handleResendWaiver = async (lead) => {
    setActionLeadId(lead.id);
    setError('');
    try {
      await sendWaiverEmail(lead.id, user);
      setSuccess(`A new signing link was sent to ${lead.contactName}.`);
      await refresh();
    } catch (err) {
      console.error('Failed to resend waiver:', err);
      setError(err.message || 'Failed to resend waiver.');
    } finally {
      setActionLeadId(null);
    }
  };

  // Payment-on-file status is per-family (keyed by contact email), not
  // per-lead — two sibling leads under the same email show the same
  // status, since either one completing it covers the whole family.
  const getPaymentInfoForLead = (lead) => (
    paymentStatuses[String(lead.contactEmail || '').trim().toLowerCase()]
    || { status: 'not_sent', declinedNote: null, paymentLinkSentAt: null, paymentCompletedAt: null, lastPaymentError: null, lastPaymentErrorAt: null }
  );

  // The local paymentStatuses snapshot only updates on this tab's own
  // refresh()/actions — it can be stale if another staff member or the
  // family themselves changed this family's status moments ago. The
  // confirm() prompts below exist specifically to warn before overriding
  // an already-'completed' family, so they must check the CURRENT status,
  // not this possibly-stale local one, or they'd silently fail to warn in
  // exactly the race they're meant to catch.
  const fetchCurrentPaymentStatus = async (lead) => {
    const email = String(lead.contactEmail || '').trim().toLowerCase();
    if (!email) return getPaymentInfoForLead(lead).status;
    try {
      const statuses = await getFamilyPaymentStatus([email], user);
      return statuses[email]?.status || 'not_sent';
    } catch (err) {
      console.error('Failed to refresh payment status before confirming:', err);
      return getPaymentInfoForLead(lead).status;
    }
  };

  const handleResendPaymentLink = async (lead) => {
    // Disabled (via actionLeadId) from the very first await, not after —
    // otherwise a double-click before fetchCurrentPaymentStatus resolves
    // could fire this whole flow twice (two confirm() prompts, two real
    // emails sent, family status reset twice), since the button's disabled
    // state was previously only set after that network round-trip.
    if (actionLeadId === lead.id) return;
    setActionLeadId(lead.id);
    try {
      // This is family-scoped, not lead-scoped — sending a new link resets
      // the WHOLE family's status, so a sibling's row elsewhere on this
      // page will flip from "on file" back to "no payment method" too.
      // Also, if they already have one on file: the server now attempts to
      // remove the old payment method from QuickBooks before attaching the
      // new one, but that cleanup step is best-effort (see the long
      // comment on attachPaymentMethodToQuickbooksCustomer in
      // functions/index.js for why it can't be guaranteed) — staff should
      // still know a stale duplicate is possible before firing this on a
      // family that doesn't actually need a new card.
      const currentStatus = await fetchCurrentPaymentStatus(lead);
      if (currentStatus === 'completed' && !(await confirm({
        title: 'Payment method already on file',
        message: `${lead.contactName}'s family already has a payment method on file — this will try to replace it, but in rare cases the old one may remain on file too, and resets the "on file" status for any siblings. Send anyway?`,
        confirmLabel: 'Send anyway'
      }))) {
        return;
      }
      setError('');
      await resendPaymentMethodLink(lead.id, user);
      setSuccess(`A payment method link was sent to ${lead.contactName}.`);
      await refresh();
    } catch (err) {
      console.error('Failed to resend payment link:', err);
      setError(err.message || 'Failed to resend payment link.');
    } finally {
      setActionLeadId(null);
    }
  };

  const openPhoneEntryModal = async (lead) => {
    // Same double-click and best-effort-replace reasoning as
    // handleResendPaymentLink above — actionLeadId is shared across both
    // buttons in this row, so only one of the two payment actions for a
    // given lead can be in flight at a time.
    if (actionLeadId === lead.id) return;
    setActionLeadId(lead.id);
    try {
      const currentStatus = await fetchCurrentPaymentStatus(lead);
      if (currentStatus === 'completed' && !(await confirm({
        title: 'Payment method already on file',
        message: `${lead.contactName}'s family already has a payment method on file — this will try to replace it, but in rare cases the old one may remain on file too. Continue?`,
        confirmLabel: 'Continue'
      }))) {
        return;
      }
    } finally {
      setActionLeadId(null);
    }
    setPhoneEntryLead(lead);
    setPhoneEntryType('card');
    setPhoneAccountName(lead.contactName || '');
    setPhoneAccountType('checking');
    setPhoneEntryBaseline({ type: 'card', accountName: lead.contactName || '', accountType: 'checking' });
    setPhoneFieldsHandle(null);
    setPhoneEntryError('');
  };

  // Backdrop click, Escape, the header ×, and the explicit Cancel button all
  // route through this. The card/bank number itself lives in Intuit's
  // hosted iframe and isn't readable here, but a switched tab or an edited
  // ACH account name/type is real staff-entered state that shouldn't vanish
  // on a stray tap — same reasoning as closeAltPaymentModal above.
  const closePhoneEntryModal = async () => {
    if (savingPhoneEntry) return;
    const isDirty = phoneEntryBaseline && (
      phoneEntryType !== phoneEntryBaseline.type
      || phoneAccountName.trim() !== phoneEntryBaseline.accountName.trim()
      || phoneAccountType !== phoneEntryBaseline.accountType
    );
    if (isDirty && !(await confirm({ title: 'Discard payment entry?', message: 'Discard this payment entry?', tone: 'discard' }))) {
      return;
    }
    setPhoneEntryLead(null);
  };

  const handlePhoneEntrySubmit = async (e) => {
    e.preventDefault();
    if (savingPhoneEntry) return;
    setPhoneEntryError('');

    if (!phoneFieldsHandle) {
      setPhoneEntryError('The payment form is still loading — please wait a moment and try again.');
      return;
    }
    if (phoneEntryType === 'ach' && !phoneAccountName.trim()) {
      setPhoneEntryError('Please enter the name on the account.');
      return;
    }

    setSavingPhoneEntry(true);
    try {
      const intuitToken = phoneEntryType === 'card'
        ? await phoneFieldsHandle.tokenize()
        : await phoneFieldsHandle.tokenize(phoneAccountType, phoneAccountName.trim());

      await attachPaymentMethodForLead({ leadId: phoneEntryLead.id, intuitToken, paymentType: phoneEntryType }, user);
      setSuccess(`Payment method saved for ${phoneEntryLead.contactName}.`);
      setPhoneEntryLead(null);
      await refresh();
    } catch (err) {
      console.error('Failed to save payment method by phone:', err);
      setPhoneEntryError(err.message || 'Something went wrong — please double-check the information and try again.');
    } finally {
      setSavingPhoneEntry(false);
    }
  };

  const openAltPaymentModal = (lead) => {
    setAltPaymentLead(lead);
    setAltPaymentNote('');
    setAltPaymentError('');
  };

  // Backdrop click, Escape, and Cancel all end up here — same reasoning as
  // closeTourModal/closeScheduleModal: a typed note shouldn't vanish with
  // no warning.
  const closeAltPaymentModal = async () => {
    if (savingAltPayment) return;
    if (altPaymentNote.trim() && !(await confirm({ title: 'Discard note?', message: 'Discard this note?', tone: 'discard' }))) {
      return;
    }
    setAltPaymentLead(null);
  };

  const handleAltPaymentSubmit = async (e) => {
    e.preventDefault();
    if (savingAltPayment || !altPaymentNote.trim()) return;
    setSavingAltPayment(true);
    setAltPaymentError('');
    try {
      await logAlternatePaymentMethod(altPaymentLead.id, altPaymentNote.trim(), user);
      setSuccess(`Noted alternate payment arrangement for ${altPaymentLead.contactName}.`);
      setAltPaymentLead(null);
      await refresh();
    } catch (err) {
      console.error('Failed to log alternate payment method:', err);
      // Must be shown INSIDE the modal (a local error state), not the
      // page-level banner — this modal renders on a full-viewport fixed
      // overlay above everything else, so a page-level error underneath
      // it is completely invisible while the modal stays open on failure.
      setAltPaymentError(err.message || 'Failed to save note.');
    } finally {
      setSavingAltPayment(false);
    }
  };

  const openTourModal = (lead) => {
    setTourLead(lead);
    setTourAt('');
    setTourError('');
  };

  // Backdrop click, Escape, and Cancel all route here — closing without
  // warning would silently discard a picked tour date/time, matching the
  // discard-confirm pattern already used for the phone-script editor and
  // the New Lead form.
  const closeTourModal = async () => {
    if (tourAt && !(await confirm({ title: 'Discard tour time?', message: 'Discard this tour date/time?', tone: 'discard' }))) {
      return;
    }
    setTourLead(null);
  };

  const handleScheduleTour = async (e) => {
    e.preventDefault();
    if (!tourAt) {
      setTourError('Pick a tour date/time.');
      return;
    }
    setSavingTour(true);
    setTourError('');
    try {
      await markLeadTourScheduled(tourLead.id, tourAt, user);
      setSuccess(`Tour scheduled for ${tourLead.contactName}.`);
      setTourLead(null);
      await refresh();
    } catch (err) {
      console.error('Failed to schedule tour:', err);
      setTourError(err.message || 'Failed to schedule tour.');
    } finally {
      setSavingTour(false);
    }
  };

  const openScheduleModal = (lead) => {
    setScheduleLead(lead);
    setScheduleTutorId('');
    setScheduleAt('');
    setScheduleError('');
  };

  // Same reasoning as closeTourModal above — a staffer could pick a tutor
  // and/or time before reflexively clicking outside the modal or hitting
  // Escape, a very common gesture.
  const closeScheduleModal = async () => {
    if ((scheduleTutorId || scheduleAt) && !(await confirm({ title: 'Discard selection?', message: 'Discard the selected tutor and/or time?', tone: 'discard' }))) {
      return;
    }
    setScheduleLead(null);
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

  // Same day/hour derivation as scheduleAtDayHour, applied to the confirm
  // modal's (possibly edited) date/time instead of the standalone Mark
  // Scheduled modal's.
  const confirmAtDayHour = useMemo(() => {
    if (!confirmAt) return { day: '', hour: null };
    const dt = new Date(confirmAt);
    if (Number.isNaN(dt.getTime())) return { day: '', hour: null };
    const dayKey = DAYS[(dt.getDay() + 6) % 7].key;
    return { day: dayKey, hour: dt.getHours() };
  }, [confirmAt]);

  const confirmTutorOptions = useMemo(() => {
    const withMatch = activeTutors.map((tutor) => {
      const availability = tutorAvailability.find((a) => a.employeeId === tutor.id);
      const match = matchesTutor({
        availability,
        subject: confirmLead?.subject || '',
        gradeLevel: confirmLead?.studentGrade || '',
        day: confirmAtDayHour.day,
        hour: confirmAtDayHour.hour
      });
      return { tutor, availability, match };
    });
    return withMatch.sort((a, b) => (b.match.isMatch ? 1 : 0) - (a.match.isMatch ? 1 : 0));
  }, [activeTutors, tutorAvailability, confirmLead, confirmAtDayHour]);

  const selectedConfirmTutorOption = confirmTutorOptions.find((opt) => opt.tutor.id === confirmTutorId);

  const handleMarkScheduled = async (e) => {
    e.preventDefault();
    if (!scheduleTutorId || !scheduleAt) {
      setScheduleError('Tutor and session date/time are required.');
      return;
    }
    const tutorName = selectedTutorOption?.tutor.name || '';
    // Captured before setScheduleLead(null) clears it — needed afterward to
    // open the card-entry prompt for this same lead.
    const justScheduledLead = scheduleLead;
    setSavingSchedule(true);
    setScheduleError('');
    try {
      await markLeadScheduled(scheduleLead.id, tutorName, scheduleTutorId, scheduleAt, user);
      setSuccess(`${scheduleLead.contactName} scheduled with ${tutorName}.`);
      setScheduleLead(null);
      await refresh();
      // Straight into card capture rather than requiring a separate click
      // later — that later click is exactly the moment staff forget and the
      // family's already hung up. The automatic email link still goes out
      // as a fallback regardless, so closing this prompt (Cancel) is a safe
      // "they'll do it themselves" skip, not a dead end.
      openPhoneEntryModal(justScheduledLead);
    } catch (err) {
      console.error('Failed to mark lead scheduled:', err);
      setScheduleError(err.message || 'Failed to schedule session.');
    } finally {
      setSavingSchedule(false);
    }
  };

  const findTutorResults = useMemo(() => {
    if (!intakeForm.subject && !availabilityDay) return [];
    return activeTutors
      .map((tutor) => {
        const availability = tutorAvailability.find((a) => a.employeeId === tutor.id);
        const match = matchesTutor({
          availability,
          subject: intakeForm.subject,
          gradeLevel: intakeForm.studentGrade,
          day: availabilityDay,
          hour: availabilityHour === '' ? null : Number(availabilityHour)
        });
        return { tutor, availability, match };
      })
      .filter((entry) => entry.match.isMatch);
  }, [activeTutors, tutorAvailability, intakeForm.subject, intakeForm.studentGrade, availabilityDay, availabilityHour]);

  const canPickSlot = !!(availabilityDay && availabilityHour !== '');

  const handlePickTutorSlot = (tutor) => {
    if (!canPickSlot) return;
    setPickedTutor({ id: tutor.id, name: tutor.name });
    setPickedAt(getNextWeekdayOccurrence(availabilityDay, availabilityHour));
  };

  const leadsByStatus = STATUS_ORDER.reduce((acc, status) => {
    acc[status] = leads.filter((lead) => lead.status === status);
    return acc;
  }, {});

  const leadSearchTerm = leadSearch.trim().toLowerCase();
  const getVisibleLeads = (status) => {
    const statusLeads = leadSearchTerm
      ? leadsByStatus[status].filter((lead) => (
        [lead.contactName, lead.studentName, lead.contactEmail, lead.contactPhone]
          .some((field) => String(field || '').toLowerCase().includes(leadSearchTerm))
      ))
      : leadsByStatus[status];
    return status === 'scheduled' && paymentStatusFilter !== 'all'
      ? statusLeads.filter((lead) => getPaymentInfoForLead(lead).status === paymentStatusFilter)
      : statusLeads;
  };
  const statusesToRender = isMobile ? [statusView] : STATUS_ORDER;
  const showBoardLoading = loading && leads.length === 0;
  const showBoard = !showBoardLoading && !(loadError && leads.length === 0);

  const scriptLines = phoneScript.split('\n').filter((line) => line.trim());

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#f3f4f6', padding: isMobile ? '12px' : '24px' }}>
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
          <Button variant="secondary" size={btnSize} onClick={handleBackClick} style={{ backgroundColor: 'rgba(255,255,255,0.15)', color: 'white', border: 'none' }}>
            Back to Dashboard
          </Button>
        </div>

        {loadError && (
          <Notice tone="error" onRetry={refresh}>{loadError}</Notice>
        )}

        {(error || success) && (
          // Sticky so it stays visible when an action taken on a lead card
          // further down this long, single-page-scrolling list fires
          // feedback — otherwise a staffer scrolled down would have no way
          // to tell whether their click actually worked without scrolling
          // back to the top.
          <div style={{
            position: 'sticky',
            top: '12px',
            zIndex: 20,
            padding: '12px 16px',
            borderRadius: '8px',
            backgroundColor: error ? '#fef2f2' : '#f0fdf4',
            border: error ? '1px solid #fecaca' : '1px solid #bbf7d0',
            color: error ? '#dc2626' : '#16a34a',
            fontSize: '14px',
            fontWeight: 600,
            boxShadow: '0 2px 8px rgba(0,0,0,0.08)'
          }}>
            {error || success}
          </div>
        )}

        {/* Tabs keep the leads list out from under the intake form. Both panes stay
            mounted (display toggled, not conditionally rendered) so focus, scroll,
            the search text and filters survive a tab switch mid-call. */}
        <div role="tablist" aria-label="Client intake sections" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {[
            { key: 'newLead', label: 'New Lead', badge: hasUnsavedIntakeForm && activeTab !== 'newLead' ? 'draft' : null },
            { key: 'leads', label: 'Leads', badge: loading && leads.length === 0 ? null : String(leads.length) }
          ].map((tab) => {
            const selected = activeTab === tab.key;
            return (
              <Button
                key={tab.key}
                id={`intake-tab-${tab.key}`}
                type="button"
                role="tab"
                variant={selected ? 'primary' : 'secondary'}
                size={btnSize}
                aria-selected={selected}
                aria-controls={`intake-panel-${tab.key}`}
                onClick={() => setActiveTab(tab.key)}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}
              >
                {tab.label}
                {tab.badge && (
                  <span style={{
                    fontSize: '12px',
                    fontWeight: 700,
                    padding: '1px 8px',
                    borderRadius: '999px',
                    backgroundColor: selected ? 'rgba(255,255,255,0.25)' : '#e5e7eb',
                    color: selected ? 'white' : '#374151'
                  }}>
                    {tab.badge}
                  </span>
                )}
              </Button>
            );
          })}
        </div>

        <div role="tabpanel" id="intake-panel-newLead" aria-labelledby="intake-tab-newLead" style={{ display: activeTab === 'newLead' ? 'contents' : 'none' }}>
        {/* Script + operations checklist (left) + New Lead form (right), side by side so
            staff can read the script/steps while filling out the form during the call. */}
        <div style={{ display: 'flex', gap: '20px', flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <div style={{
            flex: '1 1 380px',
            // Desktop: keep the script/checklist in view while the staffer
            // scrolls the pipeline mid-call. The card look (radius, shadow,
            // background) lives on this container with overflow hidden; the
            // inner body scrolls, so the card never looks clipped.
            ...(!isTablet
              ? { position: 'sticky', top: '16px', alignSelf: 'flex-start', overflow: 'hidden', borderRadius: '12px', backgroundColor: 'white', boxShadow: cardStyle.boxShadow }
              : {}),
            ...(isMobile ? { flexBasis: '100%' } : {})
          }}>
          <div style={{
            display: 'flex',
            flexDirection: 'column',
            gap: isTablet ? '20px' : 0,
            ...(!isTablet ? { maxHeight: 'calc(100vh - 32px)', overflowY: 'auto' } : {})
          }}>
            <div style={stickyCard}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: (!isTablet || scriptOpen) ? '12px' : 0 }}>
                <h3 style={{ fontSize: '16px', fontWeight: 700, margin: 0 }}>Phone Script</h3>
                <div style={{ display: 'flex', gap: '8px' }}>
                  {!editingScript && (!isTablet || scriptOpen) && (
                    <Button variant="secondary" size={btnSize} onClick={startEditingScript}>Edit</Button>
                  )}
                  {isTablet && (
                    <Button
                      variant="ghost"
                      size={btnSize}
                      aria-expanded={scriptOpen}
                      aria-controls="phone-script-body"
                      onClick={() => setScriptOpen((open) => !open)}
                    >
                      {scriptOpen ? 'Hide' : 'Show'}
                    </Button>
                  )}
                </div>
              </div>

              {(!isTablet || scriptOpen) && (
              <div id="phone-script-body">
              {editingScript ? (
                <div>
                  <textarea
                    style={{ ...inputStyle, minHeight: '260px', resize: 'vertical', fontFamily: 'inherit' }}
                    value={scriptDraft}
                    onChange={(e) => setScriptDraft(e.target.value)}
                  />
                  <p style={{ fontSize: '12px', color: '#4b5563', margin: '6px 0 0' }}>One step per line.</p>
                  <div style={{ display: 'flex', gap: '10px', marginTop: '12px' }}>
                    <Button variant="secondary" size={btnSize} type="button" onClick={async () => { if (scriptDraft !== phoneScript && !(await confirm({ title: 'Discard script changes?', message: 'Discard your changes to the phone script?', tone: 'discard' }))) { return; } setEditingScript(false); }}>
                      Cancel
                    </Button>
                    <Button variant="primary" size={btnSize} type="button" onClick={handleSaveScript} disabled={savingScript}>
                      {savingScript ? 'Saving…' : 'Save Script'}
                    </Button>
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
              )}
            </div>

            <div style={isTablet ? stickyCard : { ...stickyCard, borderTop: '1px solid #e5e7eb' }}>
              <h3 style={{ fontSize: '16px', fontWeight: 700, margin: '0 0 12px' }}>What To Do</h3>
              <ol style={{ margin: 0, paddingLeft: '20px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {OPERATIONS_CHECKLIST.map((step, idx) => (
                  <li key={idx} style={{ fontSize: '14px', color: '#374151', lineHeight: 1.5 }}>{step}</li>
                ))}
              </ol>
            </div>
          </div>
          </div>

          <div style={{ ...cardStyle, flex: '1 1 420px' }}>
            <h3 style={{ fontSize: '16px', fontWeight: 700, margin: '0 0 12px' }}>New Lead</h3>
            <form onSubmit={handleCreateLead}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '14px' }}>
                <div>
                  <label style={labelStyle} htmlFor="intake-contact-name">Contact Name *</label>
                  <input id="intake-contact-name" style={inputStyle} value={intakeForm.contactName} onChange={(e) => handleIntakeChange('contactName', e.target.value)} required />
                </div>
                <div>
                  <label style={labelStyle} htmlFor="intake-contact-phone">Contact Phone</label>
                  <input id="intake-contact-phone" type="tel" style={inputStyle} value={intakeForm.contactPhone} onChange={(e) => handleIntakeChange('contactPhone', e.target.value)} />
                </div>
                <div>
                  <label style={labelStyle} htmlFor="intake-contact-email">Contact Email *</label>
                  <input id="intake-contact-email" type="email" style={inputStyle} value={intakeForm.contactEmail} onChange={(e) => handleIntakeChange('contactEmail', e.target.value)} required />
                </div>
                <div>
                  <label style={labelStyle} htmlFor="intake-student-name">Student Name *</label>
                  <input id="intake-student-name" style={inputStyle} value={intakeForm.studentName} onChange={(e) => handleIntakeChange('studentName', e.target.value)} required />
                </div>
                <div>
                  <label style={labelStyle} htmlFor="intake-student-dob">Date of Birth</label>
                  <input
                    id="intake-student-dob"
                    type="date"
                    style={inputStyle}
                    value={intakeForm.studentDob}
                    // Neither this field nor createLead server-side validates
                    // studentDob at all — without a max, staff could fat-finger
                    // a future date (e.g. wrong century) and it would save
                    // silently, then show up wrong on the waiver/consent forms.
                    max={format(new Date(), 'yyyy-MM-dd')}
                    onChange={(e) => handleIntakeChange('studentDob', e.target.value)}
                  />
                </div>
                <div>
                  <label style={labelStyle} htmlFor="intake-student-grade">Student Grade</label>
                  <input
                    id="intake-student-grade"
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
                  <label style={labelStyle} htmlFor="intake-subject">Subject</label>
                  <select id="intake-subject" style={inputStyle} value={intakeForm.subject} onChange={(e) => handleIntakeChange('subject', e.target.value)}>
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
                  {/* Groups two selects (day, hour) — a single htmlFor can only
                      target one control, so each gets its own aria-label
                      instead, with this text staying a plain visual heading. */}
                  <label style={labelStyle}>Availability</label>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: '8px' }}>
                    <select
                      aria-label="Availability day"
                      style={inputStyle}
                      value={availabilityDay}
                      onChange={(e) => {
                        const day = e.target.value;
                        setAvailabilityDay(day);
                        const label = DAYS.find((d) => d.key === day)?.label || '';
                        const hourLabel = availabilityHour !== '' ? formatHourLabel(Number(availabilityHour)) : '';
                        handleIntakeChange('availability', [label, hourLabel].filter(Boolean).join(' '));
                        setPickedTutor(null);
                        setPickedAt('');
                      }}
                    >
                      <option value="">Any day</option>
                      {DAYS.map((d) => (
                        <option key={d.key} value={d.key}>{d.label}</option>
                      ))}
                    </select>
                    <select
                      aria-label="Availability time"
                      style={inputStyle}
                      value={availabilityHour}
                      onChange={(e) => {
                        const hour = e.target.value;
                        setAvailabilityHour(hour);
                        const label = DAYS.find((d) => d.key === availabilityDay)?.label || '';
                        const hourLabel = hour !== '' ? formatHourLabel(Number(hour)) : '';
                        handleIntakeChange('availability', [label, hourLabel].filter(Boolean).join(' '));
                        setPickedTutor(null);
                        setPickedAt('');
                      }}
                    >
                      <option value="">Any time</option>
                      {HOURS.map((h) => (
                        <option key={h} value={h}>{formatHourLabel(h)}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <label style={labelStyle} htmlFor="intake-reason">Reason for Calling</label>
                  <input id="intake-reason" style={inputStyle} value={intakeForm.reason} onChange={(e) => handleIntakeChange('reason', e.target.value)} />
                </div>
                <div style={{ gridColumn: '1 / -1' }}>
                  <label style={labelStyle} htmlFor="intake-notes">
                    Notes
                    {SUBJECTS_NEEDING_NOTES_DETAIL.includes(intakeForm.subject) && (
                      <span style={{ color: '#d97706' }}> — specify the {intakeForm.subject === 'Math' ? 'exact math course' : 'specific subject/need'} here</span>
                    )}
                  </label>
                  <textarea
                    id="intake-notes"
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
              {pickedTutor && (
                <div style={{
                  marginTop: '14px',
                  padding: '10px 12px',
                  borderRadius: '8px',
                  backgroundColor: '#f0fdf4',
                  border: '1px solid #16a34a',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '10px',
                  flexWrap: 'wrap'
                }}>
                  <span style={{ fontSize: '13px', color: '#166534', fontWeight: 600 }}>
                    Will tentatively book with {pickedTutor.name} — {DAYS.find((d) => d.key === availabilityDay)?.label} {formatHourLabel(Number(availabilityHour))}
                  </span>
                  <Button variant="secondary" size={btnSize} type="button" onClick={() => { setPickedTutor(null); setPickedAt(''); }}>
                    Clear
                  </Button>
                </div>
              )}
              <Button variant="primary" size={btnSize} type="submit" disabled={savingIntake} style={{ width: '100%', marginTop: '16px' }}>
                {savingIntake ? 'Saving…' : pickedTutor ? `Add Lead & Send Waiver (${pickedTutor.name})` : 'Add Lead'}
              </Button>
            </form>
          </div>
        </div>

        <div style={cardStyle}>
          <h3 style={{ fontSize: '16px', fontWeight: 700, margin: '0 0 4px' }}>Find a Tutor</h3>
          <p style={{ fontSize: '13px', color: '#6b7280', margin: '0 0 12px' }}>
            Updates live as you fill in the form's Subject and Availability above.
          </p>
          {!intakeForm.subject && !availabilityDay ? (
            <p style={{ fontSize: '13px', color: '#4b5563', margin: 0 }}>Pick a subject or availability above to search.</p>
          ) : findTutorResults.length === 0 ? (
            <p style={{ fontSize: '13px', color: '#4b5563', margin: 0 }}>No tutors match. Try broadening the search.</p>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: '10px' }}>
              {findTutorResults.map(({ tutor, availability }) => {
                const isPicked = pickedTutor?.id === tutor.id;
                return (
                  <div
                    key={tutor.id}
                    onClick={() => handlePickTutorSlot(tutor)}
                    role={canPickSlot ? 'button' : undefined}
                    tabIndex={canPickSlot ? 0 : undefined}
                    onKeyDown={canPickSlot ? (event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        handlePickTutorSlot(tutor);
                      }
                    } : undefined}
                    aria-pressed={canPickSlot ? isPicked : undefined}
                    style={{
                      border: isPicked ? '2px solid #16a34a' : '1px solid #e5e7eb',
                      borderRadius: '8px',
                      padding: '10px 12px',
                      cursor: canPickSlot ? 'pointer' : 'default',
                      backgroundColor: isPicked ? '#f0fdf4' : 'white'
                    }}
                  >
                    <div style={{ fontSize: '14px', fontWeight: 600 }}>{tutor.name}</div>
                    <div style={{ fontSize: '12px', color: '#6b7280', marginTop: '2px' }}>
                      {(availability?.subjects || []).map((row) => `${row.subject} (${row.gradeMin}–${row.gradeMax})`).join(', ') || 'No subjects set'}
                    </div>
                    {canPickSlot ? (
                      <div style={{ fontSize: '12px', color: isPicked ? '#16a34a' : '#4e6b35', marginTop: '6px', fontWeight: 600 }}>
                        {isPicked ? '✓ Picked for this slot' : `Click to book ${DAYS.find((d) => d.key === availabilityDay)?.label} ${formatHourLabel(Number(availabilityHour))}`}
                      </div>
                    ) : (
                      <div style={{ fontSize: '12px', color: '#4b5563', marginTop: '6px' }}>
                        Pick a day &amp; time above to book this tutor
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        </div>

        <div role="tabpanel" id="intake-panel-leads" aria-labelledby="intake-tab-leads" style={{ display: activeTab === 'leads' ? 'contents' : 'none' }}>
        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
          <Button variant="secondary" size={btnSize} onClick={refresh} disabled={loading}>
            {loading ? 'Refreshing…' : 'Refresh'}
          </Button>
          <input
            type="text"
            value={leadSearch}
            onChange={(e) => setLeadSearch(e.target.value)}
            placeholder="Search leads by name, student, email, or phone…"
            aria-label="Search leads"
            style={{ ...inputStyle, flex: '1 1 260px', maxWidth: '400px' }}
          />
        </div>

        {isMobile && showBoard && (
          // One status at a time on phones — chips show counts so nothing
          // is hidden without the staffer knowing it has leads.
          <div role="group" aria-label="Filter by pipeline stage" style={{ display: 'flex', gap: '8px', overflowX: 'auto', paddingBottom: '4px' }}>
            {STATUS_ORDER.map((status) => {
              const active = statusView === status;
              return (
                <button
                  key={status}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setStatusView(status)}
                  style={{
                    flex: '0 0 auto',
                    minHeight: '44px',
                    padding: '8px 14px',
                    borderRadius: '999px',
                    border: active ? '1px solid #4e6b35' : '1px solid #d1d5db',
                    backgroundColor: active ? '#4e6b35' : 'white',
                    color: active ? 'white' : '#374151',
                    fontSize: '14px',
                    fontWeight: 600,
                    fontFamily: 'inherit',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap'
                  }}
                >
                  {STATUS_LABELS[status]} ({getVisibleLeads(status).length})
                </button>
              );
            })}
          </div>
        )}

        {showBoardLoading && (
          <div role="status" style={{ ...cardStyle, textAlign: 'center', color: '#4b5563', fontSize: '14px' }}>
            Loading leads…
          </div>
        )}

        {isTablet && !isMobile && showBoard && (
          <p style={{ fontSize: '12px', color: '#4b5563', margin: '0 0 -8px' }}>Swipe sideways to see every stage →</p>
        )}

        {showBoard && (
        <div style={{ position: 'relative', minWidth: 0 }}>
        <div
          // Tablet: horizontally scrollable board with snap. Desktop keeps
          // the original stacked layout; phones show a single column.
          tabIndex={isTablet && !isMobile ? 0 : undefined}
          role={isTablet && !isMobile ? 'region' : undefined}
          aria-label={isTablet && !isMobile ? 'Lead pipeline, scrolls horizontally' : undefined}
          style={isTablet && !isMobile
            ? { display: 'flex', gap: '12px', alignItems: 'flex-start', overflowX: 'auto', scrollSnapType: 'x mandatory', WebkitOverflowScrolling: 'touch', paddingBottom: '8px' }
            : { display: 'flex', flexDirection: 'column', gap: '20px' }}
        >
        {statusesToRender.map((status) => {
          const visibleLeads = getVisibleLeads(status);
          const searchTerm = leadSearchTerm;
          return (
          <div key={status} style={isTablet && !isMobile ? { ...cardStyle, flex: '0 0 300px', minWidth: '260px', scrollSnapAlign: 'start' } : cardStyle}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '12px' }}>
              <h3 style={{ fontSize: '15px', fontWeight: 700, margin: 0, color: '#111827' }}>
                {STATUS_LABELS[status]} ({visibleLeads.length}{paymentStatusFilter !== 'all' && status === 'scheduled' ? ` of ${leadsByStatus[status].length}` : ''})
              </h3>
              {status === 'scheduled' && leadsByStatus[status].length > 0 && (
                <select
                  aria-label="Filter scheduled leads by payment status"
                  value={paymentStatusFilter}
                  onChange={(e) => setPaymentStatusFilter(e.target.value)}
                  style={{ fontSize: '13px', padding: '6px 10px', borderRadius: '8px', border: '1px solid #d1d5db' }}
                >
                  <option value="all">All payment statuses</option>
                  <option value="not_sent">No Payment Method on File</option>
                  <option value="sent">Payment Method Link Sent</option>
                  <option value="declined_note">Alternate Payment</option>
                  <option value="completed">Payment Method on File</option>
                </select>
              )}
            </div>
            {visibleLeads.length === 0 ? (
              <EmptyState
                style={{ padding: '16px 8px' }}
                title={searchTerm
                  ? 'No leads match your search.'
                  : status === 'scheduled' && paymentStatusFilter !== 'all' ? 'No leads match this filter.' : 'No leads in this stage.'}
              />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {visibleLeads.map((lead) => (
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
                        <div style={{ fontSize: '12px', color: '#4b5563', marginTop: '2px' }}>Availability: {lead.availability}</div>
                      )}
                      {status === 'scheduled' && (
                        <div style={{ fontSize: '12px', color: '#16a34a', marginTop: '4px', fontWeight: 600 }}>
                          Tutor: {lead.scheduledTutor} · {formatDateTimeLabel(lead.scheduledAt)}
                        </div>
                      )}
                      {status === 'tour_scheduled' && (
                        <div style={{ fontSize: '12px', color: '#2563eb', marginTop: '4px', fontWeight: 600 }}>
                          Tour: {formatDateTimeLabel(lead.tourAt)}
                        </div>
                      )}
                      {status === 'waiver_sent' && (
                        <div style={{ fontSize: '12px', color: '#d97706', marginTop: '4px' }}>
                          Reminders sent: {lead.reminderCount || 0}
                        </div>
                      )}
                      {status === 'canceled' && (
                        <div style={{ fontSize: '12px', color: '#dc2626', marginTop: '4px', fontWeight: 600 }}>
                          Canceled{lead.canceledAt ? ` ${new Date(lead.canceledAt).toLocaleDateString()}` : ''} — {lead.cancelReason || 'waiver not signed in time'}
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
                      {status === 'scheduled' && (() => {
                        const paymentInfo = getPaymentInfoForLead(lead);
                        // A relative-time subtext under the badge so staff can
                        // answer "did the payment email actually go out" (and
                        // when, or why it failed) from this page directly,
                        // instead of needing a developer to check Cloud
                        // Functions logs or the raw Firestore doc.
                        const recentError = paymentInfo.lastPaymentErrorAt
                          && (!paymentInfo.paymentLinkSentAt || paymentInfo.lastPaymentErrorAt > paymentInfo.paymentLinkSentAt);
                        return (
                          <>
                            <div style={{
                              display: 'inline-block',
                              marginTop: '6px',
                              marginLeft: '6px',
                              padding: '3px 10px',
                              borderRadius: '999px',
                              backgroundColor: paymentInfo.status === 'completed'
                                ? '#f0fdf4'
                                : paymentInfo.status === 'declined_note' ? '#f3f4f6' : '#fffbeb',
                              color: paymentInfo.status === 'completed'
                                ? '#16a34a'
                                : paymentInfo.status === 'declined_note' ? '#6b7280' : '#d97706',
                              fontSize: '12px',
                              fontWeight: 700,
                              // declinedNote is free-text staff typed in (no maxLength on
                              // that input), so — same reasoning as the lastPaymentError
                              // badge below — this needs its own wrap/width constraint or
                              // a long note renders as one unbroken pill that overflows
                              // the card horizontally, especially on mobile.
                              maxWidth: paymentInfo.status === 'declined_note' ? '320px' : undefined,
                              overflowWrap: paymentInfo.status === 'declined_note' ? 'anywhere' : undefined,
                              wordBreak: paymentInfo.status === 'declined_note' ? 'break-word' : undefined
                            }}>
                              {paymentInfo.status === 'completed'
                                ? '✅ Payment Method on File'
                                : paymentInfo.status === 'declined_note'
                                  ? `💳 Alternate payment: ${truncate(paymentInfo.declinedNote, 140) || 'noted'}`
                                  : paymentInfo.status === 'sent'
                                    ? '💳 Payment Method Link Sent'
                                    : '💳 No Payment Method on File'}
                            </div>
                            {paymentInfo.status === 'completed' && paymentInfo.paymentCompletedAt && (
                              <div style={{ marginTop: '2px', marginLeft: '6px', fontSize: '11px', color: '#4b5563' }}>
                                Added {formatDistanceToNow(new Date(paymentInfo.paymentCompletedAt), { addSuffix: true })}
                              </div>
                            )}
                            {paymentInfo.status === 'sent' && paymentInfo.paymentLinkSentAt && (
                              <div style={{ marginTop: '2px', marginLeft: '6px', fontSize: '11px', color: '#4b5563' }}>
                                Sent {formatDistanceToNow(new Date(paymentInfo.paymentLinkSentAt), { addSuffix: true })}
                              </div>
                            )}
                            {recentError && (
                              <div style={{
                                marginTop: '2px',
                                marginLeft: '6px',
                                fontSize: '11px',
                                color: '#dc2626',
                                maxWidth: '320px',
                                // lastPaymentError is raw text from an external API/JS
                                // error (up to 500 chars) — it can contain an unbroken
                                // token (a URL, a stack path, a long ID) with no spaces
                                // for the browser's default word-wrap to break on, which
                                // would otherwise overflow the card horizontally.
                                overflowWrap: 'anywhere',
                                wordBreak: 'break-word'
                              }}>
                                Last attempt failed {formatDistanceToNow(new Date(paymentInfo.lastPaymentErrorAt), { addSuffix: true })}: {truncate(paymentInfo.lastPaymentError, 140)}
                              </div>
                            )}
                          </>
                        );
                      })()}
                    </div>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                      {/* Available regardless of status — a misheard phone number or
                          typo'd email/DOB/grade at intake can need correcting no
                          matter what stage the lead is now in. */}
                      <Button variant="secondary" size={btnSize} onClick={() => openEditModal(lead)}>
                        Edit
                      </Button>
                      {status === 'lost' && (
                        <Button variant="primary" size={btnSize} onClick={() => handleReactivate(lead)} disabled={actionLeadId === lead.id}>
                          {actionLeadId === lead.id ? 'Reactivating…' : 'Reactivate'}
                        </Button>
                      )}
                      {status === 'new' && (
                        <>
                          <Button variant="primary" size={btnSize} onClick={() => handleSendWaiver(lead)} disabled={actionLeadId === lead.id}>
                            {actionLeadId === lead.id ? 'Sending…' : 'Send Waiver'}
                          </Button>
                          <Button variant="secondary" size={btnSize} onClick={() => openTourModal(lead)}>
                            Schedule Tour
                          </Button>
                          <Button variant="danger" size={btnSize} onClick={() => handleMarkLost(lead)} disabled={actionLeadId === lead.id}>
                            Mark as lost
                          </Button>
                        </>
                      )}
                      {status === 'waiver_sent' && (
                        <>
                          <Button variant="primary" size={btnSize} onClick={() => openScheduleModal(lead)}>
                            Mark Scheduled
                          </Button>
                          {!lead.waiverSigned && (
                            <Button variant="secondary" size={btnSize} onClick={() => handleResendWaiver(lead)} disabled={actionLeadId === lead.id}>
                              {actionLeadId === lead.id ? 'Sending…' : 'Resend Waiver Link'}
                            </Button>
                          )}
                          <Button variant="danger" size={btnSize} onClick={() => handleMarkLost(lead)} disabled={actionLeadId === lead.id}>
                            Mark as lost
                          </Button>
                        </>
                      )}
                      {status === 'tour_scheduled' && (
                        <>
                          <Button variant="primary" size={btnSize} onClick={() => openScheduleModal(lead)}>
                            Mark Scheduled
                          </Button>
                          {!lead.waiverSigned && (
                            <Button variant="secondary" size={btnSize} onClick={() => handleResendWaiver(lead)} disabled={actionLeadId === lead.id}>
                              {actionLeadId === lead.id ? 'Sending…' : 'Resend Waiver Link'}
                            </Button>
                          )}
                          <Button variant="danger" size={btnSize} onClick={() => handleMarkLost(lead)} disabled={actionLeadId === lead.id}>
                            Mark as lost
                          </Button>
                        </>
                      )}
                      {status === 'scheduled' && (
                        <>
                          {/* A family scheduled before (or without) a working
                              waiver link still has to sign before the session,
                              or the escalation sweep cancels it. */}
                          {!lead.waiverSigned && (
                            <Button variant="secondary" size={btnSize} onClick={() => handleResendWaiver(lead)} disabled={actionLeadId === lead.id}>
                              {actionLeadId === lead.id ? 'Sending…' : 'Resend Waiver Link'}
                            </Button>
                          )}
                          {/* Fixed, state-independent verbs rather than rewriting the whole
                              label per status — five near-identical labels for two
                              conceptually different actions (phone-entry vs. email-a-link)
                              made it easy for a busy staff member to hit the wrong one. */}
                          <Button variant="primary" size={btnSize} onClick={() => openPhoneEntryModal(lead)} disabled={actionLeadId === lead.id}>
                            Enter Card by Phone
                            {getPaymentInfoForLead(lead).status === 'completed' ? ' (update)' : ''}
                          </Button>
                          <Button variant="secondary" size={btnSize} onClick={() => handleResendPaymentLink(lead)} disabled={actionLeadId === lead.id}>
                            Email Payment Link
                            {getPaymentInfoForLead(lead).status === 'completed'
                              ? ' (new)'
                              : getPaymentInfoForLead(lead).status === 'sent' ? ' (resend)' : ''}
                          </Button>
                          <Button variant="secondary" size={btnSize} onClick={() => openAltPaymentModal(lead)}>
                            Log Alternate Payment
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
          );
        })}
        </div>
        {isTablet && !isMobile && (
          <div aria-hidden="true" style={{ position: 'absolute', top: 0, right: 0, bottom: '8px', width: '32px', pointerEvents: 'none', background: 'linear-gradient(to right, rgba(243,244,246,0), #f3f4f6)' }} />
        )}
        </div>
        )}
        </div>
      </div>

      {/* Schedule Tour Modal */}
      <Modal isOpen={!!tourLead} onClose={closeTourModal} title="Schedule Tour" size="sm">
        <form onSubmit={handleScheduleTour}>
          {tourError && (
            <div role="alert" style={{ color: '#dc2626', fontWeight: 600, marginBottom: '12px', fontSize: '13px' }}>{tourError}</div>
          )}
          <label style={labelStyle} htmlFor="tour-at">Tour Date &amp; Time</label>
          <input
            id="tour-at"
            type="datetime-local"
            style={inputStyle}
            value={tourAt}
            onChange={(e) => setTourAt(e.target.value)}
            required
          />
          <div style={{ display: 'flex', gap: '12px', marginTop: '20px' }}>
            <Button variant="secondary" size={btnSize} type="button" onClick={closeTourModal} style={{ flex: 1 }}>Cancel</Button>
            <Button variant="primary" size={btnSize} type="submit" disabled={savingTour} style={{ flex: 1 }}>
              {savingTour ? 'Saving…' : 'Schedule Tour'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Mark Scheduled Modal */}
      <Modal isOpen={!!scheduleLead} onClose={closeScheduleModal} title="Mark Scheduled" size="sm">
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
          {scheduleError && (
            <div role="alert" style={{ color: '#dc2626', fontWeight: 600, marginBottom: '12px', fontSize: '13px' }}>{scheduleError}</div>
          )}
          <div style={{ marginBottom: '14px' }}>
            <label style={labelStyle} htmlFor="schedule-tutor">Tutor</label>
            <select id="schedule-tutor" style={inputStyle} value={scheduleTutorId} onChange={(e) => setScheduleTutorId(e.target.value)} required>
              <option value="">Select a tutor…</option>
              {sortedTutorOptions.map(({ tutor, match }) => (
                <option key={tutor.id} value={tutor.id}>
                  {match.isMatch ? '✓ ' : ''}{tutor.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label style={labelStyle} htmlFor="schedule-at">Session Date &amp; Time</label>
            <input
              id="schedule-at"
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
            <Button variant="secondary" size={btnSize} type="button" onClick={closeScheduleModal} style={{ flex: 1 }}>Cancel</Button>
            <Button variant="primary" size={btnSize} type="submit" disabled={savingSchedule} style={{ flex: 1 }}>
              {savingSchedule ? 'Saving…' : 'Mark Scheduled'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Confirm With Tutor Modal — shown right after a picked-tutor lead is
          created. Loops on Edit until the owner confirms the tutor actually
          agreed to the slot; only then does confirmLeadScheduling fire the
          client/tutor emails. */}
      <Modal isOpen={!!confirmLead} onClose={closeConfirmModal} title="Confirm Session With Tutor" size="sm">
        {confirmLead && (
          <div>
            <p style={{ fontSize: '14px', color: '#374151', margin: '0 0 16px' }}>
              Call {selectedConfirmTutorOption?.tutor.name || 'the tutor'} to confirm they can take{' '}
              <strong>{confirmLead.studentName}</strong> at <strong>{formatDateTimeLabel(confirmAt)}</strong>. Once confirmed, press Confirm below —
              this emails both {confirmLead.contactName} and the tutor.
            </p>

            {confirmEditing ? (
              <div>
                <div style={{ marginBottom: '14px' }}>
                  <label style={labelStyle} htmlFor="confirm-tutor">Tutor</label>
                  <select id="confirm-tutor" style={inputStyle} value={confirmTutorId} onChange={(e) => setConfirmTutorId(e.target.value)}>
                    <option value="">Select a tutor…</option>
                    {confirmTutorOptions.map(({ tutor, match }) => (
                      <option key={tutor.id} value={tutor.id}>
                        {match.isMatch ? '✓ ' : ''}{tutor.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label style={labelStyle} htmlFor="confirm-at">Session Date &amp; Time</label>
                  <input
                    id="confirm-at"
                    type="datetime-local"
                    style={inputStyle}
                    value={confirmAt}
                    onChange={(e) => setConfirmAt(e.target.value)}
                  />
                </div>
                <div style={{ display: 'flex', gap: '12px', marginTop: '16px' }}>
                  <Button variant="secondary" size={btnSize} type="button" onClick={() => setConfirmEditing(false)} style={{ flex: 1 }}>
                    Done Editing
                  </Button>
                </div>
              </div>
            ) : (
              <div style={{
                border: '1px solid #e5e7eb',
                borderRadius: '8px',
                padding: '12px 14px',
                marginBottom: '4px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '10px'
              }}>
                <div>
                  <div style={{ fontSize: '14px', fontWeight: 600 }}>{selectedConfirmTutorOption?.tutor.name || 'No tutor selected'}</div>
                  <div style={{ fontSize: '12px', color: '#6b7280', marginTop: '2px' }}>{formatDateTimeLabel(confirmAt)}</div>
                </div>
                <Button variant="secondary" size={btnSize} type="button" onClick={() => setConfirmEditing(true)}>
                  Edit
                </Button>
              </div>
            )}

            {confirmError && (
              <p style={{ fontSize: '13px', color: '#dc2626', fontWeight: 600, margin: '12px 0 0' }}>{confirmError}</p>
            )}

            <div style={{ display: 'flex', gap: '12px', marginTop: '20px' }}>
              <Button variant="secondary" size={btnSize} type="button" onClick={closeConfirmModal} style={{ flex: 1 }}>
                Close (leave unconfirmed)
              </Button>
              <Button variant="primary" size={btnSize} type="button" onClick={handleConfirmScheduling} disabled={savingConfirm || confirmEditing} style={{ flex: 1 }}>
                {savingConfirm ? 'Confirming…' : 'Confirm Session'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Phone-Entry Payment Modal — card/bank number fields are Intuit's own
          hosted iframes (via the shared PaymentMethodFields component);
          this app's state never holds a raw card/bank number, only the
          token Intuit's SDK hands back after tokenizing. */}
      <Modal
        isOpen={!!phoneEntryLead}
        onClose={closePhoneEntryModal}
        title="Enter Card by Phone"
        size="sm"
      >
        {phoneEntryLead && (
          <form onSubmit={handlePhoneEntrySubmit}>
            {phoneEntryError && (
              <div role="alert" style={{ color: '#dc2626', fontWeight: 600, marginBottom: '12px', fontSize: '13px' }}>{phoneEntryError}</div>
            )}
            <p style={{ fontSize: '13px', color: '#6b7280', marginBottom: '14px' }}>
              For {phoneEntryLead.contactName} — while on the phone, read back each field before submitting.
              Let them know this only saves a payment method on file — they will not be charged today.
            </p>

            <PaymentMethodFields
              paymentType={phoneEntryType}
              onTypeChange={(type) => {
                // Same reasoning as AddPaymentMethod.jsx's equivalent —
                // clear a stale load-failure error from the previous tab
                // so the submit button doesn't misreport the new tab's
                // fields as "unavailable" while they're just loading.
                setPhoneEntryError('');
                setPhoneEntryType(type);
              }}
              accountName={phoneAccountName}
              onAccountNameChange={setPhoneAccountName}
              accountType={phoneAccountType}
              onAccountTypeChange={setPhoneAccountType}
              onReady={setPhoneFieldsHandle}
              onError={(err) => setPhoneEntryError(err.message || 'Failed to load the payment form.')}
              onRetry={() => setPhoneEntryError('')}
            />

            {/* Disabled while saving — the underlying request can't actually
                be cancelled once sent, so letting staff dismiss the modal
                mid-save would let a payment method get attached after they
                believed they'd cancelled it. */}
            <div style={{ display: 'flex', gap: '12px', marginTop: '20px' }}>
              <Button variant="secondary" size={btnSize} type="button" disabled={savingPhoneEntry} onClick={closePhoneEntryModal} style={{ flex: 1 }}>Cancel</Button>
              <Button variant="primary" size={btnSize} type="submit" disabled={savingPhoneEntry || !phoneFieldsHandle} style={{ flex: 1 }}>
                {savingPhoneEntry
                  ? 'Saving…'
                  : !phoneFieldsHandle
                    ? (phoneEntryError ? 'Payment form unavailable' : 'Loading payment form…')
                    : 'Save Payment Method'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Alternate Payment Note Modal */}
      <Modal
        isOpen={!!altPaymentLead}
        onClose={closeAltPaymentModal}
        title="Log Alternate Payment"
        size="sm"
      >
        {altPaymentLead && (
          <form onSubmit={handleAltPaymentSubmit}>
            {altPaymentError && (
              <div role="alert" style={{ color: '#dc2626', fontWeight: 600, marginBottom: '12px', fontSize: '13px' }}>{altPaymentError}</div>
            )}
            <p style={{ fontSize: '13px', color: '#6b7280', marginBottom: '14px' }}>
              For {altPaymentLead.contactName} — a family can pay a different way, but we still note it so
              staff know something's arranged.
            </p>
            <label style={labelStyle} htmlFor="alt-payment-note">Note</label>
            <input
              id="alt-payment-note"
              style={inputStyle}
              value={altPaymentNote}
              onChange={(e) => setAltPaymentNote(e.target.value)}
              placeholder="e.g. Pays by check"
              maxLength={140}
              required
            />
            <div style={{ display: 'flex', gap: '12px', marginTop: '20px' }}>
              <Button variant="secondary" size={btnSize} type="button" disabled={savingAltPayment} onClick={closeAltPaymentModal} style={{ flex: 1 }}>Cancel</Button>
              <Button variant="primary" size={btnSize} type="submit" disabled={savingAltPayment} style={{ flex: 1 }}>
                {savingAltPayment ? 'Saving…' : 'Save Note'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Edit Lead Modal — corrects intake data entered wrong on the call.
          Same fields/styling as the New Lead form; deliberately excludes
          subject/reason/availability/notes and anything status-related,
          which aren't part of what updateLead lets staff change. */}
      <Modal
        isOpen={!!editLead}
        onClose={closeEditModal}
        title="Edit Lead"
        size="sm"
      >
        {editLead && (
          <form onSubmit={handleSaveEdit}>
            {editError && (
              <div role="alert" style={{ color: '#dc2626', fontWeight: 600, marginBottom: '12px', fontSize: '13px' }}>{editError}</div>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '14px' }}>
              <div>
                <label style={labelStyle} htmlFor="edit-lead-contact-name">Contact Name *</label>
                <input id="edit-lead-contact-name" style={inputStyle} value={editForm.contactName} onChange={(e) => handleEditChange('contactName', e.target.value)} required />
              </div>
              <div>
                <label style={labelStyle} htmlFor="edit-lead-contact-phone">Contact Phone</label>
                <input id="edit-lead-contact-phone" type="tel" style={inputStyle} value={editForm.contactPhone} onChange={(e) => handleEditChange('contactPhone', e.target.value)} />
              </div>
              <div>
                <label style={labelStyle} htmlFor="edit-lead-contact-email">Contact Email *</label>
                <input id="edit-lead-contact-email" type="email" style={inputStyle} value={editForm.contactEmail} onChange={(e) => handleEditChange('contactEmail', e.target.value)} required />
              </div>
              <div>
                <label style={labelStyle} htmlFor="edit-lead-student-name">Student Name *</label>
                <input id="edit-lead-student-name" style={inputStyle} value={editForm.studentName} onChange={(e) => handleEditChange('studentName', e.target.value)} required />
              </div>
              <div>
                <label style={labelStyle} htmlFor="edit-lead-student-dob">Date of Birth</label>
                <input
                  id="edit-lead-student-dob"
                  type="date"
                  style={inputStyle}
                  value={editForm.studentDob}
                  max={format(new Date(), 'yyyy-MM-dd')}
                  onChange={(e) => handleEditChange('studentDob', e.target.value)}
                />
              </div>
              <div>
                <label style={labelStyle} htmlFor="edit-lead-student-grade">Student Grade</label>
                <input
                  id="edit-lead-student-grade"
                  style={inputStyle}
                  list="grade-levels-list"
                  value={editForm.studentGrade}
                  onChange={(e) => handleEditChange('studentGrade', e.target.value)}
                  placeholder="Type to search…"
                />
              </div>
            </div>
            <div style={{ display: 'flex', gap: '12px', marginTop: '20px' }}>
              <Button variant="secondary" size={btnSize} type="button" disabled={savingEdit} onClick={closeEditModal} style={{ flex: 1 }}>Cancel</Button>
              <Button variant="primary" size={btnSize} type="submit" disabled={savingEdit} style={{ flex: 1 }}>
                {savingEdit ? 'Saving…' : 'Save Changes'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};

export default ClientIntake;
