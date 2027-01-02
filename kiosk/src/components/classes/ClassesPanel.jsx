import { textSize, radius } from '../../styles/scale';
import { useState } from 'react';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import Notice from '../ui/Notice';
import EmptyState from '../ui/EmptyState';
import useConfirm from '../../hooks/useConfirm';
import { cardStyle, cardHeaderTitleStyle, inputStyle } from '../../styles/common';
import { setClassStatus } from '../../services/classesService';
import { recountClassSeats } from '../../services/enrollmentService';
import { getCallableErrorInfo } from '../../services/callableErrors';
import useAdminLayout from '../admin/useAdminLayout';
import FilterChips from '../admin/FilterChips';
import MoreMenu from '../admin/MoreMenu';
import ClassFormModal from './ClassFormModal';
import CancelSessionModal from './CancelSessionModal';
import { CLASS_STATUS } from './statusLabels';
import { colors } from '@shared/colors.mjs';

const FILTER_OPTIONS = ['active', 'closed', 'archived', 'all'];
const FILTER_LABELS = { active: 'Active', closed: 'Closed', archived: 'Archived', all: 'All' };

const matchesFilter = (cls, filter) => {
  if (filter === 'all') return true;
  if (filter === 'active') return cls.status === 'draft' || cls.status === 'open';
  return cls.status === filter;
};

const errorMessage = (err) => {
  const info = getCallableErrorInfo(err);
  const fieldMessages = Object.values(info.fields).map(String);
  return fieldMessages.length > 0 ? fieldMessages.join(' ') : info.message;
};

const SkeletonRow = () => (
  <div
    aria-hidden="true"
    style={{
      padding: '12px 16px',
      backgroundColor: colors.panel,
      borderRadius: radius.box,
      border: `1px solid ${colors.line}`,
      minHeight: '72px',
      boxSizing: 'border-box'
    }}
  >
    <div style={{ width: '40%', height: '14px', backgroundColor: colors.line, borderRadius: radius.small, marginBottom: '10px' }} />
    <div style={{ width: '70%', height: '12px', backgroundColor: colors.line, borderRadius: radius.small }} />
  </div>
);

