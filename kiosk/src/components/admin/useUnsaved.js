import { useEffect, useRef } from 'react';

// Tells the page that one part of a form has edits nobody saved. `unsavedRef`
// holds the names of those parts. `justSaved` is the form's own "saved" flag,
// which it clears on the next edit.
const useUnsaved = (name, draft, justSaved, unsavedRef) => {
  const text = draft ? JSON.stringify(draft) : null;
  const savedText = useRef(null);
  useEffect(() => {
    const unsaved = unsavedRef.current;
    if (text === null) return undefined;
    if (justSaved || savedText.current === null) savedText.current = text;
    if (text !== savedText.current) unsaved.add(name);
    return () => { unsaved.delete(name); };
  }, [name, text, justSaved, unsavedRef]);
};

export default useUnsaved;
