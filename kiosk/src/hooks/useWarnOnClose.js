import { useEffect, useRef } from 'react';

// Asks before the browser tab closes or reloads over work nobody saved.
// `hasUnsaved` is called at that moment.
const useWarnOnClose = (hasUnsaved) => {
  const latest = useRef(hasUnsaved);
  useEffect(() => { latest.current = hasUnsaved; });
  useEffect(() => {
    const warn = (event) => {
      if (!latest.current()) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);
};

export default useWarnOnClose;
