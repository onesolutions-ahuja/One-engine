import * as React from 'react';
import { isMissingDynamicChunk } from '../../../workspace/Bootstrap/dynamicChunkRecovery';

/**
 * One part of Page Builder (ribbon, canvas, a side panel, the Code Editor) that failed to draw.
 * Only that part shows a small box; the rest of the builder and every unsaved edit stay
 * (the edits live in the editor state above this box, and are also kept by draftBackup.ts).
 * Before this, one error anywhere replaced the whole workspace with "Workspace could not load".
 */
export default class PanelErrorBoundary extends React.Component<
  { name: string; children: React.ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[Page Builder] ' + this.props.name + ' failed', error, info.componentStack);
  }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const newVersion = isMissingDynamicChunk(error);
    return <div role="alert" className="builder-panel-error" data-panel={this.props.name}
      style={{ margin: 8, padding: 12, border: '1px solid #f0b4b4', borderRadius: 8, background: '#fff6f6',
        color: '#5c1d1d', fontSize: 13, lineHeight: 1.4 }}>
      <strong>{newVersion ? 'A new version of Page Builder is available' : this.props.name + ' could not be shown'}</strong>
      <p style={{ margin: '6px 0' }}>{newVersion
        ? 'Your edits are safe. Save, then reload the page to get the new version.'
        : 'Your edits are safe and the rest of Page Builder still works. Try again, or Save and reload.'}</p>
      <details><summary>Details</summary><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{error.message}</pre></details>
      <button type="button" className="btn" style={{ marginTop: 8 }} onClick={() => this.setState({ error: null })}>Try again</button>
    </div>;
  }
}
