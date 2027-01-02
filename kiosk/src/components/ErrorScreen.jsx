import { Component } from 'react';
import { colors } from '@shared/colors.mjs';
import { textSize } from '../styles/scale';
import Button from './ui/Button';

// A new version of the kiosk went live while this screen was open, and a part
// of the old one is gone from the server. Reloading gets the new version.
const isOldVersion = (error) => /dynamically imported module|importing a module script|unable to preload|is not a valid javascript mime/i.test(String(error?.message));
const RELOADED_KEY = 'timekiosk_reloadedAt';

// Once a minute at most, so a file that is really missing can't loop.
const reloadOnce = () => {
  try {
    if (!navigator.onLine || Date.now() - Number(sessionStorage.getItem(RELOADED_KEY)) < 60000) return;
    sessionStorage.setItem(RELOADED_KEY, String(Date.now()));
    window.location.reload();
  } catch {
    // The button below still works.
  }
};

// Without this, one broken part blanks the whole kiosk with no way back.
class ErrorScreen extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error('The screen crashed:', error);
    if (isOldVersion(error)) reloadOnce();
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '16px', padding: '24px', textAlign: 'center', backgroundColor: colors.panel }}>
        <h1 style={{ margin: 0, fontSize: textSize.pageTitle, color: colors.text }}>This screen needs to reload</h1>
        <p style={{ margin: 0, maxWidth: '420px', fontSize: textSize.input, color: colors.textSoft }}>
          Everything you already saved is safe. If you were clocked in, you still are.
        </p>
        <Button size="lg" onClick={() => window.location.reload()}>Reload</Button>
      </div>
    );
  }
}

export default ErrorScreen;
