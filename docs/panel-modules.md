# Developing the Intentional panel

Edit the sources in `frontend/panel/`. The `panel.js` entry owns the custom
element's lifecycle, API calls, and event dispatch. Its `// @include` lines
list source fragments in declaration order. Files ending in `-methods.js`
supply methods inside the existing class. The other files define helpers and
styles at script scope.

- Rule editing uses `editor-methods.js`, `editor-render-methods.js`,
  `serialization.js`, and `yaml-scalars.js`.
- Workspace rendering is organized by screen. `dom-reconciliation.js` handles
  updates and preserves focus and scroll state.
- Inspection and simulation have separate helpers for computing view data or
  building API requests. The simulation request helpers can run in Node without
  a browser DOM.
- Shadow DOM styles live in `styles.js`.

After editing, regenerate and commit the asset with the source changes.

```sh
python tools/bundle_panel.py
python tools/bundle_panel.py --check
node --check custom_components/intentional/frontend/intentional-panel.js
python -m pytest tests/test_panel_bundle.py tests/test_frontend_panel.py
python tools/serve_intentional_panel.py
```

The Python bundler expands the entry's include directives verbatim. The local
mock server, VM tests, and HACS installation all use the same committed
`custom_components/intentional/frontend/intentional-panel.js` file. Home Assistant
loads it as a single asset, so installation requires no build step.
