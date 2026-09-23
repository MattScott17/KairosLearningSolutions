import { useContext } from 'react';
import ConfirmContext from '../components/confirmContext';

// Promise-based replacement for window.confirm:
//   const confirm = useConfirm();
//   if (!(await confirm({ title, message, confirmLabel, tone: 'danger' }))) return;
// tone: 'danger' (red confirm) | 'discard' ("Keep editing" / "Discard") | default.
const useConfirm = () => {
  const confirm = useContext(ConfirmContext);
  if (!confirm) throw new Error('useConfirm must be used inside <ConfirmProvider>');
  return confirm;
};

export default useConfirm;