const ClassesPanel = ({
  user,
  classes,
  loading,
  loadError,
  config,
  configLoading = false,
  tutors,
  isMobile: isMobileProp,
  btnSize: btnSizeProp,
  onReload,
  onRetryConfig,
  onOpenRoster,
  onError,
  onSuccess
}) => {
  const confirm = useConfirm();
  const layout = useAdminLayout();
  const isMobile = isMobileProp ?? layout.isMobile;
  const btnSize = btnSizeProp ?? layout.btnSize;

  const [filter, setFilter] = useState('active');
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [formState, setFormState] = useState({ open: false, cls: null });
  const [cancelClassId, setCancelClassId] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const allClasses = classes || [];
  const terms = Array.from(new Set(allClasses.map((cls) => cls.term).filter(Boolean))).sort();
  const activeTerm = terms.includes(term) ? term : '';
  const query = search.trim().toLowerCase();

  const visible = allClasses
    .filter((cls) => matchesFilter(cls, filter))
    .filter((cls) => !activeTerm || cls.term === activeTerm)
    .filter((cls) => !query || [cls.name, cls.subject, cls.instructorName, cls.term]
      .filter(Boolean)
      .some((value) => value.toLowerCase().includes(query)));

  const cancelClass = cancelClassId ? allClasses.find((cls) => cls.id === cancelClassId) || null : null;

  const openCreate = () => setFormState({ open: true, cls: null });
  const openEdit = (cls) => setFormState({ open: true, cls });
  const closeForm = () => setFormState({ open: false, cls: null });

  const changeStatus = async (cls, status, successMessage) => {
    if (busyId) return;
    setBusyId(cls.id);
    try {
      await setClassStatus(cls.id, status, user);
      onSuccess(successMessage);
      await onReload();
    } catch (err) {
      console.error('Failed to update class status:', err);
      onError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleArchive = async (cls) => {
    if (!(await confirm({
      title: 'Archive class?',
      message: `Archive ${cls.name}? It will leave the Active list and stop accepting registrations. Students already enrolled are still invoiced for its sessions. You can find it again under Archived.`,
      confirmLabel: 'Archive',
      tone: 'danger'
    }))) {
      return;
    }
    await changeStatus(cls, 'archived', `${cls.name} archived.`);
  };

  const handleRecount = async (cls) => {
    if (!(await confirm({
      title: 'Recount seats?',
      message: 'Recount the seats taken and waitlist from the roster? Use this if the numbers look wrong.',
      confirmLabel: 'Recount'
    }))) {
      return;
    }
    if (busyId) return;
    setBusyId(cls.id);
    try {
      await recountClassSeats(cls.id, user);
      await onReload();
      onSuccess('Seat count refreshed.');
    } catch (err) {
      console.error('Failed to recount seats:', err);
      onError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const menuItems = (cls) => [
    { label: 'Edit', onClick: () => openEdit(cls) },
    { label: 'Cancel a session', onClick: () => setCancelClassId(cls.id) },
    { label: 'Recount seats', onClick: () => handleRecount(cls) },
    cls.status === 'draft' && {
      label: 'Open registration',
      onClick: () => changeStatus(cls, 'open', `Registration opened for ${cls.name}.`)
    },
    cls.status === 'open' && {
      label: 'Close registration',
      onClick: () => changeStatus(cls, 'closed', `Registration closed for ${cls.name}. Enrolled students are still invoiced.`)
    },
    cls.status === 'closed' && {
      label: 'Reopen registration',
      onClick: () => changeStatus(cls, 'open', `Registration reopened for ${cls.name}.`)
    },
    cls.status !== 'archived' && { label: 'Archive', danger: true, onClick: () => handleArchive(cls) }
  ];

  const renderRow = (cls) => {
    const status = CLASS_STATUS[cls.status];
    const summary = cls.summary || {};
    const detail = [cls.subject, summary.grades, summary.schedule, summary.dates].filter(Boolean).join(' · ');
    const priceLine = [summary.pricing, summary.billing].filter(Boolean).join(' · ');
    const busy = busyId === cls.id;

    return (
      <div
        key={cls.id}
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: isMobile ? 'stretch' : 'center',
          flexDirection: isMobile ? 'column' : 'row',
          gap: '10px',
          padding: '12px 16px',
          backgroundColor: colors.panel,
          borderRadius: radius.box,
          border: `1px solid ${colors.line}`
        }}
      >
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' }}>
            <button
              type="button"
              onClick={() => onOpenRoster(cls)}
              style={{
                background: 'none',
                border: 'none',
                padding: 0,
                minHeight: isMobile ? '44px' : undefined,
                fontFamily: 'inherit',
                fontSize: textSize.body,
                fontWeight: 600,
                color: colors.text,
                textAlign: 'left',
                cursor: 'pointer',
                overflowWrap: 'anywhere'
              }}
            >
              {cls.name}
            </button>
            {status && <Badge tone={status.tone}>{status.label}</Badge>}
            {cls.isFull && <Badge tone="warning">Full</Badge>}
            {cls.waitlistCount > 0 && <Badge tone="info">{`${cls.waitlistCount} on waitlist`}</Badge>}
          </div>
          {detail && (
            <div style={{ fontSize: textSize.small, color: colors.textSoft, marginTop: '2px', overflowWrap: 'anywhere' }}>{detail}</div>
          )}
        </div>

        <div
          style={{
            flexShrink: 0,
            textAlign: isMobile ? 'left' : 'right',
            maxWidth: isMobile ? 'none' : '280px',
            minWidth: 0
          }}
        >
          {summary.seats && <div style={{ fontSize: textSize.body, fontWeight: 600, color: colors.text }}>{summary.seats}</div>}
          {priceLine && <div style={{ fontSize: textSize.small, color: colors.textSoft, marginTop: '2px' }}>{priceLine}</div>}
        </div>

        <div
          style={{
            display: 'flex',
            gap: '8px',
            alignItems: 'center',
            flexShrink: 0,
            justifyContent: isMobile ? 'flex-start' : 'flex-end'
          }}
        >
          {busy && <span style={{ fontSize: textSize.small, color: colors.textSoft }}>Updating…</span>}
          <Button variant="secondary" size={btnSize} onClick={() => onOpenRoster(cls)} aria-label={`Open roster for ${cls.name}`}>
            Roster
          </Button>
          <MoreMenu size={btnSize} ariaLabel={`More actions for ${cls.name}`} items={menuItems(cls)} />
        </div>
      </div>
    );
  };

  let body;
  if (loading && allClasses.length === 0) {
    body = (
      <div role="status" aria-busy="true" aria-label="Loading classes" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <SkeletonRow />
        <SkeletonRow />
        <SkeletonRow />
      </div>
    );
  } else if (loadError && allClasses.length === 0) {
    body = (
      <Notice tone="error" onRetry={onReload}>
        {typeof loadError === 'string' ? loadError : 'We couldn’t load your classes.'}
      </Notice>
    );
  } else if (allClasses.length === 0) {
    body = (
      <EmptyState
        title="No classes yet"
        description="Use “New class” above to create your first class and start taking registrations."
      />
    );
  } else if (visible.length === 0) {
    body = <EmptyState title="No classes match your filters." />;
  } else {
    body = <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>{visible.map(renderRow)}</div>;
  }

  const showControls = allClasses.length > 0;
  const refreshing = loading && allClasses.length > 0;
  const staleError = loadError && allClasses.length > 0;

  return (
    <div style={{ ...cardStyle }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '8px' }}>
        <h2 style={cardHeaderTitleStyle}>Classes</h2>
        {config && <Button variant="primary" size={btnSize} onClick={openCreate}>New class</Button>}
        {!config && configLoading && <Button variant="primary" size={btnSize} disabled>New class</Button>}
      </div>

      {!config && !configLoading && (
        <Notice tone="warning" onRetry={onRetryConfig} style={{ marginBottom: '12px' }}>
          Class settings (fee levels and billing options) haven’t loaded yet, so new classes can’t be created. Try again.
        </Notice>
      )}

      {staleError && (
        <Notice tone="error" onRetry={onReload} style={{ marginBottom: '12px' }}>
          {typeof loadError === 'string' ? loadError : 'We couldn’t refresh your classes.'}
        </Notice>
      )}

      {showControls && (
        <>
          <div style={{ marginBottom: '12px' }}>
            <FilterChips label="Filter classes" options={FILTER_OPTIONS} labels={FILTER_LABELS} value={filter} onChange={setFilter} />
          </div>
          <div style={{ display: 'flex', gap: '8px', flexDirection: isMobile ? 'column' : 'row', marginBottom: '12px' }}>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search classes…"
              aria-label="Search classes"
              style={{ ...inputStyle, flex: 1, minWidth: 0 }}
            />
            {terms.length > 0 && (
              <select
                value={activeTerm}
                onChange={(e) => setTerm(e.target.value)}
                aria-label="Filter by term"
                style={{ ...inputStyle, backgroundColor: 'white', width: isMobile ? '100%' : '220px', flexShrink: 0 }}
              >
                <option value="">All terms</option>
                {terms.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            )}
          </div>
        </>
      )}

      <div role="status" style={{ fontSize: textSize.small, color: colors.textSoft, minHeight: refreshing ? undefined : 0, marginBottom: refreshing ? '8px' : 0 }}>
        {refreshing ? 'Updating…' : ''}
      </div>

      {body}

      <ClassFormModal
        isOpen={formState.open}
        onClose={closeForm}
        user={user}
        config={config}
        tutors={tutors}
        existingClass={formState.cls}
        isMobile={isMobile}
        onStale={onReload}
        onSaved={(saved) => {
          const wasEditing = Boolean(formState.cls);
          closeForm();
          // Show the class that was just saved, whatever its status.
          if (saved && !matchesFilter(saved, filter)) setFilter(saved.status === 'archived' ? 'archived' : 'closed');
          onSuccess(wasEditing ? `${saved?.name || 'Class'} updated.` : `${saved?.name || 'Class'} created.`);
          onReload();
        }}
      />

      <CancelSessionModal
        isOpen={Boolean(cancelClass)}
        onClose={() => setCancelClassId(null)}
        user={user}
        classView={cancelClass}
        onChanged={() => onReload()}
      />
    </div>
  );
};

export default ClassesPanel;
