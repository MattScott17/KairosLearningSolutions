import { useContext } from 'react';
import { PromptContext } from '../components/confirmContext';

// Promise-based replacement for window.prompt (see ConfirmProvider):
//   const prompt = usePrompt();
//   const pin = await prompt({ title, label, inputMode: 'numeric', validate });
//   if (pin === null) return; // cancelled
const usePrompt = () => {
  const prompt = useContext(PromptContext);
  if (!prompt) throw new Error('usePrompt must be used inside <ConfirmProvider>');
  return prompt;
};

export default usePrompt;
