import React from "react";

/** A render error must show up as a message, never as an empty window (React unmounts the whole tree on an uncaught render error). */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div style={{ padding: 24, fontFamily: "system-ui, sans-serif", color: "#e8e9ec" }}>
        <h2>SG Starter hit an error while drawing this window</h2>
        <p>Your projects and settings are untouched. Press Reload; if it keeps happening, send this text:</p>
        <pre style={{ whiteSpace: "pre-wrap" }}>{String(this.state.error.stack ?? this.state.error.message).slice(0, 1500)}</pre>
        <button onClick={() => window.location.reload()}>Reload</button>
      </div>
    );
  }
}
