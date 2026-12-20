import { Component, type ReactNode } from 'react';
import { tr } from '../core/i18n';

/** Ловит сбой в своей части окна. Тексты живут отдельно от экрана, поэтому остаются целыми и сохраняются. */
export class Guard extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError = (error: Error) => ({ error });
  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const t = tr();
    return (
      <div className="empty" role="alert">
        <h2 className="hd">{t('crash.title')}</h2>
        <p>{t('crash.text')}</p>
        <pre>{String(error.message || error)}</pre>
        <button type="button" className="btn main" onClick={() => this.setState({ error: null })}>{t('crash.again')}</button>
      </div>
    );
  }
}
