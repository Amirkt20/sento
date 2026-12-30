import { Component, type ReactNode } from 'react';
import { report } from '../api/problems.ts';
import { useText } from '../i18n/index.tsx';
import { AppFrame, Button, Empty } from './kit.tsx';

function Broken() {
  const t = useText();
  return <Empty title={t('broken.title')} action={<Button onClick={() => location.reload()}>{t('kit.again')}</Button>}>{t('broken.text')}</Empty>;
}

/** One screen that breaks must not take the rest of the app with it. `whole` is for when there is no app around it. */
export class Safe extends Component<{ children: ReactNode; whole?: boolean }, { broken: boolean }> {
  override state = { broken: false };

  static getDerivedStateFromError(): { broken: boolean } {
    return { broken: true };
  }

  override componentDidCatch(error: unknown): void {
    report(error);
  }

  override render(): ReactNode {
    if (!this.state.broken) return this.props.children;
    return this.props.whole ? <AppFrame className="guest center" mode="day"><Broken /></AppFrame> : <Broken />;
  }
}
