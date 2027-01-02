import { useCallback, useEffect, useState } from 'react';
import { getAllRates } from '../../services/ratesService';
import { getAllStudents } from '../../services/studentsService';
import { getStudentWaiverFlags } from '../../services/waiverService';
import { getAllAccounts } from '../../services/authService';

// These three datasets are loaded once when the admin panel mounts (as before
// the per-tab split) and live here — above the tab components — because more
// than one tab reads them (employees: Hours + Rates; accounts: Accounts +
// Tutors) and because drafts such as unsaved rate edits must survive tab
// switches.

const rateChanged = (original, current) => !original
  || String(original.tutoringRate) !== String(current.tutoringRate)
  || String(original.teachingRate) !== String(current.teachingRate)
  || String(original.adminRate) !== String(current.adminRate);

export const getChangedRateEntries = (editingRates, originalRates) => (
  Object.entries(editingRates).filter(([id, rates]) => rateChanged(originalRates[id], rates))
);

export const useEmployeesAndRates = ({ onError }) => {
  const [employees, setEmployees] = useState([]);
  const [editingRates, setEditingRates] = useState({});
  const [originalRates, setOriginalRates] = useState({});

  const reload = useCallback(async () => {
    try {
      const employeesList = await getAllAccounts();
      setEmployees(employeesList);

      const ratesData = await getAllRates();

      const editing = {};
      employeesList.forEach((emp) => {
        const empRate = ratesData[emp.id] || { tutoringRate: 0, teachingRate: 0, adminRate: 0 };
        editing[emp.id] = {
          tutoringRate: empRate.tutoringRate || 0,
          teachingRate: empRate.teachingRate || 0,
          adminRate: empRate.adminRate || 0
        };
      });
      setEditingRates(editing);
      // Snapshot of what's actually on the server, so Save can skip any
      // employee this admin never touched — without this, saving rewrites
      // every employee's rate from this (possibly stale) snapshot, silently
      // reverting a concurrent edit another admin made in the meantime.
      setOriginalRates(editing);
      return editing;
    } catch (err) {
      console.error('Failed to load employees and rates:', err);
      onError('Failed to load employees and pay rates. Please refresh and try again.');
      return null;
    }
  }, [onError]);

  useEffect(() => {
    // Initial fetch on mount: the state is set after the awaits, not
    // synchronously, so the cascading-render warning doesn't apply.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    reload();
  }, [reload]);

  // Rate edits live in state above the tab, so switching tabs doesn't lose
  // them — but closing or refreshing the browser tab would silently discard
  // them, since nothing is persisted until "Save Rates" is clicked.
  useEffect(() => {
    if (getChangedRateEntries(editingRates, originalRates).length === 0) return undefined;
    const handleBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [editingRates, originalRates]);

  return { employees, editingRates, setEditingRates, originalRates, reload };
};

export const useStudentsData = ({ user, onError }) => {
  const [allStudents, setAllStudents] = useState([]);
  const [waiverFlags, setWaiverFlags] = useState({});

  const reload = useCallback(async () => {
    try {
      const students = await getAllStudents(user);
      setAllStudents(students);

      // photoVideoConsent lives in the Cloud-Functions-only studentWaivers
      // collection (never client-readable) — hasSignedWaiver itself is
      // already on the plain, public student doc above and needs no
      // callable, but the actual consent answer does.
      const signedStudentIds = students.filter((s) => s.hasSignedWaiver).map((s) => s.id);
      // Always replace the map — when no student is signed any more (a
      // waiver revoked, the last signed student archived), keeping the old
      // flags would show consent from the previous load.
      const flags = signedStudentIds.length
        ? await getStudentWaiverFlags(signedStudentIds, user)
        : {};
      setWaiverFlags(flags);
    } catch (err) {
      console.error('Failed to load students:', err);
      onError('Failed to load students. Please refresh and try again.');
    }
  }, [user, onError]);

  useEffect(() => {
    // Initial fetch on mount: the state is set after the awaits, not
    // synchronously, so the cascading-render warning doesn't apply.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    reload();
  }, [reload]);

  return { allStudents, waiverFlags, reload };
};

export const useAccountsData = ({ user, onError }) => {
  const [allAccounts, setAllAccounts] = useState([]);

  const reload = useCallback(async () => {
    try {
      // Owner caller: emails come merged in from the owner-gated callable.
      const accounts = await getAllAccounts(user);
      setAllAccounts(accounts);
    } catch (err) {
      console.error('Failed to load accounts:', err);
      onError('Failed to load accounts. Please refresh and try again.');
    }
  }, [user, onError]);

  useEffect(() => {
    // Initial fetch on mount: the state is set after the awaits, not
    // synchronously, so the cascading-render warning doesn't apply.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    reload();
  }, [reload]);

  return { allAccounts, reload };
};
