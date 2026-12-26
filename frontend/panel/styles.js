const styles = `
  :host { display: block; overflow-anchor: none; color: var(--primary-text-color); background: var(--primary-background-color); }
  *, *::before, *::after { box-sizing: border-box; }
  main { padding: 24px; min-height: 100%; line-height: 1.45; overflow-wrap: anywhere; --ink-accent: color-mix(in srgb, var(--primary-color) 65%, var(--primary-text-color)); }
  header, .workspace-tabs { max-width: 920px; margin-inline: auto; }
  button, input, select, textarea { max-width: 100%; min-height: 44px; scroll-margin-block: 12px 90px; }
  button:not(:disabled):hover, summary:hover { filter: brightness(.9); }
  h1:focus, h2:focus { outline: none; }
  header { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 6px; flex-wrap: wrap; }
  h1, h2, h3 { margin: 0; font-weight: 600; }
  h1 { font-size: 28px; } h2 { font-size: 18px; } h3 { font-size: 16px; }
  p { color: var(--secondary-text-color); margin: 6px 0 0; }
  code { background: var(--secondary-background-color); border-radius: 5px; padding: 1px 5px; }
  button, select, input, textarea { font: inherit; }
  button { border: 0; border-radius: 10px; padding: 10px 14px; min-height: 44px; background: var(--primary-color); color: var(--text-primary-color); cursor: pointer; }
  button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible, summary:focus-visible { outline: 3px solid var(--primary-color); outline-offset: 2px; }
  button:disabled { opacity: .45; cursor: default; }
  button.secondary { background: var(--secondary-background-color); color: var(--primary-text-color); }
  button.small { padding: 6px 10px; font-size: 13px; }
  button.icon { min-width: 38px; padding: 8px 10px; font-size: 18px; }
  .actions, .mode-switch { display: flex; gap: 8px; flex-wrap: wrap; }
  .workspace-tabs { display: flex; gap: 6px; margin: 0 auto 16px; border-bottom: 1px solid var(--divider-color); overflow-x: auto; }
  .workspace-tabs button { flex: 0 0 auto; border-radius: 10px 10px 0 0; background: transparent; color: var(--secondary-text-color); }
  .workspace-tabs button.selected { color: var(--ink-accent); box-shadow: inset 0 -3px var(--primary-color); }
  .two-pane { display: grid; grid-template-columns: minmax(260px, 340px) minmax(0, 1fr); gap: 16px; align-items: start; }
  .narrow .two-pane { grid-template-columns: 1fr; }
  .card { background: var(--card-background-color); border-radius: 16px; border: 1px solid var(--divider-color); padding: 16px; }
  .card-header, .section-title, .hero-row, .subcard-head, .history-item { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .editor-stack { display: flex; flex-direction: column; gap: 12px; }
  .rule { text-align: left; background: var(--secondary-background-color); color: var(--primary-text-color); display: flex; flex-direction: column; gap: 3px; }
  .rule.selected { outline: 2px solid var(--primary-color); background: color-mix(in srgb, var(--primary-color) 12%, var(--secondary-background-color)); }
  .rule-title { font-weight: 600; } .rule-meta, .rule-reason, .muted, .empty, small { color: var(--secondary-text-color); font-size: 13px; }
  .eyebrow { color: var(--primary-color); font-size: 12px; text-transform: uppercase; letter-spacing: .08em; font-weight: 700; }
  .form-card { display: flex; flex-direction: column; gap: 14px; }
  .form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; } .form-grid.single { grid-template-columns: 1fr; }
  .field, .row label, .target-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
  .field span, .row span, .target-field span { font-size: 12px; color: var(--secondary-text-color); font-weight: 600; }
  input, select, textarea { box-sizing: border-box; width: 100%; border: 1px solid var(--divider-color); border-radius: 10px; padding: 9px 10px; background: var(--primary-background-color); color: var(--primary-text-color); }
  textarea.yaml-editor { min-height: 70vh; resize: vertical; font: 13px/1.45 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
  .small-textarea { min-height: 76px; resize: vertical; } .mono, pre { font: 12px/1.45 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
  .rows { display: flex; flex-direction: column; gap: 8px; } .rows.compact { margin: 12px 0; }
  .row { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) minmax(0, 1fr) auto; gap: 8px; align-items: end; }
  .subcard { border: 1px solid var(--divider-color); border-radius: 14px; padding: 12px; background: color-mix(in srgb, var(--secondary-background-color) 50%, transparent); margin-bottom: 10px; }
  .target-field { flex: 1; } .advanced { margin-top: 10px; } .advanced summary { cursor: pointer; color: var(--primary-color); }
  pre { max-height: 280px; overflow: auto; background: var(--secondary-background-color); border-radius: 12px; padding: 12px; }
  .banner, .error-box { background: color-mix(in srgb, var(--error-color, #c62828) 14%, var(--card-background-color)); color: var(--primary-text-color); border-radius: 12px; padding: 12px; }
  .ok { background: color-mix(in srgb, var(--success-color, #43a047) 18%, transparent); border-radius: 12px; padding: 12px; }
  .warning-box { background: color-mix(in srgb, var(--warning-color, #ffa000) 18%, transparent); border-radius: 12px; padding: 12px; }
  .warning-box p { margin: 8px 0 0; color: var(--primary-text-color); }
  .history-item { padding: 10px 0; border-bottom: 1px solid var(--divider-color); }
  .history-item span { display: block; color: var(--secondary-text-color); font-size: 12px; }
  .empty-state { min-height: 320px; display: grid; place-content: center; text-align: center; }
  .device-entry { margin-bottom: 12px; }
  .activity-filters { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; }
  .activity-filters label { display: grid; gap: 4px; max-width: 100%; }
  .activity-filters input, .activity-filters select { max-width: 100%; }
  .activity-events { padding-inline-start: 1.5rem; overflow-wrap: anywhere; }
  .activity-events li { margin-block: 8px; }
  .device-explorer > h1 { margin-block: 12px; }
  .device-explorer > label { display: block; font-weight: 600; }
  .device-explorer > input { width: min(100%, 32rem); margin-block: 4px 12px; }
  .device-group { margin-block: 10px; }
  .device-target { border-top: 1px solid var(--divider-color); padding-block: 8px; }
  .device-target > summary { cursor: pointer; min-height: 44px; align-content: center; }
  .device-target > summary span { display: inline-block; margin-inline-start: 4px; }
  .device-target > h3 { margin-top: 12px; }
  .rule-inspection li { margin-block: 0.45rem; overflow-wrap: anywhere; }
  .rule-inspection ul { padding-inline-start: 1.4rem; }
  .rule-inspection .actions { flex-wrap: wrap; }
  .rule-inspection input { max-width: 100%; }
  .overview { max-width: 920px; margin: auto; } .ledger-head { padding: 12px 16px; border-radius: 10px; margin-bottom: 18px; background: var(--card-background-color); }
  .loading-placeholder { padding: 24px; border-radius: 12px; margin-bottom: 18px; background: var(--secondary-background-color); color: var(--secondary-text-color); }
  .workspace { max-width: 1000px; margin: auto; display: flex; flex-direction: column; gap: 14px; }
  .alert-ledger { display: flex; flex-direction: column; gap: 10px; }
  .alert-row { background: var(--card-background-color); border-radius: 14px; border: 1px solid var(--divider-color); padding: 16px; }
  .alert-row.firing { border-color: var(--error-color); } .alert-row.pending { border-color: var(--warning-color, #ffa000); }
  .alert-row.stale { outline: 2px dashed var(--warning-color, #ffa000); outline-offset: -2px; }
  .alert-row-head, .alert-badges, .alert-meta, .policy-labels { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
  .alert-badges, .alert-meta, .policy-labels { justify-content: flex-start; }
  .alert-meta { margin-top: 12px; color: var(--secondary-text-color); font-size: 13px; }
  .state-badge, .stale-badge, .stage-badge { border-radius: 999px; padding: 5px 9px; background: var(--secondary-background-color); font-size: 12px; font-weight: 700; }
  .stale-badge { background: color-mix(in srgb, var(--warning-color, #ffa000) 25%, transparent); }
  .link-button { min-height: 0; padding: 0; border-radius: 0; background: transparent; color: var(--primary-color); text-decoration: underline; }
  .policy-workspace { padding-bottom: 70px; } .policy-layout { grid-template-columns: minmax(300px, 1fr) minmax(320px, 1fr); }
  .policy-yaml { min-height: 62vh; } .synthetic-alerts { min-height: 120px; }
  .policy-results, .policy-result { display: flex; flex-direction: column; gap: 12px; } .policy-result { padding-top: 14px; border-top: 1px solid var(--divider-color); }
  .policy-route { display: flex; flex-direction: column; gap: 4px; padding: 10px; border-radius: 10px; background: var(--secondary-background-color); font-size: 13px; }
  .alert-detail { max-width: 860px; } .sticky-top.visible { display: flex; align-items: center; gap: 10px; }
  .detail-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; }
  .detail-values { margin: 10px 0 0; } .detail-values div { display: flex; justify-content: space-between; gap: 12px; padding: 5px 0; } .detail-values dt { color: var(--secondary-text-color); } .detail-values dd { margin: 0; text-align: right; }
  .audit-list { margin: 10px 0 0; padding-left: 22px; } .audit-list li { padding: 5px 0; } .audit-list span { display: block; color: var(--secondary-text-color); font-size: 12px; }
  .scenario fieldset { min-inline-size: 0; margin: 8px 0; border: 1px solid var(--divider-color); border-radius: 6px; }
  .scenario-row { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; }
  .scenario-row .field { flex: 1 1 130px; min-width: 0; margin: 0; }
  .scenario-row input[type="checkbox"] { width: 20px; margin: 0; }
  .scenario-group { margin: 8px 0; }
  .scenario-table { overflow-x: auto; }
  .scenario-table th, .scenario-table td { text-align: left; vertical-align: top; padding: 6px; overflow-wrap: anywhere; }
  .simulation-results > section { padding: 12px 0; border-top: 1px solid var(--divider-color); }
  .ledger { display: grid; gap: 8px; }
  .ledger-section { background: var(--card-background-color); padding-inline: 16px; border: 1px solid var(--divider-color); border-radius: 12px; min-width: 0; }
  .ledger-section .rule { width: 100%; padding: 10px 0; gap: 2px; background: transparent; border-radius: 0; }
  .ledger-section .rule + .rule, .ledger-section summary + .rule { border-top: 1px solid var(--divider-color); }
  .ledger-section .rule:hover, .ledger-section .rule.selected { background: var(--secondary-background-color); }
  .ledger-section summary { color: var(--primary-text-color); }
  .ledger-section summary span { margin-left: 10px; font-size: .9rem; color: var(--secondary-text-color); }
  .rule-reason { font-size: .95rem; }
  @media (min-width: 760px) {
    .ledger-section .rule { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; align-items: baseline; padding-block: 14px; }
    .ledger-section .rule-reason { text-align: end; }
  }
  .rule-filters { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 10px; }
  .rule-filters label { flex: 1; min-width: min(182px, 100%); font-size: .875rem; color: var(--secondary-text-color); }
  .rule-filters input, .rule-filters select { display: block; font-size: 1rem; margin-top: 4px; }
  .rule-filter-details { padding-top: 22px; }
  .rule-filter-details[open] { flex: 1 1 100%; padding-top: 0; }
  .rule-filter-details[open] label { display: inline-block; width: min(100%, 300px); margin: 0 8px 8px 0; }
  .create { margin-top: 16px; }
  .evidence-list { list-style: none; padding: 0; } .evidence-list li { padding: 10px 0; } .evidence-list span { display: block; color: var(--secondary-text-color); margin-top: 4px; }
  [data-edit-section] { scroll-margin-top: 16px; } .detail-values dd { overflow-wrap: anywhere; }
  .entity-picker { position: relative; display: flex; flex-direction: column; min-width: 0; gap: 5px; }
  .entity-picker-label { font-size: .9rem; color: var(--secondary-text-color); font-weight: 600; }
  .entity-picker-entry { display: flex; align-items: stretch; gap: 4px; }
  .entity-picker-entry input { min-width: 0; }
  .entity-picker-trigger { display: grid; place-items: center; flex: 0 0 44px; padding: 0; }
  .entity-picker-popup { position: absolute; inset-block-start: calc(100% + 4px); inset-inline-start: 0; z-index: 4;
    width: max(100%, 16rem); max-width: calc(100vw - 64px); padding: 8px; border: 1px solid var(--divider-color);
    border-radius: 12px; background: var(--card-background-color); box-shadow: 0 8px 20px #0003; }
  .entity-picker-popup.above { inset-block-start: auto; inset-block-end: calc(100% + 4px); }
  .entity-picker-popup [role="listbox"] { max-height: min(230px, 30vh, var(--entity-list-height, 230px)); overflow: auto;
    overscroll-behavior: contain; margin-top: 4px; }
  .entity-picker-popup [role="option"] { display: flex; flex-direction: column; justify-content: center; min-height: 44px;
    padding: 5px 8px; border-radius: 6px; cursor: pointer; }
  .entity-picker-popup [role="option"]:hover, .entity-picker-popup [aria-selected="true"] { background: var(--secondary-background-color); }
  .entity-picker-status { padding: 4px 8px 0; color: var(--secondary-text-color); font-size: .85rem; }
  .draft-notice { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; max-width: 680px; margin: 0 auto 12px; }
  .rule-detail, .draft, .review { margin: 3vh auto; max-width: 680px; }
  .rule-detail, .review, [data-editor-region] > .card { padding: 18px 30px 28px; }
  .rule-detail-heading, .review h1 { margin: 12px 0 20px; }
  .rule-detail-heading h1 { min-width: 0; }
  .rule-detail-heading, .editor-heading { display: flex; align-items: center; gap: 14px; }
  .editor-heading { font-size: 1.5rem; margin-bottom: 6px; }
  .device-icon { display: inline-flex; flex: none; align-items: center; justify-content: center; background: color-mix(in srgb, var(--primary-color) 12%, var(--card-background-color)); color: var(--ink-accent); padding: 11px; border-radius: 50%; }
  .device-icon svg { width: 26px; height: 26px; }
  .edit-back { display: flex; }
  .edit-back button, .detail button.back, .review button.back { display: inline-flex; align-items: center; gap: 10px; margin-left: -10px; padding: 8px 10px; background: transparent; color: var(--ink-accent); font-weight: 600; }
  .edit-back button::before, .back::before { content: ""; width: 9px; height: 9px; border-bottom: 2px solid; border-left: 2px solid; transform: rotate(45deg); }
  .rule-status { font-weight: 600; font-size: 1.125rem; margin: 12px 0; padding: 14px; border-radius: 10px; color: var(--primary-text-color); background: var(--secondary-background-color); }
  .rule-status[data-tone="attention"]::before { content: "!"; display: inline-block; margin-right: 10px; text-align: center; width: 1.15em; line-height: 1.15; border: 2px solid currentColor; border-radius: 50%; }
  .rule-status[data-tone="attention"], .ledger-head.needs-attention { background: color-mix(in srgb, var(--warning-color, #ffa000) 16%, var(--card-background-color)); }
  .rule-status[data-tone="ok"] { background: color-mix(in srgb, var(--success-color, #43a047) 15%, var(--card-background-color)); }
  .rule-detail-section, .consequences, .consequences section, .rule-target { margin: 20px 0 12px; }
  .rule-target { border-bottom: 1px solid var(--divider-color); padding-bottom: 8px; }
  .detail-values { font-variant-numeric: tabular-nums; }
  .detail-values > div { flex-wrap: wrap; align-items: baseline; padding-block: 12px; border-bottom: 1px solid var(--divider-color); gap: 4px 12px; }
  .detail-values dd { font-weight: 500; text-align: start; }
  .detail-actions, .rule-detail-actions { display: flex; justify-content: flex-end; margin-top: 20px; }
  .rule-detail .link-button { min-height: 44px; color: var(--ink-accent); }
  .editor-control { margin: 4px 0; }
  .editor-control > span { display: flex; justify-content: space-between; gap: 8px; align-items: baseline; flex-wrap: wrap; }
  .editor-control small { font-size: .9rem; font-weight: 400; }
  .editor-range-head { font-weight: 600; }
  .editor-range-head { display: flex; justify-content: space-between; gap: 8px; }
  .editor-range output { color: var(--ink-accent); font-variant-numeric: tabular-nums; }
  .editor-range input { accent-color: var(--ink-accent); padding: 0; margin: 0; cursor: pointer; }
  .editor-disclosure { margin-top: 0; }
  .editor-disclosure > .editor-stack { gap: 24px; padding-block: 12px; }
  .inspector { display: block; padding: 6px 20px; }
  .inspector h2 { margin: 20px 0 8px; }
  .publish-bar { position: sticky; bottom: 0; z-index: 3; padding: 12px 16px calc(12px + env(safe-area-inset-bottom)); display: flex; justify-content: flex-end; align-items: center; gap: 8px; background: var(--card-background-color); border-top: 1px solid var(--divider-color); }
  summary { display: list-item; padding: 11px 0; min-height: 44px; cursor: pointer; font-weight: 600; color: var(--ink-accent); }
  .inspector summary, .advanced summary { color: var(--ink-accent); }
  .about { max-width: 920px; margin: auto; }
  .about summary { color: var(--secondary-text-color); font-weight: 400; }
  .sr-status { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .sticky-top { display: none; }
  .form-grid > *, .row > *, .section-title > *, .subcard-head > *, .history-item > * { min-width: 0; }
  .section-title, .subcard-head, .history-item { flex-wrap: wrap; }
  .editor-stack .subcard { padding: 12px 0; border: 0; border-radius: 0; border-top: 1px solid var(--divider-color); background: transparent; }
  .field span, .row span, .target-field span { font-size: .9rem; }
  .editor-control > span { color: var(--primary-text-color); font-size: 1rem; }
  .narrow .row, .narrow .form-grid { grid-template-columns: minmax(0, 1fr); }
  .target-settings { gap: 8px; }
  .target-settings > .section-title { flex-direction: row; align-items: center; }
  .target-group-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr); gap: 8px; align-items: center; }
  .target-group-toggle { display: flex; align-items: center; gap: 10px; text-align: start; padding-inline: 12px; }
  .target-group-toggle::before { content: ""; flex: none; width: 7px; height: 7px; border-right: 2px solid; border-top: 2px solid; transform: rotate(45deg); }
  .target-group-toggle[aria-expanded="true"]::before { transform: rotate(135deg); }
  .target-group-option { display: flex; align-items: center; gap: 8px; }
  .target-group-option > span { flex: none; color: var(--secondary-text-color); font-size: .875rem; }
  .target-group-option > input { min-width: 0; }
  .target-group-members { padding: 8px 0 0 12px; }
  @media (max-width: 700px) {
    main { padding: 10px; }
    .two-pane, .form-grid, .row, .detail-grid { grid-template-columns: minmax(0, 1fr); }
    .card-header, .section-title, .alert-row-head { flex-direction: column; align-items: stretch; }
    .rule-detail, .draft, .review { margin: 0 auto; }
    .rule-detail, .review, [data-editor-region] > .card { padding: 12px 18px 22px; }
    .publish-bar button, .rule-detail-actions button, .detail-actions button { flex: 1; }
    .policy-workspace .publish-bar { flex-wrap: wrap; }
    .policy-workspace .publish-bar span { display: none; }
    .workspace-tabs button { padding-inline: 10px; }
    .inspector { padding-inline: 18px; }
    .device-icon { padding: 9px; }
  }
`;
