import { textSize, radius } from '../../styles/scale';
import { useState } from 'react';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import EmptyState from '../ui/EmptyState';
import useConfirm from '../../hooks/useConfirm';
import usePrompt from '../../hooks/usePrompt';
import { deactivateAccount, reactivateAccount, resetUserPin, setTutorStatus, updateAccountEmail, updateAccountName } from '../../services/authService';
import { cardStyle, inputStyle, cardHeaderTitleStyle } from '../../styles/common';
import useAdminLayout from './useAdminLayout';
import FilterChips from './FilterChips';
import InlineEdit from './InlineEdit';
import MoreMenu from './MoreMenu';
import useBusinessZone from '../../hooks/useBusinessZone';
import { PIN_LENGTH, PIN_RULE, isPin } from '@shared/lists.mjs';
import { dayText } from '@shared/format.mjs';
import { colors } from '@shared/colors.mjs';
import { errorText } from '../../services/callableErrors';

const clickableTextProps = (onActivate) => ({
  onClick: onActivate,
  role: 'button',
  tabIndex: 0,
  onKeyDown: (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onActivate();
    }
  }
});

const AccountsTab = ({ user, allAccounts, reloadAccounts, onError, onSuccess }) => {
  const zone = useBusinessZone();
  const confirm = useConfirm();
  const prompt = usePrompt();
  const { isMobile, btnSize } = useAdminLayout();
  const [accountFilter, setAccountFilter] = useState('all');
  const [accountSearch, setAccountSearch] = useState('');
  const [editingEmailId, setEditingEmailId] = useState(null);
  const [editingEmailDraft, setEditingEmailDraft] = useState('');
  const [editingAccountNameId, setEditingAccountNameId] = useState(null);
  const [editingAccountNameDraft, setEditingAccountNameDraft] = useState('');
  const [savingAccountNameId, setSavingAccountNameId] = useState(null);

  const handleDeactivateAccount = async (accountId, accountName) => {
    if (accountId === user.id) {
      onError('You cannot deactivate your own account');
      return;
    }
    if (!(await confirm({
      title: 'Deactivate account?',
      message: `Deactivate ${accountName || 'this account'}? They'll be immediately signed out and won't be able to log in or clock in/out until reactivated.`,
      confirmLabel: 'Deactivate',
      tone: 'danger',
    }))) {
      return;
    }
    try {
      await deactivateAccount(accountId, user);
      await reloadAccounts();
      onSuccess('Account deactivated successfully!');
    } catch (err) {
      onError(errorText(err, 'Failed to deactivate account'));
    }
  };

  const handleReactivateAccount = async (accountId) => {
    try {
      await reactivateAccount(accountId, user);
      await reloadAccounts();
      onSuccess('Account reactivated successfully!');
    } catch (err) {
      onError(errorText(err, 'Failed to reactivate account'));
    }
  };

  const handleToggleTutor = async (accountId, currentlyTutor) => {
    try {
      await setTutorStatus(accountId, !currentlyTutor, user);
      await reloadAccounts();
      onSuccess(currentlyTutor ? 'Removed tutor status.' : 'Marked as tutor.');
    } catch (err) {
      onError(errorText(err, 'Failed to update tutor status'));
    }
  };

  const handleSaveAccountName = async (accountId) => {
    const trimmedName = editingAccountNameDraft.trim();
    if (!trimmedName) {
      onError('Name is required');
      return;
    }
    setSavingAccountNameId(accountId);
    try {
      await updateAccountName(accountId, trimmedName, user);
      setEditingAccountNameId(null);
      await reloadAccounts();
      onSuccess('Account name updated.');
    } catch (err) {
      onError(errorText(err, 'Failed to update account name'));
    } finally {
      setSavingAccountNameId(null);
    }
  };

  const handleSaveAccountEmail = async (accountId, previousEmail) => {
    // Unlike handleSaveAccountName, this field is legitimately optional
    // (accounts can have no email on file) — but nothing stopped an
    // accidental clear (a stray select-all-and-type, a fat-fingered
    // backspace) from silently wiping an email that was actually on file,
    // breaking that account's notifications with no warning.
    if (previousEmail && !editingEmailDraft.trim() && !(await confirm({
      title: 'Clear email?',
      message: `Clear ${previousEmail} from this account? They won't receive booking/notification emails until a new one is added.`,
      confirmLabel: 'Clear email',
      tone: 'danger',
    }))) {
      return;
    }
    try {
      await updateAccountEmail(accountId, editingEmailDraft, user);
      setEditingEmailId(null);
      await reloadAccounts();
      onSuccess('Email updated.');
    } catch (err) {
      onError(errorText(err, 'Failed to update email'));
    }
  };

  const handleResetPin = async (accountId, accountName) => {
    const newPin = await prompt({
      title: 'Reset PIN',
      message: `Enter a new ${PIN_LENGTH}-digit PIN for ${accountName || 'this account'}`,
      label: 'New PIN',
      inputMode: 'numeric',
      maxLength: PIN_LENGTH,
      confirmLabel: 'Reset PIN',
      validate: (value) => (isPin(value.trim()) ? '' : PIN_RULE)
    });
    if (newPin === null) return;
    try {
      await resetUserPin(accountId, newPin.trim(), user);
      onSuccess(`PIN updated for ${accountName || 'account'}.`);
    } catch (err) {
      onError(errorText(err, 'Failed to reset PIN'));
    }
  };

  const visibleAccounts = allAccounts
    .filter((a) => (accountFilter === 'all' ? true : accountFilter === 'active' ? a.isActive !== false : a.isActive === false))
    .filter((a) => a.name.toLowerCase().includes(accountSearch.trim().toLowerCase()));

  return (
    <div style={{ ...cardStyle }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '8px' }}>
        <h2 style={cardHeaderTitleStyle}>All accounts</h2>
        <FilterChips label="Filter accounts" options={['all', 'active', 'inactive']} value={accountFilter} onChange={setAccountFilter} />
      </div>
      <input
        type="text"
        value={accountSearch}
        onChange={(e) => setAccountSearch(e.target.value)}
        placeholder="Search accounts…"
        aria-label="Search accounts"
        style={{ ...inputStyle, marginBottom: '12px' }}
      />
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {visibleAccounts.map((account) => {
          const isActive = account.isActive !== false;
          const canToggleTutor = account.role !== 'owner' && isActive;
          const startNameEdit = () => { setEditingAccountNameId(account.id); setEditingAccountNameDraft(account.name || ''); };
          const startEmailEdit = () => { setEditingEmailId(account.id); setEditingEmailDraft(account.email || ''); };
          return (
            <div key={account.id} style={{
              display: 'flex', justifyContent: 'space-between', alignItems: isMobile ? 'stretch' : 'center',
              flexDirection: isMobile ? 'column' : 'row', gap: '10px',
              padding: '12px 16px', backgroundColor: colors.panel, borderRadius: radius.box,
              border: `1px solid ${colors.line}`
            }}>
              <div style={{ minWidth: 0, flex: 1 }}>
                {editingAccountNameId === account.id ? (
                  <InlineEdit
                    value={editingAccountNameDraft}
                    onChange={setEditingAccountNameDraft}
                    onSave={() => handleSaveAccountName(account.id)}
                    onCancel={() => setEditingAccountNameId(null)}
                    saving={savingAccountNameId === account.id}
                    ariaLabel={`Name for ${account.name}`}
                  />
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                    <span
                      {...clickableTextProps(startNameEdit)}
                      aria-label={`Edit name, ${account.name}`}
                      style={{ fontSize: textSize.body, fontWeight: 600, cursor: 'pointer' }}
                    >
                      {account.name}
                    </span>
                    {account.role === 'owner' && <Badge tone="neutral">Owner</Badge>}
                    {account.isTutor && <Badge tone="brand">Tutor</Badge>}
                    {!isActive && <Badge tone="danger">Inactive</Badge>}
                  </div>
                )}
                <div style={{ fontSize: textSize.small, color: colors.textSoft, marginTop: '2px' }}>
                  Created {account.createdAt ? dayText(account.createdAt, zone) : 'N/A'}
                </div>
                {editingEmailId === account.id ? (
                  <div style={{ marginTop: '6px' }}>
                    <InlineEdit
                      type="email"
                      value={editingEmailDraft}
                      onChange={setEditingEmailDraft}
                      onSave={() => handleSaveAccountEmail(account.id, account.email)}
                      onCancel={() => setEditingEmailId(null)}
                      placeholder="email@example.com"
                      ariaLabel={`Email for ${account.name}`}
                    />
                  </div>
                ) : (
                  <div
                    {...clickableTextProps(startEmailEdit)}
                    aria-label={account.email ? `Edit email, ${account.email}` : 'No email — click to add'}
                    style={{ fontSize: textSize.small, color: account.email ? colors.textBody : colors.textFaint, marginTop: '4px', cursor: 'pointer' }}
                  >
                    {account.email || 'No email — click to add'}
                  </div>
                )}
              </div>
              <div style={{
                display: 'flex', gap: '8px', alignItems: 'center', flexShrink: 0,
                width: isMobile ? 'auto' : '190px', justifyContent: isMobile ? 'flex-start' : 'flex-end'
              }}>
                <Button variant="secondary" size={btnSize} onClick={() => handleResetPin(account.id, account.name)}>
                  Reset PIN
                </Button>
                <MoreMenu
                  size={btnSize}
                  ariaLabel={`More actions for ${account.name}`}
                  items={[
                    canToggleTutor && {
                      label: account.isTutor ? 'Remove tutor role' : 'Set as tutor',
                      onClick: () => handleToggleTutor(account.id, account.isTutor)
                    },
                    account.id !== user.id && (isActive
                      ? { label: 'Deactivate', danger: true, onClick: () => handleDeactivateAccount(account.id, account.name) }
                      : { label: 'Reactivate', onClick: () => handleReactivateAccount(account.id) })
                  ]}
                />
              </div>
            </div>
          );
        })}
        {visibleAccounts.length === 0 && <EmptyState title="No accounts found." />}
      </div>
    </div>
  );
};

export default AccountsTab;
